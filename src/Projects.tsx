import { demoFleet } from './demo-fleet.ts'
import { insertDemo } from './library.ts'
import { NetworkMap } from './NetworkMap.tsx'
import { LayoutGrid, Network, Plug, Wrench, Sprout } from 'lucide-react'
import { Compliance } from './PolicyPanel.tsx'
import { Integrations } from './Integrations.tsx'
import { Advice } from './Advice.tsx'
import { AddressBook } from './AddressBook.tsx'
import { Cluster } from './Cluster.tsx'
import { Notifications } from './Health.tsx'
import { parseReport, limit } from './exploration.ts'
import { Comparison } from './Comparison.tsx'
import type { Point, Overview } from './timeline.ts'
import { Connections } from './Connections.tsx'
import { FleetStats } from './FleetStats.tsx'
import { matchProjects } from './fleet.ts'
import { UserContext } from './Gate.tsx'
import { lazy, Suspense, useContext, useState, useEffect, useRef } from 'react'
import { Archive, CalendarClock, Download, FolderOpen, Save, Upload, RefreshCw } from 'lucide-react'
import { Heading, Notice, Shell, download, useUI } from './ui.tsx'
import { l } from './locale.ts'
import { importProject, projectFormat, projectLimit, type Project, mergeReport } from './projects.ts'
import {
  listProjects,
  loadDetail,
  loadSelection,
  loadVersion,
  removeProject,
  saveProject,
  versions,
} from './library.ts'

import { stamp, ProjectRow, type ProjectAction } from './ProjectRow.tsx'
import { type Library, problem } from './useLibrary.tsx'
import { offline } from './runtime.ts'

const Reports = lazy(() => import('./ReportsPanel.tsx'))
const ProjectTools = lazy(() => import('./Operations.tsx'))

function History({
  project,
  close,
  open,
  confirmReplace,
}: {
  project: Overview
  close: () => void
  open: (p: Project) => void
  confirmReplace: () => boolean
}) {
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [rows, set] = useState<Point[]>([])
  const [busy, block] = useState(false)
  const [error, warn] = useState('')
  useEffect(() => {
    versions(project.id)
      .then(set)
      .catch((e) => warn(problem(e)))
  }, [project.id])
  return (
    <Shell
      wide
      title={project.name}
      kicker={l('Versions de la carte', 'Map versions')}
      onClose={() => !busy && close()}
    >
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
          disabled={busy}
          onClick={async () => {
            if (!confirmReplace()) return
            block(true)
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
            } finally {
              block(false)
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
export default function Projects({ library }: { library: Library }) {
  const { go, notify } = useUI()
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [projects, set] = useState<Overview[]>([])
  const [view, change] = useState('hosts')
  const [tools, enableTools] = useState(false)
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
  const [history, show] = useState<Overview>()
  const [detail, select] = useState<{ p: Project; task: ProjectAction }>()
  const pending = useRef(0)
  const close = () => select(undefined)
  const [error, warn] = useState('')
  const [loading, wait] = useState(true)
  const [query, search] = useState('')
  const [client, filter] = useState('')
  const found = matchProjects(projects, query, client)
  const clients = [...new Set(projects.map((p) => p.meta?.client).filter(Boolean))].sort()
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let live = true
    listProjects(projects)
      .then((rows) => {
        if (live) {
          set(rows)
          filter((value) => (rows.some((p) => p.meta?.client === value) ? value : ''))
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
  useEffect(
    () => () => {
      pending.current++
    },
    [],
  )
  function open(p: Project) {
    library.attach(p, !!history && !admin && history.id === p.id && history.rev !== p.rev)
    go('explore')
  }
  async function action(p: Overview, task: ProjectAction) {
    const request = ++pending.current
    try {
      const project = await loadDetail(p)
      if (request !== pending.current) return
      if (task === 'open') {
        if (library.confirmReplace()) open(project)
      } else if (task === 'export') download('pivert-' + p.id, { format: projectFormat, project })
      else select({ p: project, task })
    } catch (e) {
      if (request === pending.current) warn(problem(e))
    }
  }
  async function reportSelection() {
    const request = ++pending.current
    try {
      const selected = await loadSelection(found.map(({ p }) => p))
      if (request === pending.current) exportSet(selected)
    } catch (e) {
      if (request === pending.current) warn(problem(e))
    }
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
  const target = useRef<Overview | null>(null)
  // The dialogs of this page save everything but the drawing: an unsaved map keeps its drawing and
  // follows the new revision. A new report replaces the drawing, so there the map must be clean.
  function afterSave(next: Project, drawing = false) {
    if (library.active?.id === next.id) {
      if (!library.dirty) library.attach(next)
      else if (!drawing) library.link((prev) => prev && { ...next, board: prev.board })
    }
    library.reload()
  }
  async function ingest(file?: File) {
    const head = target.current
    if (!file || !head) return
    try {
      if (file.size > limit) throw new Error(l('Limite de 2 Mio.', '2 MiB limit.'))
      const report = parseReport(await file.text())
      const p = await loadDetail(head)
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
      afterSave(next, true)
    } catch (e) {
      warn(problem(e))
    }
  }
  async function remove(p: Overview) {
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
          disabled={library.empty || library.busy || !library.writable}
          onClick={() => library.showSave()}
        >
          <Save size={15} />
          {l('Enregistrer la carte', 'Save map')}
        </button>
        {!!found.length && (
          <button className="secondary" onClick={reportSelection}>
            <Download size={15} />
            {l('Rapports', 'Reports')}
          </button>
        )}
        {!offline && admin && <Advice projects={found.map((row) => row.p)} />}
      </Heading>
      {detail?.task === 'addresses' && (
        <AddressBook p={detail.p} projects={projects} refresh={afterSave} close={close} />
      )}
      {detail?.task === 'cluster' && <Cluster p={detail.p} refresh={afterSave} close={close} />}
      {detail?.task === 'audit' && <Compliance p={detail.p} refresh={afterSave} close={close} />}
      {reports && (
        <Suspense fallback={<p role="status">…</p>}>
          <Reports projects={reports} close={() => exportSet(undefined)} />
        </Suspense>
      )}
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
          <button
            key={key}
            aria-pressed={key === view}
            onClick={() => {
              if (key === 'tools') enableTools(true)
              change(key)
            }}
          >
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
        {tools && (
          <Suspense fallback={<p role="status">…</p>}>
            <ProjectTools server={server} />
          </Suspense>
        )}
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
            <NetworkMap projects={found.map((row) => row.p)} open={(p) => action(p, 'open')} />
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
                      'Enregistre la carte ouverte ou importe un projet PiVErt.',
                      'Save the open map or import a PiVErt project.',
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
                <ProjectRow
                  key={p.id}
                  p={p}
                  matches={matches}
                  action={action}
                  show={show}
                  remove={remove}
                  append={(p) => {
                    target.current = p
                    refreshPicker.current?.click()
                  }}
                />
              ))}
            </section>
          )}
        </>
      )}
      {history && (
        <History
          project={history}
          open={open}
          confirmReplace={library.confirmReplace}
          close={() => show(undefined)}
        />
      )}
    </div>
  )
}
