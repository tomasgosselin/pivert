import { useEffect, useState } from 'react'
import { l, locale } from './locale.ts'
import { api } from './library.ts'
import { sample } from './timeline.ts'
import { Shell, Notice } from './ui.tsx'
import type { Report } from './exploration.ts'
import { size } from './FleetStats.tsx'
import { withReport, blank } from './exploration.ts'
import type { Project } from './projects.ts'

export function Live({ id, name, close }: { id: string; name: string; close: () => void }) {
  const [report, set] = useState<Report>()
  const [error, warn] = useState(false)
  const [time, stamp] = useState(0)
  const [samples, add] = useState<ReturnType<typeof sample>[]>([])
  useEffect(() => {
    let live = true,
      timer: number
    async function poll() {
      try {
        if (document.hidden) return
        const r = await api<Report>('connections/' + id + '/live', 'POST')
        if (!live) return
        const now = Date.now()
        const p: Project = {
          id,
          name,
          board: withReport(r, blank()),
          rev: 0,
          saved: now,
          auto: false,
          keep: 1,
        }
        set(r)
        warn(false)
        stamp(now)
        add((prev) => [...prev.slice(-29), sample(p)])
      } catch {
        if (live) warn(true)
      } finally {
        if (live) timer = window.setTimeout(poll, 10000)
      }
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [id, name])
  const latest = samples.at(-1)
  return (
    <Shell wide title={name} kicker={l('Mesures en direct', 'Live metrics')} onClose={close}>
      <div className="pv-stack">
        <p>
          {l(
            'Actualisation toutes les 10 s tant que cette fenêtre est visible.',
            'Refreshes every 10 s while this window is visible.',
          )}{' '}
          {time ? new Date(time).toLocaleTimeString(locale()) : '…'}
        </p>
        {error && (
          <Notice error>
            {l(
              'Mesure indisponible. Les dernières valeurs sont conservées.',
              'Sample unavailable. Showing last known values.',
            )}
          </Notice>
        )}
        <div className="pv-live">
          {(['cpu', 'ram', 'storage'] as const).map((field, i) => (
            <div key={field}>
              <small>{['CPU', 'RAM', l('Stockage', 'Storage')][i]}</small>
              <b>{latest?.[field] != null ? latest[field].toFixed(1) + '%' : '—'}</b>
              <div className="pv-bars">
                {samples.map((row) => (
                  <div
                    key={row.saved}
                    title={row[field]?.toFixed(1) ?? '?'}
                    style={{
                      height: row[field] == null ? '0' : Math.min(100, Math.max(3, row[field])) + '%',
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        {report && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Instance</th>
                  <th>{l('État', 'State')}</th>
                  <th>CPU</th>
                  <th>RAM</th>
                  <th>↓</th>
                  <th>↑</th>
                </tr>
              </thead>
              <tbody>
                {report.guests.map((g) => (
                  <tr key={g.id}>
                    <td>{g.name}</td>
                    <td>{g.metrics?.status ?? '?'}</td>
                    <td>{g.metrics?.cpu != null ? (100 * g.metrics.cpu).toFixed(1) + '%' : '—'}</td>
                    <td>{size(g.metrics?.mem)}</td>
                    <td>{size(g.metrics?.netin)}</td>
                    <td>{size(g.metrics?.netout)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  )
}
