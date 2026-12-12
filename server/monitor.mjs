import { coverage } from '../src/infra.ts'
import { dossier } from '../src/reports.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import nodemailer from 'nodemailer'
import { dataDir } from './projects.mjs'
import { ensure } from '../src/projects.ts'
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
      channels.every((c) => ['telegram', 'discord', 'teams', 'webhook', 'email'].includes(c.type)),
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
      subject: 'Pivert · Infrastructure',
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
export function conditions(project, limits) {
  if (!project) return ['unavailable']
  const s = sample(project)
  const alarms = []
  if (project.infra?.quorate === false) alarms.push('quorum')
  if (project.infra?.pbs && !project.infra.snapshots) alarms.push('PBS unavailable')
  for (const row of coverage(project) ?? [])
    if (row.stale) alarms.push('backup · ' + row.g.kind + ' ' + row.g.id)
  for (const key of ['cpu', 'ram']) if (s[key] != null && s[key] >= limits[key]) alarms.push(key)
  for (const volume of project.board.report.storage ?? []) {
    if (volume.active === false) alarms.push('offline · ' + volume.storage)
    else if (volume.total && volume.used != null && (100 * volume.used) / volume.total >= limits.storage)
      alarms.push('storage · ' + volume.storage)
  }
  for (const g of project.board.report.guests) {
    if (['stopped', 'paused', 'offline'].includes(g.metrics?.status))
      alarms.push('stopped · ' + g.kind + ' ' + g.id)
  }
  return alarms
}
export function monitor(store, config = settings(), send = deliver, now = Date.now) {
  const active = new Map()
  const muted = (id) =>
    config.maintenance.some((w) => (!w.id || w.id === id) && w.start <= now() && w.end > now())
  function log(id, kind, text) {
    try {
      store().log({ id, kind, text, at: now() })
    } catch {
      console.warn('Pivert · event storage unavailable')
    }
  }
  function publish(id, kind, text, project) {
    log(id, kind, text)
    if (!muted(id))
      for (const c of config.channels) {
        if (c.ids && !c.ids.includes(id)) continue
        void Promise.resolve()
          .then(() => send(c, 'Pivert · ' + kind + ' · ' + text, project))
          .catch(() => log(id, 'delivery', c.type))
      }
  }
  function update(profile, previous, p) {
    const id = profile.id
    const before = active.get(id) ?? new Set()
    const current = new Set(conditions(p, config.limits))
    // A failed collection cannot resolve resource alerts.
    if (!p) for (const key of before) current.add(key)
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
      for (const p of db.all()) {
        if (muted(p.id) || !db.due(p.id, period, now(), span)) continue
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
            console.warn('Pivert · digest unavailable')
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
export function matchToken(header, token) {
  if (!token || token.length < 24) return false
  const a = Buffer.from(header ?? ''),
    b = Buffer.from('Bearer ' + token)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function prometheus(projects, profiles) {
  const lines = []
  for (const p of projects) {
    const s = sample(p)
    for (const key of ['guests', 'issues', 'cpu', 'ram', 'storage'])
      if (s[key] != null)
        lines.push(
          'pivert_' +
            key +
            (key === 'guests' || key === 'issues' ? '' : '_percent') +
            '{project="' +
            p.id +
            '"} ' +
            s[key],
        )
    lines.push('pivert_saved_seconds{project="' + p.id + '"} ' + p.saved / 1000)
  }
  for (const p of profiles)
    if (p.last) lines.push('pivert_up{project="' + p.id + '"} ' + (p.failed ? 0 : 1))
  return lines.join('\n') + '\n'
}
