import { useState } from 'react'
import { activityReason, type Activity, type ActivityEvent } from './assistant-data.ts'
import type { Board, Guest } from './exploration.ts'
import type { PowerJob } from './CtPower.tsx'
import type { Page } from './ui.tsx'

// Keep structured outcomes only. Never copy a notification, shell output,
// Docker name, command, credential or free-form error into the activity feed.
type Observation = ActivityEvent & { hostKey: string; id: number; name: string; kind: Guest['kind'] }
export function useHostActivity(hostKey: string | undefined) {
  const [observations, set] = useState<Observation[]>([])
  function record(guest: Guest, action: ActivityEvent['action'], outcome: ActivityEvent['outcome']) {
    if (!hostKey) return
    const { id, name, kind } = guest
    set((prev) => [{ hostKey, id, name, kind, action, outcome, at: Date.now() }, ...prev].slice(0, 24))
  }
  return { observations, record }
}

export function activityFor(
  page: Page,
  board: Board | null,
  id: number | undefined,
  hostKey: string | undefined,
  jobs: PowerJob[],
  observations: Observation[],
): Activity {
  const activity: Activity = { page, events: [] }
  if (!board || !hostKey) return activity
  const { guests, name } = board.report
  const selected = guests.findIndex((g) => g.id === id)
  if (selected >= 0) {
    const guest = guests[selected]
    const status = guest.metrics?.status
    activity.selected = {
      ref: 'M' + (selected + 1),
      type: guest.kind,
      state: status === 'running' || status === 'stopped' ? status : 'unknown',
    }
  }
  function add(item: Observation | PowerJob, kind: Guest['kind'], outcome: ActivityEvent['outcome']) {
    if (item.hostKey !== hostKey) return
    const index = guests.findIndex((g) => g.id === item.id && g.name === item.name && g.kind === kind)
    if (index >= 0)
      activity.events.push({
        ref: 'M' + (index + 1),
        action: item.action,
        outcome,
        at: item.at,
        reason: 'error' in item ? activityReason(item.error) : undefined,
      })
  }
  for (const job of jobs) {
    if (job.node !== name) continue
    add(
      job,
      'CT',
      job.error
        ? ['timeout', 'unverified'].includes(job.error)
          ? 'unverified'
          : 'failed'
        : job.state
          ? 'succeeded'
          : 'pending',
    )
  }
  for (const entry of observations) add(entry, entry.kind, entry.outcome)
  activity.events = activity.events.sort((a, b) => b.at - a.at).slice(0, 8)
  return activity
}
