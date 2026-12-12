import { tr } from './messages.ts'
import {
  diskLinks,
  isTemplate,
  stores,
  resourceStores,
  filterSummary,
  demoHost,
  type Disk,
  type Store,
  type Firewall,
} from './host.ts'

export type Adapter = {
  nic: string
  bridge: string | null
  tag: number | null | 'unknown'
  trunk: boolean
  firewall: boolean | null
}
export type Metrics = Partial<
  Record<
    'cpu' | 'maxcpu' | 'mem' | 'maxmem' | 'disk' | 'maxdisk' | 'netin' | 'netout' | 'uptime',
    number
  >
> & { status?: string; hastate?: string }
export function metrics(raw: unknown): Metrics | undefined {
  if (!object(raw)) return
  const out: Metrics = {}
  for (const key of [
    'maxcpu',
    'mem',
    'maxmem',
    'disk',
    'maxdisk',
    'netin',
    'netout',
    'uptime',
    'cpu',
  ] as const) {
    const value = raw[key]
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= Number.MAX_SAFE_INTEGER
    )
      out[key] = value
  }
  for (const key of ['status', 'hastate'] as const) {
    const value = raw[key]
    if (typeof value === 'string' && /^[a-z_-]{1,32}$/.test(value)) out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}
export type Guest = {
  metrics?: Metrics
  id: number
  kind: 'VM' | 'CT'
  name: string
  ports: Adapter[] | null
  disks?: Disk[]
  unprivileged: boolean | null
}
export type Report = {
  collectedAt?: number
  // Display hint only. Only an in-memory Board with origin 'example' is a trusted example.
  sample?: true
  metrics?: Metrics
  name: string
  guests: Guest[]
  storage?: Store[]
  firewall?: Firewall
}
export function collectionTime(value: unknown) {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value < 8640000000000000
    ? value
    : undefined
}
export type Segment = { bridge: string; tag: number | null }
export type Lane = Segment & { name: string }
export type Board = {
  origin: 'example' | 'drawing' | 'report' | 'ssh'
  report: Report
  lanes: Lane[]
  // undefined = question ouverte, null = aucune VM identifiée comme OPNsense.
  gateway?: number | null
  moves: Record<string, string>
  // Manual targets for known guests whose current interfaces could not be read.
  pendingMoves?: Record<string, string>
}
export const limit = 2 * 1024 * 1024
export const validBridge = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/.test(v)
export const validTag = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 4095
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function bit(v: unknown) {
  return typeof v === 'boolean' ? v : null
}
function label(v: unknown) {
  if (
    typeof v !== 'string' ||
    !v.trim() ||
    v.length > 100 ||
    /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(v)
  )
    throw new Error(tr('Nom d’hôte ou d’instance invalide.'))
  return v.trim()
}
function ports(v: unknown) {
  if (v == null) return null
  if (!Array.isArray(v) || v.length > 256) throw new Error(tr('Liste de cartes réseau invalide.'))
  const names = new Set<string>()
  return v.map((p): Adapter => {
    if (!object(p) || typeof p.nic !== 'string' || !/^net\d{1,3}$/.test(p.nic) || names.has(p.nic))
      throw new Error(tr('Carte réseau invalide ou dupliquée.'))
    names.add(p.nic)
    return {
      nic: p.nic,
      bridge: validBridge(p.bridge) ? p.bridge : null,
      tag: p.tag === null || validTag(p.tag) ? p.tag : 'unknown',
      trunk: p.trunk !== false,
      firewall: bit(p.firewall),
    }
  })
}
export function normalizeReport(name: unknown, rows: unknown): Report {
  if (!Array.isArray(rows) || rows.length > 3000)
    throw new Error(tr('Liste d’instances absente ou supérieure à 3 000 éléments.'))
  const ids = new Set<number>()
  const guests = rows.map((r): Guest => {
    if (
      !object(r) ||
      !['VM', 'CT'].includes(String(r.kind)) ||
      typeof r.id !== 'number' ||
      !Number.isInteger(r.id) ||
      r.id < 100 ||
      r.id > 999999999 ||
      ids.has(r.id)
    )
      throw new Error(tr('Type ou VMID invalide, ou VMID en double.'))
    if (r.kind !== 'VM' && r.kind !== 'CT') throw new Error(tr('Type d’instance inconnu.'))
    ids.add(r.id)
    return {
      kind: r.kind,
      id: r.id,
      ...(metrics(r.metrics) ? { metrics: metrics(r.metrics) } : {}),
      name: label(r.name),
      ports: ports(r.ports),
      disks: diskLinks(r.disks),
      unprivileged: r.kind === 'CT' ? bit(r.unprivileged) : null,
    }
  })
  return { name: label(name), guests }
}
export function parseReport(text: string): Report {
  if (new TextEncoder().encode(text).length > limit)
    throw new Error(tr('Fichier trop volumineux (2 Mio maximum).'))
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(tr('JSON illisible. Colle uniquement le résultat de la commande.'))
  }
  if (
    object(parsed) &&
    (parsed.format === 'pve-manager-inventory-v1' || parsed.format === 'astra-inventory-v1')
  )
    return {
      ...normalizeReport(parsed.name, parsed.guests),
      collectedAt: collectionTime(parsed.collectedAt),
      metrics: metrics(parsed.metrics),
      storage: stores(parsed.storage),
      firewall: filterSummary(parsed.firewall),
    }
  if (Array.isArray(parsed) && parsed.every(object)) {
    const nodes = parsed.filter((r) => r.type === 'node')
    if (nodes.length !== 1) throw new Error(tr('Un relevé d’un seul nœud Proxmox est attendu.'))
    const name = nodes[0].node
    const guests = parsed
      .filter((r) => (r.type === 'lxc' || r.type === 'qemu') && !isTemplate(r.template))
      .map((r) => {
        if (r.node !== name) throw new Error(tr('Le relevé contient plusieurs hôtes.'))
        return {
          metrics: metrics(r),
          id: r.vmid,
          kind: r.type === 'lxc' ? 'CT' : 'VM',
          name: r.name || r.id,
        }
      })
    const report = normalizeReport(name, guests)
    return { ...report, metrics: metrics(nodes[0]), storage: resourceStores(parsed, report.name) }
  }
  throw new Error(
    tr('Format non reconnu. Utilise le relevé PiVErt ou le JSON de pvesh get /cluster/resources.'),
  )
}
export const segmentKey = (s: Segment) => s.bridge + ':' + (s.tag ?? 'untagged')
export const segmentTitle = (s: Segment) =>
  s.bridge + ' · ' + (s.tag === null ? tr('sans tag') : 'VLAN ' + s.tag)
