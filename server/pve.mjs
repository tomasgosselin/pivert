import https from 'node:https'
import { readFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { dataDir } from './projects.mjs'
import { caption, cleanMeta, ensure, isId } from '../src/projects.ts'
import { parseReport, observed, placements, segmentKey } from '../src/exploration.ts'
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
        firewall: flag(fields.firewall),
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
  return { ...g, ports, disks, unprivileged: g.kind === 'CT' ? flag(cfg.unprivileged) : null }
}
export async function collect(profile, get) {
  const resources = await get('/cluster/resources')
  ensure(Array.isArray(resources))
  const rows = resources.filter((r) => r.node === profile.node)
  const node = rows.find((r) => r.type === 'node')
  ensure(node && node.status !== 'offline')
  const report = parseReport(JSON.stringify(rows))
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
  return { report, partial }
}
export function mergeReport(previous, report) {
  const old = previous?.board
  ensure(!old || old.report.name === report.name)
  const zones = new Map((old?.lanes ?? []).map((z) => [segmentKey(z), z]))
  for (const lane of observed(report))
    if (!zones.has(segmentKey(lane))) zones.set(segmentKey(lane), lane)
  const board = { origin: 'report', report, lanes: [...zones.values()], moves: {} }
  if (old) {
    const before = new Map(old.report.guests.map((g) => [g.id, g]))
    const same = (g) => before.get(g.id)?.kind === g.kind && before.get(g.id)?.name === g.name
    if (old.gateway === null || report.guests.some((g) => same(g) && g.id === old.gateway))
      board.gateway = old.gateway
    for (const p of placements({ ...board, gateway: null })) {
      if (same(p.guest) && Object.hasOwn(old.moves, p.key)) board.moves[p.key] = old.moves[p.key]
    }
  }
  return board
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
      const { report, partial } = await collect(profile, connect(profile))
      if (closed) return null
      const db = store(),
        previous = db.get(profile.id)
      const p = db.save({
        ...previous,
        id: profile.id,
        name: previous?.name ?? profile.name,
        meta: { ...previous?.meta, ...profile.meta },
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
      const p = profiles.find((p) => req.url === '/api/connections/' + p.id + '/sync')
      if (!p || req.method !== 'POST') return json(404, { error: 'Introuvable.' })
      const result = await sync(p)
      return json(result ? (result.failed ? 502 : 200) : 409, result ?? { error: 'Lecture en cours.' })
    },
    sync,
  }
}
