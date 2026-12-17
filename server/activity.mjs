import { randomUUID } from 'node:crypto'
import { openSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AsyncLocalStorage } from 'node:async_hooks'
import { requireValue, SshError } from './ssh-keys.mjs'

// Only fixed stage names and classified errors enter the journal. Never serialize
// a request, a terminal, a command line, its output or the contents of a file.
const context = new AsyncLocalStorage()
export function step(name) {
  context.getStore()?.advance(name)
}
export function progress(reports) {
  context.getStore()?.progress(reports)
}
export function cause(code) {
  const operation = context.getStore()
  if (operation) operation.detail = code
}
// A plan shown in the chat can contain long scripts to read. Its target and
// state are checked again after the click, so reading time is not a safeguard.
const reviewTime = 2 * 60 * 1000
const chatReviewTime = 30 * 60 * 1000
const uncertain = new Set(['unverified', 'uncertain', 'timeout', 'apply', 'interrupted'])

function journal(directory) {
  const file = join(directory, 'activity.sqlite')
  closeSync(openSync(file, 'a', 0o600))
  const db = new DatabaseSync(file)
  db.exec(
    'PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, entry TEXT NOT NULL)',
  )
  const save = db.prepare(
    'INSERT INTO activity(id,entry) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET entry=excluded.entry',
  )
  const page = db.prepare(
    'SELECT rowid,entry FROM activity WHERE rowid < ? ORDER BY rowid DESC LIMIT 51',
  )
  return {
    save: (entry) => save.run(entry.id, JSON.stringify(entry)),
    page: (before) => page.all(before),
    close: () => db.close(),
  }
}