export function segment(p: Adapter | null): Segment | null {
  return p?.bridge && !p.trunk && p.tag !== 'unknown' ? { bridge: p.bridge, tag: p.tag } : null
}
export function observed(report: Report) {
  const found = new Map<string, Lane>()
  for (const g of report.guests) {
    for (const p of g.ports ?? []) {
      const s = segment(p)
      if (s)
        found.set(segmentKey(s), {
          ...s,
          name: s.tag === null ? s.bridge : 'VLAN ' + s.tag + ' · ' + s.bridge,
        })
    }
  }
  return [...found.values()]
}
export function blank(): Board {
  return { origin: 'drawing', report: { name: 'Proxmox', guests: [] }, lanes: [], moves: {} }
}
export function withReport(report: Report, before: Board, origin: 'report' | 'ssh' = 'report'): Board {
  // Never reuse a previous host's manual classifications or example zones on a new host.
  const drawn = before.origin === 'drawing' && before.lanes.length > 0
  return { report, origin, lanes: drawn ? before.lanes : observed(report), moves: {} }
}
export function example(): Board {
  const single = (tag: number | null, firewall = true): Adapter => ({
    nic: 'net0',
    bridge: 'vmbr0',
    tag,
    firewall,
    trunk: false,
  })
  const report = normalizeReport('pve-atelier', [
    {
      kind: 'VM',
      id: 100,
      name: 'opnsense',
      ports: [
        { ...single(null), bridge: 'vmbr1' },
        { ...single(null), nic: 'net1', trunk: true },
      ],
    },
    { kind: 'CT', id: 101, name: 'caddy', ports: [single(10)], unprivileged: true },
    { kind: 'CT', id: 102, name: 'site-vitrine', ports: [single(10, false)], unprivileged: true },
    { kind: 'VM', id: 103, name: 'forge', ports: [single(20)] },
    { kind: 'CT', id: 104, name: 'postgres', ports: [single(30)], unprivileged: false },
    { kind: 'CT', id: 105, name: 'grafana', ports: [single(20)], unprivileged: true },
    { kind: 'VM', id: 106, name: 'docker-lab', ports: null },
  ])
  Object.assign(report, demoHost(), { sample: true })
  for (const g of report.guests)
    g.disks = [
      { slot: g.kind === 'CT' ? 'rootfs' : 'scsi0', storage: g.id === 104 ? 'data-zfs' : 'local-lvm' },
    ]
  return {
    origin: 'example',
    report,
    moves: {},
    lanes: ['Web', 'Applications', tr('Données')].map((name, i) => ({
      name,
      bridge: 'vmbr0',
      tag: 10 * (i + 1),
    })),
  }
}
export function placements(board: Board) {
  const lanes = new Map(board.lanes.map((l) => [segmentKey(l), l]))
  return board.report.guests
    .filter((g) => g.id !== board.gateway)
    .flatMap((guest) => {
      const ports: (Adapter | null)[] = guest.ports?.length ? guest.ports : [null]
      return ports.map((port) => {
        const key = guest.id + '/' + (port?.nic ?? '?')
        const actual = segment(port)
        const current = actual ? segmentKey(actual) : ''
        const target = board.moves[key] ?? current
        const lane = lanes.get(target)
        const state = !lane
          ? 'À classer'
          : !actual
            ? 'À vérifier'
            : current === target
              ? 'Concordant'
              : 'Écart'
        return { guest, key, port, actual, lane, state }
      })
    })
}
export type Placement = ReturnType<typeof placements>[number]
// Retag a zone, or remove it when no replacement is given. The OPNsense VM has no card but keeps
// the targets it received before its role was confirmed, so they follow the zone like the others.
export function relane(board: Board, lane: Lane, item: Lane | null): Board {
  const from = segmentKey(lane)
  const to = item ? segmentKey(item) : ''
  const moves = { ...board.moves }
  const pendingMoves = board.pendingMoves && { ...board.pendingMoves }
  if (to !== from) {
    for (const [key, value] of Object.entries(pendingMoves ?? {}))
      if (pendingMoves && value === from) pendingMoves[key] = to
    for (const row of placements({ ...board, gateway: null })) if (row.lane === lane) moves[row.key] = to
  }
  const lanes = item
    ? board.lanes.map((z) => (z === lane ? item : z))
    : board.lanes.filter((z) => z !== lane)
  return { ...board, lanes, moves, pendingMoves }
}
export function describePort(p: Pick<Placement, 'actual' | 'guest' | 'port'>) {
  if (p.actual) return segmentTitle(p.actual)
  if (!p.port) return p.guest.ports === null ? tr('Configuration non lue') : tr('Aucune carte déclarée')
  return [
    p.port.bridge || tr('Bridge inconnu'),
    p.port.trunk ? tr('Trunk à vérifier') : tr('VLAN inconnu'),
  ].join(' · ')
}
export function review(report: Report) {
  const checks: { name: string; evidence: string; action: string }[] = []
  for (const g of report.guests) {
    if (g.kind === 'CT' && g.unprivileged === false)
      checks.push({
        name: 'CT ' + g.id + ' · ' + g.name,
        evidence: tr('CT privilégié · unprivileged=0'),
        action: tr(
          'Vérifie pourquoi il exige ce mode. Avant une migration vers un CT non privilégié, teste la restauration et les droits des volumes sur une copie.',
        ),
      })
    for (const p of g.ports ?? [])
      if (p.firewall === false && report.firewall?.datacenter !== false)
        checks.push({
          name: g.kind + ' ' + g.id + ' · ' + g.name + ' · ' + p.nic,
          evidence: tr('Filtre de la carte désactivé · firewall=0'),
          action: tr(
            'Vérifie où ce flux est filtré et quelles règles Proxmox seraient appliquées. Sur une VM routeur, ce choix peut être volontaire.',
          ),
        })
  }
  return checks
}
export function summary(b: Board) {
  return {
    format: 'pve-manager-plan-v1',
    source: b.origin,
    host: b.report.name,
    opnsense: b.gateway === undefined ? tr('non confirmé') : b.gateway,
    zones: b.lanes,
    attachments: placements(b).map((p) => ({
      id: p.guest.id,
      name: p.guest.name,
      kind: p.guest.kind,
      nic: p.port?.nic ?? null,
      observed: describePort(p),
      target: p.lane ?? null,
      comparison: tr(p.state),
    })),
    checks: review(b.report),
  }
}
