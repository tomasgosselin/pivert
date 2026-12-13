// One graph for the local panels and Astra. References and bridge aliases
// belong to a single question. Never infer a router from an address or name.
import { identifier } from './inspection.mjs'
import { matchInterface, subnet, unique } from './network-links.mjs'
import { requireValue as check } from './ssh-keys.mjs'

export const networkTools = [
  'list_networks',
  'inspect_network',
  'list_network_members',
  'get_guest_network',
]
export const validRouter = (r) =>
  r === undefined || r === 'off' || (typeof r === 'string' && /^[a-f0-9]{32}$/.test(r))

function safeLabel(label) {
  if (typeof label !== 'string' || label.length > 100) return null
  const plain = label.normalize('NFD').replace(/\p{M}/gu, '').replaceAll(' ', '-')
  return identifier(plain, 100) ? label : null
}
function links(snapshot) {
  const { guests, gateway, interfaces, errors, unread, omitted } = snapshot
  const machines = guests.filter((g) => g.kind === 'VM')
  const candidates = machines.filter(
    (g) =>
      g.cards &&
      (gateway == null || gateway === g.id) &&
      interfaces.some((i) => g.cards.some((c) => c.mac && (c.mac === i.mac || c.mac === i.hardware))),
  )
  const incomplete =
    gateway == null && (unread.length || omitted || machines.some((g) => g.errors.config))
  const router = !incomplete && candidates.length === 1 ? candidates[0] : null
  if (interfaces.length && !router && !errors.opnsense)
    errors.opnsense = candidates.length > 1 || incomplete ? 'ambiguous_vm' : 'unverified_vm'
  const connections = interfaces.map((iface) => {
    const link = router ? matchInterface(router.cards, iface) : { issue: errors.opnsense }
    if (interfaces.some((i) => i !== iface && i.id === iface.id)) link.issue = 'duplicate_interface'
    return { ...link, iface }
  })
  for (const link of connections) {
    if (
      link.bridge &&
      connections.some((p) => p !== link && p.bridge === link.bridge && p.vlan === link.vlan)
    )
      link.issue = 'ambiguous_segment'
  }
  return { router, connections }
}

