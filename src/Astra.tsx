import { useState, useRef, useEffect } from 'react'
import { ScanEye, LoaderCircle, CheckCircle2, AlertCircle, ShieldCheck, Sparkles } from 'lucide-react'
import { l } from './locale.ts'
import { privateResponse, sshMessage } from './ssh-client.ts'
import './astra.css'

type GuestRow = {
  kind: string
  id: number
  name?: string
  state: string
  cores: number | null
  memoryMiB: number | null
}
type Reading = {
  at: number
  error?: string
  errors?: Record<string, string>
  guests?: GuestRow[]
  truncated?: boolean
  total?: number
  id?: number
  state?: string
  config?: {
    osType: string | null
    cores: number | null
    memoryMiB: number | null
    rootSize?: string
    network: {
      nic: string
      bridge: string | null
      vlan: number | null
      ipv4: string
      firewall: boolean
    }[]
  }
  os?: { id: string; version?: string }
  services?: { manager: string; items: { name: string; state: string; sub?: string }[]; omitted: number }
  docker?: {
    engine: string
    containers?: {
      name: string | null
      image: string | null
      ports: string[]
      state: string
      project: string | null
      service: string | null
    }[]
    omitted?: number
  }
}
export type Observation =
  | { type: 'input'; input: unknown }
  | { type: 'reset' | 'analyze' }
  | { type: 'read'; id?: number; name: string }
  | { type: 'part'; id: number; part: string }
  | { type: 'result'; id?: number; name: string; value: Reading }

function errorMessage(code: string) {
  if (code === 'denied') return l('Accès refusé', 'Access denied')
  if (code === 'unsupported' || code === 'command')
    return l('Collecte non prise en charge', 'Unsupported collector')
  if (code === 'changed') return l('Cible absente ou modifiée', 'Target missing or changed')
  if (code === 'pct') return l('Accès à pct indisponible', 'pct unavailable')
  if (code === 'timeout') return l('Délai dépassé', 'Timed out')
  return l('Lecture indisponible', 'Read unavailable')
}

function stateText(state: string) {
  const names: Record<string, string> = {
    running: l('En marche', 'Running'),
    stopped: l('Arrêté', 'Stopped'),
    exited: l('Arrêté', 'Exited'),
    active: l('Actif', 'Active'),
    inactive: l('Inactif', 'Inactive'),
    failed: l('Échec', 'Failed'),
    unknown: l('Inconnu', 'Unknown'),
  }
  return names[state] ?? state
}
function Summary({ data }: { data: Reading }) {
  const { config, os, services, docker } = data
  return (
    <div className="astra-facts">
      {data.error && <span className="danger">{errorMessage(data.error)}</span>}
      {data.guests?.map((g) => (
        <div key={g.id}>
          <b>
            {g.kind} {g.id} {g.name}
          </b>{' '}
          · {stateText(g.state)}
          <small>
            {g.cores != null && g.cores + ' vCPU '}
            {g.memoryMiB != null && ' · ' + g.memoryMiB + ' MiB'}
          </small>
        </div>
      ))}
      {data.truncated && <small>{l('Liste tronquée', 'List truncated')}</small>}
      {data.state && (
        <b>
          {stateText(data.state)} · {os?.id ?? config?.osType} {os?.version}
        </b>
      )}
      {data.state === 'stopped' && (
        <small>
          {l('Aucune lecture interne sur un CT arrêté.', 'No internal reads on a stopped CT.')}
        </small>
      )}
      {config && (
        <div>
          {[
            config.cores != null ? config.cores + ' vCPU' : null,
            config.memoryMiB != null ? config.memoryMiB + ' MiB' : null,
            config.rootSize,
          ]
            .filter(Boolean)
            .join(' · ')}
          {config.network.map((p) => (
            <small key={p.nic}>
              {p.nic} · {p.bridge} {p.vlan != null ? ' · VLAN ' + p.vlan : ''} · {p.ipv4}
            </small>
          ))}
        </div>
      )}
      {docker && (
        <div>
          <b>Docker{docker.containers ? ' · ' + docker.containers.length : ''}</b>
          {docker.engine !== 'running' && (
            <small>
              {docker.engine === 'no_cli'
                ? l('Client non détecté', 'Client not detected')
                : l(
                    'Moteur local non confirmé, aucune interrogation.',
                    'Local engine not confirmed, no query.',
                  )}
            </small>
          )}
          {docker.containers?.map((c, i) => (
            <div key={i}>
              {c.name || c.service || '—'} · {stateText(c.state)}
              <small>
                {[c.image, c.project && 'Compose ' + c.project, c.ports.join(', ')]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          ))}
          {!!docker.omitted && (
            <small>
              + {docker.omitted} {l('non affichés', 'omitted')}
            </small>
          )}
        </div>
      )}
      {services && (
        <details>
          <summary>
            {services.manager} · {services.items.length} services
          </summary>
          {services.items.map((s, i) => (
            <div key={i}>
              {s.name} · {stateText(s.state)} {s.sub && '(' + s.sub + ')'}
            </div>
          ))}
          {!!services.omitted && (
            <small>
              + {services.omitted} {l('non affichés', 'omitted')}
            </small>
          )}
        </details>
      )}
      {Object.entries(data.errors ?? {}).map(([k, v]) => (
        <small key={k} className="danger">
          {k} · {errorMessage(v)}
        </small>
      ))}
    </div>
  )
}

export function LocalInspection({
  access,
  id,
  ask,
}: {
  access: string
  id: number
  ask?: (id: number, access: string) => void
}) {
  const [reading, show] = useState<Reading>()
  const [error, warn] = useState('')
  const [busy, work] = useState(false)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  async function inspect() {
    if (current.current) {
      current.current.abort()
      return
    }
    const request = new AbortController()
    current.current = request
    work(true)
    show(undefined)
    warn('')
    try {
      const result = await privateResponse('ssh/inspect-ct', { access, id }, request.signal)
      const data = await result.json()
      if (!request.signal.aborted) show(data)
    } catch (e) {
      if (!request.signal.aborted) warn(sshMessage((e as Error).message))
    } finally {
      current.current = null
      work(false)
    }
  }
  return (
    <div className="astra-local">
      <div className="astra-actions">
        <button className="secondary" type="button" onClick={() => void inspect()}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <ScanEye size={15} />}
          {busy
            ? l('Annuler la lecture', 'Cancel read')
            : l('Examiner les services du CT', 'Inspect CT services')}
        </button>
        {ask && (
          <button className="secondary" type="button" disabled={busy} onClick={() => ask(id, access)}>
            <Sparkles size={15} />
            {l('Demander à Astra', 'Ask Astra')}
          </button>
        )}
      </div>
      <small>{l('Lecture locale · sans envoi à OpenAI', 'Local read · no data sent to OpenAI')}</small>
      {error && <p className="danger">{error}</p>}
      {reading && (
        <>
          <small>{new Date(reading.at).toLocaleTimeString()}</small>
          <Summary data={reading} />
        </>
      )}
    </div>
  )
}

