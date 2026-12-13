import { step } from './activity.mjs'
import { randomUUID, X509Certificate } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { request } from './pve.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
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
  function close() {
    clearTimeout(timer)
    session = undefined
  }
  function touch() {
    clearTimeout(timer)
    timer = setTimeout(close, 600000)
    timer.unref()
  }
  function client({ origin, key, secret, ca }, base = 'firewall/filter') {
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
        if (/^HTTP (401|403)$/.test(e.message)) throw new SshError('denied')
        if (data) throw new SshError('uncertain')
        throw new SshError(/CERT|SELF_SIGNED|VERIFY_LEAF|ISSUER/.test(e.code ?? '') ? 'tls' : 'remote')
      }
    }
  }
  return {
    close,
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
        const info = await client(profile, 'interfaces/overview')('interfacesInfo?current=1&rowCount=-1')
        rows = Array.isArray(info?.rows) ? info.rows : Array.isArray(info) ? info : []
      } catch {
        /* Filtering-only tokens can still use explicit ingress interfaces. */
      }
      for (const iface of interfaces) {
        const info = rows.find((v) => v?.identifier === iface.id && v.enabled !== false)
        if (
          typeof info?.macaddr === 'string' &&
          /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(info.macaddr)
        ) {
          iface.mac = info.macaddr.toLowerCase()
          iface.vlan = info.vlan_tag == null ? null : Number(info.vlan_tag)
        }
        const addresses = [
          info?.addr4,
          ...(Array.isArray(info?.ipv4) ? info.ipv4.map((a) => a?.ipaddr) : []),
        ]
        iface.addresses = [
          ...new Set(addresses.filter((s) => typeof s === 'string' && /^[0-9.]+\/\d{1,2}$/.test(s))),
        ].slice(0, 32)
      }
      return { origin: profile.origin, interfaces, call }
    },
    async handle(action, tab, body, store) {
      if (action === 'profiles') {
        const { exists, expires } = store.status(tab)
        return { exists, expires, count: store.firewallCount(), saved: store.firewalls(tab) }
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
      if (action === 'connect') {
        close()
        const profile = credentials(body.id ? store.firewall(tab, body.id) : body)
        if (body.remember) store.check(tab)
        const interfaces = await available(client(profile))
        const saved =
          body.id || (body.remember === true ? store.rememberFirewall(tab, profile) : undefined)
        session = {
          tab,
          id: randomUUID(),
          saved,
          profile: saved ? undefined : profile,
          interfaces,
          origin: profile.origin,
        }
        touch()
        return { id: session.id, origin: profile.origin, interfaces, saved: !!saved }
      }
      check(session && session.tab === tab && session.id === body.id, 'expired')
      if (action === 'disconnect') {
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
