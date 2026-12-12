import { useEffect, useState } from 'react'
import { api } from './library.ts'
import { Notice, Shell } from './ui.tsx'
import { l } from './locale.ts'
import { size } from './FleetStats.tsx'
import { parseCompose } from './compose.ts'

export default function ProjectTools({ server }: { server: boolean }) {
  return (
    <>
      {server && <Operations />}
      <ComposeImport />
    </>
  )
}

type Profile = {
  id: string
  node: string
  name: string
  allow: string[]
  enabled: boolean
  stores: string[]
  targets: string[]
  images: string[]
  catalog: Record<string, number>
}
type Preview = {
  id: string
  confirm: string
  command: Record<string, unknown>
  enabled: boolean
  expires: number
}
const labels = () =>
  ({
    start: l('Démarrer', 'Start'),
    shutdown: l('Arrêter proprement', 'Shut down'),
    reboot: l('Redémarrer', 'Reboot'),
    snapshot: l('Créer un snapshot', 'Take snapshot'),
    rollback: l('Restaurer un snapshot', 'Roll back snapshot'),
    migrate: l('Migrer à froid', 'Migrate offline'),
    clone: l('Cloner', 'Clone'),
    catalog: l('Déployer un modèle', 'Deploy template'),
    createVM: l('Créer une VM', 'Create VM'),
    createCT: l('Créer un CT', 'Create CT'),
  }) as Record<string, string>
