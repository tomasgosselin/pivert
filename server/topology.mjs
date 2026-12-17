import { isIPv4 } from 'node:net'
import { step, progress } from './activity.mjs'
import { getPve, cidr } from './guests.mjs'
import { execute, quote } from './ssh-session.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { networkCards, matchInterface, subnet } from './network-links.mjs'
import { networkVersion } from './network-read.mjs'
import { configuration, networkWriter, patch } from './move-execute.mjs'
import { contains, stamp, flag } from './firewall-read.mjs'
import { inspectRouting, readRouting, routerSteps } from './router-api.mjs'

const bridge = { type: 'string', description: 'Nom Linux vmbrN, sans VLAN.' }
const id = { type: 'integer', description: 'VMID de la VM OPNsense identifiée par MAC.' }
export const topologyTools = {
  prepare_host_bridge: [
    'Préparer un nouveau bridge Linux privé sur le nœud Proxmox',
    { bridge },
    'PiVErt relit directement les interfaces du nœud avant le plan et avant sa création. Consulte list_networks pour choisir un nom libre si nécessaire. Crée la configuration en attente, sans port physique, IP ni rechargement global. Activation séparée dans Proxmox avant utilisation.',
  ],
  prepare_router_migration: [
    'Coordonner les cartes WAN/LAN de la VM OPNsense, les IPv4 statiques, la passerelle WAN et les CT',
    {
      id,
      wanBridge: bridge,
      lanBridge: bridge,
      wan: { type: 'string', description: 'IPv4 WAN avec préfixe CIDR.' },
      lan: { type: 'string', description: 'IPv4 LAN avec préfixe CIDR.' },
      gateway: { type: 'string', description: 'Adresse IPv4 de la passerelle amont.' },
      ctIds: {
        type: 'array',
        items: { type: 'integer' },
        description:
          'VMID exacts des CT à raccorder au LAN. Une seule carte sans VLAN, DHCP ou IP du LAN conservée.',
      },
    },
    'Après list_networks et inspect_router dans cette demande. Bridges existants. Garde les MAC, autres cartes, IP et ports de gestion Proxmox, règles et NAT. Requiert une API de gestion indépendante. Pas de redirection implicite. Vérifie les IP et la passerelle avec la personne. Ne déplace pas les CT vers un WAN actif séparément.',
  ],
}
const validBridge = (v) =>
  typeof v === 'string' && /^vmbr(?:0|[1-9]\d{0,3})$/.test(v) && Number(v.slice(4)) <= 4094
const vmid = (v) => Number.isSafeInteger(v) && v >= 100 && v <= 999999999
export function validTopology(name, args) {
  const keys = Object.keys(topologyTools[name][1])
  if (Object.keys(args).length !== keys.length || !keys.every((k) => Object.hasOwn(args, k)))
    return false
  if (name === 'prepare_host_bridge') return validBridge(args.bridge)
  return (
    vmid(args.id) &&
    validBridge(args.wanBridge) &&
    validBridge(args.lanBridge) &&
    cidr(args.wan) &&
    cidr(args.lan) &&
    isIPv4(args.gateway) &&
    Array.isArray(args.ctIds) &&
    args.ctIds.length <= 64 &&
    args.ctIds.every(vmid) &&
    new Set(args.ctIds).size === args.ctIds.length
  )
}

const ip = (cidr) => cidr.split('/')[0]
function usable(addr, network) {
  if (!contains(network, addr) || /^(0|127|22[4-9]|23\d|24\d|25\d)\.|^169\.254\./.test(addr))
    return false
  const n = addr.split('.').reduce((n, b) => 256 * n + Number(b), 0)
  const size = 2 ** (32 - Number(network.split('/')[1]))
  return n % size !== 0 && n % size !== size - 1
}
function links(cards, interfaces) {
  const out = {}
  for (const side of ['wan', 'lan']) {
    const matches = interfaces.filter((row) => row.id === side)
    check(matches.length === 1, 'router_link')
    const match = matchInterface(cards, matches[0])
    const nic = cards.find((c) => c.nic === match.nic)
    check(nic && match.vlan === null && !nic.trunks.length && !nic.disconnected, 'router_link')
    out[side] = nic
  }
  check(out.wan.nic !== out.lan.nic && out.wan.bridge !== out.lan.bridge, 'router_link')
  return out
}

