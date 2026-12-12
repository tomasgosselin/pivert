import { useContext, useState, useEffect, useRef } from 'react'
import { Save } from 'lucide-react'
import { UserContext } from './Gate.tsx'
import { Notice, Shell } from './ui.tsx'
import { l } from './locale.ts'
import { offline } from './runtime.ts'
import type { Board } from './exploration.ts'
import { fields, type Project } from './projects.ts'
import { fieldNames } from './fleet.ts'
import { saveProject } from './library.ts'

export const problem = (e: unknown) =>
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
