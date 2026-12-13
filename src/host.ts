export const inventoryCommand = '/usr/bin/pvesh get /cluster/resources --output-format json'
export const reportCommand = '/usr/bin/python3 -I -B - --live'
export const isTemplate = (value: unknown) => value === 1 || value === '1' || value === true

export type Disk = { slot: string; storage: string }
export type Store = {
  storage: string
  type: string
  content: string[]
  total: number | null
  used: number | null
  avail: number | null
  cached: boolean
  enabled: boolean | null
  active: boolean | null
  shared: boolean | null
}
type Table = {
  rules: number
  policies: Partial<Record<'INPUT' | 'FORWARD' | 'OUTPUT', 'ACCEPT' | 'DROP'>>
}
type Hook = { family: string; hook: string; policy: string }
export type Firewall = {
  datacenter: boolean | null
  host: boolean | null
  nftBackend: boolean | null
  ipv4: Table | null
  ipv6: Table | null
  nft: { rules: number; chains: Hook[] } | null
}
const obj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const label = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(s)
const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null)
const bit = (b: unknown) => (typeof b === 'boolean' ? b : null)
export function diskLinks(data: unknown): Disk[] | undefined {
  if (!Array.isArray(data)) return
  return data
    .slice(0, 512)
    .flatMap((d) =>
      obj(d) && label(d.slot) && label(d.storage) ? [{ slot: d.slot, storage: d.storage }] : [],
    )
}
export function stores(data: unknown): Store[] | undefined {
  if (!Array.isArray(data)) return
  const ids = new Set<string>()
  return data.slice(0, 1024).flatMap((row) => {
    if (!obj(row) || !label(row.storage) || ids.has(row.storage)) return []
    ids.add(row.storage)
    const raw =
      typeof row.content === 'string'
        ? row.content.split(',')
        : Array.isArray(row.content)
          ? row.content
          : []
    const content = raw.filter((c) => typeof c === 'string' && /^[a-z]{2,18}$/.test(c)).slice(0, 16)
    return [
      {
        storage: row.storage,
        type: label(row.type) ? row.type : '?',
        content,
        enabled: bit(row.enabled),
        active: bit(row.active),
        shared: bit(row.shared),
        used: count(row.used),
        total: count(row.total),
        avail: count(row.avail),
        cached: row.cached === true,
      },
    ]
  })
}
export function resourceStores(rows: Record<string, unknown>[], host: string) {
  const found = rows.filter((r) => r.type === 'storage' && r.node === host)
  if (!found.length) return
  return stores(
    found.map((r) => ({
      storage: r.storage,
      type: r.plugintype,
      content: r.content,
      cached: true,
      enabled: true,
      used: r.disk,
      total: r.maxdisk,
      active: r.status === 'available' ? true : r.status === 'unavailable' ? false : null,
      shared:
        r.shared === 1 || r.shared === '1'
          ? true
          : r.shared === 0 || r.shared === '0'
            ? false
            : bit(r.shared),
    })),
  )
}
function table(raw: unknown): Table | null {
  if (!obj(raw) || !obj(raw.policies)) return null
  const rules = count(raw.rules)
  if (rules === null) return null
  const policies: Table['policies'] = {}
  for (const key of ['INPUT', 'FORWARD', 'OUTPUT'] as const) {
    const value = raw.policies[key]
    if (value === 'ACCEPT' || value === 'DROP') policies[key] = value
  }
  return { rules, policies }
}
export function filterSummary(raw: unknown): Firewall | undefined {
  if (!obj(raw)) return
  let nft: Firewall['nft'] = null
  if (obj(raw.nft) && Array.isArray(raw.nft.chains)) {
    const rules = count(raw.nft.rules)
    const chains: Hook[] = []
    for (const c of raw.nft.chains.slice(0, 256)) {
      if (!obj(c)) continue
      const { family, hook, policy } = c
      if (
        typeof family === 'string' &&
        ['ip', 'ip6', 'inet', 'bridge', 'netdev', 'arp'].includes(family) &&
        typeof hook === 'string' &&
        ['input', 'output', 'forward'].includes(hook) &&
        (policy === 'accept' || policy === 'drop')
      )
        chains.push({ family, hook, policy })
    }
    if (rules !== null) nft = { rules, chains }
  }
  return {
    datacenter: bit(raw.datacenter),
    host: bit(raw.host),
    nftBackend: bit(raw.nftBackend),
    ipv4: table(raw.ipv4),
    ipv6: table(raw.ipv6),
    nft,
  }
}
export const gib = 2 ** 30
export function freeSpace(s: Store) {
  if (!s.cached) return s.avail
  if (!s.active || !s.total || s.used === null || s.used > s.total) return null
  return s.total - s.used
}
export function capacity(s: Store, kind: 'images' | 'rootdir', size: number) {
  if (s.enabled === false || s.active === false) return 'offline'
  if (s.content.length && !s.content.includes(kind)) return 'incompatible'
  const free = freeSpace(s)
  if (free != null && free < size * gib) return 'full'
  if (
    s.active !== true ||
    s.enabled !== true ||
    !s.content.length ||
    free === null ||
    !Number.isFinite(size) ||
    size <= 0
  )
    return 'unknown'
  return 'fits'
}

export function demoHost() {
  const storage = stores([
    {
      storage: 'local',
      type: 'dir',
      content: 'iso,vztmpl,backup',
      total: 96 * gib,
      used: 44 * gib,
      avail: 49 * gib,
      active: true,
      enabled: true,
      shared: false,
    },
    {
      storage: 'local-lvm',
      type: 'lvmthin',
      content: 'images,rootdir',
      total: 512 * gib,
      used: 382 * gib,
      avail: 130 * gib,
      active: true,
      enabled: true,
      shared: false,
    },
    {
      storage: 'data-zfs',
      type: 'zfspool',
      content: 'images,rootdir',
      total: 2048 * gib,
      used: 1860 * gib,
      avail: 188 * gib,
      active: true,
      enabled: true,
      shared: false,
    },
  ])
  const firewall = filterSummary({
    datacenter: true,
    host: true,
    nftBackend: false,
    ipv4: { rules: 126, policies: { INPUT: 'ACCEPT', FORWARD: 'ACCEPT', OUTPUT: 'ACCEPT' } },
    ipv6: { rules: 86, policies: { INPUT: 'ACCEPT', FORWARD: 'ACCEPT', OUTPUT: 'ACCEPT' } },
    nft: { rules: 0, chains: [] },
  })
  return { storage, firewall }
}
