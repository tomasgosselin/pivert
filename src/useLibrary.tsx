import { useContext, useState, useEffect, useRef } from 'react'
import { Save } from 'lucide-react'
import { UserContext } from './Gate.tsx'
import { Notice, Shell } from './ui.tsx'
import { l } from './locale.ts'
import { offline } from './runtime.ts'
import { blank, type Board } from './exploration.ts'
import { fields, isId, type Project } from './projects.ts'
import { fieldNames } from './fleet.ts'
import { latestProject, saveProject } from './library.ts'

export const problem = (e: unknown) =>
  e instanceof Error ? e.message : l('Stockage indisponible.', 'Storage unavailable.')
const lastKey = 'pivert.last-project'
export function useLibrary(notify: (message: string) => void) {
  const user = useContext(UserContext)
  const admin = !user || user.role === 'admin'
  const [board, setBoard] = useState(blank)
  // Reopening an unchanged workspace must not prompt to save or create
  // another automatic project revision just because telemetry was refreshed.
  const resumed = useRef<Board>(undefined)
  function resumeBoard(next: Board) {
    resumed.current = next
    setBoard(next)
  }
  const [active, link] = useState<Project>()
  const [restore, setRestore] = useState(() => {
    try {
      const id = !user && localStorage.getItem(lastKey)
      if (isId(id)) return id
    } catch {
      /* Browser storage is optional. */
    }
  })
  const [draft, edit] = useState<Project>()
  const [busy, working] = useState(false)
  const [error, warn] = useState('')
  const [serial, refresh] = useState(0)
  const empty =
    !active && board.origin === 'drawing' && !board.lanes.length && board.report.name === 'Proxmox'
  const dirty =
    board !== resumed.current && (active ? active.board !== board : !empty && board.origin !== 'example')
  const [archived, archive] = useState(false)
  const writable = admin || (user?.role === 'editor' && !!active && !archived)
  const saving = useRef(false)
  const reload = () => refresh((n) => n + 1)
  function attach(project: Project, historic = false) {
    archive(historic)
    link(project)
    setBoard(project.board)
    warn('')
  }
  // Only remember a project id. Reload the current revision through the normal library checks.
  useEffect(() => {
    if (!restore) return
    let live = true
    latestProject(restore)
      .then((p) => {
        if (live && p) attach(p)
      })
      .catch((e) => {
        if (live) warn(problem(e))
      })
      .finally(() => {
        if (live) setRestore(undefined)
      })
    return () => {
      live = false
    }
  }, [restore])
  useEffect(() => {
    if (user || restore) return
    try {
      if (active) localStorage.setItem(lastKey, active.id)
      else localStorage.removeItem(lastKey)
    } catch {
      /* Private browsing. */
    }
  }, [active?.id, user, restore])
  function confirmReplace() {
    if (saving.current) {
      notify(l('Enregistrement en cours.', 'Saving in progress.'))
      return false
    }
    return !dirty || confirm(l('Remplacer la carte non enregistrée ?', 'Replace unsaved map?'))
  }
  function update(next: Board) {
    if (board.report !== next.report) {
      const retainDrawing =
        board.origin === 'drawing' && (next.origin === 'report' || next.origin === 'ssh')
      if (!retainDrawing && !confirmReplace()) return false
      if (saving.current) return false
      link(undefined)
      warn('')
    }
    setBoard(next)
    return true
  }
  function showSave(copy = false) {
    warn('')
    edit(
      active && !copy
        ? { ...active, board }
        : {
            ...active,
            id: crypto.randomUUID(),
            board,
            meta: active?.meta,
            name: active?.name ?? board.report.name,
            rev: 0,
            saved: 0,
            keep: active?.keep ?? 30,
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
    if (!writable || !active?.auto || busy || draft || error || !dirty) return
    const handle = setTimeout(() => void commit({ ...active, board }, true), 1000)
    return () => clearTimeout(handle)
  }, [active, board, busy, error, draft, writable])
  useEffect(() => {
    if (!dirty) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [dirty])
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
    board,
    empty,
    update,
    refreshBoard: setBoard,
    resumeBoard,
    confirmReplace,
    restoring: !!restore,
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
    dirty,
  }
}
export type Library = ReturnType<typeof useLibrary>
