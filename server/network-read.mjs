// Read-only Proxmox paths. Per-source failures do not erase other evidence.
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

export function assignAddresses(cards, rows, vm) {
  // QGA returns MACs, LXC returns device names. Duplicate identities and a
  // disagreement between a name and a reported MAC are not associations.
  const key = (card) => (vm ? card.mac : card.device)
  const device = (row) =>
    vm ? String(row?.['hardware-address'] ?? '').toLowerCase() : (row?.name ?? row?.ifname)
  for (const card of cards) {
    const id = key(card)
    const matches = rows.filter((r) => device(r) === id)
    if (!id || matches.length !== 1 || cards.filter((c) => key(c) === id).length !== 1) continue
    const row = matches[0]
    const observedMac = vm ? mac(row['hardware-address']) : mac(row.hwaddr ?? row.address)
    if (!vm && observedMac && card.mac && String(observedMac).toLowerCase() !== card.mac) continue
    card.observedMac = observedMac
    const items = vm ? row['ip-addresses'] : row.addr_info
    if (vm && !Array.isArray(items)) continue
    const values = vm ? [] : [row.inet, row.inet6].map((s) => address(s))
    if (Array.isArray(items)) {
      for (const item of items) {
        const ip = vm ? item?.['ip-address'] : item?.local
        values.push(withPrefix(ip, vm ? item?.prefix : item?.prefixlen))
      }
    }
    card.active = unique(values).slice(0, 32)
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

async function guestConfig(client, node, g, guard) {
  const state = ['running', 'stopped', 'paused', 'suspended', 'prelaunch'].includes(g.status)
    ? g.status
    : 'unknown'
  const guest = { id: g.id, name: g.name, kind: g.kind, state, cards: null, errors: {} }
  const vm = g.kind === 'VM'
  const path = node + (vm ? '/qemu/' : '/lxc/') + g.id
  const cfg = await attempt(guest.errors, 'config', guard, async () => {
    const config = await getPve(client, path + '/config', ' --current 1')
    check(
      typeof config?.digest === 'string' && !Array.isArray(config) && !Number(config.template),
      'changed',
    )
    const name = vm ? config.name : config.hostname
    check(!name || name === g.name, 'changed')
    return config
  })
  if (!cfg) return guest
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
    check(!guest.cards.some((c) => c.active === null), 'unverified')
  })
  return guest
}

export async function readNetwork(client, reading, policy, guard, loadRouter, focus, previous) {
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
  if (focus !== undefined) candidates.sort((a, b) => Number(b.id === focus) - Number(a.id === focus))
  const guests = []
  const unread = []
  const targets = []
  for (const g of candidates) {
    const identity = reading.guests.get(g.id)
    if (identity?.kind !== g.kind || identity.name !== g.name) unread.push(g.id)
    else targets.push(g)
  }
  if (focus !== undefined)
    check(
      targets.some((g) => g.id === focus),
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
        targets
          .slice(i, i + 4)
          .map(
            (g) =>
              previous?.guests.find(
                (p) => p.id === g.id && p.kind === g.kind && p.name === g.name && p.state === g.status,
              ) ?? guestConfig(client, node, g, guard),
          ),
      )),
    )
  }
  let interfaces = []
  if (previous) {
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
    at: previous?.at ?? Date.now(),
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
export async function deepenGuest(client, reading, guest, guard) {
  if (guest.kind !== 'CT' || guest.state !== 'running' || !guest.cards?.length || guest.checkedAt) return
  const current = await collect(client, reading.profile)
  guard()
  check(
    current.name === reading.node &&
      current.guests.some(
        (g) => g.kind === 'CT' && g.id === guest.id && g.name === guest.name && g.status === 'running',
      ),
    'changed',
  )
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
  await attempt(guest.errors, 'addresses', guard, async () => {
    const rows = await read('addr show')
    const observed = guest.cards.map((c) => ({ ...c, active: null }))
    assignAddresses(observed, rows, false)
    for (const [i, c] of observed.entries()) {
      if (c.active !== null) {
        guest.cards[i].active = c.active
        guest.cards[i].observedMac = c.observedMac ?? guest.cards[i].observedMac
      } else if (rows.some((r) => r?.ifname === c.device)) guest.cards[i].unverified = true
    }
    if (observed.every((c) => c.active !== null)) delete guest.errors.active
    else guest.errors.addresses = 'unverified'
  })
  for (const family of [4, 6]) {
    const key = 'routes' + family
    const routes = await attempt(guest.errors, key, guard, () =>
      read('-' + family + ' route show default'),
    )
    if (!routes) continue
    for (const card of guest.cards) {
      if (
        card.unverified ||
        !card.device ||
        guest.cards.filter((c) => c.device === card.device).length !== 1
      )
        continue
      card.routes ??= []
      for (const r of routes) {
        if (
          r?.dev !== card.device ||
          r.dst !== 'default' ||
          isIP(r.gateway) !== family ||
          r.gateway.includes('%')
        )
          continue
        if (!card.routes.includes(r.gateway)) card.routes.push(r.gateway)
      }
    }
  }
  if (guest.errors.routes4 || guest.errors.routes6)
    for (const card of guest.cards) if (!card.routes?.length) card.routes = null
  guest.checkedAt = Date.now()
}