export function operations(directory) {
  const plans = new Map()
  const locks = new Set()
  const running = new Map()
  let db
  const log = () => (db ??= journal(directory))
  function checkFree(keys) {
    // Shell plans and native API methods may span multiple resources on this host.
    for (const key of keys) {
      const base = key.slice(0, key.lastIndexOf('/') + 1)
      requireValue(!locks.has(key) && (!base || !locks.has(base + '*')), 'busy')
      if (key.endsWith('/*')) requireValue(![...locks].some((k) => k.startsWith(base)), 'busy')
    }
  }
  function expire(token) {
    const plan = plans.get(token)
    plans.delete(token)
    plan?.request.monitor?.cancel('expired')
  }
  return {
    checkFree,
    review(tab, request, view, keys, guard) {
      const token = randomUUID()
      const delay = request.monitor ? chatReviewTime : reviewTime
      const expires = Date.now() + delay
      for (const [id, p] of plans) if (p.expires <= Date.now()) expire(id)
      requireValue(plans.size < 64, 'busy')
      plans.set(token, { tab, expires, request, view, keys, guard })
      const timer = setTimeout(() => expire(token), delay)
      timer.unref()
      return { token, expires, ...view }
    },
    unlocked(tab, token) {
      const plan = plans.get(token)
      if (plan?.tab !== tab || plan.expires <= Date.now()) return
      try {
        plan.request.monitor?.check()
      } catch (error) {
        if (error instanceof SshError && error.message === 'locked') throw error
      }
    },
    discard(tab, token) {
      if (plans.get(token)?.tab === tab) plans.delete(token)
    },
    consume(tab, token) {
      const plan = plans.get(token)
      // The deadline applies to receipt of the decision. Rechecking the
      // approved target and state may take longer than the remaining time.
      const now = Date.now()
      if (plan?.expires <= now) expire(token)
      requireValue(plan?.tab === tab && plan.expires > now, 'plan')
      plans.delete(token)
      return plan
    },
    async perform(keys, view, execute, settled) {
      checkFree(keys)
      const entry = { ...view, id: randomUUID(), started: Date.now(), state: 'running', steps: [] }
      if (view.action === 'move') delete entry.move
      if (view.firewall) delete entry.firewall
      if (view.packages) delete entry.packages
      if (view.api) delete entry.api
      if (view.ssh) delete entry.ssh
      // The confirmation may include an account, path, key fingerprint, or
      // image reference. Persist only bounded, non-secret change fields.
      if (view.changes)
        entry.changes = view.changes.filter(({ field }) =>
          [
            'state',
            'memory',
            'cores',
            'onboot',
            'swap',
            'bridge',
            'tag',
            'firewall',
            'agent',
            'disk',
            'start',
            'ip',
            'gw',
            'ip6',
            'gw6',
            'snapshot',
            'clone',
            'packages',
            'rule',
          ].includes(field),
        )
      const save = () => log().save(entry)
      const ctx = {
        progress(reports) {
          entry.reports = structuredClone(reports)
          save()
        },
        advance(name) {
          const prior = entry.steps.at(-1)
          if (prior?.name === name) return
          if (prior) prior.state = name === 'rollback' ? 'failed' : 'done'
          entry.steps.push({ name, at: Date.now(), state: 'running' })
          save()
        },
      }
      for (const key of keys) locks.add(key)
      running.set(entry.id, entry)
      try {
        ctx.advance('checks')
        const result = await context.run(ctx, execute)
        entry.error = result.partial || result.error
        if (view.action === 'move') {
          entry.connectivity = result.connectivity
          entry.live = result.live
        }
        if (
          [
            'firewall',
            'move',
            'router_migration',
            'proxmox_config',
            'proxmox_api',
            'opnsense_api',
            'ssh_commands',
          ].includes(view.action)
        ) {
          if (result.status === 'failed') entry.state = 'failed'
          entry.reports = result.reports
          entry.cleanup = result.cleanup
        }
        if (view.action === 'rule-create' && result.uuid) {
          entry.ruleId = result.uuid
          entry.changes = [{ field: 'rule', before: null, after: false }]
        }
        if (result.phase === 'failed') {
          entry.failedAt = result.failedAt
          entry.cleanup = result.cleanup
          entry.stopFailed = !!result.stopFailed
        }
        if (result.partial) entry.state = 'partial'
        if (result.pending) entry.pending = true
        return result
      } catch (error) {
        entry.error = error instanceof SshError ? error.message : 'unverified'
        throw error
      } finally {
        for (const key of keys) locks.delete(key)
        running.delete(entry.id)
        entry.finished = Date.now()
        const last = entry.steps.at(-1)
        if (entry.state === 'running')
          entry.state = !entry.error
            ? 'done'
            : uncertain.has(entry.error) || last?.name === 'verify'
              ? 'unverified'
              : 'failed'
        if (last)
          last.state =
            last.name === 'rollback'
              ? entry.cleanup === false || entry.stopFailed
                ? 'unverified'
                : 'done'
              : entry.state
        if (entry.error && ctx.detail) entry.detail = ctx.detail
        save()
        settled?.({ state: entry.state, detail: entry.detail, phase: last?.name })
      }
    },
    history(before = Number.MAX_SAFE_INTEGER) {
      requireValue(Number.isSafeInteger(before) && before > 0)
      const rows = log().page(before)
      const items = rows.slice(0, 50).map(({ entry }) => {
        const item = JSON.parse(entry)
        if (item.state === 'running' && !running.has(item.id)) {
          item.state = 'unverified'
          item.error = 'interrupted'
          for (const report of item.reports ?? [])
            if (['checking', 'written'].includes(report.state)) report.state = 'uncertain'
          for (const s of item.steps) if (s.state === 'running') s.state = 'unverified'
        }
        return item
      })
      if (before === Number.MAX_SAFE_INTEGER)
        for (const entry of running.values())
          if (!items.some((i) => i.id === entry.id)) items.unshift(structuredClone(entry))
      return { items, before: rows.length > 50 ? rows[49].rowid : undefined }
    },
    close() {
      plans.clear()
      db?.close()
    },
  }
}