function stage(e: Observation | undefined) {
  if (e?.type === 'read')
    return e.name === 'list_guests'
      ? l('Lecture de l’inventaire Proxmox…', 'Reading Proxmox inventory…')
      : l('Inspection du CT ', 'Inspecting CT ') + e.id + '…'
  if (e?.type === 'part') {
    const parts: Record<string, string> = {
      config: l('Configuration', 'Configuration'),
      os: l('Système', 'Operating system'),
      services: l('Services système', 'System services'),
      docker: l('Détection de Docker', 'Checking Docker'),
    }
    return 'CT ' + e.id + ' · ' + parts[e.part] + '…'
  }
  return l('Analyse des résultats…', 'Analyzing results…')
}
export function Trace({ events, busy = false }: { events: Observation[]; busy?: boolean }) {
  if (!events.length) return null
  const first = events.find((e) => e.type === 'input')
  const results = events.filter((e) => e.type === 'result')
  const guests = results.find((e) => e.value.guests)?.value.guests
  const covered = new Set(results.filter((e) => e.id !== undefined).map((e) => e.id))
  const remaining = guests?.filter((g) => g.kind === 'CT' && g.state === 'running' && !covered.has(g.id))
  return (
    <div className="astra-trace">
      {results.map(({ value: v, id }, i) => {
        const denied = Object.values(v.errors ?? {}).includes('denied')
        const issue = !!v.error || !!Object.keys(v.errors ?? {}).length
        const title = v.guests
          ? v.total + l(' invités découverts', ' guests found')
          : (id ? 'CT ' + id + ' · ' : '') +
            (v.error
              ? errorMessage(v.error)
              : denied
                ? errorMessage('denied')
                : issue
                  ? l('Lecture partielle', 'Partial read')
                  : v.state === 'stopped'
                    ? stateText(v.state)
                    : l('Inspection terminée', 'Inspection complete'))
        return (
          <details key={i} className="astra-result">
            <summary>
              {issue ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
              <span>{title}</span>
              <small>{new Date(v.at).toLocaleTimeString()}</small>
            </summary>
            <Summary data={v} />
            <details>
              <summary>{l('Résultat filtré pour le modèle', 'Filtered result for model')}</summary>
              <pre>{JSON.stringify(v, null, 2)}</pre>
            </details>
          </details>
        )
      })}
      {busy && (
        <div className="astra-stage" role="status">
          <LoaderCircle size={14} className="spin" />
          {stage(events.at(-1))}
        </div>
      )}
      {first && !busy && !results.length && (
        <small>
          {l('Aucune lecture terminée pour cette réponse.', 'No reads completed for this reply.')}
        </small>
      )}
      {!busy && !!remaining?.length && (
        <small>
          {l('CT en marche non examinés', 'Running CTs not inspected')} ·{' '}
          {remaining.map((g) => g.id).join(', ')}
        </small>
      )}
      {first && (
        <details className="astra-input">
          <summary>
            <ShieldCheck size={14} />
            {l('Contexte et question envoyés', 'Sent context and question')}
          </summary>
          <small>
            {l(
              'Les appels suivants reprennent ce contexte et les résultats filtrés ci-dessus.',
              'Subsequent requests include this context and the filtered results above.',
            )}
          </small>
          <pre>{JSON.stringify(first.input, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}
