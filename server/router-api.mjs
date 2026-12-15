import { isIPv4 } from 'node:net'
import { isDeepStrictEqual as same } from 'node:util'
import { flag, uuid } from './firewall-read.mjs'
import { cidr } from './guests.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

const assignments = 'interfaces/assignment/'
const routes = 'routing/settings/'
const sides = ['wan', 'lan']
const all = '?current=1&rowCount=-1'

// MVC fields can be simple strings or keyed sets of selectable options.
// Keep the private device and gateway identifiers inside the connector.
function selected(value) {
  if (typeof value === 'string') return value
  const keys = Object.keys(value ?? {}).filter((k) => flag(value[k]?.selected))
  check(keys.length <= 1, 'router_api')
  return keys[0] ?? ''
}
// Only static, connector-owned paths may appear in a diagnostic. In particular
// never project the origin, a credential, a gateway UUID, or a response body.
const pendingPath = assignments + 'pending'
const overviewPath = 'interfaces/overview/interfaces_info'
const gatewayPath = routes + 'search_gateway'
const itemPath = (side) => assignments + 'get_item/' + side
async function readAt(path, fn) {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof SshError) e.endpoint = path
    throw e
  }
}

function normalizeSide(side, row) {
  check(row?.identifier === side && selected(row.if), 'router_interface')
  check(flag(row.enable) && !row.spoofmac, 'router_disabled')
  check(selected(row.type4) === 'staticv4' && cidr(row.ipaddr), 'router_static')
  return {
    ip: row.ipaddr,
    device: selected(row.if),
    gateway: selected(row.gateway),
    blockPrivate: flag(row.blockpriv),
  }
}

async function readSide(api, side) {
  return readAt(itemPath(side), async () => {
    const reply = await api.request(itemPath(side))
    return normalizeSide(side, reply?.interface)
  })
}

// OPNsense 26.7 originally exposed the device assignment here but kept
// IPv4 settings in the overview. Confirm the active address, configuration
// and assigned device independently. Never infer a static IP from a lease.
async function overviewSides(api) {
  const rows = await readAt(overviewPath, async () => {
    const reply = await api.request(overviewPath + all)
    const list = reply?.rows ?? reply
    check(
      Array.isArray(list) && list.length <= 512 && !(Number(reply?.total) > list.length),
      'router_overview',
    )
    return list
  })
  const result = {}
  for (const side of sides) {
    const device = await readAt(itemPath(side), async () => {
      const reply = await api.request(itemPath(side))
      const item = reply?.interface
      check(item?.identifier === side && selected(item.if), 'router_interface')
      // An absent pending check in front of a modern API is not the legacy schema.
      check(item.type4 == null && item.ipaddr == null && item.enable == null, 'router_endpoint')
      return selected(item.if)
    })
    result[side] = await readAt(overviewPath, () => {
      const matches = rows.filter((v) => v?.identifier === side)
      const row = matches[0]
      const cfg = row?.config
      check(
        matches.length === 1 && cfg?.identifier === side && device === row.device && device === cfg.if,
        'router_overview',
      )
      check(flag(row.enabled), 'router_disabled')
      check(isIPv4(cfg.ipaddr) && /^(?:[1-9]|[12]\d|3[0-2])$/.test(String(cfg.subnet)), 'router_static')
      const ipaddr = cfg.ipaddr + '/' + cfg.subnet
      check(row.addr4 === ipaddr, 'router_overview')
      return normalizeSide(side, { ...cfg, type4: 'staticv4', ipaddr })
    })
  }
  return result
}

async function readGateway(api) {
  return readAt(gatewayPath, async () => {
    const reply = await api.request(gatewayPath + all)
    const rows = reply?.rows
    check(
      Array.isArray(rows) && rows.length <= 128 && !(Number(reply.total) > rows.length),
      'router_routes',
    )
    const candidates = rows.filter(
      (r) => r?.interface === 'wan' && r.ipprotocol === 'inet' && !flag(r.disabled),
    )
    if (!candidates.length) return null
    const g = candidates[0]
    check(
      candidates.length === 1 &&
        uuid(g.uuid) &&
        !flag(g.virtual) &&
        isIPv4(g.gateway) &&
        (flag(g.upstream) || flag(g.defaultgw)) &&
        !flag(g.fargw),
      'router_gateway',
    )
    return { uuid: g.uuid, ip: g.gateway, name: g.name }
  })
}
async function clean(api) {
  await readAt(pendingPath, async () => {
    const reply = await api.request(pendingPath)
    check(reply?.status === 'ok', reply?.status === 'pending' ? 'router_pending' : 'router_response')
  })
}

async function version(api) {
  try {
    const reply = await api.request('core/firmware/info')
    const value = reply?.product?.product_version
    if (typeof value === 'string' && /^\d{2}\.\d{1,2}(?:\.\d{1,3})?(?:_\d{1,3})?$/.test(value))
      return value
  } catch (e) {
    // Firmware visibility is optional. Losing access to the profile isn't.
    if (
      !(e instanceof SshError) ||
      !['router_denied', 'router_endpoint', 'router_response', 'remote', 'tls'].includes(e.message)
    )
      throw e
  }
}

