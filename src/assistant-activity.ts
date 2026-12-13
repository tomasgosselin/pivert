import { activityAction, activityReason, type Activity } from './assistant-data.ts'
import type { Board } from './exploration.ts'
import type { Entry } from './Activity.tsx'
import type { Page } from './ui.tsx'

// Project only known actions and pseudonymous references. Never attach
// names, addresses, change details or raw activity records to the chat.
export function activityFor(
  page: Page,
  board: Board | null,
  id: number | undefined,
  scope: string | undefined,
  entries: Entry[],
): Activity {
  const activity: Activity = { page, events: [] }
  if (!board || !scope) return activity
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
  for (const item of entries) {
    if (item.scope !== scope || item.node !== name) continue
    const action = activityAction(item.action)
    if (!action) continue
    const index = guests.findIndex(
      (g) => g.id === item.guest && g.name === item.name && g.kind === item.kind,
    )
    if (index >= 0)
      activity.events.push({
        ref: 'M' + (index + 1),
        action,
        at: item.finished ?? item.started,
        outcome:
          item.state === 'running'
            ? 'pending'
            : item.state === 'done'
              ? 'succeeded'
              : item.state === 'unverified' || item.state === 'partial'
                ? item.state
                : 'failed',
        reason: activityReason(item.error),
      })
  }
  activity.events = activity.events.sort((a, b) => b.at - a.at).slice(0, 8)
  return activity
}
