import { isIPv4 } from 'node:net'
import { execute } from './ssh-session.mjs'
import { bridgeName, getPve, numberIn } from './guests.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { details, ruleFrom } from './opnsense.mjs'

const number = (ip) => ip.split('.').reduce((n, octet) => 256 * n + Number(octet), 0)
const address = (n) => [24, 16, 8, 0].map((bits) => (n >>> bits) & 255).join('.')
const contains = (outer, inner) => outer.first <= inner.first && outer.last >= inner.last
const overlaps = (a, b) => a.first <= b.last && b.first <= a.last

export function block(value, networkOnly = false) {
  check(typeof value === 'string' && value.length <= 18, 'source')
  const [ip, bits = '32', ...extra] = value.split('/')
  check(!extra.length && isIPv4(ip) && /^(?:[1-9]|[12]\d|3[0-2])$/.test(bits), 'source')
  const size = 2 ** (32 - Number(bits))
  const first = Math.floor(number(ip) / size) * size
  const last = first + size - 1
  check(!networkOnly || number(ip) === first, 'source')
  check(
    first >= 2 ** 24 && last < 224 * 2 ** 24 && !(first <= 128 * 2 ** 24 - 1 && last >= 127 * 2 ** 24),
    'source',
  )
  return {
    ip,
    first,
    last,
    bits: Number(bits),
    network: bits === '32' ? ip : address(first) + '/' + bits,
  }
}
export function targetAddress(value) {
  check(typeof value === 'string' && value.includes('/'), 'destination')
  const net = block(value)
  check(net.bits <= 30 && number(net.ip) > net.first && number(net.ip) < net.last, 'destination')
  return net
}
export function networks(interfaces) {
  return interfaces.map(({ id, label, addresses }) => {
    const ranges = new Set()
    for (const entry of addresses)
      try {
        const net = block(entry)
        if (net.bits < 32) ranges.add(net.network)
      } catch {
        /* Skip link metadata that is not an IPv4 subnet. */
      }
    return { id, label, networks: [...ranges] }
  })
}

// A bridge is a Proxmox concept. Match the gateway VM's NIC to the
// appliance by MAC, never by assuming LAN=net0 or by guessing a bridge.
export async function discoverZones(client, reading, live, gateway, interfaces) {
  const vm = reading.guests.get(gateway)
  if (
    vm?.kind !== 'VM' ||
    !live.guests.some((g) => g.id === gateway && g.name === vm.name && g.kind === 'VM')
  )
    return []
  let cfg
  try {
    cfg = await getPve(client, '/nodes/' + reading.node + '/qemu/' + vm.id + '/config')
  } catch {
    return []
  }
  const cards = Object.entries(cfg ?? {})
    .filter(([k, v]) => /^net\d+$/.test(k) && typeof v === 'string')
    .map(([, s]) => {
      const fields = Object.fromEntries(s.split(',').map((p) => p.split('=')))
      const mac = Object.values(fields).find((value) => /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(value))
      return { ...fields, mac: mac?.toLowerCase() }
    })
  const zones = []
  for (const { mac, vlan, id, label } of interfaces) {
    if (!mac || id === 'wan') continue
    const matched = cards.filter((c) => c.mac === mac)
    if (matched.length !== 1) continue
    const card = matched[0]
    if (!bridgeName(card.bridge) || card.link_down === '1') continue
    if (card.tag && vlan !== null) continue
    const tag = card.tag ? Number(card.tag) : vlan
    if (tag !== null && !numberIn(tag, 1, 4094)) continue
    if (card.trunks && !card.trunks.split(';').includes(String(tag))) continue
    zones.push({ bridge: card.bridge, tag, name: label, id })
  }
  return zones.filter((z) => zones.filter((p) => p.bridge === z.bridge && p.tag === z.tag).length === 1)
}