function Operation({ p, close }: { p: Profile; close: () => void }) {
  const [action, choose] = useState(p.allow[0])
  const [preview, set] = useState<Preview>()
  const [confirm, write] = useState('')
  const [busy, block] = useState(false)
  const [error, warn] = useState('')
  const [task, track] = useState<{ task: string; upid: string }>()
  const [state, status] = useState('pending')
  const create = action === 'createVM' || action === 'createCT'
  const clone = action === 'clone' || action === 'catalog'
  useEffect(() => {
    if (!task) return
    let live = true,
      timer: number
    async function poll() {
      try {
        const { outcome } = await api<{ outcome: string }>('operations/status', 'POST', {
          task: task!.task,
        })
        if (!live) return
        status(outcome)
        if (outcome === 'pending') timer = window.setTimeout(poll, 3000)
      } catch {
        if (live) warn(l('Vérifie le résultat dans Proxmox avec l’UPID.', 'Check the UPID in Proxmox.'))
      }
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [task])
  const select = (name: string, label: string, items: string[]) => (
    <label>
      {label}
      <select name={name} required>
        <option value="">—</option>
        {items.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  )
  async function submit(data: FormData) {
    block(true)
    warn('')
    try {
      if (preview) {
        const result = await api<{ task: string; upid: string }>('operations/execute', 'POST', {
          id: preview.id,
          confirm,
        })
        track(result)
      } else {
        const body: Record<string, unknown> = { action, id: p.id }
        for (const [k, v] of data)
          body[k] = ['vmid', 'newid', 'cores', 'memory', 'disk'].includes(k) ? Number(v) : v
        set(await api<Preview>('operations/preview', 'POST', body))
      }
    } catch {
      warn(
        preview
          ? l(
              'Résultat non confirmé. Vérifie les tâches dans Proxmox avant toute nouvelle tentative.',
              'Outcome unknown. Check Proxmox tasks before retrying.',
            )
          : l(
              'Plan refusé. Vérifie les ressources, les paramètres et le profil.',
              'Plan rejected. Check resources, parameters and profile.',
            ),
      )
      set(undefined)
      write('')
    } finally {
      block(false)
    }
  }
  return (
    <Shell
      wide
      title={p.name + ' · ' + p.node}
      kicker={
        p.enabled
          ? l('Administration réelle', 'Live administration')
          : l('Prévisualisation seule', 'Preview only')
      }
      onClose={() => {
        if (!busy) close()
      }}
    >
      {error && <Notice error>{error}</Notice>}
      {task ? (
        <div className="pv-stack">
          <h3>
            {state === 'pending'
              ? l('En cours', 'Running')
              : state === 'success'
                ? l('Terminée', 'Completed')
                : l('Échec', 'Failed')}
          </h3>
          <code>{task.upid}</code>
          <p>
            {l(
              'Utilise cet identifiant pour retrouver la tâche dans Proxmox.',
              'Use this ID to look up the task in Proxmox.',
            )}
          </p>
        </div>
      ) : (
        <form
          className="pv-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void submit(new FormData(e.currentTarget))
          }}
        >
          {!preview ? (
            <>
              <label>
                Action
                <select value={action} onChange={(e) => choose(e.target.value)}>
                  {p.allow.map((a) => (
                    <option key={a} value={a}>
                      {labels()[a]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="pv-fields" key={action}>
                {!create && action !== 'catalog' && (
                  <label>
                    VMID
                    <input type="number" name="vmid" min="100" required />
                  </label>
                )}
                {action === 'catalog' &&
                  select('app', l('Modèle du catalogue', 'Catalog template'), Object.keys(p.catalog))}
                {(create || clone) && (
                  <>
                    <label>
                      {l('Nouveau VMID', 'New VMID')}
                      <input type="number" name="newid" min="100" required />
                    </label>
                    <label>
                      {l('Nom', 'Name')}
                      <input name="name" required />
                    </label>
                  </>
                )}
                {create && (
                  <>
                    {select('store', l('Stockage', 'Storage'), p.stores)}
                    {select(
                      'image',
                      'Image',
                      p.images.filter((s) => s.includes(action === 'createVM' ? ':iso/' : ':vztmpl/')),
                    )}
                    <label>
                      vCPU
                      <input type="number" name="cores" min="1" defaultValue="2" required />
                    </label>
                    <label>
                      RAM (MiB)
                      <input type="number" name="memory" min="256" defaultValue="2048" required />
                    </label>
                    <label>
                      {l('Disque', 'Disk')} (GiB)
                      <input type="number" name="disk" min="1" defaultValue="16" required />
                    </label>
                  </>
                )}
                {action === 'migrate' && select('target', l('Nœud cible', 'Target node'), p.targets)}
                {(action === 'snapshot' || action === 'rollback') && (
                  <label>
                    Snapshot
                    <input name="snapshot" required />
                  </label>
                )}
              </div>
              <button className="primary" disabled={busy}>
                {l('Prévisualiser', 'Preview')}
              </button>
            </>
          ) : (
            <>
              <Notice error={p.enabled}>
                {l(
                  'Vérifie le nœud, la cible et les paramètres. Une restauration remplace les données postérieures au snapshot. Un clone reprend la configuration du modèle.',
                  'Review node, target and parameters. Rollback overwrites newer data. Clones inherit template configuration.',
                )}
              </Notice>
              <pre className="pv-command">{JSON.stringify(preview.command, null, 2)}</pre>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  set(undefined)
                  write('')
                }}
              >
                {l('Revenir au formulaire', 'Back to form')}
              </button>
              {preview.enabled && (
                <>
                  <label>
                    {l(
                      'Recopie pour confirmer sous deux minutes',
                      'Retype to confirm within two minutes',
                    )}
                    <code>{preview.confirm}</code>
                    <input value={confirm} autoComplete="off" onChange={(e) => write(e.target.value)} />
                  </label>
                  <button className="destructive" disabled={busy || confirm !== preview.confirm}>
                    {l('Exécuter sur Proxmox', 'Execute on Proxmox')}
                  </button>
                </>
              )}
            </>
          )}
        </form>
      )}
    </Shell>
  )
}
type Inventory = {
  images: { image: string; size?: number; present: boolean | null }[]
  templates: { name: string; id: number; kind: string | null; present: boolean | null }[]
}
function Media({ p }: { p: Profile }) {
  const [data, set] = useState<Inventory>()
  const [error, warn] = useState(false)
  const [busy, block] = useState(false)
  if (!p.images.length && !Object.keys(p.catalog).length) return null
  const inspect = async () => {
    block(true)
    warn(false)
    set(undefined)
    try {
      set(await api<Inventory>('operations/library', 'POST', { id: p.id }))
    } catch {
      warn(true)
    } finally {
      block(false)
    }
  }
  const state = (v: boolean | null) =>
    v == null
      ? l('Non vérifié', 'Unverified')
      : v
        ? l('Disponible', 'Available')
        : l('Non disponible', 'Unavailable')
  return (
    <details className="pv-health">
      <summary>
        {l('Modèles et images', 'Templates and images')} ·{' '}
        {p.images.length + Object.keys(p.catalog).length}
      </summary>
      <div className="pv-stack">
        <p>
          {l(
            'Les références autorisées sont définies dans connections.json. La vérification utilise le profil de lecture.',
            'Allowed references are defined in connections.json. Verification uses the read profile.',
          )}
        </p>
        <button className="secondary" disabled={busy} onClick={inspect}>
          {l('Vérifier sur le nœud', 'Check on node')}
        </button>
        {error && <Notice error>{l('Lecture du nœud impossible.', 'Cannot read the node.')}</Notice>}
        <div className="pv-diff">
          {p.images.map((image) => {
            const row = data?.images.find((v) => v.image === image)
            return (
              <div key={image}>
                <b>{image}</b> · {state(row?.present ?? null)}{' '}
                {row?.size != null && ' · ' + size(row.size)}
              </div>
            )
          })}
          {Object.entries(p.catalog).map(([name, id]) => {
            const row = data?.templates.find((v) => v.name === name)
            return (
              <div key={name}>
                <b>
                  {name} · {id}
                </b>{' '}
                {row?.kind} · {state(row?.present ?? null)}
              </div>
            )
          })}
        </div>
      </div>
    </details>
  )
}
export function Operations() {
  const [profiles, set] = useState<Profile[]>([])
  const [selected, open] = useState<Profile>()
  useEffect(() => {
    api<Profile[]>('operations')
      .then(set)
      .catch(() => set([]))
  }, [])
  if (!profiles.length) return null
  return (
    <section className="panel pv-list">
      <div className="split">
        <h2>{l('Opérations Proxmox', 'Proxmox operations')}</h2>
      </div>
      {profiles.map((p) => (
        <div className="pv-row" key={p.id}>
          <div className="pv-title">
            <b>
              {p.name} · {p.node}
            </b>
            <small>
              {p.enabled
                ? l('Écriture activée', 'Writes enabled')
                : l('Prévisualisation seule', 'Preview only')}
            </small>
            <Media p={p} />
          </div>
          <button className="secondary" disabled={!p.allow.length} onClick={() => open(p)}>
            {l('Préparer une opération', 'Plan an operation')}
          </button>
        </div>
      ))}
      {selected && <Operation p={selected} close={() => open(undefined)} />}
    </section>
  )
}
export function ComposeImport() {
  const [rows, set] = useState<ReturnType<typeof parseCompose>>([])
  const [error, warn] = useState(false)
  async function load(f?: File) {
    set([])
    warn(false)
    if (!f) return
    try {
      if (f.size > 262144) throw new Error()
      set(parseCompose(await f.text()))
    } catch {
      warn(true)
    }
  }
  return (
    <details className="panel pv-connections">
      <summary>Docker Compose</summary>
      <p>
        {l(
          'Aperçu local des services et images. Les secrets, montages et commandes ne sont pas importés.',
          'Local service and image preview. No secrets, mounts or commands are imported.',
        )}
      </p>
      <input
        aria-label="Compose YAML"
        type="file"
        accept=".yaml,.yml"
        onChange={(e) => load(e.target.files?.[0])}
      />
      {error && (
        <Notice error>
          {l('Fichier invalide ou supérieur à 256 Kio.', 'Invalid file or larger than 256 KiB.')}
        </Notice>
      )}
      {rows.map((r) => (
        <p key={r.name}>
          {r.name} · {r.image} · {r.depends.join(', ')}
        </p>
      ))}
    </details>
  )
}
