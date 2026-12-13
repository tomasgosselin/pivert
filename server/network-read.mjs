// Read-only Proxmox paths. Per-source failures do not erase other evidence.
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { collect, execute } from './ssh-session.mjs'
import { bridgeName, getPve } from './guests.mjs'
import { readError } from './inspection.mjs'
import { SshError, requireValue as check } from './ssh-keys.mjs'
import { address, mac, networkCards, unique, vlan } from './network-links.mjs'

async function attempt(errors, key, guard, read) {
  guard()
  try {
    return await read()
  } catch (e) {
    if (!(e instanceof SshError)) throw e
    errors[key] = readError(e)
    return null
  } finally {
    guard()
  }
}

function withPrefix(ip, bits) {
  if (!isIP(ip)) return null
  return address(bits == null ? ip : ip + '/' + bits)
}

// PVE, QGA and iproute2 use different names for the same fields. Match
// identities before parsing addresses. Never forward a raw row or error.
export function assignAddresses(cards, rows, vm) {
  const identities = rows.map((row) => {
    const raw = [
      row?.['hardware-address'],
      row?.['mac-address'],
      row?.['hw-address'],
      row?.hwaddr,
      row?.address,
      row?.macaddr,
      row?.mac,
    ].filter((v) => v != null && v !== '')
    const macs = unique(raw.map(mac))
    return { row, macs, invalid: raw.some((v) => !mac(v)) || macs.length > 1 }
  })
  for (const card of cards) {
    const key = vm ? 'mac' : 'device'
    const id = card[key]
    const matches = identities.filter(({ row, macs }) =>
      vm ? macs.includes(id) : (row?.name ?? row?.ifname) === id,
    )
    const result = matches[0]
    if (
      !id ||
      matches.length !== 1 ||
      cards.filter((c) => c[key] === id).length !== 1 ||
      result.invalid ||
      (card.mac && result.macs.length && !result.macs.includes(card.mac)) ||
      (!vm && result.row.name && result.row.ifname && result.row.name !== result.row.ifname)
    ) {
      card.active = null
      card.addressIssue = 'unverified'
      continue
    }
    const { row, macs } = result
    card.observedMac = macs[0] ?? null
    const values = new Set()
    let partial = false
    function add(value, prefix, family) {
      const cidr = address(value, family)
      if (!cidr) {
        partial = true
        return
      }
      const [ip, mask] = cidr.split('/')
      if (
        prefix != null &&
        (!['number', 'string'].includes(typeof prefix) ||
          !/^\d{1,3}$/.test(String(prefix)) ||
          !withPrefix(ip, prefix) ||
          (mask !== undefined && Number(mask) !== Number(prefix)))
      ) {
        partial = true
        return
      }
      const normalized = isIP(ip) === 6 ? new URL('http://[' + ip + ']/').hostname.slice(1, -1) : ip
      const bits = prefix ?? mask
      if (bits == null) values.add(normalized)
      else values.add(normalized + '/' + Number(bits))
    }
    let supplied = false
    for (const key of vm ? ['ip-addresses'] : ['ip-addresses', 'addr_info']) {
      if (!(key in row)) continue
      const list = row[key]
      if (!Array.isArray(list)) {
        partial = true
        continue
      }
      supplied = true
      for (const item of list) {
        const type = item?.['ip-address-type'] ?? item?.family
        const family = ['inet', 'ipv4'].includes(type)
          ? 4
          : ['inet6', 'ipv6'].includes(type)
            ? 6
            : undefined
        if (type != null && !family) {
          partial = true
          continue
        }
        if (key === 'addr_info') add(item?.local, item?.prefixlen, family)
        else add(item?.['ip-address'], item?.prefix, family)
      }
    }
    if (!vm)
      for (const [field, family] of [
        ['inet', 4],
        ['inet6', 6],
      ]) {
        if (row[field] == null || row[field] === '') continue
        supplied = true
        for (const value of Array.isArray(row[field]) ? row[field] : [row[field]])
          add(value, null, family)
      }
    // A legacy field may repeat a structured address without its mask.
    for (const value of values) if (value.includes('/')) values.delete(value.split('/')[0])
    if (!supplied || [...values].some((v) => !v.includes('/'))) partial = true
    card.active = partial && !values.size ? null : [...values]
    if (partial) card.addressIssue = 'partial'
  }
}

