import { stamp } from './firewall-read.mjs'
import { step } from './activity.mjs'
import { randomUUID, X509Certificate } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { request } from './pve.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { overviewInterfaces } from './network-links.mjs'
import { verifyAppliance, configureAgent, authorizeKey } from './opnsense-guest.mjs'

// The destination and trust anchor belong to the same credential. Stored
// credentials can never be combined with a replacement URL or certificate.
function credentials({ origin, key, secret, ca = '' }) {
  check(
    typeof origin === 'string' && /^https:\/\/[a-z0-9.:[\]-]+\/?$/i.test(origin) && origin.length < 300,
    'url',
  )
  let url
  try {
    url = new URL(origin)
  } catch {
    throw new SshError('url')
  }
  check(
    url.protocol === 'https:' && url.host && !url.username && !url.password && url.port !== '0',
    'url',
  )
  check(
    [key, secret].every((s) => typeof s === 'string' && /^[a-z0-9+/_=-]{12,512}$/i.test(s)),
    'credentials',
  )
  check(typeof ca === 'string' && ca.length <= 24000, 'ca')
  if (ca) {
    check(/^-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----$/.test(ca), 'ca')
    try {
      new X509Certificate(ca)
    } catch {
      throw new SshError('ca')
    }
  }
  return { origin: url.origin, key, secret, ca }
}

function network(value) {
  check(typeof value === 'string' && value.length <= 18, 'address')
  const [addr, bits, ...extra] = value.split('/')
  check(isIPv4(addr) && extra.length === 0, 'address')
  if (bits !== undefined) {
    check(/^(?:[1-9]|[12]\d|3[0-2])$/.test(bits), 'address')
    const ip = addr.split('.').reduce((n, octet) => 256 * n + Number(octet), 0)
    check(ip % 2 ** (32 - Number(bits)) === 0, 'address')
  }
  return value
}
export function ruleFrom(input, interfaces) {
  const { action, protocol, port, description, source, destination, iface } = input
  check(
    interfaces.some((item) => item.id === iface),
    'interface',
  )
  check(['TCP', 'UDP'].includes(protocol) && ['block', 'pass'].includes(action))
  check(Number.isInteger(port) && port > 0 && port <= 65535)
  check(
    typeof description === 'string' &&
      /^[\p{L}\p{N}][\p{L}\p{N} ._()/+-]{0,89}$/u.test(description.trim()),
    'description',
  )
  // Always stage first. Activation and reload require a separate, one-use review.
  return {
    enabled: '0',
    interface: iface,
    direction: 'in',
    action,
    quick: '1',
    ipprotocol: 'inet',
    protocol,
    source_net: network(source),
    destination_net: network(destination),
    destination_port: String(port),
    description: 'PiVErt - ' + description.trim(),
  }
}
const validId = (id) => typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)
const managed = (r) =>
  typeof r?.description === 'string' &&
  r.description.startsWith('PiVErt - ') &&
  ['0', '1'].includes(String(r.enabled))
function ruleField(raw) {
  if (typeof raw === 'string' || typeof raw === 'number') return String(raw)
  return Object.entries(raw ?? {})
    .filter(([, v]) => Number(v?.selected) === 1)
    .map(([id]) => id)
    .join(', ')
}
export function details(rule) {
  const fields = [
    'interface',
    'action',
    'direction',
    'protocol',
    'source_net',
    'destination_net',
    'destination_port',
  ]
  return Object.fromEntries(fields.map((k) => [k, ruleField(rule[k])]))
}
async function available(call) {
  const { rule } = await call('getRule')
  const list = Object.entries(rule?.interface ?? {})
    .filter(([id]) => /^(?:lan|wan|opt[1-9]\d*)$/.test(id))
    .map(([id, opt]) => ({ id, label: typeof opt?.value === 'string' ? opt.value.slice(0, 100) : id }))
  check(list.length > 0, 'interface')
  return list
}
async function checkUnique(call, rule) {
  const res = await call(
    'searchRule?current=1&rowCount=100&searchPhrase=' + encodeURIComponent(rule.description),
  )
  check(Array.isArray(res?.rows) && Number(res.total ?? res.rows.length) <= res.rows.length, 'search')
  check(!res.rows.some((x) => x.description === rule.description), 'conflict')
}

