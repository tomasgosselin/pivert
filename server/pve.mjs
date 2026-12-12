import { normalizeInfra } from '../src/infra.ts'
import { policy } from './operations.mjs'
import https from 'node:https'
import { readFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { dataDir } from './projects.mjs'
import { caption, cleanMeta, ensure, isId, mergeReport } from '../src/projects.ts'
import { parseReport } from '../src/exploration.ts'
import { filterSummary } from '../src/host.ts'

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/
const flag = (v) =>
  v === 0 || v === '0' || v === false ? false : v === 1 || v === '1' || v === true ? true : null
export function config(entry) {
  const url = new URL(entry.url)
  ensure(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/',
  )
  ensure(isId(entry.id) && identifier.test(entry.node) && /^[A-Z][A-Z0-9_]{2,100}$/.test(entry.tokenEnv))
  ensure(!entry.caFile || isAbsolute(entry.caFile))
  const every = entry.everyMinutes ?? 0
  const keep = entry.keep ?? 100
  ensure(
    Number.isInteger(every) &&
      every >= 0 &&
      every <= 10080 &&
      Number.isInteger(keep) &&
      keep >= 1 &&
      keep <= 1000,
  )
  return {
    routers: (entry.routers ?? [])
      .slice(0, 16)
      .map((r) => ({ ...backupConfig({ ...r, datastore: 'unused' }), name: caption(r.name) })),
    ops: policy(entry.operations, entry.tokenEnv),
    pbs: entry.pbs ? backupConfig(entry.pbs) : undefined,
    auditUsers: entry.auditUsers === true,
    id: entry.id,
    name: caption(entry.name),
    node: entry.node,
    meta: cleanMeta(entry.meta),
    url: url.origin,
    tokenEnv: entry.tokenEnv,
    caFile: entry.caFile,
    every,
    keep,
  }
}
export function readProfiles() {
  let raw
  try {
    raw = readFileSync(join(dataDir(), 'connections.json'), 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
  const list = JSON.parse(raw.replace(/^\uFEFF/, '')).map(config)
  ensure(new Set(list.map((p) => p.id)).size === list.length)
  return list
}
export function connection(profile) {
  const token = process.env[profile.tokenEnv]
  ensure(typeof token === 'string' && /^[^\s!=]+@[^\s!=]+![^\s!=]+=[^\s]+$/.test(token))
  const ca = profile.caFile ? readFileSync(profile.caFile) : undefined
  return (path) =>
    request(profile.url + '/api2/json' + path, {
      ca,
      headers: { Authorization: 'PVEAPIToken=' + token },
    }).then((value) => value.data)
}
export function request(url, options) {
  return new Promise((ok, fail) => {
    const req = https.request(
      url,
      { ...options, rejectUnauthorized: true, signal: AbortSignal.timeout(15000) },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.destroy()
          fail(new Error('HTTP ' + res.statusCode))
          return
        }
        let size = 0
        const data = []
        res.on('error', fail)
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > 4 * 1024 * 1024) {
            res.destroy(new Error('Size limit'))
            return
          }
          data.push(chunk)
        })
        res.on('end', () => {
          try {
            ok(JSON.parse(Buffer.concat(data).toString()))
          } catch {
            fail(new Error('Invalid response'))
          }
        })
      },
    )
    req.on('error', fail)
    req.end(options.body)
  })
}
function parseGuest(g, cfg) {
  ensure(cfg && typeof cfg === 'object' && !Array.isArray(cfg))
  const ports = [],
    disks = []
  for (const [key, value] of Object.entries(cfg)) {
    if (typeof value !== 'string') continue
    if (/^net\d{1,3}$/.test(key)) {
      const fields = Object.fromEntries(
        value
          .split(',')
          .filter((s) => s.includes('='))
          .map((s) => s.split('=')),
      )
      ports.push({
        nic: key,
        bridge: fields.bridge ?? null,
        tag: fields.tag == null ? null : Number(fields.tag),
        trunk: !!fields.trunks,
        // Proxmox filters a card only when it carries firewall=1: none on a card that was read is 0.
        firewall: flag(fields.firewall ?? 0),
      })
    }
    if (
      /^(?:rootfs|mp\d+|(?:scsi|sata|virtio|ide)\d+|efidisk0|tpmstate0)$/.test(key) &&
      !value.includes('media=cdrom')
    ) {
      const volume = value.match(/^(?:volume=|file=)?([a-zA-Z][\w.-]*):/)
      if (volume) disks.push({ slot: key, storage: volume[1] })
    }
  }
  // Proxmox writes this key for unprivileged CTs only: none in a config that was read is 0.
  return { ...g, ports, disks, unprivileged: g.kind === 'CT' ? flag(cfg.unprivileged ?? 0) : null }
}
export async function router(profile, read = request) {
  const token = process.env[profile.tokenEnv]
  ensure(typeof token === 'string' && /^[^:\s]+:[^\s]+$/.test(token))
  const data = await read(profile.url + '/api/interfaces/overview/interfaces_info', {
    ca: profile.caFile ? readFileSync(profile.caFile) : undefined,
    headers: { Authorization: 'Basic ' + Buffer.from(token).toString('base64') },
  })
  ensure(Array.isArray(data.rows))
  return data.rows.slice(0, 512).map((v) => ({
    name: v.description || v.device,
    status: v.status,
    address: [v.addr4, v.addr6].filter(Boolean).join(' · ') || '—',
  }))
}
export async function inspectCluster(profile, optional, resources, backupReader = readPBS) {
  const base = '/nodes/' + profile.node
  const [state, jobs, version, updates, users, acl, snapshots] = await Promise.all([
    optional('/cluster/status'),
    optional('/cluster/backup'),
    optional(base + '/version'),
    optional(base + '/apt/update'),
    profile.auditUsers ? optional('/access/users') : null,
    profile.auditUsers ? optional('/access/acl') : null,
    profile.pbs ? backupReader(profile.pbs).catch(() => null) : null,
  ])
  const cluster = Array.isArray(state) ? state.find((row) => row.type === 'cluster') : null
  const routers = await Promise.all(
    (profile.routers ?? []).map(async (r) => ({
      name: r.name,
      interfaces: await router(r).catch(() => null),
    })),
  )
  return normalizeInfra({
    routers,
    cluster: cluster?.name,
    quorate: flag(cluster?.quorate),
    nodes: Array.isArray(state)
      ? state.filter((n) => n.type === 'node').map((n) => ({ name: n.name, online: flag(n.online) }))
      : [],
    jobs: Array.isArray(jobs)
      ? jobs
          .filter((j) => !j.node || j.node === profile.node)
          .map((j) => ({
            node: j.node ?? '*',
            schedule: j.schedule ?? j.starttime,
            enabled: flag(j.enabled),
            storage: j.storage,
          }))
      : null,
    pbs: !!profile.pbs,
    age: profile.pbs?.age,
    snapshots: Array.isArray(snapshots)
      ? snapshots
          .filter((s) => ['ct', 'vm'].includes(s['backup-type']) && /^\d+$/.test(s['backup-id']))
          .map((s) => ({
            kind: s['backup-type'] === 'ct' ? 'CT' : 'VM',
            vmid: Number(s['backup-id']),
            time: s['backup-time'] * 1000,
            size: s.size,
            verified: s.verification?.state,
          }))
      : null,
    version: version?.version,
    updates: Array.isArray(updates) ? updates.length : null,
    users: Array.isArray(users) ? users.map((u) => ({ name: u.userid, enabled: flag(u.enable) })) : null,
    acl: Array.isArray(acl)
      ? acl.map((a) => ({ role: a.roleid, scope: a.path, subject: a.ugid }))
      : null,
    templates: resources
      .filter((r) => flag(r.template) && r.node === profile.node)
      .map((r) => ({ name: r.name, id: r.vmid, type: r.type })),
    sdn: resources
      .filter((r) => r.type === 'sdn' || r.type === 'network')
      .map((r) => r.sdn ?? r.network),
  })
}
export function backupConfig(p) {
  const url = new URL(p.url)
  ensure(
    url.protocol === 'https:' &&
      url.pathname === '/' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
  )
  ensure(identifier.test(p.datastore) && /^[A-Z][A-Z0-9_]{2,100}$/.test(p.tokenEnv))
  ensure(!p.caFile || isAbsolute(p.caFile))
  ensure(!p.namespace || p.namespace.split('/').every((s) => identifier.test(s)))
  return { ...p, url: url.origin }
}
async function readPBS(p) {
  const token = process.env[p.tokenEnv]
  ensure(typeof token === 'string' && /^[^\s!:]+@[^\s!:]+![^\s!:]+:[^\s]+$/.test(token))
  const path =
    '/api2/json/admin/datastore/' +
    p.datastore +
    '/snapshots' +
    (p.namespace ? '?ns=' + encodeURIComponent(p.namespace) : '')
  const result = await request(p.url + path, {
    ca: p.caFile ? readFileSync(p.caFile) : undefined,
    headers: { Authorization: 'PBSAPIToken=' + token },
  })
  return result.data
}
export async function collect(profile, get) {
  const resources = await get('/cluster/resources')
  ensure(Array.isArray(resources))
  const rows = resources.filter((r) => r.node === profile.node)
  const node = rows.find((r) => r.type === 'node')
  ensure(node && node.status !== 'offline')
  const report = parseReport(JSON.stringify(rows))
  report.collectedAt = Date.now()
  const base = '/nodes/' + profile.node
  const optional = (path) => get(path).catch(() => null)
  const [dc, local] = await Promise.all([
    optional('/cluster/firewall/options'),
    optional(base + '/firewall/options'),
  ])
  report.firewall = filterSummary({
    datacenter: flag(dc?.enable),
    host: flag(local?.enable),
    nftBackend: flag(local?.nftables),
  })
  let index = 0,
    partial = 0
  const deadline = Date.now() + 120000
  async function worker() {
    while (index < report.guests.length) {
      const i = index++,
        g = report.guests[i]
      if (Date.now() > deadline) {
        partial++
        continue
      }
      const path = base + '/' + (g.kind === 'VM' ? 'qemu' : 'lxc') + '/' + g.id + '/config?current=1'
      try {
        report.guests[i] = parseGuest(g, await get(path))
      } catch {
        partial++
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, report.guests.length) }, worker))
  const infra = await inspectCluster(profile, optional, resources)
  return { report, partial, infra }
}