// A numeric suffix in an interface name is not evidence of its VLAN.
function hostNetwork(list) {
  check(Array.isArray(list), 'unsupported')
  const bridges = [],
    vlans = []
  for (const item of list) {
    if (!['bridge', 'OVSBridge', 'vlan'].includes(item?.type)) continue
    let mask = item.netmask
    if (isIP(mask) === 4) {
      const bits = mask
        .split('.')
        .map((part) => Number(part).toString(2).padStart(8, '0'))
        .join('')
      mask = /^1*0*$/.test(bits) ? bits.replaceAll('0', '').length : null
    }
    const configured = unique([
      address(item.cidr, 4) ?? withPrefix(item.address, mask),
      address(item.cidr6, 6) ?? withPrefix(item.address6, item.netmask6),
    ])
    if (item.type === 'vlan') {
      const tag = vlan(item['vlan-id'])
      vlans.push({
        device: item.iface,
        parent: item['vlan-raw-device'],
        vlan: tag ?? 'unknown',
        configured,
      })
    } else {
      check(bridgeName(item.iface), 'unsupported')
      bridges.push({ bridge: item.iface, configured })
    }
  }
  return { bridges, vlans }
}

// Keep only a private fingerprint. Comparing the actual network fields also
// protects against an unchanged digest from a proxy or a partial response.
export function networkVersion(cfg) {
  const keys = Object.keys(cfg)
    .filter((k) => /^(?:net\d+|ipconfig\d+|agent)$/.test(k))
    .sort()
  return createHash('sha256')
    .update(JSON.stringify([cfg.digest, keys.map((k) => [k, cfg[k]])]))
    .digest('hex')
}

export async function guestConfig(client, node, g, guard, previous, detail) {
  const state = ['running', 'stopped', 'paused', 'suspended', 'prelaunch'].includes(g.status)
    ? g.status
    : 'unknown'
  const guest = { id: g.id, name: g.name, kind: g.kind, state, cards: null, errors: {} }
  const vm = g.kind === 'VM'
  const path = node + (vm ? '/qemu/' : '/lxc/') + g.id
  const config = () =>
    attempt(guest.errors, 'config', guard, async () => {
      const cfg = await getPve(client, path + '/config', ' --current 1')
      check(
        typeof cfg?.digest === 'string' &&
          cfg.digest.length > 0 &&
          !Array.isArray(cfg) &&
          !Number(cfg.template),
        'changed',
      )
      const name = vm ? cfg.name : cfg.hostname
      check(!name || name === g.name, 'changed')
      return cfg
    })
  const cfg = await config()
  if (!cfg) return guest
  guest.version = networkVersion(cfg)
  if (
    previous?.version === guest.version &&
    previous.state === state &&
    (!detail || previous.checkedAt || vm || state !== 'running')
  )
    return previous
  guest.cards = networkCards(cfg, g.kind)
  if (Object.keys(cfg).filter((k) => /^net\d+$/.test(k)).length !== guest.cards.length)
    guest.errors.config = 'unsupported'
  if (guest.cards.length > 64) {
    guest.errors.config = 'limit'
    guest.cards = guest.cards.slice(0, 64)
  }
  if (g.status !== 'running' || !guest.cards.length) return guest
  if (vm && !/(?:^|,)(?:enabled=)?1(?:,|$)/.test(String(cfg.agent))) {
    guest.errors.active = 'agent_disabled'
    return guest
  }
  await attempt(guest.errors, 'active', guard, async () => {
    const data = await getPve(client, path + (vm ? '/agent/network-get-interfaces' : '/interfaces'))
    const rows = data?.result ?? data
    check(Array.isArray(rows), 'unsupported')
    assignAddresses(guest.cards, rows, vm)
    const issue = guest.cards.find((c) => c.addressIssue)?.addressIssue
    if (issue) guest.errors.active = issue
  })
  if (detail && !vm) await deepenGuest(client, guest, guard)
  const after = await config()
  if (!after || networkVersion(after) !== guest.version) {
    // Drop the entire tentative result, including config, membership and routes.
    guest.cards = null
    delete guest.version
    delete guest.checkedAt
    guest.errors = {
      config: guest.errors.config && !after ? guest.errors.config : 'changed',
      consistency: 'unverified',
    }
  }
  return guest
}