export async function inspectRouter(api, snapshot, id) {
  check(
    snapshot &&
      snapshot.focus === undefined &&
      !snapshot.errors.opnsense &&
      !snapshot.omitted &&
      !snapshot.unread.length,
    'router_read',
  )
  const vm = snapshot.guests.find((g) => g.id === id)
  check(
    vm?.kind === 'VM' && vm.cards && (snapshot.gateway == null || snapshot.gateway === id),
    'router_link',
  )
  const cards = links(vm.cards, snapshot.interfaces)
  const { config, view } = await inspectRouting(api)
  view.id = id
  // Keep orphaned optional ports distinct from WAN/LAN and REST failures.
  const otherLinks = snapshot.interfaces.flatMap((row) => {
    if (!/^opt\d+$/.test(row.id) || matchInterface(vm.cards, row).issue !== 'invalid_link') return []
    const card = vm.cards.find((c) => c.mac && [row.mac, row.hardware].includes(c.mac))
    return card
      ? [{ interface: row.id, nic: card.nic, issue: card.bridge ? 'disconnected' : 'missing_bridge' }]
      : []
  })
  if (otherLinks.length) view.otherLinks = otherLinks
  for (const side of ['wan', 'lan']) {
    const card = cards[side]
    check(
      snapshot.guests.flatMap((g) => g.cards ?? []).filter((c) => c.mac === card.mac).length === 1,
      'router_link',
    )
    view[side] = { ...view[side], nic: card.nic, bridge: card.bridge }
  }
  return { view, version: config?.gateway ? stamp(config) : undefined }
}

async function hostBridges(client, node) {
  await execute(client, 'test ! -e /etc/network/interfaces.new', 'router_pending')
  const rows = await getPve(client, node + '/network')
  check(Array.isArray(rows) && rows.every((r) => typeof r?.iface === 'string' && r.iface), 'config')
  check(new Set(rows.map((r) => r.iface)).size === rows.length, 'config')
  // pvesh can return the same interfaces in a different order on every read.
  // Both the bridge guard and the migration's host addresses must be stable.
  return rows.sort((a, b) => (a.iface < b.iface ? -1 : a.iface > b.iface ? 1 : 0))
}

// Stage an isolated network through Proxmox. A global reload could apply
// unrelated edits or cut the only SSH path. Never trigger it from this plan.
async function bridgePlan(client, reading, body, authorize) {
  const node = '/nodes/' + reading.node
  const rows = await hostBridges(client, node)
  check(!rows.some((r) => r.iface === body.bridge), 'pve_bridge_exists')
  const view = {
    node: reading.node,
    scope: reading.scope,
    action: 'host_bridge',
    changes: [{ field: 'bridge', before: null, after: body.bridge }],
    stages: ['checks', 'execute', 'verify'],
  }
  return {
    view,
    // Keep comparisons private but let Activity and Pili explain which
    // part changed, even when the user opted out of sharing addresses.
    guard: {
      host_interfaces: stamp(rows.map((r) => [r.iface, r.type])),
      host_ports: stamp(rows.map((r) => r.bridge_ports)),
      host_addresses: stamp(
        rows.map((r) => [
          r.cidr,
          r.cidr6,
          r.address,
          r.address6,
          r.netmask,
          r.netmask6,
          r.gateway,
          r.gateway6,
        ]),
      ),
    },
    async run() {
      authorize()
      step('execute')
      try {
        // An empty bridge has no API ports. "none" is written by Proxmox
        // in the interfaces file, but as an API argument it names a device.
        await execute(
          client,
          '/usr/bin/pvesh create ' +
            quote(node + '/network') +
            ' --type bridge --iface ' +
            quote(body.bridge) +
            ' --autostart 1',
          'edit',
        )
      } catch (error) {
        // A nonzero exit alone doesn't tell us whether the write took effect.
        // Only offer another method if there is still no pending file and
        // the host network, including the absence of the target, is unchanged.
        if (error instanceof SshError && error.message === 'edit' && !error.detail) {
          authorize()
          const current = await hostBridges(client, node).catch(() => undefined)
          if (current && stamp(current) === stamp(rows)) error.networkUnchanged = true
        }
        throw error
      }
      step('verify')
      const after = await getPve(client, node + '/network')
      check(
        Array.isArray(after) &&
          after.some(
            (r) =>
              r.iface === body.bridge &&
              r.type === 'bridge' &&
              flag(r.autostart) &&
              !r.cidr &&
              !r.address &&
              (!r.bridge_ports || r.bridge_ports === 'none'),
          ),
        'unverified',
      )
      return { status: 'verified', pending: true }
    },
  }
}