export function opnsense(send = request) {
  let session, timer
  let generation = 0
  function close() {
    generation++
    clearTimeout(timer)
    session = undefined
  }
  function touch() {
    clearTimeout(timer)
    if (session?.saved) return // follows the shared vault's lifetime
    timer = setTimeout(close, 600000)
    timer.unref()
  }
  function connection(tab) {
    if (!session || session.tab !== tab) return
    const { id, origin, interfaces, saved } = session
    return { id, origin, interfaces, saved: !!saved, profile: saved }
  }
  function client({ origin, key, secret, ca }, base = 'firewall/filter', detect = false) {
    return async (path, data) => {
      try {
        return await send(origin + '/api/' + (base ? base + '/' : '') + path, {
          method: data ? 'POST' : 'GET',
          ca: ca || undefined,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64'),
          },
          body: data ? JSON.stringify(data) : undefined,
        })
      } catch (e) {
        if (detect === 'topology' && !data && /^HTTP [1-5]\d\d$/.test(e.message)) {
          const http = Number(e.message.slice(5))
          const code = [401, 403].includes(http)
            ? 'router_denied'
            : [404, 405].includes(http)
              ? 'router_endpoint'
              : 'router_response'
          throw Object.assign(new SshError(code), { http })
        }
        if (/^HTTP (401|403)$/.test(e.message)) throw new SshError('denied')
        if (detect && /^HTTP (404|405)$/.test(e.message)) throw new SshError('unsupported')
        if (detect && data && /^HTTP (400|422)$/.test(e.message)) throw new SshError('rejected')
        if (data) throw new SshError('uncertain')
        throw new SshError(/CERT|SELF_SIGNED|VERIFY_LEAF|ISSUER/.test(e.code ?? '') ? 'tls' : 'remote')
      }
    }
  }
  // Use exactly the same tab, precedence and vault checks for Pili and actual reads.
  // Choosing a source makes no REST call and grants no access to the profile.
  function source(tab, store, router) {
    const current = !router && session?.tab === tab ? session : undefined
    if (current && !current.saved) return { current, state: 'session' }
    const saved = router ?? current?.saved ?? store.lastFirewall?.(tab)
    // An explicit disconnect also opts out of the sole-profile default.
    check(saved !== '', 'missing')
    const ids = store.firewallIds(tab)
    if (!ids.length) throw new SshError(store.firewallCount() ? 'locked' : 'missing')
    if (saved) check(ids.includes(saved), 'missing')
    else check(ids.length === 1, 'multiple_profiles')
    return {
      current,
      saved: saved ?? ids[0],
      state: current ? 'session' : saved ? 'selected_profile' : 'single_profile',
    }
  }
  function selectProfile(tab, store, router, guard) {
    const { current, saved } = source(tab, store, router)
    const profile = credentials(saved ? store.firewall(tab, saved) : current.profile)
    const verify = () => {
      guard()
      if (current) check(current === session && current.origin === profile.origin, 'changed')
      if (saved) check(isDeepStrictEqual(credentials(store.firewall(tab, saved)), profile), 'changed')
    }
    verify()
    return { profile, verify, current, sessionId: current?.id ?? saved }
  }
  async function overview(profile, guard) {
    // Both spellings occur in PiVErt's existing appliance integrations.
    const get = client(profile, 'interfaces/overview')
    for (const action of ['interfacesInfo', 'interfaces_info']) {
      guard()
      try {
        const response = await get(action + '?current=1&rowCount=-1')
        const rows = response?.rows ?? response
        if (Array.isArray(rows)) {
          check(rows.length <= 512 && !(Number(response?.total) > rows.length), 'limit')
          guard()
          return overviewInterfaces(rows)
        }
      } catch (error) {
        if (error.message !== 'remote' || action === 'interfaces_info') throw error
      }
    }
    throw new SshError('interface')
  }
  return {
    close,
    vaultClosed() {
      if (session?.saved) close()
      else generation++
    },
    sourceState(tab, store, router) {
      if (router === 'off') return 'off'
      try {
        return source(tab, store, router).state
      } catch (error) {
        return error instanceof SshError &&
          ['locked', 'missing', 'multiple_profiles'].includes(error.message)
          ? error.message
          : 'unavailable'
      }
    },
    // No filter administration permission is needed for an overview. Do not
    // alter or renew a rule-management session while consulting its profile.
    async network(tab, store, router, guard) {
      const { profile, verify, current } = selectProfile(tab, store, router, guard)
      let interfaces = [],
        warning
      try {
        interfaces = await overview(profile, verify)
        if (!interfaces.length) warning = 'interface'
      } catch (e) {
        if (!['denied', 'interface'].includes(e.message)) throw e
        warning = e.message
      }
      verify()
      // The session or the filter interface list can supply missing labels,
      // but never proves a link or an address on its own.
      if (warning || interfaces.some((i) => i.label === i.id)) {
        const labels = current?.interfaces ?? (await available(client(profile)).catch(() => []))
        verify()
        if (warning)
          interfaces = labels.map(({ id, label }) => ({
            id,
            label,
            mac: null,
            vlan: 'unknown',
            addresses: [],
          }))
        else
          for (const row of interfaces) {
            if (row.label === row.id) row.label = labels.find((i) => i.id === row.id)?.label ?? row.id
          }
      }
      check(interfaces.length, warning ?? 'interface')
      for (const iface of interfaces)
        if ([profile.key, profile.secret].some((value) => iface.label.includes(value)))
          iface.label = iface.id
      return { interfaces, verify, warning }
    },
    topologyApi(tab, store, router, guard) {
      const { profile, verify, sessionId } = selectProfile(tab, store, router, guard)
      const send = client(profile, '', 'topology')
      return {
        profile: stamp([profile, sessionId]),
        hostname: new URL(profile.origin).hostname,
        sensitive(value) {
          return value.includes(profile.key) || value.includes(profile.secret)
        },
        async overview() {
          verify()
          const interfaces = await overview(profile, verify)
          verify()
          return interfaces
        },
        async request(path, data) {
          verify()
          try {
            return await send(path, data)
          } finally {
            verify()
          }
        },
      }
    },
    // API access stays local. A rotated secret, tab change or disconnected
    // session invalidates both the observation and the reviewed plan.
    rulesApi(tab, store, router, guard) {
      const { profile, verify, sessionId } = selectProfile(tab, store, router, guard)
      const request = client(profile, 'firewall', true)
      const dhcp = client(profile, '', true)
      const call = async (path, body) => {
        verify()
        try {
          return await request(path, body)
        } catch (error) {
          const alt = path.replace(
            /^(\w+\/)(\w+)/,
            (_, base, verb) => base + verb.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()),
          )
          if (error.message !== 'unsupported' || alt === path) throw error
          verify()
          return request(alt, body)
        }
      }
      return {
        origin: profile.origin,
        profile: stamp([profile, sessionId]),
        verify,
        call,
        async dhcp(path) {
          check(
            /^(?:kea\/dhcpv[46]\/search(?:Subnet|Reservation)|dnsmasq\/settings\/search(?:Host|Range))$/.test(
              path,
            ),
            'unsupported',
          )
          verify()
          const query = '?current=1&rowCount=-1'
          try {
            return await dhcp(path + query)
          } catch (error) {
            if (error.message !== 'unsupported') throw error
            verify()
            return dhcp(path.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()) + query)
          }
        },
        sensitive: (v) => v.includes(profile.key) || v.includes(profile.secret),
      }
    },
    operation(tab, id, action) {
      check(session && session.tab === tab && session.id === id, 'expired')
      const change = action === 'applyChange' ? session.change : undefined
      return {
        node: session.origin,
        ruleId: change?.uuid,
        changes: change ? [{ field: 'rule', before: !change.enabled, after: change.enabled }] : [],
        action:
          action === 'create' ? 'rule-create' : session.change?.enabled ? 'rule-enable' : 'rule-disable',
        stages:
          action === 'create'
            ? ['checks', 'execute', 'verify']
            : ['checks', 'execute', 'verify', 'reload'],
      }
    },
    async guest(tab, store, id, cfg, key, verify) {
      const profile = credentials(store.firewall(tab, id))
      const request = client(profile, '')
      const call = async (path, data) => {
        if (data) await verify()
        // A locked vault or rotated profile cancels further requests.
        check(store.firewall(tab, id).origin === profile.origin, 'changed')
        return request(path, data)
      }
      await verifyAppliance(call, cfg)
      return key ? authorizeKey(call, key) : configureAgent(call)
    },
    // This object stays inside the connector. Never return credentials or raw
    // interface configuration to the browser or store them in a deployment.
    async deployment(tab, store, id) {
      const profile = credentials(store.firewall(tab, id))
      const call = client(profile)
      const interfaces = await available(call)
      let rows = []
      try {
        rows = await overview(profile, () => store.firewall(tab, id))
      } catch {
        /* Filtering-only tokens can still use explicit ingress interfaces. */
      }
      for (const iface of interfaces) {
        const matches = rows.filter((v) => v.id === iface.id && !v.disabled)
        const info = matches.length === 1 ? matches[0] : undefined
        if (info?.mac) {
          iface.mac = info.mac
          iface.vlan = info.vlan
        }
        iface.addresses = info?.addresses.filter((s) => s.includes('/') && isIPv4(s.split('/')[0])) ?? []
      }
      return { origin: profile.origin, interfaces, call }
    },
    async handle(action, tab, body, store) {
      if (action === 'profiles') {
        const vault = store.readiness(tab)
        const saved = store.firewalls(tab)
        if (session?.tab === tab && session.saved && !saved.some((s) => s.id === session.saved)) close()
        return {
          ...vault,
          count: store.firewallCount(),
          saved,
          connection: connection(tab),
          disconnected: store.lastFirewall(tab) === '',
        }
      }
      if (action === 'save') {
        const profile = credentials(body)
        const id = store.rememberFirewall(tab, profile, body.replace)
        if (body.replace && session?.saved === body.replace) close()
        return { id, origin: profile.origin }
      }
      if (action === 'forget') {
        store.forgetFirewall(tab, body.id)
        if (session?.saved === body.id) close()
        return {}
      }
      if (action === 'resume') {
        if (session) return connection(tab) ?? {}
        const id = store.lastFirewall(tab)
        if (!id) return {}
        body = { id }
      }
      if (action === 'connect' || action === 'resume') {
        const profile = credentials(body.id ? store.firewall(tab, body.id) : body)
        if (body.remember) store.check(tab)
        const attempt = ++generation
        const interfaces = await available(client(profile))
        // A late response cannot undo a lock, credential rotation, disconnect
        // or more recent selection. Revalidate before creating any handle.
        check(generation === attempt, 'changed')
        if (body.id)
          check(isDeepStrictEqual(credentials(store.firewall(tab, body.id)), profile), 'changed')
        const saved =
          body.id || (body.remember === true ? store.rememberFirewall(tab, profile) : undefined)
        if (saved) store.selectFirewall(tab, saved)
        session = {
          tab,
          id: randomUUID(),
          saved,
          profile: saved ? undefined : profile,
          interfaces,
          origin: profile.origin,
        }
        touch()
        return connection(tab)
      }
      check(session && session.tab === tab && session.id === body.id, 'expired')
      if (action === 'disconnect') {
        if (session.saved) store.selectFirewall(tab, '')
        close()
        return {}
      }
      touch()
      const active = session
      const profile = active.saved ? store.firewall(tab, active.saved) : active.profile
      check(profile.origin === active.origin, 'expired')
      const call = client(profile)
      if (action === 'rules') {
        const reply = await call('searchRule?current=1&rowCount=100&searchPhrase=PiVErt')
        check(Array.isArray(reply?.rows), 'search')
        return {
          rules: reply.rows
            .filter((r) => managed(r) && validId(r.uuid))
            .slice(0, 100)
            .map((r) => ({
              uuid: r.uuid,
              description: r.description,
              enabled: String(r.enabled) === '1',
            })),
          more: Number(reply.total) > reply.rows.length,
        }
      }
      if (action === 'reviewChange') {
        active.change = undefined
        check(validId(body.uuid))
        const { rule } = await call('getRule/' + body.uuid)
        check(managed(rule) && rule.description === body.description, 'ruleChanged')
        const fields = details(rule)
        check(Object.values(fields).every(Boolean), 'ruleChanged')
        const enabled = String(rule.enabled) !== '1'
        const token = randomUUID()
        active.change = {
          token,
          uuid: body.uuid,
          rule: structuredClone(rule),
          enabled,
          expires: Date.now() + 120000,
        }
        return { token, uuid: body.uuid, enabled, description: rule.description, fields }
      }
      if (action === 'applyChange') {
        const plan = active.change
        active.change = undefined
        check(
          plan &&
            plan.token === body.token &&
            body.confirm === true &&
            body.reload === true &&
            Date.now() < plan.expires,
          'plan',
        )
        const { uuid, rule, enabled } = plan
        const live = await call('getRule/' + uuid)
        check(isDeepStrictEqual(live?.rule, rule), 'ruleChanged')
        check(active === session && Date.now() < plan.expires, 'plan')
        if (active.saved) store.check(tab)
        try {
          step('execute')
          await call('toggleRule/' + uuid + '/' + Number(enabled), {})
          step('verify')
          const after = await call('getRule/' + uuid)
          check(
            after?.rule?.description === rule.description &&
              String(after.rule.enabled) === String(Number(enabled)) &&
              isDeepStrictEqual(details(after.rule), details(rule)),
            'apply',
          )
          step('reload')
          const response = await call('apply', {})
          check(/^(ok|done|success)$/i.test(String(response?.status).trim()), 'apply')
          return { uuid, enabled, description: rule.description }
        } catch {
          throw new SshError('apply')
        }
      }
      if (action === 'preview') {
        active.plan = undefined
        const rule = ruleFrom(body, active.interfaces)
        await checkUnique(call, rule)
        active.plan = { token: randomUUID(), rule, expires: Date.now() + 120000 }
        return active.plan
      }
      check(action === 'create')
      const plan = active.plan
      active.plan = undefined
      check(
        plan && plan.token === body.token && body.confirm === true && Date.now() < plan.expires,
        'plan',
      )
      const { rule } = plan
      await checkUnique(call, rule)
      const list = await available(call)
      check(
        list.some(
          (item) =>
            item.id === rule.interface &&
            item.label === active.interfaces.find((x) => x.id === item.id)?.label,
        ),
        'interface',
      )
      check(active === session && Date.now() < plan.expires, 'plan')
      if (active.saved) store.check(tab)
      step('execute')
      const response = await call('addRule', { rule })
      if (response?.result === 'failed') throw new SshError('rejected')
      const uuid = response?.uuid
      check(response?.result === 'saved' && validId(uuid), 'uncertain')
      try {
        step('verify')
        const checkBack = await call('getRule/' + uuid)
        check(
          checkBack?.rule?.description === rule.description && String(checkBack?.rule?.enabled) === '0',
          'uncertain',
        )
      } catch {
        throw new SshError('uncertain')
      }
      return { uuid, description: rule.description }
    },
  }
}