export async function readNetwork(
  client,
  reading,
  policy,
  guard,
  loadRouter,
  target,
  previous,
  full = false,
) {
  const focus = full ? undefined : !previous || previous.focus === target ? target : undefined
  const inventoryAt = previous?.inventoryAt ?? Date.now()
  const current = await collect(client, reading.profile)
  guard()
  check(current.name === reading.node, 'changed')
  const node = '/nodes/' + reading.node
  const { only } = policy
  const errors = {}
  const gateway = reading.profile.opnsenseVmid
  // A single guest question needs only that guest and candidate router VMs.
  // Widen to the node on demand, retaining references within the question.
  const candidates = current.guests.filter((g) => {
    if (only !== undefined) return g.id === only
    return (
      focus === undefined ||
      g.id === focus ||
      (policy.router !== 'off' && g.kind === 'VM' && (gateway == null || g.id === gateway))
    )
  })
  if (target !== undefined) candidates.sort((a, b) => Number(b.id === target) - Number(a.id === target))
  const known = new Map(previous?.guests.map((g) => [g.id, g]))
  const guests = []
  const unread = []
  const targets = []
  for (const g of candidates) {
    const identity = reading.guests.get(g.id)
    if (identity?.kind !== g.kind || identity.name !== g.name) unread.push(g.id)
    else targets.push(g)
  }
  if (target !== undefined)
    check(
      targets.some((g) => g.id === target),
      'changed',
    )
  if (only !== undefined) check(targets.length === 1 && targets[0].kind === 'CT', 'changed')
  const omitted = Math.max(0, targets.length - 512)
  // Resolve the host VLANs even for a single guest. Reuse this same
  // evidence when the question expands to the rest of the node.
  let host
  if (previous) {
    host = { bridges: previous.bridges, vlans: previous.hostVlans }
    if (previous.errors.bridges) errors.bridges = previous.errors.bridges
  } else if (only === undefined) {
    host = await attempt(errors, 'bridges', guard, async () =>
      hostNetwork(await getPve(client, node + '/network')),
    )
  }
  // Keep the number of simultaneous exec channels small, including on nodes
  // where access to one or more VM configurations is denied.
  for (let i = 0; i < Math.min(512, targets.length); i += 4) {
    guard()
    guests.push(
      ...(await Promise.all(
        targets.slice(i, i + 4).map((g) => {
          const cached = known.get(g.id)
          // Untouched guests retain their original inventory timestamp.
          // Revalidate the target and any potential router before enrichment.
          const router =
            policy.router !== 'off' && g.kind === 'VM' && (gateway == null || gateway === g.id)
          if (
            previous &&
            previous.focus === undefined &&
            !router &&
            g.id !== target &&
            cached?.state === g.status
          )
            return cached
          return guestConfig(client, node, g, guard, cached, g.id === target)
        }),
      )),
    )
  }
  const changedGuests = guests
    .filter((g) => {
      const old = known.get(g.id)
      return g.errors.consistency || (old && (old.version !== g.version || old.state !== g.state))
    })
    .map((g) => g.id)
  for (const id of known.keys()) if (!guests.some((g) => g.id === id)) changedGuests.push(id)
  let interfaces = []
  const routerChanged = changedGuests.some((id) => known.get(id)?.kind === 'VM')
  if (previous && !routerChanged) {
    interfaces = previous.interfaces
    if (previous.errors.opnsense) errors.opnsense = previous.errors.opnsense
  } else if (only === undefined && policy.router !== 'off') {
    guard()
    try {
      const result = await loadRouter()
      interfaces = result.interfaces
      if (result.warning) errors.opnsense = result.warning
    } catch (e) {
      if (!(e instanceof SshError)) throw e
      errors.opnsense = [
        'missing',
        'multiple_profiles',
        'locked',
        'interface',
        'tls',
        'remote',
      ].includes(e.message)
        ? e.message
        : readError(e)
    }
    guard()
  } else errors.opnsense = only === undefined ? 'off' : 'ct_scope'
  return {
    at: Date.now(),
    inventoryAt,
    changedGuests,
    focus,
    guests,
    bridges: host?.bridges ?? null,
    hostVlans: host?.vlans ?? [],
    interfaces,
    gateway,
    errors,
    unread,
    omitted,
  }
}

