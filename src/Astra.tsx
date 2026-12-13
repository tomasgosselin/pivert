import { useState, useRef, useEffect } from 'react'
import { ScanEye, LoaderCircle, CheckCircle2, AlertCircle, ShieldCheck, Sparkles } from 'lucide-react'
import { l } from './locale.ts'
import { privateRequest, privateResponse, sshMessage, type Plan } from './ssh-client.ts'
import { MoveInfo, MoveResult, moveLabel } from './MoveInfo.tsx'
import { Changes, PlanStages, operationLabel, operationWarning, operationReason } from './Activity.tsx'
import { FirewallNotes, FirewallReports } from './FirewallInfo.tsx'
import { NetworkFacts, type NetworkReading } from './LiveNetworks.tsx'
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
type PlanView = Omit<Plan, 'token'>
type Outcome = {
  live?: string
  connectivity?: string
  reports?: import('./ssh-client.ts').FirewallReport[]
  status: 'partial' | 'verified' | 'failed' | 'unverified' | 'cancelled' | 'expired' | 'refused'
  at: number
  id?: number
  action?: string
  state?: string
  observed?: Record<string, string | number | boolean | null>
  error?: string
  reason?: string
}

export function CtReview({ plan, revise }: { plan: Plan; revise?: (value: string) => void }) {
  const [revision, edit] = useState('')
  const [expired, expire] = useState(false)
  const [decision, decide] = useState<'apply' | 'cancel'>()
  const [error, fail] = useState('')
  const sent = useRef(false)
  useEffect(() => {
    const timer = setTimeout(() => expire(true), Math.max(0, plan.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [plan])
  async function submit(action: 'apply' | 'cancel') {
    if (sent.current || (action === 'apply' && plan.expires <= Date.now())) return
    sent.current = true
    decide(action)
    try {
      // Only a local button can submit this token, never the chat or the model.
      await privateRequest('ssh/' + action, { token: plan.token })
    } catch (e) {
      // Operation failures are also reported on the original assistant stream.
      fail(sshMessage((e as Error).message))
    }
  }
  return (
    <section
      className="astra-plan"
      aria-label={
        plan.move
          ? l('Plan de déplacement', 'Move plan')
          : plan.firewall
            ? l('Plan de pare-feu', 'Firewall plan')
            : l('Plan CT', 'CT plan')
      }
    >
      <small>
        <ShieldCheck size={14} />
        PiVErt · {plan.node}
      </small>
      <h3>
        {plan.kind} {plan.guest} — {plan.name}
      </h3>
      <strong>{operationLabel(plan.action)}</strong>
      <Changes items={plan.changes} />
      <MoveInfo plan={plan} />
      <FirewallNotes plan={plan} />
      <p>{operationWarning(plan.action, plan.changes)}</p>
      <details>
        <summary>{l('Étapes du plan', 'Plan steps')}</summary>
        <PlanStages plan={plan} />
      </details>
      {error ? (
        <p role="alert" className="danger">
          {error}
        </p>
      ) : decision ? (
        <div className="astra-stage" role="status">
          <LoaderCircle size={15} className="spin" />
          {decision === 'apply'
            ? l('Application et vérification…', 'Applying and verifying…')
            : l('Annulation…', 'Cancelling…')}
        </div>
      ) : (
        <>
          <small>
            {expired
              ? l('Plan expiré', 'Plan expired')
              : l('Valable jusqu’à ', 'Valid until ') + new Date(plan.expires).toLocaleTimeString()}
          </small>
          {plan.move && revise && !expired && (
            <div className="move-revise">
              <label>
                {l('Modifier la demande', 'Revise the request')}
                <textarea
                  rows={2}
                  placeholder={l('Finalement, utilise plutôt…', 'Actually, use…')}
                  value={revision}
                  maxLength={1024}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              {revision.trim() && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    revise(revision.trim())
                    void submit('cancel')
                  }}
                >
                  {l('Annuler ce plan et recalculer', 'Cancel this plan and recalculate')}
                </button>
              )}
            </div>
          )}
          <div className="astra-decide">
            <button type="button" className="secondary" onClick={() => void submit('cancel')}>
              {l('Annuler', 'Cancel')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={expired || !!revision.trim()}
              onClick={(event) => {
                if (event.isTrusted) void submit('apply')
              }}
            >
              {l('Appliquer', 'Apply')}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function OperationResult({ result, view }: { result: Outcome; view?: PlanView }) {
  const statuses = {
    partial: l('Modifications partielles ou incertaines', 'Partial or uncertain changes'),
    verified: view?.move
      ? l('Configuration du déplacement vérifiée', 'Move configuration verified')
      : l('Résultat vérifié', 'Verified result'),
    cancelled: l('Plan annulé', 'Plan cancelled'),
    expired: l('Plan expiré', 'Plan expired'),
    unverified: l('Résultat non confirmé', 'Result unconfirmed'),
    refused: l('Aucun plan préparé', 'No plan prepared'),
    failed: l('Opération en échec', 'Operation failed'),
  }
  const refusal: Record<string, string> = {
    ambiguous: l('Précise un seul CT et une seule modification.', 'Specify one CT and one change.'),
    unknown_target: l(
      'Précise le VMID du CT dans le périmètre autorisé.',
      'Specify a CT ID in the allowed scope.',
    ),
    invalid: l(
      'Vérifie le paramètre et sa valeur avant de refaire la demande.',
      'Check the parameter and its value before asking again.',
    ),
    unknown_base: l(
      'Valeur actuelle inconnue. Précise la valeur finale.',
      'Current value unknown. Specify the final value.',
    ),
    unchanged: l('La valeur demandée est déjà configurée.', 'The requested value is already set.'),
  }
  const verified = result.status === 'verified'
  const changes = view?.changes.map((change) => {
    const field = change.field
    if (result.observed && Object.hasOwn(result.observed, field))
      return { ...change, after: result.observed[field] }
    if (field === 'state' && result.state) return { ...change, after: result.state }
    return change
  })
  return (
    <div className="astra-outcome" role="status" data-status={result.status}>
      <b>
        {verified ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />} {statuses[result.status]}
      </b>
      {view && (
        <div>
          {view.kind} {view.guest} · {operationLabel(view.action)}
        </div>
      )}
      <MoveResult result={result} />
      <FirewallReports items={result.reports} />
      {changes && (verified || result.observed) && <Changes items={changes} />}
      {view?.move && !verified && result.reports && changes && (
        <details>
          <summary>
            {l('Plan approuvé à comparer au résultat', 'Compare approved plan to result')}
          </summary>
          <Changes items={changes} />
        </details>
      )}
      {result.error && (
        <div>
          {refusal[result.error] ?? operationReason({ error: result.error, detail: result.reason })}
        </div>
      )}
      <details>
        <summary>{l('Résultat filtré pour le modèle', 'Filtered result for model')}</summary>
        <pre>{JSON.stringify(result, null, 2)}</pre>
      </details>
    </div>
  )
}

export type Observation =
  | { type: 'plan'; plan: Plan }
  | { type: 'preparing' }
  | { type: 'outcome'; value: Outcome; view?: PlanView }
  | { type: 'input'; input: unknown }
  | { type: 'reset' | 'analyze' }
  | { type: 'read'; id?: number; name: string }
  | { type: 'part'; id: number; part: string }
  | { type: 'result'; id?: number; name: string; value: Reading }

function errorMessage(code: string) {
  if (code.startsWith('move_')) return moveLabel(code) ?? code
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

function networkTitle(name: string, id?: number) {
  if (name === 'inspect_move') return l('Simulation du déplacement · ', 'Move simulation · ') + id
  if (name === 'inspect_firewall') return l('Pare-feu de l’invité ', 'Guest firewall ') + id
  if (name === 'get_guest_network') return l('Réseau de l’invité ', 'Guest network ') + id
  if (name === 'list_networks') return l('Réseaux du nœud', 'Node networks')
  if (name === 'inspect_network') return l('Détail du réseau', 'Network details')
  if (name === 'list_network_members') return l('Membres du réseau', 'Network members')
}
function stage(e: Observation | undefined) {
  if (e?.type === 'preparing')
    return l('Lecture et préparation du plan…', 'Reading configuration and preparing the plan…')
  if (e?.type === 'read')
    return networkTitle(e.name, e.id)
      ? networkTitle(e.name, e.id) + '…'
      : e.name === 'list_guests'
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
export function Trace({
  events,
  busy = false,
  pending = false,
}: {
  events: Observation[]
  busy?: boolean
  pending?: boolean
}) {
  if (!events.length) return null
  const first = events.find((e) => e.type === 'input')
  const results = events.filter((e) => e.type === 'result')
  const outcome = events.find((e) => e.type === 'outcome')
  const guests = results.find((e) => e.value.guests)?.value.guests
  const covered = new Set(results.filter((e) => e.name === 'inspect_ct').map((e) => e.id))
  const remaining = guests?.filter((g) => g.kind === 'CT' && g.state === 'running' && !covered.has(g.id))
  return (
    <div className="astra-trace">
      {results.map(({ value: v, name, id }, i) => {
        const network = networkTitle(name, id)
        const denied = Object.values(v.errors ?? {}).includes('denied')
        const filter =
          name === 'inspect_firewall'
            ? (v as unknown as {
                levels: Record<string, { count: number | null }>
                limits: Record<string, string>
                pages: number
                page: number
              })
            : undefined
        const data = network && !filter ? (v as NetworkReading) : undefined
        const issue =
          !!v.error ||
          !!filter ||
          !!Object.keys(v.errors ?? {}).length ||
          !!data?.gaps?.length ||
          !!data?.changedGuests?.length ||
          !!data?.issues?.length ||
          !!data?.unresolved?.length ||
          !!data?.zone?.issue ||
          data?.zones?.some((z) => z.issue) ||
          !!Object.keys(data?.guest?.errors ?? {}).length
        const title = network
          ? network + (v.error ? ' · ' + errorMessage(v.error) : '')
          : v.guests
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
            {name === 'inspect_move' ? (
              <small>
                {v.error
                  ? errorMessage(v.error)
                  : l(
                      'Simulation sans écriture. Voir les effets par référence ci-dessous.',
                      'Read-only simulation. See effects by reference below.',
                    )}
              </small>
            ) : filter && !v.error ? (
              <div className="astra-facts">
                {Object.entries(filter.levels).map(([key, v]) => (
                  <div key={key}>
                    {key} · {v.count ?? '—'}
                  </div>
                ))}
                <small>
                  {l(
                    'Visibilité partielle, aucun flux testé. Page ',
                    'Partial visibility, traffic not tested. Page ',
                  )}
                  {filter.page}/{filter.pages}
                </small>
              </div>
            ) : network && !v.error ? (
              <NetworkFacts data={v as NetworkReading} />
            ) : (
              <Summary data={v} />
            )}
            <details>
              <summary>{l('Résultat filtré pour le modèle', 'Filtered result for model')}</summary>
              <pre>{JSON.stringify(v, null, 2)}</pre>
            </details>
          </details>
        )
      })}
      {outcome && <OperationResult result={outcome.value} view={outcome.view} />}
      {busy && !pending && !outcome && (
        <div className="astra-stage" role="status">
          <LoaderCircle size={14} className="spin" />
          {stage(events.at(-1))}
        </div>
      )}
      {first && !busy && !results.length && !outcome && (
        <small>
          {l('Aucune lecture terminée pour cette réponse.', 'No reads completed for this reply.')}
        </small>
      )}
      {!busy && !outcome && !!remaining?.length && (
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
