import { normalizePolicy, type Policy } from './compliance.ts'
import { cleanPlan, type Lease } from './ipam.ts'
import { normalizeInfra, type Infra } from './infra.ts'
import { l } from './locale.ts'
import {
  observed,
  collectionTime,
  type Report,
  type Guest,
  metrics,
  normalizeReport,
  placements,
  segmentKey,
  validBridge,
  validTag,
  type Board,
} from './exploration.ts'
import { stores, filterSummary } from './host.ts'

export const projectFormat = 'pivert-project-v1'
export const projectLimit = 8 * 1024 * 1024
export const fields = ['client', 'site', 'dc', 'cluster', 'folder', 'tags'] as const
export type Meta = Partial<Record<(typeof fields)[number], string>>
export function cleanMeta(raw: Meta = {}) {
  const out: Meta = {}
  for (const field of fields) if (raw[field]?.trim()) out[field] = caption(raw[field])
  return out
}
export type Project = {
  policy?: Policy
  infra?: Infra
  restores?: { vmid: number; ok: boolean; at: number }[]
  addresses?: Lease[]
  meta?: Meta
  id: string
  rev: number
  saved: number
  name: string
  keep: number
  auto: boolean
  board: Board
}
export function mergeReport(previous: Pick<Project, 'board'> | null, report: Report) {
  const old = previous?.board
  ensure(!old || old.report.name === report.name)
  const zones = new Map((old?.lanes ?? []).map((z) => [segmentKey(z), z]))
  for (const lane of observed(report))
    if (!zones.has(segmentKey(lane))) zones.set(segmentKey(lane), lane)
  const board: Board = { origin: 'report', report, lanes: [...zones.values()], moves: {} }
  if (old) {
    const before = new Map(old.report.guests.map((g) => [g.id, g]))
    const same = (g: Guest) => before.get(g.id)?.kind === g.kind && before.get(g.id)?.name === g.name
    if (old.gateway === null || report.guests.some((g) => same(g) && g.id === old.gateway))
      board.gateway = old.gateway
    const targets = { ...old.pendingMoves, ...old.moves }
    const unread = new Set(
      report.guests.filter((g) => same(g) && g.ports === null).map((g) => String(g.id)),
    )
    for (const [k, v] of Object.entries(targets)) {
      if (unread.has(k.split('/')[0]) && !k.endsWith('/?')) {
        board.pendingMoves ??= {}
        board.pendingMoves[k] = v
      }
    }
    for (const p of placements({ ...board, gateway: null })) {
      if (same(p.guest) && Object.hasOwn(targets, p.key)) board.moves[p.key] = targets[p.key]
    }
  }
  return board
}
export function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error(l('Projet invalide ou incompatible.', 'Invalid or incompatible project.'))
}
export const isId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
export function caption(v: unknown) {
  ensure(
    typeof v === 'string' &&
      v.trim() &&
      v.length <= 100 &&
      !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(v),
  )
  return v.trim()
}
// Only preserve recognized fields. A file can never declare itself a trusted demo.
export function cleanBoard(b: Board): Board {
  ensure(b?.report && Array.isArray(b.lanes) && b.lanes.length <= 10000)
  const report = normalizeReport(b.report.name, b.report.guests)
  if (b.report.sample === true || b.origin === 'example') report.sample = true
  report.collectedAt = collectionTime(b.report.collectedAt)
  report.metrics = metrics(b.report.metrics)
  report.storage = stores(b.report.storage)
  report.firewall = filterSummary(b.report.firewall)
  const segments = new Set<string>()
  const lanes = b.lanes.map((zone) => {
    ensure(validBridge(zone?.bridge) && (zone.tag === null || validTag(zone.tag)))
    const key = segmentKey(zone)
    ensure(!segments.has(key))
    segments.add(key)
    return { name: caption(zone.name), bridge: zone.bridge, tag: zone.tag }
  })
  const gateway = b.gateway
  ensure(gateway == null || report.guests.some((g) => g.id === gateway && g.kind === 'VM'))
  const board: Board = {
    origin: b.origin === 'drawing' && !report.guests.length ? 'drawing' : 'report',
    report,
    lanes,
    gateway,
    moves: {},
  }
  const keys = new Set(placements({ ...board, gateway: null }).map((p) => p.key))
  ensure(b.moves && typeof b.moves === 'object' && !Array.isArray(b.moves))
  for (const [key, value] of Object.entries(b.moves)) {
    ensure(keys.has(key) && (value === '' || segments.has(value)))
    board.moves[key] = value
  }
  if (b.pendingMoves !== undefined) {
    ensure(b.pendingMoves && typeof b.pendingMoves === 'object' && !Array.isArray(b.pendingMoves))
    const unread = new Set(report.guests.filter((g) => g.ports === null).map((g) => String(g.id)))
    for (const [key, value] of Object.entries(b.pendingMoves)) {
      ensure(/^\d{3,9}\/net\d{1,3}$/.test(key) && unread.has(key.split('/')[0]))
      ensure(value === '' || segments.has(value))
      board.pendingMoves ??= {}
      board.pendingMoves[key] = value
    }
  }
  return board
}
export function normalizeProject(p: Project): Project {
  ensure(isId(p?.id) && Number.isSafeInteger(p.rev) && p.rev >= 0)
  ensure(Number.isInteger(p.keep) && p.keep >= 1 && p.keep <= 1000)
  ensure(Number.isSafeInteger(p.saved) && p.saved >= 0 && p.saved < 8640000000000000)
  const result = {
    id: p.id,
    rev: p.rev,
    saved: p.saved,
    name: caption(p.name),
    policy: normalizePolicy(p.policy),
    meta: cleanMeta(p.meta),
    addresses: cleanPlan(p.addresses),
    ...(p.infra ? { infra: normalizeInfra(p.infra) } : {}),
    restores: Array.isArray(p.restores)
      ? p.restores
          .slice(0, 100)
          .filter(
            (r) =>
              r &&
              Number.isSafeInteger(r.at) &&
              r.at > 0 &&
              r.at < 8640000000000000 &&
              typeof r.ok === 'boolean' &&
              Number.isSafeInteger(r.vmid),
          )
          .map(({ vmid, ok, at }) => ({ vmid, ok, at }))
      : [],
    auto: p.auto === true,
    keep: p.keep,
    board: cleanBoard(p.board),
  }
  ensure(new TextEncoder().encode(JSON.stringify(result)).length <= projectLimit)
  return result
}
export function importProject(text: string): Project {
  ensure(new TextEncoder().encode(text).length <= projectLimit * 2)
  const parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  ensure(parsed?.format === projectFormat)
  return normalizeProject({ ...parsed.project, id: crypto.randomUUID(), rev: 0, saved: 0, auto: false })
}
export function conflict() {
  return new Error(
    l(
      'Ce projet a changé. Recharge le parc avant de réessayer.',
      'Project changed. Reload the fleet and try again.',
    ),
  )
}
export function advance(p: Project, head: number) {
  const next = normalizeProject(p)
  if (next.rev !== head) throw conflict()
  return { ...next, rev: head + 1, saved: Date.now() }
}
