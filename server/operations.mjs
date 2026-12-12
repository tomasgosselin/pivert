import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connection, request } from './pve.mjs'
import { ensure } from '../src/projects.ts'
import { readBody } from './projects.mjs'
const key = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/
const validate = (value, re = key) => {
  ensure(typeof value === 'string' && re.test(value))
  return value
}
const int = (n, min = 100, max = 999999999) => {
  ensure(Number.isInteger(n) && n >= min && n <= max)
  return n
}
export const actions = [
  'start',
  'shutdown',
  'reboot',
  'snapshot',
  'rollback',
  'clone',
  'migrate',
  'createVM',
  'createCT',
  'catalog',
]
export function policy(raw, tokenEnv) {
  if (!raw) return null
  const token = validate(raw.tokenEnv, /^[A-Z][A-Z_0-9]{2,100}$/)
  ensure(token !== tokenEnv && Array.isArray(raw.allow) && raw.allow.every((a) => actions.includes(a)))
  const clean = (list, re) => (list ?? []).map((s) => validate(s, re))
  const catalog = Object.fromEntries(
    Object.entries(raw.catalog ?? {}).map(([name, id]) => [validate(name), int(id)]),
  )
  return {
    token,
    allow: raw.allow,
    targets: clean(raw.targets),
    stores: clean(raw.stores),
    images: clean(raw.images, /^[a-zA-Z0-9][\w.-]*:(?:iso|vztmpl)\/[a-zA-Z0-9][\w.+-]{1,200}$/),
    catalog,
  }
}
function taskClient(profile) {
  const token = process.env[profile.ops.token]
  ensure(
    token &&
      /^[^\s!=]+@[^\s!=]+![^\s!=]+=[^\s]+$/.test(token) &&
      token !== process.env[profile.tokenEnv],
  )
  const ca = profile.caFile ? readFileSync(profile.caFile) : undefined
  return async (path, params) => {
    const body = params ? new URLSearchParams(params).toString() : undefined
    const headers = { Authorization: 'PVEAPIToken=' + token }
    if (params) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      headers['Content-Length'] = Buffer.byteLength(body)
    }
    const response = await request(profile.url + '/api2/json' + path, {
      ca,
      method: params ? 'POST' : 'GET',
      headers,
      body,
    })
    return response.data
  }
}
export async function plan(profile, input, get) {
  const { node, ops } = profile
  const action = input.action
  ensure(ops?.allow.includes(action))
  const base = '/nodes/' + validate(node)
  const resources = await get('/cluster/resources')
  const all = resources.filter((r) => ['qemu', 'lxc'].includes(r.type))
  ensure(resources.some((r) => r.type === 'node' && r.node === node && r.status === 'online'))
  const creating = ['createCT', 'createVM'].includes(action)
  const cloning = ['clone', 'catalog'].includes(action)
  const source =
    action === 'catalog' ? int(ops.catalog[validate(input.app)]) : creating ? null : int(input.vmid)
  const guest = all.find((g) => g.node === node && g.vmid === source)
  const kind = creating ? (action === 'createCT' ? 'lxc' : 'qemu') : guest?.type
  ensure(kind && (!guest?.template || cloning))
  const target = creating || cloning ? int(input.newid) : source
  if (creating || cloning) ensure(!all.some((g) => g.vmid === target))
  if (action === 'catalog') ensure(Number(guest?.template) === 1)
  const name =
    creating || cloning ? validate(input.name, /^[a-zA-Z][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]$/) : null
  const root = base + '/' + kind
  const path = root + '/' + source
  const before = guest ? await get(path + '/config?current=1') : null
  if (guest) ensure(typeof before?.digest === 'string' && before.digest.length > 0)
  const record = {
    action,
    node,
    source,
    target,
    kind,
    guest: guest?.name ?? null,
    status: guest?.status ?? null,
    digest: before?.digest ?? null,
  }
  if (creating) {
    const store = validate(input.store),
      image = input.image
    ensure(ops.stores.includes(store) && ops.images.includes(image))
    const disk = int(input.disk, 1, 4096)
    const pool = resources.find((r) => r.type === 'storage' && r.node === node && r.storage === store)
    ensure(pool?.status === 'available' && pool.maxdisk - pool.disk >= disk * 2 ** 30)
    const params = {
      vmid: target,
      cores: int(input.cores, 1, 64),
      memory: int(input.memory, 256, 262144),
    }
    if (kind === 'lxc') {
      ensure(image.includes(':vztmpl/'))
      Object.assign(params, {
        hostname: name,
        ostemplate: image,
        rootfs: store + ':' + disk,
        unprivileged: 1,
        start: 0,
      })
    } else {
      ensure(image.includes(':iso/'))
      Object.assign(params, {
        name,
        scsihw: 'virtio-scsi-pci',
        scsi0: store + ':' + disk,
        ide2: image + ',media=cdrom',
        boot: 'order=ide2;scsi0',
      })
    }
    return { ...record, path: root, params }
  }
  if (cloning)
    return {
      ...record,
      path: path + '/clone',
      params: { newid: target, full: 1, [kind === 'lxc' ? 'hostname' : 'name']: name },
    }
  if (action === 'migrate') {
    ensure(guest.status === 'stopped' && ops.targets.includes(input.target) && node !== input.target)
    ensure(resources.some((r) => r.type === 'node' && r.node === input.target && r.status === 'online'))
    return { ...record, path: path + '/migrate', params: { target: input.target } }
  }
  if (action === 'snapshot' || action === 'rollback') {
    const snapname = validate(input.snapshot, /^[A-Za-z][A-Za-z0-9_-]{1,39}$/)
    ensure(snapname !== 'current')
    const snapshots = await get(path + '/snapshot')
    const exists = snapshots.some((s) => s.name === snapname)
    if (action === 'snapshot') {
      ensure(!exists)
      return { ...record, path: path + '/snapshot', params: { snapname } }
    }
    ensure(exists && guest.status === 'stopped')
    return { ...record, path: path + '/snapshot/' + snapname + '/rollback', params: {} }
  }
  ensure(['start', 'shutdown', 'reboot'].includes(action))
  ensure(guest.status === (action === 'start' ? 'stopped' : 'running'))
  return { ...record, path: path + '/status/' + action, params: {} }
}
export function operations(
  profiles,
  enabled,
  log,
  reader = connection,
  writer = taskClient,
  now = Date.now,
) {
  const previews = new Map(),
    tasks = new Map(),
    pending = new Set()
  const select = (id) => profiles.find((p) => p.id === id && p.ops)
  function options() {
    return profiles
      .filter((p) => p.ops)
      .map((p) => {
        const { token, ...perms } = p.ops
        return { id: p.id, name: p.name, node: p.node, enabled, ...perms }
      })
  }
  async function preview(user, input) {
    const profile = select(input.id)
    ensure(profile)
    const command = await plan(profile, input, reader(profile))
    const confirm = command.action + ' ' + command.node + ' ' + command.target
    const id = randomUUID(),
      expires = now() + 120000
    for (const [k, v] of previews) if (v.expires <= now()) previews.delete(k)
    ensure(previews.size < 100)
    previews.set(id, { user, profile, input: structuredClone(input), command, confirm, expires })
    return { id, expires, command, confirm, enabled }
  }
  async function execute(user, { id, confirm }) {
    const saved = previews.get(id)
    ensure(enabled && saved && saved.user === user)
    previews.delete(id)
    const { profile, input, command } = saved
    ensure(saved.expires > now() && confirm === saved.confirm && !pending.has(profile.id))
    pending.add(profile.id)
    const label = [user, command.action, profile.node, command.source ?? '-', command.target].join(' · ')
    try {
      const current = await plan(profile, input, reader(profile))
      ensure(JSON.stringify(current) === JSON.stringify(command) && saved.expires > now())
      log(profile.id, 'request', label)
      const upid = await writer(profile)(command.path, command.params)
      ensure(
        typeof upid === 'string' && upid.startsWith('UPID:' + profile.node + ':') && upid.length < 512,
      )
      const task = randomUUID()
      if (tasks.size >= 100) tasks.delete(tasks.keys().next().value)
      tasks.set(task, { profile, upid, user, label })
      log(profile.id, 'task', label + ' · ' + upid)
      return { task, upid }
    } catch (error) {
      log(profile.id, 'unconfirmed', label)
      throw error
    } finally {
      pending.delete(profile.id)
    }
  }
  async function status(user, id) {
    const entry = tasks.get(id)
    ensure(entry?.user === user)
    const { profile, upid } = entry
    const result = await writer(profile)(
      '/nodes/' + profile.node + '/tasks/' + encodeURIComponent(upid) + '/status',
    )
    const stopped = result.status === 'stopped'
    const outcome = stopped ? (result.exitstatus === 'OK' ? 'success' : 'failure') : 'pending'
    if (stopped && !entry.finished) {
      entry.finished = true
      log(profile.id, outcome, entry.label)
    }
    return { outcome }
  }
  async function route(req, json, user) {
    try {
      if (req.url === '/api/operations' && req.method === 'GET') return json(200, options())
      if (req.method !== 'POST') return json(404, {})
      const data = await readBody(req, 8192)
      if (req.url === '/api/operations/preview') return json(200, await preview(user, data))
      if (req.url === '/api/operations/execute') return json(200, await execute(user, data))
      if (req.url === '/api/operations/status') return json(200, await status(user, data.task))
      return json(404, {})
    } catch {
      return json(422, { error: 'Opération refusée ou état non confirmé.' })
    }
  }
  return { preview, execute, status, route, options }
}
