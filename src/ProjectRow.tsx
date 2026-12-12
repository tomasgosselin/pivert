import { useContext } from 'react'
import { Cable, CalendarClock, Download, Server, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { UserContext } from './Gate.tsx'
import { Health } from './Health.tsx'
import { l, locale } from './locale.ts'
import type { Guest } from './exploration.ts'
import type { Overview } from './timeline.ts'

export const stamp = (n: number) =>
  new Date(n).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' })

export type ProjectAction = 'addresses' | 'cluster' | 'audit' | 'open' | 'export'
export function ProjectRow({
  p,
  matches,
  action,
  append,
  remove,
  show,
}: {
  p: Overview
  matches: Guest[]
  action: (p: Overview, task: ProjectAction) => void
  append: (p: Overview) => void
  remove: (p: Overview) => void
  show: (p: Overview) => void
}) {
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  return (
    <article className="pv-row">
      <Server size={20} />
      <div className="pv-title">
        {p.meta && <small>{Object.values(p.meta).join(' / ')}</small>}
        <h3>{p.name}</h3>
        <Health project={p} key={p.rev + '/' + p.saved} />
        <div className="actions pv-controls">
          <button className="link" onClick={() => action(p, 'addresses')}>
            <Cable size={15} /> IPAM · {p.addresses?.length ?? 0}
          </button>
          {p.cluster && (
            <button className="link" onClick={() => action(p, 'cluster')}>
              {l('Cluster et sauvegardes', 'Cluster and backups')} · {p.cluster}
            </button>
          )}
          <button className="link" onClick={() => action(p, 'audit')}>
            <ShieldCheck size={15} /> Audit · {p.issues}
          </button>
        </div>
        {!!matches.length && (
          <details className="pv-matches" open={matches.length < 6}>
            <summary>
              {matches.length} {l('résultat(s)', 'match(es)')}
            </summary>
            {matches.map((g) => (
              <small key={g.id}>
                {g.kind} {g.id} · {g.name}
              </small>
            ))}
          </details>
        )}
        <small>
          {p.board.report.name} · {p.board.report.guests.length} instances · {stamp(p.saved)}
        </small>
      </div>
      <div className="actions">
        <button className="secondary" onClick={() => action(p, 'open')}>
          {l('Ouvrir', 'Open')}
        </button>
        <button
          className="icon-btn"
          disabled={user?.role === 'reader'}
          title={l('Ajouter un relevé', 'Append report')}
          aria-label={l('Ajouter un relevé', 'Append report')}
          onClick={() => append(p)}
        >
          <Upload size={16} />
        </button>
        <button className="secondary" onClick={() => show(p)}>
          <CalendarClock size={15} />
          {l('Versions', 'Versions')} · {p.rev}
        </button>
        <button
          className="icon-btn"
          title={l('Exporter le projet', 'Export project')}
          aria-label={l('Exporter le projet', 'Export project')}
          onClick={() => action(p, 'export')}
        >
          <Download size={17} />
        </button>
        <button
          disabled={!admin}
          className="icon-btn danger"
          title={l('Supprimer le projet', 'Delete project')}
          aria-label={l('Supprimer le projet', 'Delete project')}
          onClick={() => remove(p)}
        >
          <Trash2 size={16} />
        </button>
      </div>
    </article>
  )
}