function cardStep(client, node, guest, cfg, edits, card, target, authorize) {
  const ct = guest.kind === 'CT'
  const families = ct
    ? [{ family: 4, mode: card.ipv4, ip: card.configured.find((v) => cidr(v)), gateway: ip(target.lan) }]
    : []
  const writer = networkWriter(
    client,
    node,
    guest,
    cfg,
    edits,
    card,
    { subnets: [{ cidr: subnet(target.lan) }] },
    families,
    authorize,
    true,
  )
  const ref = guest.kind + ' ' + guest.id
  return {
    layer: 'network',
    ref,
    changes: Object.entries(edits).map(([nic, value]) => ({
      field: ref + ' · ' + nic,
      before: guest.cards.find((c) => c.nic === nic).bridge,
      after: networkCards({ [nic]: value }, guest.kind)[0].bridge,
    })),
    async write(record, undo) {
      await writer.write(record, undo)
      if (ct && guest.state === 'running')
        check(
          writer.result.live === 'observed' && writer.result.connectivity === 'reply',
          'router_connectivity',
        )
    },
    verify: writer.verify,
  }
}

// Re-read all NIC identities before both review and execution. Only edited
// slots are written, with the current digest, through the existing NIC writer.
export async function topologyPlan({
  client,
  reading,
  current,
  body,
  authorize,
  api,
  evidence,
  reconnect,
}) {
  check(current.name === reading.node, 'changed')
  if (body.action === 'host_bridge') return bridgePlan(client, reading, body, authorize)
  const { wan, lan, gateway, wanBridge, lanBridge, ctIds, id } = body
  const { snapshot, version } = evidence
  check(version, 'router_read')
  check(
    wanBridge !== lanBridge &&
      usable(ip(wan), wan) &&
      usable(ip(lan), lan) &&
      usable(gateway, wan) &&
      ip(wan) !== gateway &&
      !contains(wan, ip(lan)) &&
      !contains(lan, ip(wan)),
    'router_address',
  )
  const node = '/nodes/' + reading.node
  const host = await hostBridges(client, node)
  const bridgeRow = (name) => host.find((r) => r.iface === name && r.type === 'bridge' && flag(r.active))
  const inside = bridgeRow(lanBridge)
  check(
    inside &&
      bridgeRow(wanBridge) &&
      (!inside.bridge_ports || inside.bridge_ports === 'none') &&
      !inside.gateway &&
      !inside.gateway6,
    'router_bridge',
  )
  const hostAddresses = host.flatMap((r) => [r.address, r.cidr].filter(Boolean).map(ip))
  check(!hostAddresses.some((v) => [ip(wan), ip(lan), gateway].includes(v)), 'router_address')
  const config = await readRouting(api)
  check(stamp(config) === version, 'stale')
  const actions = routerSteps(api, config, body)
  check(
    !config.wan.blockPrivate ||
      !['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((range) => contains(range, ip(wan))),
    'router_private',
  )
  const interfaces = await api.overview()
  check(
    !interfaces.some(
      (row) =>
        !['wan', 'lan'].includes(row.id) &&
        row.addresses.some((a) => [ip(wan), ip(lan), gateway].includes(ip(a))),
    ),
    'router_address',
  )
  const guests = snapshot.guests
  check(current.guests.length === guests.length && guests.length <= 128, 'stale')
  const configs = new Map()
  for (let i = 0; i < guests.length; i += 4) {
    authorize()
    await Promise.all(
      guests.slice(i, i + 4).map(async (g) => {
        const found = current.guests.find((v) => v.id === g.id)
        check(
          found &&
            found.kind === g.kind &&
            found.name === g.name &&
            found.status === g.state &&
            g.cards &&
            !g.errors.config,
          'stale',
        )
        const cfg = await configuration(client, node, g)
        check(networkVersion(cfg) === g.version, 'stale')
        configs.set(g.id, cfg)
      }),
    )
  }
  const vm = guests.find((g) => g.id === id)
  check(vm?.kind === 'VM' && vm.state === 'running', 'router_link')
  const link = links(vm.cards, interfaces)
  const observed = links(vm.cards, snapshot.interfaces)
  const edits = {}
  for (const side of ['wan', 'lan']) {
    const card = link[side]
    check(card === observed[side], 'stale')
    const destination = body[side + 'Bridge']
    check(
      interfaces.find((r) => r.id === side).addresses.some((a) => ip(a) === ip(config[side].ip)),
      'router_link',
    )
    if (card.bridge !== destination)
      edits[card.nic] = patch(configs.get(id)[card.nic], { bridge: destination })
    if (card.bridge !== destination || config[side].ip !== body[side])
      check(api.hostname !== ip(config[side].ip), 'router_management')
  }
  check(
    !vm.cards.some(
      (c) => ![link.wan, link.lan].includes(c) && [wanBridge, lanBridge].includes(c.bridge),
    ),
    'router_link',
  )
  if (Object.keys(edits).length)
    actions.push(cardStep(client, node, vm, configs.get(id), edits, link.wan, body, authorize))
  const seen = new Set([ip(wan), ip(lan), gateway, ...hostAddresses])
  check(
    ctIds.every((n) => guests.some((g) => g.kind === 'CT' && g.id === n)),
    'router_ct',
  )
  const selectedMacs = new Set()
  const occupants = new Map()
  for (const g of guests) {
    if (g === vm) continue
    for (const c of g.cards) {
      if (!ctIds.includes(g.id) && c.bridge !== lanBridge) continue
      check(c.mac && !selectedMacs.has(c.mac), 'router_link')
      selectedMacs.add(c.mac)
      for (const a of [...c.configured, ...(c.active ?? [])].map(ip)) {
        if (!contains(lan, a)) continue
        check(!seen.has(a) && (!occupants.has(a) || occupants.get(a) === c), 'router_address')
        occupants.set(a, c)
      }
    }
  }
  for (const g of guests) {
    if (g === vm) continue
    const chosen = ctIds.includes(g.id)
    for (const c of g.cards) {
      // No guest may be unintentionally put on the new WAN or abandoned
      // on the old LAN. Refuse ambiguous, tagged or multi-NIC CTs.
      if (!chosen) {
        check(
          !(c.bridge === link.lan.bridge && (link.lan.bridge !== lanBridge || config.lan.ip !== lan)) &&
            !(c.bridge === lanBridge && link.lan.bridge !== lanBridge) &&
            !(c.bridge === wanBridge && link.wan.bridge !== wanBridge),
          'router_ct',
        )
        check(
          ![...c.configured, ...(c.active ?? [])].some((a) => [ip(wan), ip(lan)].includes(ip(a))),
          'router_address',
        )
      }
    }
    if (!chosen) continue
    const card = g.cards[0]
    check(
      g.cards.length === 1 &&
        card.bridge &&
        card.mac &&
        !card.disconnected &&
        card.vlan === null &&
        !card.trunks.length &&
        !card.gatewayIssue &&
        ['running', 'stopped'].includes(g.state),
      'router_ct',
    )
    const address = card.configured.find((v) => cidr(v))
    if (card.ipv4 === 'static') {
      check(
        address &&
          subnet(address) === subnet(lan) &&
          usable(ip(address), lan) &&
          card.gateways.includes(ip(lan)),
        'router_address',
      )
    } else check(card.ipv4 === 'dhcp', 'router_ct')
    if (card.bridge === lanBridge) continue
    const cfg = configs.get(g.id)
    const changes = { [card.nic]: patch(cfg[card.nic], { bridge: lanBridge }) }
    actions.push(cardStep(client, node, g, cfg, changes, card, body, authorize))
  }
  check(actions.length, 'unchanged')
  const view = {
    node: reading.node,
    scope: reading.scope,
    action: 'router_migration',
    kind: 'VM',
    guest: id,
    name: vm.name,
    stages: [
      'checks',
      ...(actions.some((a) => a.layer === 'opnsense') ? ['router_interfaces'] : []),
      ...(Object.keys(edits).length ? ['router_cards'] : []),
      ...(actions.some((a) => a.ref.startsWith('CT ')) ? ['router_cts'] : []),
      'verify',
    ],
    changes: actions.flatMap((a) => a.changes),
  }
  const guard = stamp([
    version,
    link,
    hostAddresses,
    inside.bridge_ports,
    guests.map((g) => [g.id, g.version]),
  ])
  async function checkRouter() {
    const latest = await readRouting(api)
    check(
      latest.source === config.source &&
        latest.wan.ip === wan &&
        latest.lan.ip === lan &&
        latest.gateway.ip === gateway,
      'router_apply',
    )
    const observed = await api.overview()
    for (const side of ['wan', 'lan']) {
      const row = observed.find((i) => i.id === side)
      check(
        row &&
          matchInterface(vm.cards, row).nic === link[side].nic &&
          row.addresses.some((a) => ip(a) === ip(body[side])),
        'router_connectivity',
      )
    }
    await reconnect()
  }
  return { view, guard, run: () => executeMigration(actions, authorize, checkRouter) }
}

export async function executeMigration(actions, authorize, checkRouter) {
  const reports = actions.map(({ layer, ref }, i) => ({
    index: i + 1,
    layer,
    ref,
    op: layer === 'network' ? 'move' : 'update',
    state: 'skipped',
  }))
  const undo = []
  let routerChecked = false
  try {
    for (const [i, action] of actions.entries()) {
      const ct = action.ref.startsWith('CT ')
      if (ct && !routerChecked) {
        await checkRouter()
        routerChecked = true
      }
      authorize()
      step(ct ? 'router_cts' : action.layer === 'network' ? 'router_cards' : 'router_interfaces')
      const record = reports[i]
      record.state = 'checking'
      progress(reports)
      await action.write(record, undo)
      record.state = 'verified'
      progress(reports)
    }
    step('verify')
    for (const action of actions) await action.verify?.()
    await checkRouter()
    return { status: 'verified', reports }
  } catch (e) {
    for (const r of reports) if (r.state === 'checking') r.state = 'failed'
    step('rollback')
    for (const { record, restore } of undo.reverse()) {
      try {
        authorize()
        await restore()
        if (record.state !== 'config_restored') record.state = 'restored'
      } catch {
        record.state = 'rollback_failed'
      }
      progress(reports)
    }
    const partial = reports.some((r) =>
      ['written', 'uncertain', 'rollback_failed', 'config_restored', 'verified'].includes(r.state),
    )
    const error = e instanceof SshError ? e.message : 'unverified'
    return {
      status: partial ? 'partial' : 'failed',
      partial: partial ? error : undefined,
      error,
      reports,
      cleanup: !partial,
    }
  }
}
