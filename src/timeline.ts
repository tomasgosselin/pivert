import { controls } from './compliance.ts'
import { l } from './locale.ts'
import { placements, review, segmentKey, type Board, type Guest } from './exploration.ts'
import type { Project } from './projects.ts'

export function audit(board: Board, p?: Project) {
  const issues = review(board.report)
  const fw = board.report.firewall
  for (const [name, flag] of [
    ['Datacenter', fw?.datacenter],
    [board.report.name, fw?.host],
  ] as const) {
    if (flag === false)
      issues.push({
        name,
        evidence: l('Filtrage désactivé', 'Filtering disabled'),
        action: l(
          'Contrôle la politique de filtrage prévue à ce niveau.',
          'Check intended filtering policy at this level.',
        ),
      })
  }
  for (const p of placements(board)) {
    if (p.state === 'Écart')
      issues.push({
        name: p.guest.name + ' · ' + p.port?.nic,
        evidence: l('Segment différent de la cible', 'Segment differs from target'),
        action: l(
          'Vérifie le bridge et le VLAN souhaités avant une migration.',
          'Check target bridge and VLAN before migration.',
        ),
      })
  }
  if (p) for (const issue of controls(p)) issues.push(issue)
  return issues
}
export function sample(p: Project) {
  const r = p.board.report
  const stores = r.storage?.filter((s) => s.active !== false && s.total && s.used !== null) ?? []
  const total = stores.reduce((n, s) => n + s.total!, 0)
  const used = stores.reduce((n, s) => n + s.used!, 0)
  const m = r.metrics
  return {
    rev: p.rev,
    saved: p.saved,
    guests: r.guests.length,
    population: r.guests
      .map((g) => g.kind + g.id)
      .sort()
      .join(','),
    issues: audit(p.board, p).length,
    cpu: m?.cpu != null ? 100 * m.cpu : null,
    ram: m?.maxmem && m.mem != null ? (100 * m.mem) / m.maxmem : null,
    storage: total ? (100 * used) / total : null,
    inbound: r.guests.reduce((n, g) => n + (g.metrics?.netin ?? 0), 0),
    outbound: r.guests.reduce((n, g) => n + (g.metrics?.netout ?? 0), 0),
    trafficKnown:
      r.guests.length > 0 && r.guests.every((g) => g.metrics?.netin != null && g.metrics.netout != null),
  }
}
// Keep search, VLAN maps and IPAM conflict detection usable without loading
// the full project. An overview must never be accepted as a writable Project.
export function overview(p: Project) {
  const { id, rev, saved, name, meta, addresses } = p
  const { cpu, ram, storage, issues } = sample(p)
  const report = p.board.report
  return {
    id,
    rev,
    saved,
    name,
    meta,
    addresses,
    cpu,
    ram,
    storage,
    issues,
    cluster: p.infra ? (p.infra.cluster ?? report.name) : undefined,
    board: {
      report: {
        name: report.name,
        metrics: report.metrics,
        storage: report.storage,
        guests: report.guests.map(({ id, name, kind, ports, unprivileged }) => ({
          id,
          name,
          kind,
          ports,
          unprivileged,
        })),
      },
    },
  }
}
export type Overview = ReturnType<typeof overview>

// Require multiple observations over at least one full day. Forecast in days.
export function forecast(data: Point[], key: 'storage' | 'ram') {
  const points = data
    .filter((r) => r[key] != null)
    .slice(0, 120)
    .reverse()
  if (points.length < 3) return null
  const first = points[0],
    last = points.at(-1)!
  const days = (last.saved - first.saved) / 86400000
  if (days < 1) return null
  const avgX = points.reduce((s, p) => s + (p.saved - first.saved) / 86400000, 0) / points.length
  const avgY = points.reduce((s, p) => s + p[key]!, 0) / points.length
  let numerator = 0,
    denominator = 0
  for (const p of points) {
    const x = (p.saved - first.saved) / 86400000 - avgX
    numerator += x * (p[key]! - avgY)
    denominator += x * x
  }
  const slope = numerator / denominator
  if (!(slope > 0)) return null
  return Math.max(0, Math.ceil((100 - last[key]!) / slope))
}
export function chart(rows: Point[]) {
  return rows.map((r, i) => {
    const prev = rows[i + 1]
    function rate(field: 'inbound' | 'outbound') {
      if (
        !r.trafficKnown ||
        !prev?.trafficKnown ||
        !r.population ||
        r.population !== prev.population ||
        r.guests !== prev.guests ||
        r.saved <= prev.saved ||
        r[field] < prev[field]
      )
        return null
      return ((r[field] - prev[field]) * 8000) / (r.saved - prev.saved) / 1e6
    }
    return { ...r, rx: rate('inbound'), tx: rate('outbound') }
  })
}
export type Point = ReturnType<typeof sample>
export type Change = {
  kind: 'add' | 'remove' | 'change' | 'unknown'
  target: string
  field: string
  before: string
  after: string
}
const label = (v: unknown) =>
  v == null || v === 'unknown'
    ? '?'
    : typeof v === 'boolean'
      ? v
        ? l('Oui', 'Yes')
        : l('Non', 'No')
      : String(v)