// QGA and iproute2 provide live interface addresses. Ignore loopback and
// container runtimes' internal networks when offering a machine as a source.
export async function guestAddresses(client, guest) {
  check(guest, 'changed')
  const vm = guest.kind === 'VM'
  const cmd = vm
    ? '/usr/sbin/qm guest cmd ' + guest.id + ' network-get-interfaces'
    : '/usr/sbin/pct exec ' + guest.id + ' -- ip -j -4 addr show scope global'
  const raw = await execute(client, cmd, 'sourceGuest')
  const result = []
  try {
    const reply = JSON.parse(raw.toString())
    for (const item of reply.result ?? reply) {
      const nic = vm ? item.name : item.ifname
      if (!nic || /^(lo$|docker|br-|veth|virbr|podman|cni)/.test(nic)) continue
      for (const row of (vm ? item['ip-addresses'] : item.addr_info) ?? []) {
        const ip = vm ? row['ip-address'] : row.local
        if (!isIPv4(ip) || /^(0\.|127\.|169\.254\.)/.test(ip)) continue
        result.push({ ip, nic: String(nic).slice(0, 40) })
      }
    }
  } catch {
    throw new SshError('sourceGuest')
  }
  check(result.length > 0 && result.length <= 64, 'sourceGuest')
  return result
}
export async function validateGuests(client, reading, live, rows) {
  for (const row of rows) {
    if (row.guest === undefined) continue
    const guest = reading.guests.get(row.guest)
    check(
      guest &&
        live.guests.some((g) => g.id === guest.id && g.name === guest.name && g.kind === guest.kind),
      'changed',
    )
    const valid = await guestAddresses(client, guest)
    check(
      valid.some((item) => item.ip === row.source),
      'sourceChanged',
    )
  }
}

export function resolveAccess(rows, destination, interfaces) {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 32, 'audience')
  const target = destination === 'dhcp' ? null : targetAddress(destination)
  const ranges = []
  const mapped = rows.map((row) => {
    check(row && typeof row === 'object', 'audience')
    const { source, iface = 'auto', guest } = row
    if (source === 'zone') {
      check(guest === undefined && iface === 'auto', 'source')
      return { source: target?.network ?? 'zone', iface: null, local: true }
    }
    const range = block(source, true)
    check(!ranges.some((r) => overlaps(r, range)), 'overlap')
    ranges.push(range)
    check(!target || target.ip !== range.ip || range.bits !== 32, 'source')
    const local = target && contains(target, range)
    if (target && !local) check(!overlaps(target, range), 'overlap')
    if (local) return { source: range.network, iface: null, local: true, guest }
    if (iface === 'direct') {
      check(!target, 'routed')
      return { source: range.network, iface: null, local: true, guest }
    }
    check(interfaces.length, 'router')
    let entry = interfaces.find((v) => v.id === iface)
    if (iface === 'auto') {
      const candidates = interfaces
        .flatMap((v) => v.networks.map((n) => ({ v, net: block(n, true) })))
        .filter((x) => contains(x.net, range))
        .sort((a, b) => b.net.bits - a.net.bits)
      check(candidates.length > 0 && candidates[0].net.bits !== candidates[1]?.net.bits, 'ingress')
      entry = candidates[0].v
    }
    check(entry, 'ingress')
    return { source: range.network, iface: entry.id, label: entry.label, local: false, guest }
  })
  check(rows.filter((r) => r.source === 'zone').length <= 1, 'overlap')
  // An explicit grant to the entire local subnet subsumes individual hosts in it.
  return mapped.filter(
    (r, i) => !target || !r.local || rows[i].source === 'zone' || !rows.some((x) => x.source === 'zone'),
  )
}

