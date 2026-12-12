import { useState, useContext } from 'react'
import { UserContext } from './Gate.tsx'
import { coverage } from './infra.ts'
import type { Project } from './projects.ts'
import { size } from './FleetStats.tsx'
import { l, locale } from './locale.ts'
import { Shell, Notice } from './ui.tsx'
import { saveProject } from './library.ts'

export function Cluster({
  p,
  refresh,
  close,
}: {
  close: () => void
  p: Project
  refresh: (saved: Project) => void
}) {
  const user = useContext(UserContext)
  const restricted = !!user && user.role !== 'admin'
  const [vmid, select] = useState(p.board.report.guests[0]?.id)
  const [error, warn] = useState(false)
  const i = p.infra
  if (!i) return null
  const rows = coverage(p),
    missing = rows?.filter((r) => r.stale)
  const fmt = (n: number) => new Date(n).toLocaleString(locale())
  const bool = (v: boolean | null) => (v == null ? '?' : v ? l('Oui', 'Yes') : l('Non', 'No'))
  const total = rows?.reduce((s, r) => s + (r.copy?.size ?? 0), 0)
  async function record(ok: boolean) {
    if (
      !confirm(
        l('Consigner ce résultat de restauration pour', 'Record restore outcome for') +
          ' ' +
          vmid +
          ' · ' +
          bool(ok) +
          ' ?',
      )
    )
      return
    try {
      const saved = await saveProject({
        ...p,
        restores: [{ vmid, ok, at: Date.now() }, ...(p.restores ?? [])].slice(0, 100),
      })
      refresh(saved)
      close()
    } catch {
      warn(true)
    }
  }
  return (
    <Shell
      wide
      title={p.name}
      kicker={l('Cluster et sauvegardes', 'Cluster and backups')}
      onClose={close}
    >
      <div className="pv-stack">
        {restricted ? (
          <>
            <h3>
              {p.board.report.name} · {i.version ?? '?'}
            </h3>
            <p>
              {l('Mises à jour en cache', 'Cached updates')} · {i.updates ?? '?'}
            </p>
            <Notice>
              {l(
                'Les données globales du cluster et de PBS sont réservées aux administrateurs.',
                'Cluster-wide and PBS data are restricted to administrators.',
              )}
            </Notice>
          </>
        ) : (
          <>
            <h3>
              {i.cluster ?? 'Proxmox'} · {i.version ?? '?'} · Quorum {bool(i.quorate)}
            </h3>
            <div className="actions">
              {i.nodes.map((n) => (
                <span
                  key={n.name}
                  className={'tag ' + (n.online === null ? 'neutral' : n.online ? 'teal' : 'rose')}
                >
                  {n.name} · {bool(n.online)}
                </span>
              ))}
            </div>
            <p>
              {l('Mises à jour en cache', 'Cached updates')} · {i.updates ?? '?'} · SDN ·{' '}
              {i.sdn.join(', ') || '—'}
            </p>
            <details>
              <summary>
                {l('Modèles', 'Templates')} · {i.templates.length}
              </summary>
              {i.templates.map((t) => (
                <p key={t.id}>
                  {t.id} · {t.type} · {t.name}
                </p>
              ))}
            </details>
            <details>
              <summary>
                {l('Comptes et permissions déclarées', 'Accounts and declared permissions')} ·{' '}
                {i.users?.length ?? '?'} / {i.acl?.length ?? '?'}
              </summary>
              {(i.users ?? []).map((u) => (
                <p key={u.name}>
                  {u.name} · {l('Actif', 'Enabled')} {bool(u.enabled)}
                </p>
              ))}
              {(i.acl ?? []).map((a, k) => (
                <p key={k}>
                  {a.scope} · {a.subject} · {a.role}
                </p>
              ))}
            </details>
            <h3>
              {l('Calendrier des sauvegardes', 'Backup schedules')} · {i.jobs?.length ?? '?'}
            </h3>
            {i.jobs?.map((j, k) => (
              <p key={k}>
                {j.storage} · {j.node} · {j.schedule} · {l('Actif', 'Enabled')} {bool(j.enabled)}
              </p>
            ))}
            {rows ? (
              <>
                <Notice>
                  {missing?.length} {l('sans sauvegarde récente', 'without recent backup')} · {i.age}{' '}
                  {l('jours', 'days')} · {l('Dernières tailles connues', 'Known latest sizes')}{' '}
                  {size(total || null)}
                </Notice>
                <div className="pv-diff">
                  {rows.map((r) => (
                    <p className={r.stale ? 'danger' : ''} key={r.g.id}>
                      {r.g.kind} {r.g.id} · {r.g.name} · {r.copy ? fmt(r.copy.time) : '—'} ·{' '}
                      {r.copy?.verified ?? '?'} · {size(r.copy?.size)}
                    </p>
                  ))}
                </div>
                <details>
                  <summary>
                    {l('Historique PBS', 'PBS history')} · {i.snapshots?.length}
                  </summary>
                  <div className="pv-diff">
                    {i.snapshots?.map((s, k) => (
                      <p key={k}>
                        {s.kind} {s.vmid} · {fmt(s.time)} · {size(s.size)} · {s.verified ?? '?'}
                      </p>
                    ))}
                  </div>
                </details>
              </>
            ) : (
              <Notice>
                {i.pbs
                  ? l('Lecture PBS indisponible', 'PBS read unavailable')
                  : l('PBS non configuré', 'PBS not configured')}
              </Notice>
            )}
          </>
        )}
        <h3>{l('Journal des tests de restauration', 'Restore test log')}</h3>
        <p>
          {l(
            'Consigne un test déjà réalisé. Cette action ne lance aucune restauration.',
            'Record a completed test. This action never starts a restore.',
          )}
        </p>
        {user?.role !== 'reader' && vmid && (
          <div className="actions">
            <select aria-label="VMID" value={vmid} onChange={(e) => select(Number(e.target.value))}>
              {p.board.report.guests.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.id} · {g.name}
                </option>
              ))}
            </select>
            <button className="secondary" onClick={() => record(true)}>
              {l('Réussi', 'Passed')}
            </button>
            <button className="secondary" onClick={() => record(false)}>
              {l('Échec', 'Failed')}
            </button>
          </div>
        )}
        {error && (
          <Notice error>
            {l('Actualise le projet avant de réessayer.', 'Refresh the project before retrying.')}
          </Notice>
        )}
        {p.restores?.map((r, k) => (
          <p key={k}>
            {fmt(r.at)} · {r.vmid} · {r.ok ? l('Réussi', 'Passed') : l('Échec', 'Failed')}
          </p>
        ))}
      </div>
    </Shell>
  )
}
