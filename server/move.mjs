import { isIP } from 'node:net'
import { requireValue as check } from './ssh-keys.mjs'
import { readNetwork, networkVersion } from './network-read.mjs'
import { networkGraph, validRouter } from './networks.mjs'
import { address } from './network-links.mjs'
import { readFirewall, stamp } from './firewall-read.mjs'
import { executeFirewall } from './firewall-execute.mjs'
import { addressing, readDhcp, host } from './move-address.mjs'
import { moveFilters } from './move-filter.mjs'
import { configuration, networkWriter, patch } from './move-execute.mjs'

const optional = (description) => ({ type: ['string', 'null'], description })
export const moveFields = {
  id: { type: 'integer' },
  network: {
    type: 'string',
    description: 'Référence N de list_networks ou libellé de zone exact fourni par l’utilisateur.',
  },
  nic: optional('netN, null pour une carte unique.'),
  ipv4: optional('IP ou CIDR explicite, dhcp, manual ou null pour proposer.'),
  gw4: optional('Passerelle IPv4 explicite, none pour la retirer ou null pour déduire.'),
  ipv6: optional('IPv6 ou CIDR explicite, auto, dhcp, manual ou null pour proposer.'),
  gw6: optional('Passerelle IPv6 explicite, none pour la retirer ou null pour déduire.'),
  policy: { type: 'string', enum: ['preserve', 'zone', 'selected', 'network'] },
  keep: {
    type: 'array',
    items: { type: 'string' },
    description: 'Références des règles à conserver pour selected, sinon [].',
  },
}
export const moveProposal = [
  'Déplacer une carte de CT ou de VM entre zones existantes avec sa politique d’accès',
  moveFields,
  'Uniquement après un inspect_move réussi avec exactement les mêmes arguments dans cette demande. Le plan réunit réseau et filtrage. Ne les sépare pas. Sur relance, reprends les consignes cumulées et renouvelle les lectures et la simulation.',
]
export function validMove(a) {
  const keys = Object.keys(moveFields)
  if (
    !a ||
    typeof a !== 'object' ||
    Array.isArray(a) ||
    Object.keys(a).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(a, k))
  )
    return false
  return (
    Number.isSafeInteger(a.id) &&
    a.id >= 100 &&
    a.id <= 999999999 &&
    typeof a.network === 'string' &&
    a.network.trim().length > 0 &&
    a.network.length <= 100 &&
    !/[\x00-\x1f]/.test(a.network) &&
    (a.nic === null || (typeof a.nic === 'string' && /^net\d{1,3}$/.test(a.nic))) &&
    moveFields.policy.enum.includes(a.policy) &&
    Array.isArray(a.keep) &&
    a.keep.length <= 12 &&
    new Set(a.keep).size === a.keep.length &&
    a.keep.every((v) => typeof v === 'string' && /^[PO][a-f0-9]{12}$/.test(v)) &&
    (a.policy === 'selected') === a.keep.length > 0 &&
    [4, 6].every((f) => {
      const ip = a['ipv' + f],
        gw = a['gw' + f]
      return (
        (ip === null ||
          ip === 'dhcp' ||
          ip === 'manual' ||
          (f === 6 && ip === 'auto') ||
          !!address(ip, f)) &&
        (gw === null || gw === 'none' || (typeof gw === 'string' && isIP(gw) === f && !!host(gw)))
      )
    })
  )
}
export const zoneKey = (z) =>
  stamp([z.bridge, z.vlan, z.interface?.id, z.interface?.vm, z.interface?.nic, z.interface?.label])
const privateGraph = (snapshot, refs) =>
  networkGraph(snapshot, { names: true, addresses: true, bridges: new Map(), refs })
