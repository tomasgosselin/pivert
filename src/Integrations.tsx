import { useEffect, useState } from 'react'
import { api } from './library.ts'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'

export function Integrations() {
  const [items, set] = useState<{ name: string; type: string }[]>([])
  const [data, show] = useState<{ index: number; rows: string[][] }>()
  const [busy, block] = useState(false)
  const [error, warn] = useState(false)
  useEffect(() => {
    api<typeof items>('integrations')
      .then(set)
      .catch(() => set([]))
  }, [])
  async function read(index: number) {
    block(true)
    warn(false)
    show(undefined)
    try {
      show({ index, rows: await api<string[][]>('integrations/' + index, 'POST') })
    } catch {
      warn(true)
    } finally {
      block(false)
    }
  }
  if (!items.length) return null
  return (
    <details className="panel pv-connections">
      <summary>
        {l('Intégrations', 'Integrations')} · {items.length}
      </summary>
      <p>
        {l(
          'Lecture ponctuelle · 200 lignes maximum par réponse',
          'One-off read · up to 200 rows per response',
        )}
      </p>
      <div className="actions">
        {items.map((c, index) => (
          <button className="secondary" key={index} disabled={busy} onClick={() => read(index)}>
            {c.name} · {c.type}
          </button>
        ))}
      </div>
      {error && <Notice error>{l('Lecture indisponible.', 'Unable to read data.')}</Notice>}
      {data && (
        <div className="table-scroll pv-diff">
          <table>
            <caption>
              {items[data.index].name} · {data.rows.length}
            </caption>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
