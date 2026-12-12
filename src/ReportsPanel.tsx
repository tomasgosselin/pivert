import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import { Shell, Notice } from './ui.tsx'
import { csv, diagram, dossier, excel, reportHTML, tables } from './reports.ts'
import type { Project } from './projects.ts'
import { l, language } from './locale.ts'
import type { ArchiveRequest } from './report-worker.ts'

function save(ext: string, data: string | Uint8Array | Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    data instanceof Blob ? data : new Blob([typeof data === 'string' ? data : new Uint8Array(data)]),
  )
  link.download = 'pivert-' + new Date().toISOString().slice(0, 10) + '.' + ext
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
async function png(p: Project) {
  const { svg, height } = diagram(p)
  const img = new Image()
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    if (height > 16000) throw new Error()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1000
    canvas.height = height
    canvas.getContext('2d')!.drawImage(img, 0, 0)
    const result = await new Promise<Blob | null>((ok) => canvas.toBlob(ok))
    if (!result) throw new Error()
    save('png', result)
  } finally {
    URL.revokeObjectURL(url)
  }
}
export default function Reports({ projects, close }: { projects: Project[]; close: () => void }) {
  const [id, pick] = useState(projects[0].id)
  const [title, rename] = useState(
    l('Dossier technique', 'Technical report') + ' · ' + (projects[0].meta?.client || 'PiVErt'),
  )
  const [logo, brand] = useState('')
  const [error, warn] = useState(false)
  const p = projects.find((item) => item.id === id)!
  const data = useMemo(() => {
    let rows: ReturnType<typeof tables> | undefined
    return () => (rows ??= tables(projects))
  }, [projects])
  const [printing, setPrinting] = useState(false)
  const worker = useRef<Worker | null>(null)
  const [packing, setPacking] = useState(false)
  const [archiveError, setArchiveError] = useState(false)
  useEffect(() => () => worker.current?.terminate(), [])
  function archive() {
    if (worker.current) return
    setArchiveError(false)
    const finish = (zip?: Uint8Array) => {
      worker.current?.terminate()
      worker.current = null
      setPacking(false)
      if (zip) save('zip', zip)
      else setArchiveError(true)
    }
    try {
      if (import.meta.env.MODE === 'standalone' || typeof Worker === 'undefined') {
        finish(dossier(projects, title, logo, data()))
        return
      }
      setPacking(true)
      const task = new Worker(new URL('./report-worker.ts', import.meta.url), { type: 'module' })
      worker.current = task
      task.onmessage = (event: MessageEvent<Uint8Array>) => finish(event.data)
      task.onerror = task.onmessageerror = () => finish()
      task.postMessage({ projects, title, logo, language } satisfies ArchiveRequest)
    } catch {
      finish()
    }
  }
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  async function logoFile(f?: File) {
    brand('')
    warn(false)
    if (!f) return
    if (!['image/png', 'image/jpeg'].includes(f.type) || f.size > 512000) return warn(true)
    const reader = new FileReader()
    reader.onload = () => brand(String(reader.result))
    reader.onerror = () => warn(true)
    reader.readAsDataURL(f)
  }
  return (
    <Shell
      wide
      title={l('Rapports et cartes', 'Reports and maps')}
      kicker={projects.length + ' ' + l('projet(s) sélectionné(s)', 'selected project(s)')}
      onClose={close}
    >
      <div className="pv-stack">
        <Notice>
          {l(
            'Le rapport contient toutes les instances des projets filtrés. Vérifie le périmètre avant diffusion.',
            'Reports include all guests from filtered projects. Check the scope before sharing.',
          )}
        </Notice>
        <details>
          <summary>{l('Périmètre du rapport', 'Report scope')}</summary>
          {projects.map((row) => (
            <p key={row.id}>
              {row.meta?.client} · {row.name} · r{row.rev}
            </p>
          ))}
        </details>
        <div className="pv-fields">
          <label>
            {l('Titre du document', 'Document title')}
            <input value={title} maxLength={100} onChange={(e) => rename(e.target.value)} />
          </label>
          <label>
            Logo · PNG / JPEG ≤ 500 KiB
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(e) => logoFile(e.target.files?.[0])}
            />
          </label>
        </div>
        <div className="actions">
          <button className="primary" onClick={archive} disabled={packing}>
            <Download size={15} />
            {packing ? l('Création du ZIP…', 'Creating archive…') : l('Dossier ZIP', 'ZIP archive')}
          </button>
          <button className="secondary" onClick={() => save('xlsx', excel(data()))}>
            Excel
          </button>
          <button className="secondary" onClick={() => save('csv', csv(Object.values(data())[0]))}>
            CSV
          </button>
          <button
            className="secondary"
            onClick={() => save('html', reportHTML(projects, title, logo, data()))}
          >
            HTML
          </button>
          <button className="secondary" onClick={() => window.print()}>
            <Printer size={15} />
            {l('Imprimer / PDF', 'Print / PDF')}
          </button>
        </div>
        <label>
          {l('Schéma cible du projet', 'Project target map')}
          <select value={id} onChange={(e) => pick(e.target.value)}>
            {projects.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="actions">
          {(['svg', 'mmd', 'drawio'] as const).map((ext, i) => (
            <button className="secondary" key={ext} onClick={() => save(ext, diagram(p)[ext])}>
              {['SVG', 'Mermaid', 'Draw.io'][i]}
            </button>
          ))}
          <button className="secondary" onClick={() => png(p).catch(() => warn(true))}>
            PNG
          </button>
        </div>
        {archiveError && (
          <Notice error>
            {l('Création du dossier ZIP impossible.', 'Could not create ZIP archive.')}
          </Notice>
        )}
        {error && (
          <Notice error>
            {l(
              'Vérifie le format et la taille du logo. Pour une grande carte, utilise SVG.',
              'Check logo format and size. For large maps, use SVG.',
            )}
          </Notice>
        )}
        {printing &&
          createPortal(
            <div id="pv-print">
              {logo && <img src={logo} alt="" height="64" />}
              <h1>{title}</h1>
              {projects.map((item) => (
                <p key={item.id}>
                  {item.meta?.client} · {item.name} · r{item.rev} ·{' '}
                  {new Date(item.saved).toLocaleString()}
                </p>
              ))}
              {Object.entries(data()).map(([k, rows]) => (
                <section key={k}>
                  <h2>{k}</h2>
                  <table>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i}>
                          {r.map((v, j) => (
                            <td key={j}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}
            </div>,
            document.body,
          )}
      </div>
    </Shell>
  )
}