async function routing(api, view) {
  let legacy = false
  try {
    await clean(api)
  } catch (e) {
    if (e.message !== 'router_endpoint' || ![404, 405].includes(e.http)) throw e
    legacy = true
    if (view) {
      view.fallback = { endpoint: pendingPath, http: e.http }
      view.firmware = await version(api)
    }
  }
  const source = legacy ? 'overview' : 'assignment'
  if (view) view.source = source
  const { wan, lan } = legacy
    ? await overviewSides(api)
    : { wan: await readSide(api, 'wan'), lan: await readSide(api, 'lan') }
  check(wan.device !== lan.device, 'router_link')
  if (view) {
    view.wan = { ipv4: wan.ip, blockPrivate: wan.blockPrivate }
    view.lan = { ipv4: lan.ip }
    if (legacy) view.issues.push('router_readonly')
    if (wan.blockPrivate) view.issues.push('router_private')
  }
  const gateway = await readGateway(api)
  if (view) {
    view.gateway = gateway?.ip ?? null
    if (!gateway) view.issues.push('router_gateway_missing')
  }
  check(!lan.gateway && (!gateway || !wan.gateway || wan.gateway === gateway.name), 'router_gateway')
  if (!legacy) await clean(api)
  return { wan, lan, gateway, source, profile: api.profile }
}

// Inspection can report missing prerequisites. A mutation always needs
// complete evidence and repeats the checks against the current profile.
export async function inspectRouting(api) {
  const view = { at: Date.now(), issues: [], migration: 'blocked' }
  try {
    const config = await routing(api, view)
    if (config.gateway) view.migration = config.source === 'overview' ? 'proxmox_only' : 'review'
    return { view, config }
  } catch (e) {
    if (
      !(e instanceof SshError) ||
      (!e.message.startsWith('router_') && !['tls', 'remote'].includes(e.message))
    )
      throw e
    view.error = e.message
    if (e.endpoint) view.endpoint = e.endpoint
    if (e.http) view.http = e.http
    return { view }
  }
}

export async function readRouting(api) {
  const config = await routing(api)
  check(config.gateway, 'router_gateway_missing')
  return config
}

// Commit only our own pending interface change. Never apply or discard a
// pre-existing queue, or retry a POST with an unknown outcome.
async function updateSide(api, side, from, to) {
  await clean(api)
  check(same(await readSide(api, side), from), 'stale')
  const response = await api.request(assignments + 'set_item/' + side, { interface: { ipaddr: to.ip } })
  check(response?.result === 'saved', 'router_apply')
  const { rows, total } = await api.request(assignments + 'search_item' + all)
  check(Array.isArray(rows) && !(Number(total) > rows.length), 'router_pending')
  const pending = rows.filter((r) => r.pending_action)
  check(
    pending.length === 1 &&
      pending[0].identifier === side &&
      pending[0].pending_action === 'update' &&
      same(await readSide(api, side), to),
    'router_pending',
  )
  check((await api.request(assignments + 'reconfigure', {}))?.status === 'ok', 'router_apply')
  await clean(api)
  check(same(await readSide(api, side), to), 'router_apply')
}

async function updateGateway(api, from, to) {
  check(same(await readGateway(api), from), 'stale')
  const response = await api.request(routes + 'set_gateway/' + from.uuid, {
    gateway_item: { gateway: to.ip },
  })
  check(response?.result === 'saved', 'router_apply')
  check((await api.request(routes + 'reconfigure', {}))?.status === 'ok', 'router_apply')
  check(same(await readGateway(api), to), 'router_apply')
}

export function routerSteps(api, config, target) {
  // The legacy API has no pending queue check and cannot edit IPv4.
  // No POST, including a routing change, is ever issued in this mode.
  if (config.source !== 'assignment') {
    check(
      [...sides, 'gateway'].every((k) => config[k]?.ip === target[k]),
      'router_readonly',
    )
    return []
  }
  return [...sides, 'gateway'].flatMap((key) => {
    const from = config[key]
    const to = { ...from, ip: target[key] }
    if (same(from, to)) return []
    const update =
      key === 'gateway' ? (a, b) => updateGateway(api, a, b) : (a, b) => updateSide(api, key, a, b)
    return [
      {
        ref: key.toUpperCase(),
        layer: 'opnsense',
        changes: [{ field: 'OPNsense · ' + key.toUpperCase(), before: from.ip, after: to.ip }],
        async write(record, undo) {
          record.state = 'uncertain'
          try {
            await update(from, to)
          } catch (e) {
            // A lost response can follow a committed change. Only undo a
            // matching state after an independent re-read and an empty queue.
            if (e.message === 'stale') {
              record.state = 'failed'
              throw e
            }
            const live = await readRouting(api).catch(() => null)
            if (same(live?.[key], from)) record.state = 'failed'
            else if (same(live?.[key], to)) undo.push({ record, restore: () => update(to, from) })
            throw e
          }
          undo.push({ record, restore: () => update(to, from) })
        },
      },
    ]
  })
}
