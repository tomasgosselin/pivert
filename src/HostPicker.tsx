import { useState, useEffect, useContext } from 'react'
import {
  Check,
  ChevronRight,
  Download,
  FlaskConical,
  Folders,
  KeyRound,
  Server,
  Workflow,
} from 'lucide-react'
import { RuntimeContext } from './Gate.tsx'
import { l } from './locale.ts'
import { tr } from './messages.ts'
import { host } from './model.ts'
import { projectIndex, loadDetail, type Head } from './library.ts'
import { type Library, problem } from './useLibrary.tsx'
import { exportLab, Notice, pages, Shell, useUI, type Page } from './ui.tsx'

export function HostPicker({
  library,
  demo,
  switchMode,
}: {
  library: Library
  demo: boolean
  switchMode: (demo: boolean, page?: Page) => void
}) {
  const { lab } = useUI()
  const { ssh } = useContext(RuntimeContext)
  const { board, active } = library
  const [projects, list] = useState<Head[]>([])
  const [error, warn] = useState('')
  const [loading, select] = useState<Head>()
  useEffect(() => {
    let live = true
    projectIndex()
      .then((rows) => {
        if (live) list(rows)
      })
      .catch((e) => {
        if (live) warn(problem(e))
      })
    return () => {
      live = false
    }
  }, [library.serial])
  useEffect(() => {
    if (!loading) return
    let live = true
    loadDetail(loading)
      .then((project) => {
        if (!live) return
        library.attach(project)
        switchMode(false)
      })
      .catch((e) => {
        if (live) {
          select(undefined)
          warn(problem(e))
        }
      })
    return () => {
      live = false
    }
  }, [loading])
  const others = projects.filter((p) => p.id !== active?.id || p.rev !== active.rev)
  return (
    <Shell title={tr('Hôte et mode de connexion')}>
      <button className="option inv-host" aria-pressed={!demo} onClick={() => switchMode(false)}>
        <Server size={18} />
        <span>
          <b>{library.empty ? l('Mon infrastructure', 'My infrastructure') : board.report.name}</b>
          <small>
            {library.empty
              ? l('Aucun relevé', 'No inventory')
              : (active ? active.name + ' · r' + active.rev + ' · ' : '') +
                board.report.guests.length +
                ' instances'}
          </small>
        </span>
        {!demo && <Check size={18} />}
      </button>
      {error && <Notice error>{error}</Notice>}
      {!!others.length && (
        <div>
          <div className="eyebrow">{l('Inventaires enregistrés', 'Saved inventories')}</div>
          <div className="results">
            {others.map((p) => (
              <button
                key={p.id}
                className="option"
                disabled={!!loading || library.busy}
                onClick={() => {
                  if (library.confirmReplace()) select(p)
                }}
              >
                <Folders size={16} />
                {p.name}
                <small>{loading === p ? '…' : 'r' + p.rev}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        {ssh && (
          <button className="option" onClick={() => switchMode(false, 'ssh')}>
            <KeyRound size={17} />
            {pages.ssh}
            <ChevronRight size={16} />
          </button>
        )}
        <button className="option" onClick={() => switchMode(false, 'projects')}>
          <Folders size={17} />
          {pages.projects}
          <ChevronRight size={16} />
        </button>
        <button className="option" onClick={() => switchMode(false, 'explore')}>
          <Workflow size={17} />
          {tr('Explorer un relevé ou dessiner une carte')}
          <ChevronRight size={16} />
        </button>
      </div>
      <button className="option inv-host" aria-pressed={demo} onClick={() => switchMode(true)}>
        <FlaskConical size={18} />
        <span>
          <b>
            {host.name} {tr('· démo')}
          </b>
          <small>{l('Simulation locale · données fictives', 'Local simulation · fictional data')}</small>
        </span>
        {demo && <Check size={18} />}
      </button>
      {demo && (
        <button className="option" onClick={() => exportLab(lab)}>
          <Download size={17} />
          {tr('Exporter la simulation en JSON')}
        </button>
      )}
    </Shell>
  )
}
