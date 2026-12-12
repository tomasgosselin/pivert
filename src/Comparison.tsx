import { useEffect, useState } from 'react'
import { audit, diff, chart, forecast, type Point } from './timeline.ts'
import { loadVersion } from './library.ts'
import { download, Notice } from './ui.tsx'
import { l, locale } from './locale.ts'
import type { Project } from './projects.ts'

const readable = (key: string, value: string) => {
  if ((key === 'maxmem' || key === 'maxdisk') && /^\d+$/.test(value)) {
    const bytes = Number(value)
    return bytes >= 2 ** 30
      ? (bytes / 2 ** 30).toLocaleString(locale(), { maximumFractionDigits: 2 }) + l(' Gio', ' GiB')
      : (bytes / 2 ** 20).toLocaleString(locale(), { maximumFractionDigits: 2 }) + l(' Mio', ' MiB')
  }
  return value || '∅'
}
const date = (v: Point) => 'r' + v.rev + ' · ' + new Date(v.saved).toLocaleString(locale())
export function Trend({ rows }: { rows: Point[] }) {
  const choices = {
    guests: 'Instances',
    rx: '↓ Mbit/s',
    tx: '↑ Mbit/s',
    issues: l('Points à vérifier', 'Review items'),
    cpu: 'CPU %',
    ram: 'RAM %',
    storage: l('Stockage %', 'Storage %'),
  }
  const [metric, select] = useState<keyof typeof choices>('guests')
  const data = chart(rows).slice(0, 120).reverse()
  const max = Math.max(
    ['cpu', 'ram', 'storage'].includes(metric) ? 100 : 1,
    ...data.map((r) => r[metric] ?? 0),
  )
  return (
    <section className="panel pv-trend">
      <div className="split">
        <h3>
          {l('Évolution', 'Trend')} · {data.length}
        </h3>
        <select
          aria-label={l('Indicateur', 'Metric')}
          value={metric}
          onChange={(e) => select(e.target.value as keyof typeof choices)}
        >
          {Object.entries(choices).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="pv-bars">
        {data.map((r) => (
          <div
            key={r.rev}
            style={{
              height: r[metric] == null ? '2px' : Math.max(4, (100 * r[metric]!) / max) + '%',
              opacity: r[metric] == null ? 0.3 : 1,
            }}
            title={date(r) + ' · ' + (r[metric]?.toFixed(1) ?? '?')}
          />
        ))}
      </div>
      <div className="split">
        <small>{data[0] && date(data[0])}</small>
        <b>
          {choices[metric]} · {data.at(-1)?.[metric]?.toFixed(1) ?? '—'}
        </b>
      </div>
      {(['storage', 'ram'] as const).map((key) => {
        const days = forecast(rows, key)
        return (
          days !== null && (
            <small key={key}>
              {choices[key]} · {l('saturation estimée dans', 'estimated time to capacity')} {days}{' '}
              {l('jours', 'days')}
            </small>
          )
        )
      })}
    </section>
  )
}
export function Comparison({ rows, id }: { rows: Point[]; id: string }) {
  const [a, start] = useState(rows[1]?.rev ?? rows[0].rev)
  const [b, end] = useState(rows[0].rev)
  const [pair, set] = useState<Project[]>()
  const [failed, warn] = useState(false)
  useEffect(() => {
    let live = true
    set(undefined)
    warn(false)
    Promise.all([loadVersion(id, a), loadVersion(id, b)])
      .then((result) => {
        if (live) set(result)
      })
      .catch(() => {
        if (live) warn(true)
      })
    return () => {
      live = false
    }
  }, [id, a, b])
  const changes = pair ? diff(pair[0].board, pair[1].board) : []
  const issues = pair ? audit(pair[1].board, pair[1]) : []
  const options = rows.map((r) => (
    <option value={r.rev} key={r.rev}>
      {date(r)}
    </option>
  ))
  return (
    <div className="pv-stack">
      <Trend rows={rows} />
      <div className="pv-fields">
        <label>
          {l('Référence', 'Baseline')}
          <select value={a} onChange={(e) => start(Number(e.target.value))}>
            {options}
          </select>
        </label>
        <label>
          {l('À comparer', 'Compare with')}
          <select value={b} onChange={(e) => end(Number(e.target.value))}>
            {options}
          </select>
        </label>
      </div>
      {failed && (
        <Notice error>
          {l('Version indisponible. Recharge la liste.', 'Revision unavailable. Reload the list.')}
        </Notice>
      )}
      {pair && (
        <>
          <div className="split">
            <h3>
              {l('Différences', 'Differences')} · {changes.length}
            </h3>
            <button
              className="secondary"
              onClick={() =>
                download('pivert-comparaison-' + a + '-' + b, {
                  id,
                  from: pair[0].saved,
                  to: pair[1].saved,
                  changes,
                  issues,
                })
              }
            >
              {l('Exporter les écarts', 'Export changes')}
            </button>
          </div>
          {!!changes.length && (
            <div className="table-scroll pv-diff">
              <table>
                <thead>
                  <tr>
                    <th>{l('Élément', 'Item')}</th>
                    <th>{l('Champ', 'Field')}</th>
                    <th>r{a}</th>
                    <th>r{b}</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c, i) => (
                    <tr key={i}>
                      <td>
                        <b>
                          {{ add: '+', remove: '−', change: '↔', unknown: '?' }[c.kind]} {c.target}
                        </b>
                      </td>
                      <td>
                        {(
                          {
                            maxcpu: 'vCPU',
                            maxmem: 'RAM',
                            maxdisk: l('Disque', 'Disk'),
                            status: l('État', 'State'),
                            hastate: 'HA',
                          } as Record<string, string>
                        )[c.field] ?? c.field}
                      </td>
                      <td>{readable(c.field, c.before)}</td>
                      <td>{readable(c.field, c.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p>
            {l(
              'Une disparition peut aussi refléter une restriction des droits de lecture. « ? » indique une donnée non lue.',
              'A missing resource can reflect reduced read permissions. “?” indicates missing data.',
            )}
          </p>
          <details>
            <summary>
              Audit · r{b} · {issues.length}
            </summary>
            {issues.map((v, i) => (
              <div key={i}>
                <h3>{v.name}</h3>
                <p>
                  {v.evidence} · {v.action}
                </p>
              </div>
            ))}
          </details>
        </>
      )}
    </div>
  )
}