export function networkGraph(snapshot, policy) {
  const { bridges, guests, unread, omitted } = snapshot
  const errors = { ...snapshot.errors }
  const { addresses, names } = policy
  const { router, connections } = links({ ...snapshot, errors })
  const zones = []
  const segments = new Map()
  const byBridge = new Map()
  const incomplete = !!(
    snapshot.focus !== undefined ||
    omitted ||
    unread.length ||
    guests.some((g) => g.errors.config || g.cards?.some((c) => !c.bridge))
  )
  function bridge(name) {
    if (!name) return null
    if (names && identifier(name, 15)) return name
    if (!policy.bridges.has(name)) policy.bridges.set(name, 'B' + (policy.bridges.size + 1))
    return policy.bridges.get(name)
  }
  function ensureBridge(name) {
    if (!byBridge.has(name))
      byBridge.set(name, { bridge: bridge(name), guests: new Set(), configured: [] })
    return byBridge.get(name)
  }
  function zone(name, vlan, independent = false) {
    const key = name + ':' + vlan
    if (!independent && segments.has(key)) return segments.get(key)
    const refKey = independent || key
    policy.refs ??= new Map()
    if (!policy.refs.has(refKey)) policy.refs.set(refKey, 'N' + (policy.refs.size + 1))
    const result = {
      ref: policy.refs.get(refKey),
      bridge: bridge(name),
      vlan,
      members: [],
      ...(addresses && { subnets: [], gateways: [] }),
      interface: null,
    }
    zones.push(result)
    if (!independent) {
      segments.set(key, result)
      ensureBridge(name)
    }
    return result
  }
  function record(z, values, source) {
    if (!addresses) return
    // Link-local addresses stay on their NIC, not in the list of routable prefixes.
    for (const cidr of unique(
      (values ?? []).filter((v) => !/^(?:fe[89ab][0-9a-f]:|169\.254\.)/i.test(v)).map(subnet),
    )) {
      const row = z.subnets.find((s) => s.cidr === cidr)
      if (!row) z.subnets.push({ cidr, sources: [source] })
      else if (!row.sources.includes(source)) row.sources.push(source)
    }
  }
  for (const b of bridges ?? []) {
    ensureBridge(b.bridge).configured = b.configured
    if (b.configured.length) record(zone(b.bridge, null), b.configured, 'bridge')
  }
  for (const [index, host] of (snapshot.hostVlans ?? []).entries()) {
    const linked = byBridge.has(host.parent) && host.vlan !== 'unknown'
    const z = linked ? zone(host.parent, host.vlan) : zone(null, host.vlan, 'host-vlan:' + index)
    if (!linked) z.issue = 'invalid_link'
    z.hostVlans ??= []
    z.hostVlans.push({
      ...(names && { device: identifier(host.device, 15) }),
      ...(addresses && { configured: host.configured }),
    })
    record(z, host.configured, 'host_vlan')
  }
  for (const [index, link] of connections.entries()) {
    const { iface, issue } = link
    const z = issue ? zone(null, 'unknown', 'opn:' + index) : zone(link.bridge, link.vlan)
    z.interface = {
      id: iface.id,
      vlan: iface.vlan,
      ...(names && { label: safeLabel(iface.label) }),
      ...(addresses && { mac: iface.mac, addresses: iface.addresses }),
      ...(!issue && { vm: router.id, nic: link.nic, match: 'mac_vlan' }),
    }
    if (issue) z.issue = issue
    record(z, iface.addresses, 'opnsense')
  }
  const results = guests.map((g) => {
    const target = { id: g.id, kind: g.kind, ...(names && { name: identifier(g.name) }) }
    const cards =
      g.cards?.map((c) => {
        if (c.bridge) ensureBridge(c.bridge).guests.add(g.id)
        let associations = []
        let issue
        const matched = router === g && connections.filter((p) => !p.issue && p.nic === c.nic)
        if (matched?.length) associations = matched.map((p) => zone(p.bridge, p.vlan))
        else if (!c.bridge || c.vlan === 'unknown') issue = 'invalid_link'
        else if (c.trunks.length && c.vlan === null) issue = 'trunk'
        else {
          const z = zone(c.bridge, c.vlan)
          if (
            !z.interface &&
            connections.some((p) => p.bridge === c.bridge && p.vlan === c.vlan && p.issue)
          )
            z.issue = 'ambiguous_segment'
          associations.push(z)
        }
        for (const z of associations) {
          const role = g === router ? 'router' : 'guest'
          z.members.push({
            ...target,
            nic: c.nic,
            role,
            ipv4: c.ipv4,
            ipv6: c.ipv6,
            firewall: c.firewall,
            disconnected: c.disconnected,
          })
          // One trunk can carry more than one network. Its own addresses and
          // routes cannot safely be attributed to all the VLANs it transports.
          if (
            c.trunks.length ||
            associations.length > 1 ||
            (matched?.length && matched[0].iface.vlan != null)
          )
            continue
          record(z, c.configured, 'configured')
          record(z, c.active, 'active')
          if (addresses) {
            for (const [source, values] of [
              ['configured', c.gateways],
              ['active', c.routes ?? []],
            ]) {
              for (const ip of values) {
                const known = z.gateways.find((p) => p.ip === ip && p.source === source)
                if (known) known.count++
                else z.gateways.push({ ip, source, guest: g.id, nic: c.nic, count: 1 })
              }
            }
          }
        }
        return {
          nic: c.nic,
          bridge: bridge(c.bridge),
          vlan: c.vlan,
          trunks: c.trunks,
          firewall: c.firewall,
          disconnected: c.disconnected,
          ipv4: c.ipv4,
          ipv6: c.ipv6,
          zones: associations.map((z) => z.ref),
          ...(issue && { issue }),
          ...(names && { device: identifier(c.device, 32) }),
          gatewayConfigured: !!c.gateways.length,
          activeKnown: c.active !== null,
          ...(addresses && {
            mac: c.mac,
            observedMac: c.observedMac ?? null,
            configured: c.configured,
            active: c.active,
            gateways: c.gateways,
            routes: c.routes,
          }),
        }
      }) ?? null
    return { ...target, state: g.state, checkedAt: g.checkedAt, errors: g.errors, interfaces: cards }
  })
  const inventory = [...byBridge.entries()].map(([key, b]) => {
    const declared = bridges?.some((p) => p.bridge === key) ?? null
    const used = b.guests.size ? true : incomplete ? null : false
    if (used === false && declared && ![...segments.keys()].some((s) => s.startsWith(key + ':')))
      zone(key, 'unknown').bridgeOnly = true
    return {
      bridge: b.bridge,
      declared,
      used,
      guests: b.guests.size,
      ...(addresses && { configured: b.configured }),
    }
  })
  const tags = (items) => unique(items.filter(Number.isInteger)).sort((a, b) => a - b)
  return {
    at: snapshot.at,
    vlans: tags(zones.flatMap((z) => [z.vlan, z.interface?.vlan])),
    trunkVlans: tags(results.flatMap((g) => g.interfaces?.flatMap((c) => c.trunks) ?? [])),
    addresses: !!addresses,
    errors,
    unread,
    omitted,
    completeMembership:
      !incomplete &&
      policy.only === undefined &&
      !results.some((g) => g.interfaces?.some((c) => c.issue)),
    multiNicCT: results.filter((g) => g.kind === 'CT' && g.interfaces?.length > 1).map((g) => g.id),
    unusedBridges: inventory.filter((b) => b.declared && b.used === false).map((b) => b.bridge),
    bridges: inventory,
    zones,
    guests: results,
  }
}

export function networkResult(data, action, arg) {
  const { guests, zones, ...overview } = data
  const { at, addresses, errors, completeMembership } = data
  const meta = { at, addresses, errors, completeMembership }
  const summary = ({ members, ...z }) => ({
    ...z,
    memberCount: new Set(members.filter((m) => m.role === 'guest').map((m) => m.id)).size,
  })
  if (action === 'network_view') return data
  if (action === 'list_networks')
    return {
      ...overview,
      zones: zones.map(summary),
      gaps: guests
        .filter((g) => Object.keys(g.errors).length || g.interfaces?.some((c) => c.issue))
        .map((g) => ({
          id: g.id,
          errors: g.errors,
          issues: unique(g.interfaces?.map((c) => c.issue) ?? []),
        })),
    }
  if (action === 'get_guest_network') {
    const guest = guests.find((g) => g.id === arg)
    check(guest, 'changed')
    const refs = new Set(guest.interfaces?.flatMap((c) => c.zones))
    return { ...meta, guest, zones: zones.filter((z) => refs.has(z.ref)).map(({ members, ...z }) => z) }
  }
  const match = zones.find((z) => z.ref === arg)
  check(match, 'missing')
  if (action === 'inspect_network') return { ...meta, zone: match }
  check(action === 'list_network_members')
  return { ...meta, network: arg, issue: match.issue, members: match.members }
}