// Targeted reads only. A network overview does not run commands in all CTs.
// Keep DHCP leases and actual default routes distinct from PVE configuration.
async function deepenGuest(client, guest, guard) {
  const read = async (args) => {
    const bytes = await execute(client, '/usr/sbin/pct exec ' + guest.id + ' -- ip -j ' + args, 'pct', {
      timeout: 8000,
      limit: 256 * 1024,
    })
    try {
      const list = JSON.parse(bytes.toString())
      check(Array.isArray(list), 'unsupported')
      return list
    } catch {
      throw new SshError('unsupported')
    }
  }
  const rows = await attempt(guest.errors, 'addresses', guard, () => read('addr show'))
  if (rows) {
    const observed = guest.cards.map((c) => ({ device: c.device, mac: c.mac ?? c.observedMac }))
    assignAddresses(observed, rows, false)
    for (const [i, c] of observed.entries()) {
      const card = guest.cards[i]
      if (c.addressIssue) guest.errors.addresses = c.addressIssue
      if (
        c.addressIssue === 'unverified' ||
        (card.addressIssue === 'unverified' && card.mac && c.observedMac !== card.mac)
      ) {
        card.active = null
        card.addressIssue = 'unverified'
        guest.errors.addresses = 'unverified'
        continue
      }
      // The more recent device read supersedes PVE. Never merge different
      // leases. Report any PVE addresses missing from the newer observation.
      if (card.active?.some((ip) => !c.active?.includes(ip))) {
        card.proxmoxActive = card.active
        guest.errors.addresses = 'disagreement'
        c.addressIssue = 'disagreement'
      }
      card.active = c.active
      card.observedMac = c.observedMac ?? card.observedMac
      card.addressIssue = c.addressIssue
    }
  }
  for (const family of [4, 6]) {
    const key = 'routes' + family
    const routes = await attempt(guest.errors, key, guard, () =>
      read('-' + family + ' route show default'),
    )
    for (const card of guest.cards) {
      const iface = card.device
      const verified =
        rows &&
        iface &&
        card.addressIssue !== 'unverified' &&
        guest.cards.filter((c) => c.device === iface).length === 1
      const values = []
      let uncertain = !verified || card.addressIssue === 'disagreement'
      let direct = false
      for (const r of routes ?? []) {
        if (typeof r?.dev !== 'string' || !r.dev || r.dst !== 'default') {
          uncertain = true
          continue
        }
        if (r.dev !== iface) continue
        if (r.gateway === undefined && !r.via && !r.nexthops && !r.type) direct = true
        else if (isIP(r.gateway) !== family || r.gateway.includes('%')) uncertain = true
        else if (verified) values.push(r.gateway)
      }
      const found = unique(values)
      const configured = card.gateways.filter((ip) => isIP(ip) === family)
      if (found.length && configured.length && !found.some((ip) => configured.includes(ip))) {
        uncertain = true
        guest.errors[key] = 'disagreement'
      }
      const status = !routes
        ? guest.errors[key] === 'unsupported'
          ? 'uncertain'
          : 'unavailable'
        : uncertain
          ? 'uncertain'
          : found.length
            ? 'observed'
            : direct
              ? 'on_link'
              : 'absent'
      if (status === 'uncertain') guest.errors[key] ??= 'unverified'
      card.routeStatus ??= {}
      card.routeStatus['ipv' + family] = status
      if (found.length) card.routes = [...(card.routes ?? []), ...found]
    }
  }
  for (const c of guest.cards) {
    if (Object.values(c.routeStatus).every((s) => ['absent', 'on_link'].includes(s))) c.routes = []
  }
  guest.checkedAt = Date.now()
}
