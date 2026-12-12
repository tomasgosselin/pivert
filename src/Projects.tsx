import { demoFleet } from './demo-fleet.ts'
import { insertDemo } from './library.ts'
import { NetworkMap } from './NetworkMap.tsx'
import { LayoutGrid, Network, Plug, Wrench, Sprout } from 'lucide-react'
import { Compliance } from './PolicyPanel.tsx'
import { Operations, ComposeImport } from './Operations.tsx'
import { Integrations } from './Integrations.tsx'
import { Advice } from './Advice.tsx'
import { AddressBook } from './AddressBook.tsx'
import { Cluster } from './Cluster.tsx'
import { Reports } from './ReportsPanel.tsx'
import { Health, Notifications } from './Health.tsx'
import { parseReport, limit } from './exploration.ts'
import { Comparison } from './Comparison.tsx'
import type { Point } from './timeline.ts'
import { Connections } from './Connections.tsx'
import { FleetStats } from './FleetStats.tsx'
import { fields } from './projects.ts'
import { fieldNames, matchProjects } from './fleet.ts'
import { UserContext } from './Gate.tsx'
import { useContext, useState, useEffect, useRef } from 'react'
import {
  Archive,
  CalendarClock,
  Download,
  FolderOpen,
  Save,
  Trash2,
  Upload,
  RefreshCw,
  Server,
} from 'lucide-react'
import { Heading, Notice, Shell, download, useUI } from './ui.tsx'
import { l, locale } from './locale.ts'
import type { Board } from './exploration.ts'
import { importProject, projectFormat, projectLimit, type Project, mergeReport } from './projects.ts'
import { listProjects, loadVersion, offline, removeProject, saveProject, versions } from './library.ts'

export const stamp = (n: number) =>
  new Date(n).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' })
const problem = (e: unknown) =>
  e instanceof Error ? e.message : l('Stockage indisponible.', 'Storage unavailable.')
