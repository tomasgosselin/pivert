import { useState, useEffect } from 'react'
import { Bell, Activity } from 'lucide-react'
import { api, loadDetail } from './library.ts'
import type { Guest } from './exploration.ts'
import { l, locale } from './locale.ts'
import { Notice } from './ui.tsx'
import type { Overview } from './timeline.ts'
import { size } from './FleetStats.tsx'

type Journal = {
  limits: { cpu: number; ram: number; storage: number }
  events: { id: string; kind: string; at: number; text: string }[]
  channels: string[]
  reports: string[]
}
export function Notifications({ reload }: { reload: () => void }) {
  const [state, set] = useState<Journal>()
  const [error, warn] = useState(false)
  useEffect(() => {
    let live = true
    async function fetchEvents() {
      try {
        const data = await api<Journal>('notifications')
        if (live) {
          set(data)
          warn(false)
        }
      } catch {
        if (live) warn(true)
      }
    }
    void fetchEvents()
    const timer = setInterval(() => {
      if (!document.hidden) {
        void fetchEvents()
        if (!document.querySelector('dialog[open]')) reload()
      }
    }, 30000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  if (error) return <Notice error>{l('Journal indisponible', 'Journal unavailable')}</Notice>
  if (!state) return null
  const kinds: Record<string, string> = {
    alert: l('Alerte', 'Alert'),
    resolved: l('Rétabli', 'Resolved'),
    changes: l('Évolution', 'Change'),
    daily: l('Quotidien', 'Daily'),
    weekly: l('Hebdomadaire', 'Weekly'),
    delivery: l('Échec d’envoi', 'Delivery failed'),
  }
  return (
    <details className="panel pv-connections">
      <summary>
        <Bell size={16} /> {l('Notifications', 'Notifications')} · {state.events.length}
      </summary>
      <p>
        {l('Seuils', 'Thresholds')} · CPU {state.limits.cpu}% · RAM {state.limits.ram}% ·{' '}
        {l('Stockage', 'Storage')} {state.limits.storage}% ·{' '}
        {state.channels.join(', ') || l('Journal local', 'Local journal')}
      </p>
      <div className="pv-diff">
        {state.events.map((e, i) => (
          <div className="pv-row" key={i}>
            <span className={e.kind === 'alert' ? 'danger' : ''}>{kinds[e.kind] ?? e.kind}</span>
            <div className="pv-title">
              {e.text}
              <small>{new Date(e.at).toLocaleString(locale())}</small>
            </div>
          </div>
        ))}
      </div>
    </details>
  )
}
export function Health({ project }: { project: Overview }) {
  const s = project
  const [expanded, toggle] = useState(false)
  const [guests, setGuests] = useState<Guest[]>()
  const [error, warn] = useState(false)
  useEffect(() => {
    if (!expanded || guests) return
    let live = true
    warn(false)
    loadDetail(project)
      .then((p) => {
        if (live) setGuests(p.board.report.guests)
      })
      .catch(() => {
        if (live) warn(true)
      })
    return () => {
      live = false
    }
  }, [expanded, guests, project])
  const percent = (n?: number | null) => (n == null ? '—' : n.toFixed(1) + '%')
  return (
    <details className="pv-health" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        <Activity size={14} />
        {(['cpu', 'ram', 'storage'] as const).map((field, i) => (
          <span className="pv-gauge" key={field}>
            {['CPU', 'RAM', l('Stockage', 'Storage')][i]} {percent(s[field])}
            {s[field] != null && (
              <span aria-hidden="true">
                <i style={{ width: Math.min(100, s[field]) + '%' }} />
              </span>
            )}
          </span>
        ))}
      </summary>
      <div className="pv-diff">
        {error && (
          <Notice error>
            {l('Actualise le parc pour consulter les mesures.', 'Refresh the fleet to load metrics.')}
          </Notice>
        )}
        {expanded &&
          guests?.map((g) => (
            <div key={g.id}>
              <b>
                {g.kind} {g.id} · {g.name}{' '}
                {g.metrics?.status === 'running' &&
                g.metrics.cpu != null &&
                g.metrics.cpu < 0.03 &&
                g.metrics.mem != null &&
                g.metrics.maxmem &&
                g.metrics.mem / g.metrics.maxmem < 0.25
                  ? ' · ' + l('Faible usage instantané', 'Low current usage')
                  : ''}
              </b>
              <small>
                {g.metrics?.status ?? '?'} · CPU{' '}
                {percent(g.metrics?.cpu != null ? 100 * g.metrics.cpu : null)} · RAM{' '}
                {size(g.metrics?.mem)} / {size(g.metrics?.maxmem)} · ↓ {size(g.metrics?.netin)} ↑{' '}
                {size(g.metrics?.netout)} · HA {g.metrics?.hastate ?? '—'}
              </small>
            </div>
          ))}
      </div>
    </details>
  )
}
