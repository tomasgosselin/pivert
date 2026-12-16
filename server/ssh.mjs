import { destination as moveDestination, moveInput, planMove, previewMove, zoneKey } from './move.mjs'
import { readFirewall, firewallView, stamp } from './firewall-read.mjs'
import { prepareFirewall, resolvePeers, validSteps } from './firewall-plan.mjs'
import { executeFirewall } from './firewall-execute.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { cause, operations, step } from './activity.mjs'
import { inspect, isMutation, resources, validateInput } from './plans.mjs'
import { collect, connect } from './ssh-session.mjs'
import { identifier, listGuests, inspectCt } from './inspection.mjs'
import { networkGraph, networkResult, networkTools, validRouter } from './networks.mjs'
import { readNetwork, networkVersion } from './network-read.mjs'
import { awaitDecision, guestRequest, resolveCt, validProposal } from './pili-plans.mjs'
import { checkAction, manage, verifyTarget } from './containers.mjs'
import { checkGuestAction, guestAction } from './guests.mjs'
import { keyRequest } from './guest-keys.mjs'
import { checkProvision, provision } from './provision.mjs'
import { terminals } from './terminal.mjs'
import { parseEndpoint } from './inventory.mjs'
import { dataDir, readBody } from './projects.mjs'
import {
  SelectedIdentity,
  SshError,
  generateKey,
  importKey,
  listAgent,
  localAgent,
  requireValue,
} from './ssh-keys.mjs'
import { openSshStore } from './ssh-vault.mjs'
import { opnsense } from './opnsense.mjs'
import { deployments } from './service-deploy.mjs'
import { updateCt } from './ct-update.mjs'
import { topologyPlan, inspectRouter } from './topology.mjs'
import { inspectRouting } from './router-api.mjs'
import { inspectProxmox, proxmoxPlan, resolveResource } from './proxmox-config.mjs'
import { apiReads, inspectApi, nativePlan } from './proxmox-api.mjs'
import { routerReads, inspectOpnsense, opnsensePlan } from './opnsense-api.mjs'
import { sshPlan } from './ssh-steps.mjs'

const validFingerprint = (value) => typeof value === 'string' && /^SHA256:[A-Za-z0-9+/]{43}$/.test(value)
function endpoint(body) {
  let target
  try {
    target = parseEndpoint(body)
  } catch {
    throw new SshError('endpoint')
  }
  target.host = target.host.toLowerCase().replace(/\.$/, '')
  requireValue(
    target.host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
    'endpoint',
  )
  return target
}
function destination(body) {
  const target = endpoint(body)
  requireValue(validFingerprint(body.hostKey), 'fingerprint')
  return { ...target, hostKey: body.hostKey }
}

