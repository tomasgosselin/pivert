import { randomUUID } from 'node:crypto'
import { collect, connect } from './ssh-session.mjs'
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
} = {}) {
  const firewall = opnsense(firewallRequest)
  const service = deployments()
  let store,
    busy = false
  const consoleSessions = terminals()
  const readings = new Map()
  // A new inventory or another tab can point at the same CT. Never use the
  // short-lived reading token as the lock key.
  const powering = new Set()
  function revoke(match) {
    for (const [key, reading] of readings) if (match(reading.profile)) readings.delete(key)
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
      const detailed = body.detailed === true
      const data = await collect(client, target, detailed)
      const { method, identity } = body
      const profile = { ...target, method, identity, detailed }
      if (method === 'once') return { data }
      if (body.remember === true) {
        store.remember(profile)
        revoke((p) => !store.matches(p))
      }
      if (!store.matches(profile)) return { data }
      // Only a live reading in its originating tab can address these guests.
      // Keep neither a signer nor a raw report in the binding.
      const access = randomUUID()
      const cts = new Map(data.guests.filter((g) => g.kind === 'CT').map((g) => [g.id, g.name]))
      if (readings.size >= 32) readings.delete(readings.keys().next().value)
      const guests = new Map(data.guests.map(({ id, name, kind }) => [id, { id, name, kind }]))
      readings.set(access, { tab, profile, node: data.name, cts, guests })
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
  async function handle(action, tab, body, res) {
    requireValue(body && typeof body === 'object' && !Array.isArray(body))
    store ??= openSshStore(directory, idleMs, () => consoleSessions.close((p) => p.method === 'vault'))
    if (action.startsWith('/api/opnsense/'))
      return firewall.handle(action.slice('/api/opnsense/'.length), tab, body, store)
    action = action.slice('/api/ssh/'.length)
    let added, agents, result
    switch (action) {
      case 'guest-endpoint':
      case 'guest-test':
        return testGuest(tab, body, action === 'guest-endpoint')
      case 'guest':
        return guest(tab, body)
      case 'provision':
        return guest(tab, body, true)
      case 'service':
        return guest(tab, body, 'service')
      case 'ct':
        return admin(tab, body)
      case 'terminal/open':
        return admin(tab, body, res)
      case 'status':
        break
      case 'agent':
        agents = await listAgent(agent)
        break
      case 'create':
      case 'unlock':
        await store.open(tab, body.password, action === 'create')
        break
      case 'lock':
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
    get busy() {
      return busy || powering.size > 0
    },
    close() {
      firewall.close()
      consoleSessions.close()
      service.clear()
      readings.clear()
      store?.close()
    },
    async route(req, json, res) {
      const tab = req.headers['x-pivert-tab']
      if (typeof tab !== 'string' || !/^[a-f0-9-]{36}$/.test(tab)) return json(403, {})
      let body
      try {
        body = await readBody(req, req.url === '/api/ssh/ct' ? 2 * 1024 * 1024 : 65536)
      } catch {
        return json(400, { error: 'invalid' })
      }
      const input = req.url === '/api/ssh/terminal/input'
      if (req.url === '/api/ssh/service' && body?.action === 'status') {
        try {
          if (!store) return json(422, { error: 'changed' })
          return json(200, { job: service.status(binding(tab, body)) })
        } catch {
          return json(422, { error: 'changed' })
        }
      }
      if (!input && busy) return json(409, { error: 'busy' })
      const reading = readings.get(body?.access)
      const target =
        reading?.tab === tab && Number.isSafeInteger(body.id)
          ? reading.profile.hostKey + '/' + body.id
          : null
      const power =
        target &&
        (req.url === '/api/ssh/ct' || (req.url === '/api/ssh/guest' && body.kind === 'CT')) &&
        ['start', 'shutdown', 'reboot'].includes(body.action)
      if (
        !input &&
        powering.size &&
        (powering.has(target) ||
          (power && powering.size >= 6) ||
          (req.url === '/api/ssh/service' && ['apply', 'retry'].includes(body?.action)))
      )
        return json(409, { error: 'busy' })
      if (power) powering.add(target)
      else if (!input) busy = true
      try {
        if (input) {
          consoleSessions.input(tab, body, store)
          return json(200, {})
        }
        const result = await handle(req.url, tab, body, res)
        if (!res.headersSent) return json(200, result)
      } catch (error) {
        return json(422, { error: error instanceof SshError ? error.message : 'unavailable' })
      } finally {
        if (power) powering.delete(target)
        else if (!input) busy = false
      }
    },
  }
}
