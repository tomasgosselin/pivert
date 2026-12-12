import type { Project } from './projects.ts'
import { freeSpace } from './host.ts'
import { observed, segmentKey, type Lane } from './exploration.ts'
import { l } from './locale.ts'
export const fieldNames = () => ({
  client: l('Client', 'Customer'),
  site: l('Site', 'Site'),
  dc: 'Datacenter',
  cluster: 'Cluster',
  folder: l('Dossier', 'Folder'),
  tags: l('Étiquettes', 'Tags'),
})
type Host = Pick<Project, 'id' | 'name' | 'saved' | 'meta'> & { board: Pick<Project['board'], 'report'> }
export function matchProjects<T extends Host>(projects: T[], query: string, client: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const contains = (s: string) => words.every((w) => s.toLowerCase().includes(w))
  return projects.flatMap((p) => {
    if (client && client !== p.meta?.client) return []
    const { name, guests } = p.board.report
    const base = [p.name, name, ...Object.values(p.meta ?? {})].join(' ')
    const matches = words.length
      ? guests.filter((g) =>
          contains(
            [base, g.name, g.kind, g.id, ...(g.ports ?? []).map((n) => n.bridge + ' ' + n.tag)].join(
              ' ',
            ),
          ),
        )
      : []
    return contains(base) || matches.length ? [{ p, matches }] : []
  })
}
export function consolidate<T extends Host>(projects: T[]) {
  const hosts = new Map<string, T>()
  // A restored copy of a node must not inflate capacity inside the same scope.
  for (const p of projects) {
    const m = p.meta
    const key = JSON.stringify([
      m?.client || '',
      m?.site || '',
      m?.dc || '',
      m?.cluster || '',
      p.board.report.name,
    ])
    if ((hosts.get(key)?.saved ?? -1) < p.saved) hosts.set(key, p)
  }
  let vm = 0,
    ct = 0,
    free = 0,
    known = 0,
    ram = 0,
    ramKnown = 0
  const stores = new Set<string>()
  const networks = new Map<string, { title: string; hosts: T[]; key: string; lane: Lane }>()
  for (const p of hosts.values()) {
    const m = p.meta,
      r = p.board.report
    for (const g of r.guests)
      if (g.kind === 'VM') vm++
      else ct++
    if (r.metrics?.maxmem != null && r.metrics.mem != null && r.metrics.maxmem >= r.metrics.mem) {
      ramKnown++
      ram += r.metrics.maxmem - r.metrics.mem
    }
    const scope = [m?.client, m?.site, m?.dc, m?.cluster]
    for (const s of r.storage ?? []) {
      const bytes = freeSpace(s)
      if (bytes === null || bytes < 0 || s.active === false || s.enabled === false) continue
      const key = JSON.stringify([...(s.shared && m?.cluster ? scope : [p.id]), s.storage])
      if (stores.has(key)) continue
      stores.add(key)
      known++
      free += bytes
    }
    for (const lane of observed(r)) {
      const key = JSON.stringify([...scope, segmentKey(lane)])
      const group = networks.get(key) ?? {
        key,
        lane,
        title: [...scope, lane.name].filter(Boolean).join(' / '),
        hosts: [] as T[],
      }
      group.hosts.push(p)
      networks.set(key, group)
    }
  }
  return {
    hosts: hosts.size,
    vm,
    ct,
    free: known ? free : null,
    ram: ramKnown ? ram : null,
    networks: [...networks.values()].filter((g) => g.hosts.length > 1),
  }
}