export function sshConnector({
  directory = dataDir(),
  agent = localAgent(),
  idleMs,
  firewallRequest,
  protector,
} = {}) {
  const firewall = opnsense(firewallRequest)
  const service = deployments()
  const actions = operations(directory)
  let store,
    startupTab,
    inFlight = 0,
    opening = false
  const consoleSessions = terminals()
  const readings = new Map()
  const active = new Map()
  function revoke(match) {
    for (const [key, reading] of readings) if (match(reading.profile)) readings.delete(key)
    for (const [tab, value] of active) if (match(value.profile)) active.delete(tab)
    consoleSessions.close(match)
  }
  async function select(tab, body) {
    const { method, identity } = body
    if (method === 'once') return new SelectedIdentity(await importKey(body))
    requireValue(validFingerprint(identity), 'missing')
    if (method === 'vault') return new SelectedIdentity(store.get(tab, identity))
    requireValue(method === 'agent')
    const entry = (await listAgent(agent)).find((k) => k.fingerprint === identity)
    requireValue(entry, 'missing')
    return new SelectedIdentity(entry, agent)
  }
  async function inventory(tab, body) {
    const target = destination(body)
    const pinned = store.pin(target)
    requireValue(!pinned || pinned === target.hostKey, 'pin')
    const client = await connect(target, await select(tab, body))
    try {
      const detailed = body.detailed !== false
      const data = await collect(client, target, detailed)
      const { method, identity } = body
      const profile = {
        ...target,
        method,
        identity,
        detailed,
        ...(body.remember === false && { remember: false }),
      }
      if (method === 'once') return { data }
      if (method === 'vault') store.check(tab)
      if (body.remember === true) {
        store.remember(profile)
        revoke((p) => !store.matches(p))
      }
      if (!store.matches(profile)) return { data }
      // Only a live reading in its originating tab can address these guests.
      // Keep neither a signer nor a raw report in the binding.
      const access = randomUUID()
      const scope = createHash('sha256').update(profile.hostKey).digest('hex')
      if (data.live) data.live.scope = scope
      const cts = new Map(data.guests.filter((g) => g.kind === 'CT').map((g) => [g.id, g.name]))
      if (readings.size >= 256) readings.delete(readings.keys().next().value)
      const guests = new Map(data.guests.map(({ id, name, kind }) => [id, { id, name, kind }]))
      readings.set(access, {
        tab,
        scope,
        profile,
        node: data.name,
        cts,
        guests,
        bridges: data.live?.bridges ?? [],
      })
      return { data, access }
    } finally {
      client.destroy()
    }
  }
  function binding(tab, body) {
    const reading = readings.get(body.access)
    requireValue(reading && reading.tab === tab && store.matches(reading.profile), 'changed')
    return reading
  }
  // Refreshing the inventory issues a new access for the host already chosen.
  // It must not interrupt a reading or an approved plan halfway through. Another
  // host, account, key or node, a disconnection and a removed profile still do.
  function live(tab, access) {
    const reading = binding(tab, { access })
    const current = active.get(tab)
    requireValue(
      current?.node === reading.node &&
        ['host', 'port', 'user', 'hostKey', 'method', 'identity', 'opnsenseVmid'].every(
          (key) => current.profile[key] === reading.profile[key],
        ),
      'changed',
    )
    return reading
  }
  // A chat session, a VMID or a saved map alone can never authorize a read.
  function reader(
    tab,
    access,
    {
      names,
      only,
      previous,
      previousRef,
      plans,
      addresses,
      router,
      local,
      sshOutput,
      sshPages,
      followUp,
    },
    selected,
  ) {
    const policy = { names, only, addresses, router, local, bridges: new Map(), sshOutput }
    const firewallVersions = new Map()
    const configVersions = new Map()
    const moves = new Map()
    function prepareInput(args) {
      requireValue(only === undefined && reading.guests.has(args.id), 'changed')
      return {
        ...args,
        network: moveDestination(snapshot, policy, args.network),
        access,
        router,
        action: 'move',
      }
    }
    requireValue(validRouter(router))
    // Retained only for this investigation, never in the binding or a plan.
    let snapshot, verifyNetwork, verifyFilters, routerReading
    if (followUp?.access) access = followUp.access
    let reading = binding(tab, { access })
    const { profile } = reading
    const target = reading.guests.get(selected)
    requireValue(selected === undefined || target, 'changed')
    requireValue(
      policy.only === undefined || (target?.kind === 'CT' && target.id === policy.only),
      'changed',
    )
    function checkBinding() {
      requireValue(live(tab, access) === reading, 'changed')
      if (profile.method === 'vault') store.check(tab)
    }
    function check() {
      checkBinding()
      verifyNetwork?.()
      verifyFilters?.()
    }
    check()
    // A verified plan can create guests. Only a fresh inventory on the same
    // node can add them to this investigation. Keep all existing VMID pins
    // and leave the browser's inventory and other requests untouched.
    function includeNewGuests(current) {
      if (!followUp || only !== undefined) return
      const added = current.guests.filter((g) => !reading.guests.has(g.id))
      if (!added.length) return
      if (!followUp.access) {
        access = followUp.access = randomUUID()
        reading = { ...reading, guests: new Map(reading.guests), cts: new Map(reading.cts) }
        readings.set(access, reading)
        followUp.close = () => readings.delete(access)
      }
      for (const { id, kind, name } of added) {
        reading.guests.set(id, { id, kind, name })
        if (kind === 'CT') reading.cts.set(id, name)
      }
    }
    // Persist an opaque identity check, never the private name or an SSH
    // capability. A reused VMID with a different name loses its reference.
    function ctReference(id) {
      const guest = reading.guests.get(id)
      if (guest?.kind !== 'CT' || (only !== undefined && only !== id)) return
      const identity = JSON.stringify([profile.hostKey, reading.node, id, guest.name])
      return { id, ref: createHash('sha256').update(identity).digest('hex') }
    }
    if (previousRef && ctReference(previous)?.ref !== previousRef) previous = undefined
    if (previous !== undefined)
      requireValue(reading.cts.has(previous) && (only === undefined || previous === only), 'changed')
    async function propose(tool, args, signal, present, localOutput) {
      requireValue(plans && validProposal(tool, args))
      check()
      if (tool === 'prepare_opnsense_api' || tool === 'prepare_opnsense_interface') {
        requireValue(only === undefined && names && addresses && router !== 'off', 'changed')
        const body = {
          action: 'opnsense_api',
          access,
          router,
          ...(tool === 'prepare_opnsense_interface' ? { assignment: args } : { steps: args.steps }),
        }
        return awaitDecision({
          body,
          names,
          addresses,
          checkAccess: check,
          signal,
          present,
          localOutput,
          review: (monitor) =>
            planned(tab, 'opnsense_api', body, undefined, { ...monitor, evidence: { policy } }),
          discard: (token) => actions.discard(tab, token),
        })
      }
      if (tool === 'prepare_proxmox' || tool === 'prepare_proxmox_api' || tool === 'prepare_ssh') {
        const shell = tool === 'prepare_ssh'
        const native = tool === 'prepare_proxmox_api'
        if (native || shell) requireValue(only === undefined, 'pve_path')
        const body =
          native || shell
            ? { action: shell ? 'ssh_commands' : 'proxmox_api', access, steps: args.steps }
            : { action: 'proxmox_config', access, changes: args.changes }
        return awaitDecision({
          body,
          names,
          addresses,
          checkAccess: check,
          signal,
          present,
          localOutput,
          review: (monitor) =>
            planned(tab, shell ? 'ssh_commands' : native ? 'pve_api' : 'proxmox', body, undefined, {
              ...monitor,
              evidence: { policy, versions: new Map(configVersions), sshPages },
            }),
          discard: (token) => actions.discard(tab, token),
        })
      }
      if (tool === 'prepare_router_migration' || tool === 'prepare_host_bridge') {
        const migrating = tool === 'prepare_router_migration'
        // A private bridge depends only on the host network, which bridgePlan
        // reads on both connections. Only a migration consumes guest evidence.
        requireValue(
          names &&
            only === undefined &&
            (!migrating ||
              (snapshot &&
                snapshot.focus === undefined &&
                addresses &&
                router !== 'off' &&
                routerReading?.id === args.id &&
                routerReading.snapshot === snapshot)),
          'router_read',
        )
        if (migrating)
          requireValue(routerReading.version, routerReading.error ?? 'router_gateway_missing')
        const body = { ...args, access, router, action: migrating ? 'router_migration' : 'host_bridge' }
        return awaitDecision({
          body,
          names,
          addresses,
          checkAccess: check,
          signal,
          present,
          review: (monitor) =>
            planned(tab, 'topology', body, undefined, { ...monitor, evidence: routerReading }),
          discard: (token) => actions.discard(tab, token),
        })
      }
      if (tool === 'prepare_move') {
        const body = prepareInput(args)
        const version = moves.get(stamp(body))
        requireValue(version, 'move_read')
        return awaitDecision({
          body,
          addresses,
          names,
          checkAccess: check,
          signal,
          present,
          review: (monitor) => planned(tab, 'move', body, undefined, { ...monitor, version }),
          discard: (token) => actions.discard(tab, token),
        })
      }
      if (tool === 'prepare_firewall') {
        const { id, steps } = args
        const version = firewallVersions.get(id)
        requireValue(version && (only === undefined || only === id), 'firewall_read_first')
        const body = { access, id, action: 'firewall', steps, router, only, version }
        return awaitDecision({
          body,
          names,
          checkAccess: check,
          signal,
          present,
          review: (monitor) => planned(tab, 'firewall', body, undefined, monitor),
          discard: (token) => actions.discard(tab, token),
        })
      }
      const resolve = (guests) => resolveCt(guests, { selected, previous, only }, args.target)
      const id = resolve(reading.guests)
      const identity = { kind: 'CT', id, access }
      const body = await guestRequest(tool, args, identity, () =>
        guest(tab, { ...identity, action: 'config' }),
      )
      return awaitDecision({
        body,
        names,
        checkAccess: check,
        signal,
        present,
        review: (monitor) =>
          planned(tab, 'guest', body, undefined, {
            ...monitor,
            verifyTarget(current) {
              requireValue(resolve(new Map(current.guests.map((g) => [g.id, g]))) === id, 'changed')
            },
          }),
        discard: (token) => actions.discard(tab, token),
      })
    }
    return {
      check,
      ctReference,
      previous,
      propose: plans ? propose : undefined,
      get opnsense() {
        return only === undefined ? firewall.sourceState(tab, store, router) : 'ct_scope'
      },
      node: policy.names ? (identifier(reading.node, 63) ?? 'active') : 'active',
      selected: target && { id: target.id, kind: target.kind },
      async preview(args, signal) {
        const body = prepareInput(args)
        const key = stamp(body)
        moves.delete(key)
        const guard = () => {
          signal.throwIfAborted()
          check()
        }
        inFlight++
        try {
          const preview = await planned(tab, 'move', body, undefined, { check: guard, preview: true })
          guard()
          moves.set(key, preview.guard)
          return previewMove(preview.view, addresses)
        } finally {
          inFlight--
        }
      },
      async run(name, id, signal, progress = () => {}, page = 1) {
        function guard() {
          signal.throwIfAborted()
          check()
        }
        guard()
        if (Object.hasOwn(routerReads, name)) {
          requireValue(only === undefined && names && addresses && router !== 'off', 'changed')
          const api = firewall.topologyApi(tab, store, router, guard)
          return inspectOpnsense(api, name, id)
        }
        if (name === 'inspect_router') {
          routerReading = undefined
          requireValue(
            only === undefined &&
              names &&
              addresses &&
              router !== 'off' &&
              reading.guests.get(id)?.kind === 'VM',
            'router_read',
          )
          const api = firewall.topologyApi(tab, store, router, guard)
          const { view, version } = await inspectRouter(api, snapshot, id)
          guard()
          routerReading = { id, snapshot, version, error: view.error }
          return view
        }
        const filtering = name === 'inspect_firewall'
        const configuring = name === 'inspect_proxmox'
        const native = Object.hasOwn(apiReads, name) && only === undefined
        const network = networkTools.includes(name) || (local && name === 'network_view')
        requireValue(
          native ||
            configuring ||
            (filtering && reading.guests.has(id) && (only === undefined || only === id)) ||
            (network &&
              (policy.only === undefined || (name === 'get_guest_network' && policy.only === id)) &&
              (name !== 'get_guest_network' || reading.guests.has(id))) ||
            name === 'list_guests' ||
            (name === 'inspect_ct' &&
              Number.isSafeInteger(id) &&
              reading.cts.has(id) &&
              (policy.only === undefined || id === policy.only)),
          'changed',
        )
        // All non-targeted calls in this question consult the same inventory.
        // The binding and any live OPNsense profile have just been checked.
        if (network && snapshot && snapshot.focus === undefined && name !== 'get_guest_network')
          return networkResult(networkGraph(snapshot, policy), name, id)
        const previous = snapshot
        const inspected =
          (filtering || name === 'inspect_ct') && previous?.guests.find((g) => g.id === id)
        // Do not retain a stale association on a failed refresh or CT inspection.
        if (network || inspected) snapshot = undefined
        inFlight++
        let client
        const stop = () => client?.destroy()
        try {
          const signer = await select(tab, profile)
          guard()
          client = await connect(profile, signer)
          signal.addEventListener('abort', stop, { once: true })
          guard()
          let value
          if (native) {
            const current = await collect(client, profile)
            guard()
            requireValue(current.name === reading.node, 'changed')
            value = await inspectApi(client, reading, policy, name, id, guard)
          } else if (configuring) {
            const current = await collect(client, profile)
            value = await inspectProxmox(client, reading, current, id, policy, configVersions, guard)
          } else if (filtering) {
            const priorVersion = firewallVersions.get(id)
            firewallVersions.delete(id)
            const current = await collect(client, profile)
            const readingNow = await readFirewall(client, reading, current, id, policy, guard, () =>
              firewall.rulesApi(tab, store, router, checkBinding),
            )
            const { snapshot: state, api } = readingNow
            verifyFilters = api?.verify
            verifyFilters?.()
            const version = stamp(state)
            requireValue(page === 1 || !priorVersion || priorVersion === version, 'stale')
            firewallVersions.set(id, version)
            value = firewallView(
              state,
              { ...policy, sensitive: api?.sensitive },
              local ? 0 : page,
              readingNow.runtime,
            )
            if (inspected) {
              // A new firewall inspection also sees live NIC addresses. Avoid
              // combining those with outdated zones and routes in this turn.
              const observations = (g) =>
                g.cards?.map(({ nic, active, addressIssue }) => [nic, active, addressIssue])
              if (
                state.version &&
                inspected.version === state.version &&
                inspected.state === state.state &&
                isDeepStrictEqual(observations(inspected), observations(state))
              )
                snapshot = previous
              else value.changedGuests = [id]
            }
          } else if (network) {
            snapshot = await readNetwork(
              client,
              reading,
              policy,
              guard,
              async () => {
                const result = await firewall.network(tab, store, router, () => {
                  signal.throwIfAborted()
                  checkBinding()
                })
                verifyNetwork = result.verify
                return result
              },
              name === 'get_guest_network' ? id : undefined,
              previous,
            )
            value = networkResult(networkGraph(snapshot, policy), name, id)
            if (local && name === 'network_view') for (const z of value.zones) z.selector = zoneKey(z)
            if (local) value.declaredBridges = snapshot.bridges?.map((b) => b.bridge) ?? null
          } else if (name === 'list_guests') {
            const current = await collect(client, profile)
            guard()
            value = listGuests(current, reading, policy)
            includeNewGuests(current)
          } else {
            // The service inspector also reads current NIC configuration.
            // Reuse that check without passing its raw config to the model.
            value = await inspectCt(client, reading, policy, id, guard, progress, (cfg, state) => {
              if (inspected && inspected.state === state && inspected.version === networkVersion(cfg))
                snapshot = previous
            })
            if (inspected && !snapshot) value.changedGuests = [id]
          }
          guard()
          return value
        } finally {
          signal.removeEventListener('abort', stop)
          stop()
          inFlight--
        }
      },
    }
  }
  async function testGuest(tab, body, lookup) {
    const reading = binding(tab, body)
    const { profile } = reading
    const guest = reading.guests.get(body.id)
    requireValue(guest && guest.kind === body.kind, 'changed')
    if (lookup) return { endpoint: store.guestEndpoint(profile, guest) }
    const { account, fingerprint: identity } = keyRequest(body)
    const target = endpoint({ host: body.host, port: body.port, user: account, opnsenseVmid: null })
    requireValue(!store.pin(target), 'nodeTarget')
    let method = body.method
    if (method === 'manual')
      method = store.status(tab).keys.some((k) => k.fingerprint === identity) ? 'vault' : 'agent'
    requireValue(method === 'agent' || method === 'vault')
    const signer = await select(tab, { method, identity })
    const known = store.guestPin(profile, target)
    const request = JSON.stringify([guest.id, target.host, target.port, account, identity, method])
    const pending = reading.pending
    delete reading.pending
    if (body.hostKey !== undefined)
      requireValue(
        pending?.request === request && pending.hostKey === body.hostKey && pending.until > Date.now(),
        'pin',
      )
    target.hostKey = known ?? body.hostKey
    // Unknown server keys fail the handshake before any user authentication.
    // A second request can confirm only the exact destination and key just seen.
    let presented
    try {
      const client = await connect(target, signer, (key) => {
        presented = key
      })
      client.end()
      requireValue(signer.signed, 'auth')
    } catch (e) {
      if (presented === profile.hostKey) throw new SshError('nodeTarget')
      if (e.message === 'pin' && !target.hostKey && presented) {
        reading.pending = { request, hostKey: presented, until: Date.now() + 300000 }
        return { verify: presented }
      }
      throw e
    }
    requireValue(presented !== profile.hostKey, 'nodeTarget')
    store.rememberGuest(profile, guest, target)
    return { authenticated: true, fingerprint: identity }
  }
  async function guest(tab, body, deploy = false) {
    const reading = binding(tab, body)
    const { profile, node } = reading
    const target = reading.guests.get(body.id)
    if (deploy === true) checkProvision(body)
    else if (deploy === 'service')
      requireValue(
        ['review', 'apply', 'retry', 'options', 'addresses', 'networks'].includes(body.action),
      )
    else requireValue(target && target.kind === body.kind, 'changed')
    const key = deploy ? undefined : checkGuestAction(body)
    const client = await connect(profile, await select(tab, profile))
    try {
      const current = await collect(client, profile)
      requireValue(current.name === node, 'changed')
      function checkAccess() {
        requireValue(store.matches(profile), 'changed')
        if (profile.method === 'vault') store.check(tab)
      }
      checkAccess()
      if (deploy === 'service')
        return await service.handle(
          {
            client,
            reading,
            current,
            router: (id) => firewall.deployment(tab, store, id),
            authorize: (id) => {
              checkAccess()
              if (id) store.firewall(tab, id)
            },
          },
          body,
        )
      if (deploy) return await provision(client, reading, body, checkAccess)
      const observed = current.guests.find(
        (g) => g.id === target.id && g.kind === target.kind && g.name === target.name,
      )
      requireValue(observed, 'changed')
      const reply = await guestAction(client, node, target, body, key, (cfg, verify) =>
        firewall.guest(tab, store, body.router, cfg, key, async () => {
          await verify()
          checkAccess()
        }),
      )
      if (reply.qga) reply.vault = await firewall.handle('profiles', tab, {}, store)
      if (body.action === 'refresh') reply.metrics = observed.metrics
      return reply
    } finally {
      client.destroy()
    }
  }
  async function admin(tab, body, res) {
    const reading = readings.get(body.access)
    requireValue(reading && reading.tab === tab && store.matches(reading.profile), 'changed')
    const { profile, cts } = reading
    requireValue((res && body.id === null) || cts.has(body.id), 'changed')
    if (res) requireValue(body.confirmed === true)
    else checkAction(body)
    const client = await connect(profile, await select(tab, profile))
    let streaming = false
    try {
      const state = await verifyTarget(client, reading, body.id)
      requireValue(store.matches(profile), 'changed')
      if (profile.method === 'vault') store.check(tab)
      if (!res) return await manage(client, state, body)
      requireValue(body.id === null || state === 'running', 'state')
      await consoleSessions.open(tab, profile, client, body, res)
      streaming = true
    } finally {
      if (!streaming) client.destroy()
    }
  }
  // Inspection and execution each use one authenticated connection. The second
  // inspection rechecks the approved state on the connection that will write it.
  async function planned(tab, family, input, plan, monitor) {
    const reading = binding(tab, input)
    const { profile, node } = reading
    const moving = family === 'move'
    const filtering = family === 'firewall'
    const topology = family === 'topology'
    const native = family === 'pve_api'
    const opn = family === 'opnsense_api'
    if (opn)
      requireValue(monitor?.evidence && input.action === 'opnsense_api' && validRouter(input.router))
    const shell = family === 'ssh_commands'
    const configuring = family === 'proxmox' || native || shell
    if (configuring)
      requireValue(
        monitor?.evidence &&
          input.action === (shell ? 'ssh_commands' : native ? 'proxmox_api' : 'proxmox_config'),
      )
    if (topology) requireValue(monitor && ['host_bridge', 'router_migration'].includes(input.action))
    if (filtering) {
      const allowed = [
        'action',
        'access',
        'id',
        'version',
        'router',
        'steps',
        ...(monitor ? ['only'] : []),
      ]
      requireValue(
        Object.keys(input).every((k) => allowed.includes(k)) &&
          input.action === 'firewall' &&
          validRouter(input.router) &&
          reading.guests.has(input.id) &&
          validSteps(input.steps) &&
          (input.only === undefined ||
            (input.only === input.id && input.steps.every((s) => s.layer === 'guest'))) &&
          typeof input.version === 'string' &&
          /^[a-f0-9]{64}$/.test(input.version),
        'firewall_value',
      )
    }
    const body = moving
      ? moveInput(input, reading)
      : filtering || topology || configuring || opn
        ? input
        : validateInput(family, input, reading)
    const keys = resources(reading, body)
    if (opn) keys.push('opnsense')
    if (native || shell) {
      keys.push(profile.hostKey + '/*')
    } else if (configuring) {
      const paths = new Set(body.changes.map((c) => c.resource))
      for (const path of paths) {
        const { id } = resolveResource(reading, path, monitor.evidence.policy.only)
        if (id) keys.push(profile.hostKey + '/' + id)
      }
      keys.push(profile.hostKey + '/firewall', profile.hostKey + '/move', profile.hostKey + '/topology')
    }
    if (topology) {
      keys.push(profile.hostKey + '/firewall', profile.hostKey + '/move', profile.hostKey + '/topology')
      if (body.action === 'router_migration')
        keys.push('opnsense', ...body.ctIds.map((id) => profile.hostKey + '/' + id))
    }
    if (moving)
      keys.push(
        profile.hostKey + '/firewall',
        profile.hostKey + '/move',
        ...(body.router === 'off' ? [] : ['opnsense']),
      )
    if (filtering) {
      keys.push(profile.hostKey + '/firewall')
      if (body.steps.some((s) => ['opnsense', 'alias'].includes(s.layer))) keys.push('opnsense')
    }
    if (!plan) actions.checkFree(keys)
    const client = opn ? undefined : await connect(profile, await select(tab, profile))
    function authorize() {
      if (filtering || moving || topology || configuring || opn)
        requireValue(live(tab, body.access) === reading, 'changed')
      monitor?.check()
      requireValue(store.matches(profile), 'changed')
      if (profile.method === 'vault') store.check(tab)
    }
    try {
      authorize()
      // A prepared SSH command may be needed precisely because pvesh is
      // unavailable. Verify this host through SSH independently of the API.
      const current = shell || opn ? undefined : await collect(client, profile)
      monitor?.verifyTarget?.(current)
      if (topology || configuring || opn) {
        const api =
          body.action === 'router_migration' || opn
            ? firewall.topologyApi(tab, store, body.router, authorize)
            : undefined
        const reconnect = async () => {
          authorize()
          const fresh = await connect(profile, await select(tab, profile))
          try {
            requireValue((await collect(fresh, profile)).name === node, 'router_connectivity')
          } finally {
            fresh.destroy()
          }
        }
        const prepare = opn
          ? opnsensePlan
          : shell
            ? sshPlan
            : native
              ? nativePlan
              : configuring
                ? proxmoxPlan
                : topologyPlan
        const prepared = await prepare({
          client,
          reading,
          current,
          body,
          authorize,
          api,
          evidence: monitor.evidence,
          reconnect,
        })
        authorize()
        if (!plan)
          return actions.review(tab, { family, body, monitor }, prepared.view, keys, prepared.guard)
        const sameGuard = isDeepStrictEqual(plan.guard, prepared.guard)
        if (!sameGuard && body.action === 'host_bridge') {
          const changed = Object.keys(prepared.guard).find(
            (key) => plan.guard[key] !== prepared.guard[key],
          )
          if (changed) cause(changed)
        }
        requireValue(sameGuard && isDeepStrictEqual(plan.view, prepared.view), 'stale')
        return await prepared.run()
      }
      if (moving) {
        const move = await planMove(
          client,
          reading,
          current,
          body,
          authorize,
          () => firewall.network(tab, store, body.router, authorize),
          () => firewall.rulesApi(tab, store, body.router, authorize),
        )
        if (monitor?.preview) return { guard: move.guard, view: move.view }
        if (monitor) requireValue(monitor.version === move.guard, 'stale')
        if (!plan) return actions.review(tab, { family, body, monitor }, move.view, keys, move.guard)
        requireValue(plan.guard === move.guard && isDeepStrictEqual(move.view, plan.view), 'stale')
        return await move.run()
      }
      if (filtering) {
        const state = await readFirewall(client, reading, current, body.id, body, authorize, () =>
          firewall.rulesApi(tab, store, body.router, authorize),
        )
        requireValue(stamp(state.snapshot) === body.version, 'stale')
        const peers = await resolvePeers(client, reading, current, body, authorize)
        const { program, guard, view } = prepareFirewall(state.snapshot, body, peers)
        view.scope = reading.scope
        view.node = node
        authorize()
        state.api?.verify()
        if (!plan) return actions.review(tab, { family, body, monitor }, view, keys, guard)
        requireValue(guard === plan.guard && isDeepStrictEqual(view, plan.view), 'stale')
        return await executeFirewall(client, state, program, authorize)
      }
      const { view, guard } = await inspect(client, reading, current, family, body)
      if (body.action === 'opnAgent' || body.action === 'opnKey') {
        const { origin } = store.firewall(tab, body.router)
        view.changes.push({ field: 'OPNsense', before: null, after: origin })
      }
      authorize()
      view.scope = reading.scope
      if (!plan) return actions.review(tab, { family, body, monitor }, view, keys, guard)
      requireValue(isDeepStrictEqual(guard, plan.guard) && isDeepStrictEqual(view, plan.view), 'stale')
      if (family === 'provision') return await provision(client, reading, body, authorize)
      if (body.action === 'update') return await updateCt(client, body.id, guard.update, authorize)
      step('execute')
      if (family === 'ct') return await manage(client, guard.state, body)
      const key = checkGuestAction(body)
      const reply = await guestAction(
        client,
        node,
        reading.guests.get(body.id),
        body,
        key,
        (cfg, verify) =>
          firewall.guest(tab, store, body.router, cfg, key, async () => {
            await verify()
            authorize()
          }),
        authorize,
      )
      step('verify')
      if (reply.qga) reply.vault = await firewall.handle('profiles', tab, {}, store)
      return reply
    } finally {
      client?.destroy()
    }
  }

  async function handle(action, tab, body, res) {
    requireValue(body && typeof body === 'object' && !Array.isArray(body))
    store ??= openSshStore(
      directory,
      idleMs,
      () => {
        consoleSessions.close((p) => p.method === 'vault')
        firewall.vaultClosed()
      },
      protector,
    )
    if (action.startsWith('/api/opnsense/')) {
      const verb = action.slice('/api/opnsense/'.length)
      const run = () => firewall.handle(verb, tab, body, store)
      if (verb === 'create' || verb === 'applyChange')
        return actions.perform(['opnsense'], firewall.operation(tab, body.id, verb), run)
      return run()
    }
    action = action.slice('/api/ssh/'.length)
    let added, agents, result
    // A boolean from the browser cannot authorize a mutation.
    if (isMutation(action, body.action)) throw new SshError(body.confirmed ? 'plan' : 'invalid')
    if (action === 'ct')
      requireValue(['status', 'docker', 'logs', 'edit', 'validate'].includes(body.action))
    if (action === 'guest')
      requireValue(['status', 'config', 'refresh', 'agentStatus', 'snapshots'].includes(body.action))
    if (action === 'provision') requireValue(body.action === 'options')
    switch (action) {
      case 'plan':
        requireValue(body.input && typeof body.input === 'object')
        return planned(tab, body.family, body.input)
      case 'apply': {
        const plan = actions.consume(tab, body.token)
        const { family, body: request, monitor } = plan.request
        const release = store.hold()
        let entry
        try {
          monitor?.begin()
          const reply = await actions.perform(
            plan.keys,
            plan.view,
            () => planned(tab, family, request, plan, monitor),
            (completed) => {
              entry = completed
            },
          )
          monitor?.success(reply)
          return monitor ? {} : reply
        } catch (error) {
          monitor?.failure(error, entry)
          throw error
        } finally {
          release()
        }
      }
      case 'cancel':
        actions.consume(tab, body.token).request.monitor?.cancel()
        return {}
      case 'activity':
        return actions.history(body.before)
      case 'startup': {
        if (!startupTab) {
          startupTab = tab
          store.restore(tab)
        }
        return { ...store.readiness(tab), router: !!store.lastFirewall(tab) }
      }
      case 'disconnect': {
        const selected = active.get(tab)
        requireValue(selected && selected.access === body.access, 'changed')
        store.clearHost()
        active.delete(tab)
        for (const [id, reading] of readings) {
          if (reading.tab === tab) {
            consoleSessions.close((profile) => profile === reading.profile)
            readings.delete(id)
          }
        }
        return {}
      }
      case 'activate': {
        if (!body.access) {
          active.delete(tab)
          return {}
        }
        const { profile, node } = binding(tab, body)
        const { project } = body
        requireValue(
          project === undefined ||
            (typeof project === 'string' && /^[a-f0-9-]{36}:\d{1,16}$/.test(project)),
        )
        if (profile.method === 'vault') store.check(tab)
        if (profile.remember !== false) store.selectHost(profile, node, project)
        else store.clearHost()
        if (active.size >= 64 && !active.has(tab)) active.delete(active.keys().next().value)
        active.set(tab, { profile, node, project, access: body.access })
        return {}
      }
      case 'resume': {
        const current = active.get(tab)
        const saved = !current && tab === startupTab ? store.lastHost(body.project) : undefined
        const profile = current?.profile ?? saved?.profile
        if (!profile || (current && current.project !== body.project) || !store.matches(profile))
          return {}
        const reading = await inventory(tab, profile)
        const matches = current
          ? current === active.get(tab) && reading.data.name === current.node
          : !active.has(tab) && saved.matches(reading.data.name)
        if (!matches || !reading.access) {
          readings.delete(reading.access)
          throw new SshError('changed')
        }
        return { ...reading, profile }
      }
      case 'guest-endpoint':
      case 'guest-test':
        return testGuest(tab, body, action === 'guest-endpoint')
      case 'guest':
        return guest(tab, body)
      case 'provision':
        return guest(tab, body, true)
      case 'service': {
        const reading = binding(tab, body)
        const job = service.status(reading)
        if (body.action === 'status') return { job }
        if (body.action === 'apply' || body.action === 'retry') {
          requireValue(
            job &&
              body.confirmed === true &&
              typeof body.token === 'string' &&
              (body.action === 'apply' ? job.token : job.retryToken) === body.token,
            'plan',
          )
          const keys = resources(reading, job.plan)
          if (job.router) keys.push('opnsense')
          const changes =
            body.action === 'retry'
              ? []
              : ['memory', 'cores', 'disk', 'bridge', 'tag', 'ip', 'gw']
                  .filter((field) => job.plan[field] != null)
                  .map((field) => ({ field, before: null, after: job.plan[field] }))
          return actions.perform(
            keys,
            {
              scope: reading.scope,
              node: reading.node,
              guest: job.plan.id,
              kind: 'CT',
              name: job.plan.name,
              changes,
              action: body.action === 'apply' ? 'deploy' : 'retry',
            },
            () => guest(tab, body, 'service'),
          )
        }
        if (body.action === 'review') requireValue(job?.phase !== 'running', 'busy')
        return guest(tab, body, 'service')
      }
      case 'ct':
        return admin(tab, body)
      case 'terminal/open':
        return admin(tab, body, res)
      case 'router-check': {
        requireValue(
          Object.keys(body).every((k) => k === 'router') &&
            validRouter(body.router) &&
            body.router !== 'off',
        )
        const guard = () => requireValue(!res?.destroyed, 'cancelled')
        const api = firewall.topologyApi(tab, store, body.router, guard)
        const { view } = await inspectRouting(api)
        return view
      }
      case 'readiness': {
        requireValue(validRouter(body.router))
        const vault = store.readiness(tab)
        const selected = active.get(tab)
        const reading = readings.get(body.access)
        const ssh = !body.access
          ? 'missing'
          : !reading ||
              selected?.access !== body.access ||
              reading.tab !== tab ||
              !store.matches(reading.profile)
            ? 'changed'
            : reading.profile.method === 'vault' && !vault.expires
              ? 'locked'
              : 'ready'
        return { vault, ssh, opnsense: firewall.sourceState(tab, store, body.router) }
      }
      case 'status': {
        const status = store.status(tab)
        const last =
          active.get(tab)?.profile ??
          (tab === startupTab ? store.lastHost(body.project)?.profile : undefined)
        if (last) {
          const index = status.profiles.findIndex((p) => p.host === last.host && p.port === last.port)
          if (index >= 0) status.preferred = index
        }
        return status
      }
      case 'agent':
        agents = await listAgent(agent)
        break
      case 'create':
      case 'unlock':
        requireValue(!opening, 'busy')
        opening = true
        try {
          await store.open(tab, body.password, action === 'create', body.persist !== false)
          result = { router: !!store.lastFirewall(tab) }
        } finally {
          opening = false
        }
        break
      case 'lock':
        requireValue(!opening, 'busy')
        firewall.close()
        store.lock()
        break
      case 'generate':
      case 'import': {
        store.check(tab)
        const entry = action === 'generate' ? generateKey() : await importKey(body)
        added = store.add(tab, body.name, entry)
        break
      }
      case 'remove':
        store.remove(tab, body.identity)
        revoke((p) => p.method === 'vault' && p.identity === body.identity)
        break
      case 'inventory':
        result = await inventory(tab, body)
        break
      case 'forget':
        store.forget(destination(body))
        revoke((p) => !store.matches(p))
        break
      default:
        throw new SshError('invalid')
    }
    return { ...store.status(tab), added, agents, ...result }
  }
  return {
    reader,
    // A preference is not a connection. Resolve the profile from this tab's
    // actual inventory, never from a chat, a guest name or a project file.
    sharing(tab, access) {
      const { node, profile, cts } = binding(tab, { access })
      const { host, port, user, method, identity, hostKey, opnsenseVmid } = profile
      const digest = (fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
      return {
        profile: digest([node, host, port, user, method, identity, hostKey, opnsenseVmid]),
        ct: (id) => (cts.has(id) ? digest([id, cts.get(id)]) : undefined),
      }
    },
    get busy() {
      return inFlight > 0
    },
    close() {
      firewall.close()
      consoleSessions.close()
      service.clear()
      readings.clear()
      actions.close()
      active.clear()
      store?.close()
    },
    async route(req, json, res) {
      const tab = req.headers['x-pivert-tab']
      if (typeof tab !== 'string' || !/^[a-f0-9-]{36}$/.test(tab)) return json(403, {})
      let body
      try {
        body = await readBody(
          req,
          ['/api/ssh/ct', '/api/ssh/plan'].includes(req.url) ? 2 * 1024 * 1024 : 65536,
        )
      } catch {
        return json(400, { error: 'invalid' })
      }
      const input = req.url === '/api/ssh/terminal/input'
      inFlight++
      try {
        if (input) {
          consoleSessions.input(tab, body, store)
          return json(200, {})
        }
        if (req.url === '/api/ssh/network' || req.url === '/api/ssh/firewall') {
          const filtering = req.url === '/api/ssh/firewall'
          if (filtering) requireValue(Number.isSafeInteger(body?.id))
          requireValue(
            body &&
              Object.keys(body).every((k) => ['access', 'id', 'router'].includes(k)) &&
              (body.id === undefined || Number.isSafeInteger(body.id)) &&
              validRouter(body.router),
          )
          const abort = new AbortController()
          res.once('close', () => abort.abort())
          const source = reader(
            tab,
            body.access,
            { names: true, addresses: true, local: true, router: body.router },
            body.id,
          )
          const data = await source.run(
            filtering
              ? 'inspect_firewall'
              : body.id === undefined
                ? 'network_view'
                : 'get_guest_network',
            body.id,
            AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]),
          )
          return json(200, data)
        }
        if (req.url === '/api/ssh/inspect-ct') {
          requireValue(body && Number.isSafeInteger(body.id))
          const abort = new AbortController()
          res.once('close', () => abort.abort())
          const source = reader(tab, body.access, { names: true, only: body.id }, body.id)
          const data = await source.run(
            'inspect_ct',
            body.id,
            AbortSignal.any([abort.signal, AbortSignal.timeout(60000)]),
          )
          return json(200, data)
        }
        const result = await handle(req.url, tab, body, res)
        if (!res.headersSent) return json(200, result)
      } catch (error) {
        const code = error instanceof SshError ? error.message : 'unavailable'
        return json(code === 'busy' ? 409 : 422, { error: code })
      } finally {
        inFlight--
      }
    },
  }
}
