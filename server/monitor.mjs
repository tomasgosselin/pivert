import { coverage } from '../src/infra.ts'
import { dossier } from '../src/reports.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import { dataDir, sharedProject } from './projects.mjs'
import { ensure, isId } from '../src/projects.ts'
import { sample, diff } from '../src/timeline.ts'

export function settings(raw = {}) {
  const limits = { cpu: 90, ram: 90, storage: 90, ...raw.thresholds }
  for (const [key, value] of Object.entries(limits))
    ensure(
      ['cpu', 'ram', 'storage'].includes(key) && Number.isFinite(value) && value >= 1 && value <= 100,
    )
  const maintenance = (raw.maintenance ?? []).map((w) => {
    const start = Date.parse(w.from),
      end = Date.parse(w.until)
    ensure(start < end)
    return { id: w.id, start, end }
  })
  const reports = raw.reports ?? []
  ensure(Array.isArray(reports) && reports.every((r) => ['daily', 'weekly'].includes(r)))
  const channels = raw.channels ?? []
  ensure(
    Array.isArray(channels) &&
      channels.every(
        (c) =>
          ['telegram', 'discord', 'teams', 'webhook', 'email'].includes(c?.type) &&
          !Object.hasOwn(c, 'id') &&
          (!Object.hasOwn(c, 'ids') || (Array.isArray(c.ids) && c.ids.every(isId))),
      ),
  )
  return { limits, maintenance, channels, reports }
}
export function readNotifications() {
  try {
    return settings(
      JSON.parse(readFileSync(join(dataDir(), 'notifications.json'), 'utf8').replace(/^\uFEFF/, '')),
    )
  } catch (e) {
    if (e.code === 'ENOENT') return settings()
    throw e
  }
}
export function payload(c, text) {
  switch (c.type) {
    case 'discord':
      return { content: text.slice(0, 1900), allowed_mentions: { parse: [] } }
    case 'telegram':
      return { chat_id: c.chatId, text: text.slice(0, 4000) }
    case 'teams':
      return {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              type: 'AdaptiveCard',
              version: '1.2',
              body: [{ type: 'TextBlock', text, wrap: true }],
            },
          },
        ],
      }
    default:
      // Existing webhook consumers use this identifier for routing.
      return { source: 'Pivert', text }
  }
}
export async function deliver(c, text, project) {
  if (c.type === 'email') {
    const transport = nodemailer.createTransport({
      host: c.host,
      port: c.port ?? 465,
      secure: (c.port ?? 465) === 465,
      requireTLS: true,
      connectionTimeout: 10000,
      socketTimeout: 20000,
      auth: c.user ? { user: c.user, pass: process.env[c.passwordEnv] } : undefined,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
    await transport.sendMail({
      from: c.from,
      to: c.to,
      subject: 'PiVErt · Infrastructure',
      text,
      attachments:
        project && c.attachReport === true
          ? [
              {
                filename: 'pivert-' + project.id + '.zip',
                content: Buffer.from(dossier([project], project.name)),
              },
            ]
          : [],
    })
    return
  }
  const url = new URL(
    c.type === 'telegram'
      ? 'https://api.telegram.org/bot' + process.env[c.tokenEnv] + '/sendMessage'
      : process.env[c.urlEnv],
  )
  ensure(url.protocol === 'https:' && !url.username && !url.password)
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload(c, text)),
    signal: AbortSignal.timeout(12000),
  })
  await response.body?.cancel()
  ensure(response.ok)
}
export function conditions(project, limits, before = new Set()) {
  if (!project) return [...new Set([...before, 'unavailable'])]
  const s = sample(project)
  // Only an observed good value clears an incident. Missing values keep its prior state.
  const alarms = new Set(before)
  alarms.delete('unavailable')
  function observe(name, problem) {
    if (problem === true) alarms.add(name)
    if (problem === false) alarms.delete(name)
  }
  const infra = project.infra
  if (infra?.quorate != null) observe('quorum', !infra.quorate)
  if (infra?.pbs) observe('PBS unavailable', !infra.snapshots)
  for (const row of coverage(project) ?? [])
    observe('backup · ' + row.g.kind + ' ' + row.g.id, row.stale)
  for (const key of ['cpu', 'ram']) if (s[key] != null) observe(key, s[key] >= limits[key])
  for (const volume of project.board.report.storage ?? []) {
    if (volume.active != null) observe('offline · ' + volume.storage, !volume.active)
    if (volume.active === true && volume.total && volume.used != null)
      observe('storage · ' + volume.storage, (100 * volume.used) / volume.total >= limits.storage)
  }
  for (const g of project.board.report.guests) {
    const status = g.metrics?.status
    if (['running', 'stopped', 'paused', 'offline'].includes(status))
      observe('stopped · ' + g.kind + ' ' + g.id, status !== 'running')
  }
  return [...alarms]
}
export function monitor(store, config = settings(), send = deliver, now = Date.now) {
  const active = new Map()
  const muted = (id) =>
    config.maintenance.some((w) => (!w.id || w.id === id) && w.start <= now() && w.end > now())
  function log(id, kind, text) {
    try {
      store().log({ id, kind, text, at: now() })
    } catch {
      console.warn('PiVErt · event storage unavailable')
    }
  }
  function publish(id, kind, text, project) {
    log(id, kind, text)
    if (!muted(id))
      for (const c of config.channels) {
        if (Object.hasOwn(c, 'ids') && (!Array.isArray(c.ids) || !c.ids.includes(id))) continue
        void Promise.resolve()
          .then(() => send(c, 'PiVErt · ' + kind + ' · ' + text, project))
          .catch(() => log(id, 'delivery', c.type))
      }
  }
  function update(profile, previous, p) {
    const id = profile.id
    const before = active.get(id) ?? new Set()
    const current = new Set(conditions(p, config.limits, before))
    for (const key of current) if (!before.has(key)) publish(id, 'alert', profile.name + ' · ' + key)
    for (const key of before) if (!current.has(key)) publish(id, 'resolved', profile.name + ' · ' + key)
    if (!muted(id)) active.set(id, current)
    if (previous && p) {
      const n = diff(previous.board, p.board).filter((d) => d.kind !== 'unknown').length
      if (n) publish(id, 'changes', profile.name + ' · ' + n + ' modification(s) · r' + p.rev)
    }
  }
  function digest() {
    const db = store()
    for (const period of config.reports) {
      const span = period === 'daily' ? 86400000 : 604800000
      for (const { id } of db.list()) {
        if (muted(id) || !db.due(id, period, now(), span)) continue
        const p = sharedProject(db.get(id))
        const s = sample(p)
        publish(
          p.id,
          period,
          [
            p.name + ' · r' + p.rev,
            s.guests + ' instances',
            ...['cpu', 'ram', 'storage'].map((k) => k + ' ' + (s[k]?.toFixed(1) ?? '?') + '%'),
            s.issues + ' point(s)',
          ].join(' · '),
          p,
        )
      }
    }
  }
  let timer
  return {
    update,
    digest,
    start() {
      if (config.reports.length)
        timer = setInterval(() => {
          try {
            digest()
          } catch {
            console.warn('PiVErt · digest unavailable')
          }
        }, 60000).unref()
    },
    close() {
      clearInterval(timer)
    },
    view: () => ({
      limits: config.limits,
      channels: config.channels.map((c) => c.type),
      events: store().events(),
      reports: config.reports,
    }),
  }
}
export function prometheus(points, profiles) {
  const lines = []
  for (const s of points) {
    for (const key of ['guests', 'issues', 'cpu', 'ram', 'storage'])
      if (s[key] != null)
        lines.push(
          'pivert_' +
            key +
            (key === 'guests' || key === 'issues' ? '' : '_percent') +
            '{project="' +
            s.id +
            '"} ' +
            s[key],
        )
    lines.push('pivert_saved_seconds{project="' + s.id + '"} ' + s.saved / 1000)
  }
  for (const p of profiles)
    if (p.last) lines.push('pivert_up{project="' + p.id + '"} ' + (p.failed ? 0 : 1))
  return lines.join('\n') + '\n'
}