const uuidValid = (v) => typeof v === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v)
function same(rule, spec, enabled) {
  if (!rule || rule.description !== spec.description || String(rule.enabled) !== String(Number(enabled)))
    return false
  const fields = details(rule)
  const matches = Object.entries(fields).every(([k, v]) => v.toLowerCase() === spec[k].toLowerCase())
  const selected = (field, expected) =>
    typeof field === 'object' && field !== null
      ? Object.keys(field)
          .filter((k) => Number(field[k]?.selected) === 1)
          .join(',') === expected
      : String(field) === expected
  return (
    matches &&
    selected(rule.ipprotocol, 'inet') &&
    String(rule.quick) === '1' &&
    !['source_not', 'destination_not', 'interface_not'].some((k) => String(rule[k]) === '1')
  )
}
export function firewallSpecs(job, routes, ip, interfaces) {
  return routes
    .filter((r) => r.iface)
    .map((row, i) =>
      ruleFrom(
        {
          iface: row.iface,
          action: 'pass',
          protocol: 'TCP',
          port: job.plan.app.port,
          source: row.source,
          destination: ip,
          description:
            'CT ' +
            job.plan.id +
            ' ' +
            job.plan.name.slice(0, 32) +
            ' TCP ' +
            job.plan.app.port +
            ' ' +
            job.key.slice(0, 10) +
            '-' +
            (i + 1),
        },
        interfaces,
      ),
    )
}
async function search(call, description) {
  const result = await call(
    'searchRule?current=1&rowCount=100&searchPhrase=' + encodeURIComponent(description),
  )
  check(
    Array.isArray(result?.rows) && Number(result.total ?? result.rows.length) <= result.rows.length,
    'search',
  )
  return result.rows.filter((row) => row.description === description)
}

async function verify(call, item, enabled) {
  const { rule } = await call('getRule/' + item.uuid)
  check(same(rule, item.spec, enabled), 'ruleChanged')
}
const reload = async (call) => {
  const result = await call('apply', {})
  check(/^(ok|done|success)$/i.test(String(result?.status).trim()), 'apply')
}

// Stage *all* rules disabled and read them back. A single filter reload is
// the commit point. Never adopt an existing rule by name or flush the ruleset.
export async function installRules(call, job, specs, authorize) {
  check(job.owned.length === 0, 'cleanup')
  for (const spec of specs) {
    check(!(await search(call, spec.description)).length, 'conflict')
  }
  for (const spec of specs) {
    authorize()
    const item = { spec }
    job.owned.push(item)
    const result = await call('addRule', { rule: spec })
    if (result?.result === 'failed') {
      job.owned.pop()
      throw new SshError('rejected')
    }
    check(result?.result === 'saved' && uuidValid(result.uuid), 'uncertain')
    item.uuid = result.uuid
    await verify(call, item, false)
  }
  for (const item of job.owned) {
    await verify(call, item, false)
    authorize()
    await call('toggleRule/' + item.uuid + '/1', {})
    await verify(call, item, true)
  }
  authorize()
  await reload(call)
  for (const item of job.owned) await verify(call, item, true)
}

// A lost HTTP response may mean the write happened. Reconcile only the
// nonce-bearing rule of this transaction. Never delete an edited rule.
export async function cleanupRules(call, job) {
  let uncertain = false
  let dirty = job.pendingReload
  for (const item of [...job.owned].reverse()) {
    try {
      if (!item.uuid) {
        const rows = await search(call, item.spec.description)
        check(rows.length === 1 && uuidValid(rows[0].uuid), 'uncertain')
        item.uuid = rows[0].uuid
      }
      const { rule } = await call('getRule/' + item.uuid)
      check(same(rule, item.spec, true) || same(rule, item.spec, false), 'ruleChanged')
      dirty = true
      const deletion = await call('delRule/' + item.uuid, {})
      check(deletion?.result !== 'failed', 'uncertain')
      check(!(await search(call, item.spec.description)).some((r) => r.uuid === item.uuid), 'uncertain')
      job.owned.splice(job.owned.indexOf(item), 1)
    } catch {
      uncertain = true
    }
  }
  if (dirty) {
    job.pendingReload = true
    try {
      await reload(call)
      job.pendingReload = false
    } catch {
      uncertain = true
    }
  }
  return !uncertain
}