export function useLibrary(board: Board, update: (b: Board) => void, notify: (message: string) => void) {
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [linked, link] = useState<Project>()
  const [draft, edit] = useState<Project>()
  const [busy, working] = useState(false)
  const [error, warn] = useState('')
  const [serial, refresh] = useState(0)
  const active = linked?.board.report === board.report ? linked : undefined
  const [archived, archive] = useState(false)
  const writable = admin || (user?.role === 'editor' && !!active && !archived)
  const saving = useRef(false)
  const reload = () => refresh((n) => n + 1)
  function attach(project: Project, historic = false) {
    archive(historic)
    link(project)
    update(project.board)
  }
  function showSave(copy = false) {
    warn('')
    edit(
      active && !copy
        ? { ...active, board }
        : {
            id: crypto.randomUUID(),
            board,
            meta: active?.meta,
            name: active?.name ?? board.report.name,
            rev: 0,
            saved: 0,
            keep: 30,
            auto: false,
          },
    )
  }
  async function commit(p: Project, automatic = false) {
    if (saving.current) return
    saving.current = true
    working(true)
    warn('')
    try {
      const saved = await saveProject(p)
      link((prev) => (automatic && prev?.id !== p.id ? prev : { ...saved, board: p.board }))
      if (!automatic) edit(undefined)
      reload()
      notify(l('Carte enregistrée', 'Map saved') + ' · ' + saved.name + ' · r' + saved.rev)
    } catch (e) {
      warn(problem(e))
    } finally {
      saving.current = false
      working(false)
    }
  }
  useEffect(() => {
    if (!writable || !active?.auto || busy || draft || error || active.board === board) return
    const handle = setTimeout(() => void commit({ ...active, board }, true), 1000)
    return () => clearTimeout(handle)
  }, [active, board, busy, error, draft, writable])
  useEffect(() => {
    if (!active || active.board === board) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [board, active])
  const close = () => {
    if (!busy) {
      edit(undefined)
      warn('')
    }
  }
  const dialog = draft && (
    <Shell
      title={l('Enregistrer la carte', 'Save map')}
      kicker={draft.rev ? draft.name + ' · r' + draft.rev : board.report.name}
      onClose={close}
      footer={
        <>
          {admin && draft.rev > 0 && (
            <button className="secondary" disabled={busy} onClick={() => showSave(true)}>
              {l('Créer une copie', 'Save a copy')}
            </button>
          )}
          <button className="primary" type="submit" form="save-map" disabled={busy}>
            <Save size={16} />
            {l('Enregistrer', 'Save')}
          </button>
        </>
      }
    >
      <form
        className="pv-stack"
        id="save-map"
        onSubmit={(e) => {
          e.preventDefault()
          void commit(draft)
        }}
      >
        <label>
          {l('Nom du projet', 'Project name')}
          <input
            autoFocus
            required
            maxLength={100}
            value={draft.name}
            onChange={(e) => edit({ ...draft, name: e.target.value })}
          />
        </label>
        <div className="pv-fields">
          {fields.map((key) => (
            <label key={key}>
              {fieldNames()[key]}
              <input
                maxLength={100}
                disabled={!admin && key === 'client'}
                value={draft.meta?.[key] ?? ''}
                onChange={(e) => edit({ ...draft, meta: { ...draft.meta, [key]: e.target.value } })}
              />
            </label>
          ))}
        </div>
        <label>
          {l('Versions à conserver', 'Versions to keep')}
          <input
            required
            type="number"
            min={1}
            max={1000}
            disabled={!admin}
            value={draft.keep || ''}
            onChange={(e) => edit({ ...draft, keep: Number(e.target.value) })}
          />
        </label>
        {draft.rev >= draft.keep && (
          <Notice>
            {l(
              'Les versions les plus anciennes seront supprimées pour respecter cette limite.',
              'Older revisions will be removed to enforce this limit.',
            )}
          </Notice>
        )}
        <label className="pv-check">
          <input
            type="checkbox"
            checked={draft.auto}
            onChange={(e) => edit({ ...draft, auto: e.target.checked })}
          />
          {l('Enregistrer automatiquement mes modifications', 'Automatically save my edits')}
        </label>
        <Notice>
          {offline
            ? l(
                'La carte et le relevé restent dans ce navigateur. Exporte une copie avant d’effacer ses données.',
                'The map and inventory stay in this browser. Export a copy before clearing its data.',
              )
            : l(
                'La carte et le relevé seront conservés dans la base SQLite du serveur.',
                'The map and inventory will be kept in the server’s SQLite database.',
              )}
        </Notice>
        {error && <Notice error>{error}</Notice>}
      </form>
    </Shell>
  )
  return {
    dialog,
    showSave,
    writable,
    active,
    attach,
    serial,
    reload,
    link,
    busy,
    error: draft ? '' : error,
    dirty: !!active && active.board !== board,
  }
}
export type Library = ReturnType<typeof useLibrary>

function History({
  project,
  close,
  open,
}: {
  project: Project
  close: () => void
  open: (p: Project) => void
}) {
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [rows, set] = useState<Point[]>([])
  const [error, warn] = useState('')
  useEffect(() => {
    versions(project.id)
      .then(set)
      .catch((e) => warn(problem(e)))
  }, [project.id])
  return (
    <Shell wide title={project.name} kicker={l('Versions de la carte', 'Map versions')} onClose={close}>
      {error && <Notice error>{error}</Notice>}
      {rows.length > 0 && <Comparison rows={rows} id={project.id} />}
      <p>
        {!admin
          ? l(
              'Les anciennes versions sont consultables en lecture seule.',
              'Older revisions are read-only.',
            )
          : l(
              'Ouvrir une version antérieure crée une copie indépendante.',
              'Opening an older version creates an independent copy.',
            )}
      </p>
      {rows.map((v) => (
        <button
          key={v.rev}
          className="option"
          onClick={async () => {
            try {
              const p = await loadVersion(project.id, v.rev)
              open(
                v.rev === project.rev
                  ? p
                  : !admin
                    ? { ...p, auto: false, rev: v.rev }
                    : await saveProject({
                        ...p,
                        id: crypto.randomUUID(),
                        rev: 0,
                        name: p.name.slice(0, 86) + ' · r' + v.rev,
                        auto: false,
                      }),
              )
            } catch (e) {
              warn(problem(e))
            }
          }}
        >
          <CalendarClock size={16} />r{v.rev}
          <small>{stamp(v.saved)}</small>
        </button>
      ))}
    </Shell>
  )
}
export function Projects({ library, board }: { library: Library; board: Board }) {
  const { go, notify } = useUI()
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [projects, set] = useState<Project[]>([])
  const [view, change] = useState('hosts')
  const [seeding, seed] = useState(false)
  const server = !offline && admin
  const views = [
    { key: 'hosts', label: l('Inventaires', 'Inventories'), icon: LayoutGrid },
    { key: 'links', label: l('Interconnexions', 'Interconnections'), icon: Network },
    ...(server
      ? [{ key: 'connect', label: l('Connexions et alertes', 'Connections and alerts'), icon: Plug }]
      : []),
    { key: 'tools', label: l('Outils', 'Tools'), icon: Wrench },
  ]
  async function seedFleet() {
    seed(true)
    try {
      await insertDemo(demoFleet())
      library.reload()
      notify(
        l(
          'Trois hôtes fictifs ajoutés dans ce navigateur.',
          'Three sample hosts added to this browser.',
        ),
      )
    } catch (e) {
      warn(problem(e))
    } finally {
      seed(false)
    }
  }
  const [reports, exportSet] = useState<Project[]>()
  const [history, show] = useState<Project>()
  const [error, warn] = useState('')
  const [loading, wait] = useState(true)
  const [query, search] = useState('')
  const [client, filter] = useState('')
  const found = matchProjects(projects, query, client)
  const clients = [...new Set(projects.map((p) => p.meta?.client).filter(Boolean))].sort()
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let live = true
    listProjects()
      .then((rows) => {
        if (live) {
          set(rows)
          warn('')
        }
      })
      .catch((e) => {
        if (live) warn(problem(e))
      })
      .finally(() => {
        if (live) wait(false)
      })
    return () => {
      live = false
    }
  }, [library.serial])
  function open(p: Project) {
    if (
      (library.dirty || (!library.active && board.origin !== 'example')) &&
      !confirm(l('Remplacer la carte non enregistrée ?', 'Replace unsaved map?'))
    )
      return
    library.attach(p, !!history && !admin && history.id === p.id && history.rev !== p.rev)
    go('explore')
  }
  async function load(file?: File) {
    if (!file) return
    try {
      if (file.size > projectLimit * 2) throw new Error(l('Fichier trop volumineux.', 'File too large.'))
      const p = await saveProject(importProject(await file.text()))
      library.reload()
      notify(l('Copie importée', 'Copy imported') + ' · ' + p.name)
    } catch (e) {
      warn(problem(e))
    }
  }
  const refreshPicker = useRef<HTMLInputElement>(null)
  const target = useRef<Project | null>(null)
  async function ingest(file?: File) {
    const p = target.current
    if (!file || !p) return
    try {
      if (file.size > limit) throw new Error(l('Limite de 2 Mio.', '2 MiB limit.'))
      const report = parseReport(await file.text())
      if (report.name !== p.board.report.name)
        throw new Error(l('Hôte différent de celui du projet.', 'Different project host.'))
      if (
        !confirm(
          l('Ajouter ce relevé au projet', 'Append inventory to project') +
            ' ' +
            p.name +
            ' · ' +
            report.guests.length +
            ' instances ?',
        )
      )
        return
      const next = await saveProject({ ...p, board: mergeReport(p, report) })
      if (library.active?.id === p.id && !library.dirty) library.attach(next)
      library.reload()
    } catch (e) {
      warn(problem(e))
    }
  }
  async function remove(p: Project) {
    if (
      !confirm(
        l('Supprimer ce projet et toutes ses versions ?', 'Delete this project and all its revisions?') +
          ' ' +
          p.name,
      )
    )
      return
    try {
      await removeProject(p)
      if (p.id === library.active?.id) library.link(undefined)
      library.reload()
    } catch (e) {
      warn(problem(e))
    }
  }
  return (
    <div className="pv-stack">
      <Heading
        title={l('Mon parc', 'My fleet')}
        subtitle={
          offline
            ? l('Stockage dans ce navigateur', 'Stored in this browser')
            : l('Bibliothèque du serveur · SQLite', 'Server library · SQLite')
        }
      >
        <input
          type="file"
          accept=".json"
          hidden
          ref={picker}
          aria-label={l('Fichier du projet', 'Project file')}
          onChange={(e) => {
            void load(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button className="secondary" disabled={!admin} onClick={() => picker.current?.click()}>
          <Upload size={15} />
          {l('Importer un projet', 'Import project')}
        </button>
        <button
          className="primary"
          disabled={library.busy || !library.writable}
          onClick={() => library.showSave()}
        >
          <Save size={15} />
          {l('Enregistrer la carte', 'Save map')}
        </button>
        {!!found.length && (
          <button className="secondary" onClick={() => exportSet(found.map((item) => item.p))}>
            <Download size={15} />
            {l('Rapports', 'Reports')}
          </button>
        )}
        {!offline && admin && <Advice projects={found.map((row) => row.p)} />}
      </Heading>
      {reports && <Reports projects={reports} close={() => exportSet(undefined)} />}
      {error && <Notice error>{error}</Notice>}
      <input
        hidden
        ref={refreshPicker}
        type="file"
        accept=".json"
        aria-label={l('Relevé de mise à jour', 'Updated report')}
        onChange={(e) => {
          void ingest(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <nav className="pv-tabs" aria-label={l('Vues du parc', 'Fleet views')}>
        {views.map(({ key, label, icon: Icon }) => (
          <button key={key} aria-pressed={key === view} onClick={() => change(key)}>
            <Icon size={16} />
            {label}
          </button>
        ))}
      </nav>
      {server && (
        <div className="pv-stack" hidden={view !== 'connect'}>
          <Connections reload={library.reload} />
          <Notifications reload={library.reload} />
          <Integrations />
        </div>
      )}
      <div className="pv-stack" hidden={view !== 'tools'}>
        {server && <Operations />}
        <ComposeImport />
      </div>
      {(view === 'hosts' || view === 'links') && (
        <>
          {!!projects.length && (
            <>
              <div className="pv-filters">
                <input
                  type="search"
                  aria-label={l('Rechercher dans le parc', 'Search fleet')}
                  placeholder={l(
                    'Hôte, instance, VMID, site, étiquette…',
                    'Host, guest, VMID, site, tag…',
                  )}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <select
                  aria-label={l('Filtrer par client', 'Filter by customer')}
                  value={client}
                  onChange={(e) => filter(e.target.value)}
                >
                  <option value="">{l('Tous les clients', 'All customers')}</option>
                  {clients.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              {found.length ? (
                view === 'hosts' && <FleetStats projects={found.map((row) => row.p)} />
              ) : (
                <Notice>{l('Aucun résultat.', 'No results.')}</Notice>
              )}
            </>
          )}
          {view === 'links' ? (
            <NetworkMap projects={found.map((row) => row.p)} open={open} />
          ) : (
            <section className="panel pv-list">
              <div className="split">
                <h2>
                  <Archive size={18} />
                  {l('Projets', 'Projects')} · {found.length}
                </h2>
                <button
                  className="icon-btn"
                  aria-label={l('Actualiser', 'Refresh')}
                  onClick={library.reload}
                >
                  <RefreshCw size={16} />
                </button>
              </div>
              {!projects.length && !loading && !error && (
                <div className="pv-blank">
                  <FolderOpen size={36} />
                  <h3>{l('Ta première carte', 'Your first map')}</h3>
                  <p>
                    {l(
                      'Enregistre la carte ouverte ou importe un projet Pivert.',
                      'Save the open map or import a Pivert project.',
                    )}
                  </p>
                  <button className="secondary" onClick={() => go('explore')}>
                    {l('Ouvrir Exploration', 'Open Discovery')}
                  </button>
                  {offline && (
                    <>
                      <button className="primary" disabled={seeding} onClick={() => void seedFleet()}>
                        <Sprout size={16} />
                        {l('Charger le parc fictif', 'Load sample fleet')}
                      </button>
                      <small>
                        {l(
                          '3 hôtes · 2 clients · 14 jours d’historique dans ce navigateur',
                          '3 hosts · 2 customers · 14 days of history in this browser',
                        )}
                      </small>
                    </>
                  )}
                </div>
              )}
              {found.map(({ p, matches }) => (
                <article key={p.id} className="pv-row">
                  <Server size={20} />
                  <div className="pv-title">
                    {p.meta && <small>{Object.values(p.meta).join(' / ')}</small>}
                    <h3>{p.name}</h3>
                    <Health project={p} />
                    <div className="actions pv-controls" key={p.rev}>
                      <AddressBook
                        p={p}
                        projects={projects}
                        refresh={(next) => {
                          if (library.active?.id === p.id && !library.dirty) library.attach(next)
                          library.reload()
                        }}
                      />
                      <Cluster p={p} reload={library.reload} />
                      <Compliance
                        p={p}
                        refresh={(next) => {
                          if (library.active?.id === p.id && !library.dirty) library.attach(next)
                          library.reload()
                        }}
                      />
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
                    <button className="secondary" onClick={() => open(p)}>
                      {l('Ouvrir', 'Open')}
                    </button>
                    <button
                      className="icon-btn"
                      disabled={user?.role === 'reader'}
                      title={l('Ajouter un relevé', 'Append report')}
                      aria-label={l('Ajouter un relevé', 'Append report')}
                      onClick={() => {
                        target.current = p
                        refreshPicker.current?.click()
                      }}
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
                      onClick={() => download('pivert-' + p.id, { format: projectFormat, project: p })}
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
              ))}
            </section>
          )}
        </>
      )}
      {history && <History project={history} open={open} close={() => show(undefined)} />}
    </div>
  )
}
