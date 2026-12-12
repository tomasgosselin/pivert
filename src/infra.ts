import type { Project } from './projects.ts'

export type Snapshot = {
  kind: 'VM' | 'CT'
  vmid: number
  time: number
  size: number | null
  verified: string | null
}
export type Infra = {
  cluster: string | null
  quorate: boolean | null
  nodes: { name: string; online: boolean | null }[]
  jobs: { storage: string; schedule: string; enabled: boolean | null; node: string }[] | null
  snapshots: Snapshot[] | null
  age: number
  pbs: boolean
  version: string | null
  updates: number | null
  users: { name: string; enabled: boolean | null }[] | null
  acl: { scope: string; role: string; subject: string }[] | null
  templates: { type: string; name: string; id: number }[]
  routers?: { name: string; interfaces: { name: string; status: string; address: string }[] | null }[]
  sdn: string[]
}
const label = (v: unknown) =>
  typeof v === 'string' && v.length <= 120 && !/[\x00-\x1f]/.test(v) ? v : '?'
const flag = (v: unknown) => (v === true || v === false ? v : null)
function rows<T>(a: T[] | null | undefined) {
  return Array.isArray(a) ? a.filter(Boolean).slice(0, 20000) : null
}
export function normalizeInfra(i?: Infra): Infra | undefined {
  if (!i) return
  return {
    cluster: i.cluster ? label(i.cluster) : null,
    quorate: flag(i.quorate),
    nodes: rows(i.nodes)?.map((v) => ({ name: label(v.name), online: flag(v.online) })) ?? [],
    jobs:
      rows(i.jobs)?.map((j) => ({
        node: label(j.node),
        storage: label(j.storage),
        schedule: label(j.schedule),
        enabled: flag(j.enabled),
      })) ?? null,
    age: Number.isInteger(i.age) && i.age >= 1 && i.age <= 365 ? i.age : 7,
    pbs: i.pbs === true,
    snapshots:
      rows(i.snapshots)
        ?.filter(
          (s) =>
            ['VM', 'CT'].includes(s.kind) &&
            Number.isSafeInteger(s.vmid) &&
            Number.isSafeInteger(s.time) &&
            s.time > 0 &&
            s.time < 8640000000000000,
        )
        .map((s) => ({
          kind: s.kind,
          vmid: s.vmid,
          time: s.time,
          size:
            typeof s.size === 'number' && Number.isSafeInteger(s.size) && s.size >= 0 ? s.size : null,
          verified: s.verified ? label(s.verified) : null,
        }))
        .sort((a, b) => b.time - a.time) ?? null,
    version: i.version ? label(i.version) : null,
    updates: Number.isSafeInteger(i.updates) ? i.updates : null,
    users: rows(i.users)?.map((u) => ({ name: label(u.name), enabled: flag(u.enabled) })) ?? null,
    acl:
      rows(i.acl)?.map((a) => ({
        role: label(a.role),
        scope: label(a.scope),
        subject: label(a.subject),
      })) ?? null,
    templates:
      rows(i.templates)
        ?.filter((t) => Number.isSafeInteger(t.id))
        .map((t) => ({ name: label(t.name), id: t.id, type: label(t.type) })) ?? [],
    routers:
      rows(i.routers)
        ?.slice(0, 16)
        .map((r) => ({
          name: label(r.name),
          interfaces:
            rows(r.interfaces)?.map((v) => ({
              name: label(v.name),
              status: label(v.status),
              address: label(v.address),
            })) ?? null,
        })) ?? [],
    sdn: rows(i.sdn)?.map(label) ?? [],
  }
}
export function coverage(p: Project, now = Date.now()) {
  const i = p.infra
  if (!i?.snapshots) return null
  const latest = new Map<string, Snapshot>()
  for (const s of i.snapshots) {
    const key = s.kind + s.vmid
    if (!latest.has(key) && s.time <= now) latest.set(key, s)
  }
  return p.board.report.guests.map((g) => {
    const copy = latest.get(g.kind + g.id)
    return { g, copy, stale: !copy || now - copy.time > i.age * 86400000 }
  })
}