export function destination(snapshot, policy, network) {
  check(snapshot && snapshot.focus === undefined, 'move_read')
  const zones = privateGraph(snapshot, new Map(policy.refs)).zones
  const label = network.trim().toLowerCase()
  const matching = zones.filter((z) =>
    /^N\d+$/.test(network)
      ? z.ref === network
      : [z.interface?.id, z.interface?.label].some((n) => n?.toLowerCase() === label),
  )
  check(matching.length === 1, 'move_zone')
  return zoneKey(matching[0])
}
export function moveInput(input, reading) {
  const { action, access, router, ...args } = input
  check(
    action === 'move' &&
      validMove(args) &&
      validRouter(router) &&
      reading.guests.has(args.id) &&
      /^[a-f0-9]{64}$/.test(args.network),
    'invalid',
  )
  return structuredClone(input)
}
const title = (z) =>
  [z.interface?.label, z.interface?.id, z.bridge, z.vlan != null ? 'VLAN ' + z.vlan : null]
    .filter(Boolean)
    .join(' · ')
const row = (field, before, after) => ({ field, before: before ?? null, after: after ?? null })
export async function planMove(client, reading, current, body, guard, loadRouter, loadApi) {
  const { id, network, policy } = body
  const node = '/nodes/' + reading.node
  let verifyRouter
  const snapshot = await readNetwork(
    client,
    reading,
    body,
    guard,
    async () => {
      const result = await loadRouter()
      verifyRouter = result.verify
      return result
    },
    id,
    undefined,
    true,
  )
  const graph = privateGraph(snapshot)
  const g = snapshot.guests.find((g) => g.id === id)
  check(g?.cards?.length && !g.errors.config && ['running', 'stopped'].includes(g.state), 'config')
  check(g.id !== snapshot.gateway && !graph.zones.some((z) => z.interface?.vm === g.id), 'move_router')
  const card = body.nic
    ? g.cards.find((c) => c.nic === body.nic)
    : g.cards.length === 1
      ? g.cards[0]
      : null
  check(card, 'move_nic')
  check(
    card.bridge &&
      !card.trunks.length &&
      card.vlan !== 'unknown' &&
      !card.disconnected &&
      !card.gatewayIssue,
    'move_link',
  )
  const from = graph.zones.find((z) => z.bridge === card.bridge && z.vlan === card.vlan)
  const to = graph.zones.find((z) => zoneKey(z) === network)
  check(
    from &&
      to &&
      to.bridge &&
      !to.issue &&
      !to.bridgeOnly &&
      to.vlan !== 'unknown' &&
      snapshot.bridges?.some((b) => b.bridge === to.bridge),
    'move_zone',
  )
  check(from !== to, 'unchanged')
  check(!g.cards.some((c) => c !== card && c.bridge === to.bridge && c.vlan === to.vlan), 'move_overlap')
  const state = await readFirewall(client, reading, current, id, body, guard, loadApi)
  const verify = () => {
    guard()
    verifyRouter?.()
    state.api?.verify()
  }
  verify()
  const cfg = await configuration(client, node, g)
  check(
    g.version === state.snapshot.version &&
      state.snapshot.state === g.state &&
      networkVersion(cfg) === g.version,
    'stale',
  )
  const vm = g.kind === 'VM',
    ipconfig = 'ipconfig' + card.nic.slice(3)
  const cloud =
    vm &&
    Object.entries(cfg).some(
      ([k, v]) => /^(ide|scsi|sata)\d+$/.test(k) && /(?:^|[:/-])cloudinit(?:,|$|\.)/.test(v),
    ) &&
    !/(?:^|,)network=/.test(cfg.cicustom ?? '')
  const agent = vm && /(?:^|,)(?:enabled=)?1(?:,|$)/.test(String(cfg.agent))
  if (!vm && card.ipv4 === 'unknown' && card.ipv6 === 'unknown' && !body.ipv4 && !body.ipv6)
    check(false, 'move_ipv4')
  const dhcp = await readDhcp(state.api)
  const { families, changes: ips } = addressing(snapshot, to, card, body, dhcp, !vm || cloud)
  check(!vm || !families.some((f) => f.mode === 'manual'), 'move_manual')
  const link = { bridge: to.bridge, tag: to.vlan }
  const edits = { [card.nic]: patch(cfg[card.nic], vm ? link : { ...link, ...ips }) }
  if (cloud && Object.keys(ips).length) edits[ipconfig] = patch(cfg[ipconfig], ips)
  const filters = moveFilters(state.snapshot, card, from, to, families, body, snapshot.guests)
  const changes = [
    row('zone', title(from), title(to)),
    row('bridge', card.bridge, to.bridge),
    row('tag', card.vlan, to.vlan),
    row('MAC', card.mac, card.mac),
    row('firewall', card.firewall, card.firewall),
  ]
  for (const f of families) {
    if (f.oldIP === 'unknown' && f.mode === 'unknown') continue
    changes.push(row(f.family === 4 ? 'ip' : 'ip6', f.oldIP, f.ip ?? f.mode))
    if (f.oldGW || f.gateway) changes.push(row(f.family === 4 ? 'gw' : 'gw6', f.oldGW, f.gateway))
  }
  changes.push(...filters.changes)
  const program = filters.program
  const move = {
    policy,
    cloud,
    agent,
    state: g.state,
    families,
    impacts: filters.impact,
    dhcpGaps: dhcp.gaps.length,
    incomplete: !graph.completeMembership || !!graph.errors.opnsense,
    others: g.cards.filter((c) => c !== card).map((c) => c.nic),
    active: card.active,
    routes: card.routes,
    issues: Object.keys(g.errors),
    prefixes: to.subnets.map((s) => s.cidr),
    source: from.interface?.id,
    target: to.interface?.id,
    device: card.device,
    peers: [...new Set(to.members.filter((m) => m.role === 'guest').map((m) => m.id))],
    service: state.snapshot.service,
  }
  const view = {
    node: reading.node,
    scope: reading.scope,
    guest: id,
    name: g.name,
    kind: g.kind,
    nic: card.nic,
    action: 'move',
    move,
    changes,
    firewall: filters.firewall,
    stages: [
      'checks',
      ...(program.some((p) => p.op === 'create') ? ['move_stage'] : []),
      'move_nic',
      'move_check',
      ...(program.length ? ['move_filters'] : []),
      ...(filters.firewall.risks.includes('reload') ? ['reload'] : []),
      'verify',
    ],
  }
  const fingerprint = stamp([body, from, to, g.version, edits, dhcp, state.snapshot, program, view])
  const writer = networkWriter(
    client,
    node,
    g,
    cfg,
    edits,
    card,
    to,
    families,
    verify,
    program.length > 0,
  )
  verify()
  return {
    guard: fingerprint,
    view,
    verify,
    run: () => executeFirewall(client, state, program, verify, { ...writer, nic: card.nic }),
  }
}

// A model sees neither raw configurations nor the local review or its token.
export function previewMove(view, addresses) {
  const { move, guest, kind, nic } = view
  const { policy, cloud, agent, state, incomplete, dhcpGaps, impacts } = move
  return {
    id: guest,
    kind,
    nic,
    policy,
    cloud,
    agent,
    state,
    incomplete,
    dhcpGaps,
    families: move.families.map(({ family, mode, availability, ranges, reservations, ip, gateway }) => ({
      family,
      mode,
      availability,
      ranges,
      reservations,
      ...(addresses && { ip, gateway }),
    })),
    gaps: view.firewall.gaps,
    impacts: impacts
      .slice(0, 100)
      .map(({ ref, layer, effect, action, protocol, port, origin }) => ({
        ref,
        layer,
        effect,
        action,
        protocol,
        port: /^\d+$/.test(port) ? port : undefined,
        origin,
      })),
    omitted: Math.max(0, impacts.length - 100),
    at: Date.now(),
  }
}
