import { useEffect, useState } from 'react'
import { Live } from './Live.tsx'
import { Activity, Plug, RefreshCw } from 'lucide-react'
import { l, locale } from './locale.ts'
import { api } from './library.ts'
import { Notice } from './ui.tsx'

type Profile = {
  id: string
  name: string
  node: string
  every: number
  last: number | null
  partial: number | null
  failed: boolean
  clientConflict?: boolean
  busy: boolean
}
export function Connections({ reload }: { reload: () => void }) {
  const [live, select] = useState<Profile>()
  const [rows, set] = useState<Profile[]>([])
  const [error, warn] = useState(false)
  const [busy, choose] = useState('')
  function refresh() {
    return api<Profile[]>('connections')
      .then(set)
      .catch(() => warn(true))
  }
  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    if (!rows.some((p) => p.busy)) return
    const handle = setTimeout(() => void refresh().then(reload), 4000)
    return () => clearTimeout(handle)
  }, [rows])
  async function sync(id: string) {
    choose(id)
    warn(false)
    try {
      await api('connections/' + id + '/sync', 'POST')
      reload()
    } catch {
      warn(true)
    } finally {
      await refresh()
      choose('')
    }
  }
  return (
    <details className="panel pv-connections" open={rows.length > 0 || error}>
      <summary>
        {l('Connexions Proxmox', 'Proxmox connections')} · {rows.length}
      </summary>
      {!rows.length && (
        <p>
          {l(
            'Ajoute un profil dans le fichier connections.json du serveur, puis redémarre Pivert. Voir docs/parc.md.',
            'Add a profile to connections.json on the server and restart Pivert. See docs/parc.md.',
          )}
        </p>
      )}
      {error && (
        <Notice error>
          {l(
            'Lecture impossible. Vérifie le certificat, les droits et la disponibilité du nœud.',
            'Read failed. Check certificate, permissions and node availability.',
          )}
        </Notice>
      )}
      {live && <Live id={live.id} name={live.name} close={() => select(undefined)} />}
      {rows.map((p) => (
        <div key={p.id} className="pv-row">
          <Plug size={18} />
          <div className="pv-title">
            <h3>
              {p.name} · {p.node}
            </h3>
            <small>
              {l('Lecture seule', 'Read only')} · {p.every ? p.every + ' min' : l('Manuel', 'Manual')}{' '}
              {p.last && ' · ' + new Date(p.last).toLocaleString(locale())}
            </small>
            {p.clientConflict ? (
              <span className="danger">
                {l(
                  'Synchronisation bloquée. Vérifie le client du profil et celui du projet.',
                  'Sync blocked. Check the customer on the profile and the project.',
                )}
              </span>
            ) : p.failed ? (
              <span className="danger">{l('Dernière lecture en échec', 'Last read failed')}</span>
            ) : (
              !!p.partial && (
                <small>
                  {l('Configurations non lues', 'Unread configurations')} · {p.partial}
                </small>
              )
            )}
          </div>
          <button className="secondary" onClick={() => select(p)}>
            <Activity size={15} />
            {l('Mesures en direct', 'Live metrics')}
          </button>
          <button className="secondary" disabled={!!busy || p.busy} onClick={() => sync(p.id)}>
            <RefreshCw size={15} />
            {busy === p.id || p.busy
              ? l('Lecture…', 'Reading…')
              : l('Actualiser le relevé', 'Refresh inventory')}
          </button>
        </div>
      ))}
    </details>
  )
}