const guest = (g: Guest) => g.kind + ' ' + g.id + ' · ' + g.name
function keyed<T>(items: T[], key: (item: T) => string) {
  return new Map(items.map((item) => [key(item), item]))
}
export function diff(a: Board, b: Board) {
  const out: Change[] = []
  function compare(target: string, field: string, oldValue: unknown, newValue: unknown) {
    const before = label(oldValue),
      after = label(newValue)
    if (before !== after)
      out.push({
        kind: before === '?' || after === '?' ? 'unknown' : 'change',
        target,
        field,
        before,
        after,
      })
  }
  function pairs<T>(
    left: T[],
    right: T[],
    key: (v: T) => string,
    field: string,
    name: (v: T) => string,
    each: (prev: T, next: T) => void,
  ) {
    const old = keyed(left, key),
      now = keyed(right, key)
    for (const [k, item] of old) {
      const n = now.get(k)
      if (n) each(item, n)
      else out.push({ kind: 'remove', target: name(item), field, before: name(item), after: '—' })
    }
    for (const [k, item] of now)
      if (!old.has(k))
        out.push({ kind: 'add', target: name(item), field, before: '—', after: name(item) })
  }
  const tag = (v: unknown) => (v === null ? l('sans tag', 'untagged') : v)
  const x = a.report,
    y = b.report
  compare(y.name, 'OPNsense', a.gateway === null ? '—' : a.gateway, b.gateway === null ? '—' : b.gateway)
  compare(y.name, 'Firewall · DC', x.firewall?.datacenter, y.firewall?.datacenter)
  compare(y.name, 'Firewall · ' + y.name, x.firewall?.host, y.firewall?.host)
  pairs(
    x.guests,
    y.guests,
    (g) => g.kind + g.id,
    'Instance',
    guest,
    (old, now) => {
      const name = guest(now)
      compare(name, l('Nom', 'Name'), old.name, now.name)
      compare(name, 'unprivileged', old.unprivileged, now.unprivileged)
      for (const key of ['maxcpu', 'maxmem', 'maxdisk', 'status', 'hastate'] as const)
        compare(name, key, old.metrics?.[key], now.metrics?.[key])
      if (old.disks && now.disks)
        pairs(
          old.disks,
          now.disks,
          (d) => d.slot,
          l('Disque', 'Disk'),
          (d) => name + ' · ' + d.slot + ' / ' + d.storage,
          (u, v) => compare(name, v.slot, u.storage, v.storage),
        )
      if (!old.ports || !now.ports) {
        compare(name, l('Interfaces lues', 'Read interfaces'), old.ports?.length, now.ports?.length)
        return
      }
      pairs(
        old.ports,
        now.ports,
        (p) => p.nic,
        'Interface',
        (p) => name + ' · ' + p.nic,
        (u, v) => {
          const target = name + ' · ' + v.nic
          compare(target, 'VLAN', tag(u.tag), tag(v.tag))
          for (const key of ['bridge', 'trunk', 'firewall'] as const)
            compare(target, key, u[key], v[key])
        },
      )
    },
  )
  pairs(
    a.lanes,
    b.lanes,
    segmentKey,
    l('Zone cible', 'Target zone'),
    (z) => z.name + ' · ' + segmentKey(z),
    (u, v) => compare(segmentKey(v), l('Nom de zone', 'Zone name'), u.name, v.name),
  )
  const oldMoves = { ...a.pendingMoves, ...a.moves }
  const newMoves = { ...b.pendingMoves, ...b.moves }
  for (const k of new Set([...Object.keys(oldMoves), ...Object.keys(newMoves)]))
    compare(
      k,
      l('Affectation souhaitée', 'Desired placement'),
      oldMoves[k] ?? 'auto',
      newMoves[k] ?? 'auto',
    )
  return out
}