export function collector(profiles, store, connect = connection, onEvent = () => {}) {
  const states = new Map(
    profiles.map((p) => [p.id, { busy: false, last: null, partial: null, failed: false }]),
  )
  const timers = []
  let closed = false
  async function sync(profile) {
    const state = states.get(profile.id)
    if (closed || state.busy) return null
    state.busy = true
    try {
      const { report, partial, infra } = await collect(profile, connect(profile))
      if (closed) return null
      const db = store(),
        previous = db.get(profile.id)
      // The client is an access boundary. A sync must never transfer a project.
      state.clientConflict =
        !!previous && profile.meta?.client !== undefined && previous.meta?.client !== profile.meta.client
      ensure(!state.clientConflict)
      const p = db.save({
        ...previous,
        infra,
        id: profile.id,
        name: previous?.name ?? profile.name,
        meta: { cluster: infra.cluster ?? undefined, ...previous?.meta, ...profile.meta },
        rev: previous?.rev ?? 0,
        saved: 0,
        keep: previous?.keep ?? profile.keep,
        board: mergeReport(previous, report),
      })
      ensure(p)
      Object.assign(state, { failed: false, last: p.saved, partial })
      onEvent(profile, previous, p)
      return { rev: p.rev, partial }
    } catch {
      state.failed = true
      state.last = Date.now()
      onEvent(profile, null, null)
      return { failed: true }
    } finally {
      state.busy = false
    }
  }
  return {
    start() {
      for (const p of profiles)
        if (p.every) {
          void sync(p)
          timers.push(setInterval(() => void sync(p), p.every * 60000).unref())
        }
    },
    close() {
      closed = true
      timers.forEach(clearInterval)
    },
    status: () =>
      profiles.map(({ id, name, node, every }) => ({ id, name, node, every, ...states.get(id) })),
    async route(req, json) {
      if (req.url === '/api/connections' && req.method === 'GET') return json(200, this.status())
      const live = profiles.find((p) => req.url === '/api/connections/' + p.id + '/live')
      if (live && req.method === 'POST') {
        try {
          const all = await connect(live)('/cluster/resources')
          ensure(Array.isArray(all))
          const rows = all.filter((r) => r.node === live.node)
          ensure(rows.some((r) => r.type === 'node' && r.status === 'online'))
          return json(200, parseReport(JSON.stringify(rows)))
        } catch {
          return json(502, {})
        }
      }
      const p = profiles.find((p) => req.url === '/api/connections/' + p.id + '/sync')
      if (!p || req.method !== 'POST') return json(404, { error: 'Introuvable.' })
      const result = await sync(p)
      return json(result ? (result.failed ? 502 : 200) : 409, result ?? { error: 'Lecture en cours.' })
    },
    sync,
  }
}
