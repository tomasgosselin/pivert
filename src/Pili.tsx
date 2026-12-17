import { useState, useRef, useEffect } from 'react'
import { ScanEye, LoaderCircle, CheckCircle2, AlertCircle, ShieldCheck, Sparkles } from 'lucide-react'
import { l } from './locale.ts'
import type { MemoryOperation } from './assistant-data.ts'
import { Unlock } from './GuestKey.tsx'
import { privateRequest, privateResponse, sshMessage, watchVault, type Plan } from './ssh-client.ts'
import { MoveInfo, MoveResult, moveLabel } from './MoveInfo.tsx'
import { Changes, PlanStages, operationLabel, operationWarning, operationReason } from './Activity.tsx'
import { FirewallNotes, FirewallReports } from './FirewallInfo.tsx'
import { NetworkFacts, type NetworkReading } from './LiveNetworks.tsx'
import { RouterFacts, type RouterReport } from './RouterFacts.tsx'
import './pili.css'

type GuestRow = {
  kind: string
  id: number
  name?: string
  state: string
  cores: number | null
  memoryMiB: number | null
}
type Reading = {
  resources?: string[]
  configurations?: { resource: string; error?: string; values?: Record<string, unknown> }[]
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
type ShellOutput = { stdout?: string; stderr?: string; truncated?: boolean; incomplete?: boolean }
type SshPage = { ref: string; text?: string; matches?: { offset: number; text: string }[] }
type SshRecord = {
  ref: string
  at: number
  index: number
  phase: 'command' | 'verify'
  stream: 'stdout' | 'stderr'
  effect: string
  exit?: number
}
type Transcript = { command: ShellOutput; verify?: ShellOutput }[]
type Outcome = MemoryOperation & {
  live?: string
  connectivity?: string
  reports?: import('./ssh-client.ts').FirewallReport[]
  observations?: { index: number; present: boolean; value?: string | number | boolean }[]
  state?: string
  observed?: Record<string, string | number | boolean | null>
}

function SshSteps({ plan, transcript }: { plan: NonNullable<Plan['ssh']>; transcript?: Transcript }) {
  const output = (value?: ShellOutput) =>
    value && (
      <>
        {value.stdout && <pre dir="ltr">{value.stdout}</pre>}
        {value.stderr && (
          <pre dir="ltr" className="danger">
            {value.stderr}
          </pre>
        )}
        {value.incomplete ? (
          <small>{l('Collecte interrompue', 'Capture interrupted')}</small>
        ) : (
          value.truncated && <small>{l('Aperçu abrégé', 'Shortened preview')}</small>
        )}
      </>
    )
  return (
    <div className="pili-api pili-ssh">
      <small>
        {plan.shareOutput
          ? l(
              'Pili reçoit les sorties et erreurs filtrées via OpenAI. PiVErt les garde pour cette discussion.',
              'Pili receives filtered output and errors through OpenAI. PiVErt keeps them for this chat.',
            )
          : l(
              'Sorties locales. Pili reçoit uniquement les codes et le résultat des contrôles.',
              'Local output. Pili receives only exit codes and check results.',
            )}
      </small>
      <span>
        {l(
          'Chaque bloc utilise son propre Bash avec -e et pipefail.',
          'Each block runs in a separate Bash with -e and pipefail.',
        )}
      </span>
      {plan.steps.map((item, index) => (
        <section key={index}>
          <strong>
            {index + 1}. {item.effect}
          </strong>
          <span>{l('Commande', 'Command')}</span>
          <code dir="ltr">{item.command}</code>
          {output(transcript?.[index]?.command)}
          <span>{l('Contrôle', 'Check')}</span>
          <code dir="ltr">{item.verify}</code>
          <span>
            {item.expected === null
              ? l('Code attendu · 0', 'Expected exit code · 0')
              : l('Sortie attendue · ', 'Expected output · ') + JSON.stringify(item.expected)}
          </span>
          {output(transcript?.[index]?.verify)}
        </section>
      ))}
    </div>
  )
}

function ApiSteps({ items }: { items: NonNullable<Plan['api']> }) {
  const pairs = (entries: { name: string; value: string }[]) =>
    entries.map((p) => p.name + '=' + JSON.stringify(p.value)).join(' · ')
  const present = l('Présent', 'Present'),
    absent = l('Absent', 'Absent')
  return (
    <div className="pili-api">
      {items[0]?.router && <b>OPNsense · {items[0].router}</b>}
      {items.map((s, i) => {
        const v = s.verify
        const after =
          v?.test === 'equals'
            ? v.expected
            : v?.test === 'changed'
              ? l('Valeur modifiée', 'Changed value')
              : v?.test === 'absent'
                ? absent
                : present
        return (
          <section key={i}>
            <strong>
              {i + 1}. {s.effect}
            </strong>
            {s.datacenter && <small>{l('Portée datacenter', 'Datacenter scope')}</small>}
            <code>
              {s.method} {s.path}
            </code>
            {s.parameters.length > 0 && <code>{pairs(s.parameters)}</code>}
            {s.body && Object.keys(s.body).length > 0 && <code>{JSON.stringify(s.body)}</code>}
            {v ? (
              <>
                <p>
                  {l('Contrôle', 'Check')} · GET {v.path} {pairs(v.parameters)}
                </p>
                {!!v.where.length && <p>{pairs(v.where)}</p>}
                <div>
                  {v.field && v.field + ' · '}
                  {s.previous
                    ? l('Après l’étape ', 'After step ') + s.previous
                    : s.before !== undefined
                      ? String(s.before)
                      : s.present
                        ? present
                        : absent}{' '}
                  → <b>{after}</b>
                </div>
              </>
            ) : (
              <p>
                {l(
                  'Contrôle du résultat final de la tâche Proxmox.',
                  'Check the final Proxmox task result.',
                )}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}

export function CtReview({
  plan,
  revise,
  delegate,
  delegation,
  nodeWide,
}: {
  plan: Plan
  revise?: (value: string) => void
  delegate: () => void
  delegation?: AbortSignal
  nodeWide: boolean
}) {
  const [revision, edit] = useState('')
  const [continueAutomatically, select] = useState(false)
  const [expired, expire] = useState(false)
  const [backup, confirmBackup] = useState(false)
  const migration = plan.action === 'router_migration'
  const config = plan.action === 'proxmox_config' || !!plan.api
  const [decision, decide] = useState<'apply' | 'cancel'>()
  const [error, fail] = useState('')
  const sent = useRef(false)
  // The vault locked while the plan was on screen. Keep the decision until it opens.
  const [paused, pause] = useState<{ approval?: 'delegate' | 'automatic' }>()
  const waiting = useRef(false)
  const granted = useRef(delegation)
  granted.current = delegation
  useEffect(() => {
    const timer = setTimeout(() => expire(true), Math.max(0, plan.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [plan])
  // Only this window can approve a displayed plan. Revoking the delegation
  // cancels the next decision, never the checks on an operation already sent.
  useEffect(() => {
    if (!delegation || delegation.aborted || migration || sent.current) return
    const timer = setTimeout(() => {
      if (!delegation.aborted && !waiting.current) void submit('apply', 'automatic')
    }, 3000)
    return () => clearTimeout(timer)
  }, [plan, delegation])
  async function submit(action: 'apply' | 'cancel', approval?: 'delegate' | 'automatic') {
    if (sent.current || (action === 'apply' && (plan.expires <= Date.now() || (migration && !backup))))
      return
    sent.current = true
    waiting.current = false
    pause(undefined)
    decide(action)
    if (approval === 'delegate') delegate()
    try {
      await privateRequest('ssh/' + action, { token: plan.token, approval })
    } catch (e) {
      if (action === 'apply' && (e as Error).message === 'locked' && plan.expires > Date.now()) {
        waiting.current = true
        sent.current = false
        decide(undefined)
        pause({ approval })
        return
      }
      // Operation failures are also reported on the original assistant stream.
      fail(sshMessage((e as Error).message))
    }
  }
  function reopened() {
    const approval = paused?.approval
    waiting.current = false
    pause(undefined)
    // Taking back control while the vault was closed cancels the decision.
    if (!approval || (granted.current && !granted.current.aborted)) void submit('apply', approval)
  }
  useEffect(() => {
    if (!paused) return
    return watchVault((vault) => {
      if (vault.expires) reopened()
    })
  }, [paused])
  return (
    <section
      className="pili-plan"
      aria-label={
        plan.ssh
          ? l('Plan SSH', 'SSH plan')
          : config
            ? l('Plan Proxmox', 'Proxmox plan')
            : migration || plan.action === 'host_bridge'
              ? l('Plan réseau', 'Network plan')
              : plan.move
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
        {plan.ssh ? (
          plan.ssh.target
        ) : config || plan.action === 'host_bridge' ? (
          plan.node
        ) : (
          <>
            {plan.kind} {plan.guest} — {plan.name}
          </>
        )}
      </h3>
      <strong>{operationLabel(plan.action)}</strong>
      {plan.ssh ? (
        <SshSteps plan={plan.ssh} />
      ) : plan.api ? (
        <ApiSteps items={plan.api} />
      ) : (
        <Changes items={plan.changes} />
      )}
      {!!plan.packages?.length && (
        <details>
          <summary>{l('Paquets et versions proposés', 'Proposed packages and versions')}</summary>
          <Changes items={plan.packages} />
        </details>
      )}
      <MoveInfo plan={plan} />
      <FirewallNotes plan={plan} />
      <p>{operationWarning(plan.action, plan.changes)}</p>
      {migration && !decision && (
        <label className="ai-check">
          <input type="checkbox" checked={backup} onChange={(e) => confirmBackup(e.target.checked)} />
          {l(
            'J’ai vérifié les adresses disponibles, la configuration DHCP et l’accès de secours indépendant. Je dispose d’une sauvegarde.',
            'I checked available addresses, DHCP configuration and independent recovery access. I have a backup.',
          )}
        </label>
      )}
      <details>
        <summary>{l('Étapes du plan', 'Plan steps')}</summary>
        <PlanStages plan={plan} />
      </details>
      {error ? (
        <p role="alert" className="danger">
          {error}
        </p>
      ) : decision ? (
        <div className="pili-stage" role="status">
          <LoaderCircle size={15} className="spin" />
          {decision === 'apply'
            ? l('Application et vérification…', 'Applying and verifying…')
            : l('Annulation…', 'Cancelling…')}
        </div>
      ) : paused && !expired ? (
        <div className="pili-paused" role="status">
          <p>
            {l(
              'Le coffre s’est verrouillé. Déverrouille-le pour appliquer ce plan.',
              'The vault locked. Unlock it to apply this plan.',
            )}
          </p>
          <Unlock />
          <button type="button" className="link" onClick={() => void submit('cancel')}>
            {l('Annuler ce plan', 'Cancel this plan')}
          </button>
        </div>
      ) : delegation && !migration && !expired ? (
        <small role="status">
          {l('Application automatique après 3 secondes', 'Applying automatically after 3 seconds')}
        </small>
      ) : (
        <>
          <small>
            {expired
              ? l('Plan expiré', 'Plan expired')
              : l('Valable jusqu’à ', 'Valid until ') + new Date(plan.expires).toLocaleTimeString()}
          </small>
          {(plan.move || migration || config || plan.ssh) && revise && !expired && (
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
          {!expired && !revision.trim() && (
            <div className="pili-delegate">
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={continueAutomatically}
                  onChange={(e) => {
                    if (e.nativeEvent.isTrusted) select(e.target.checked)
                  }}
                />
                {l('Approuver à ma place', 'Approve on my behalf')}
              </label>
              <p>
                {nodeWide
                  ? l(
                      'Les plans suivants de cette demande, y compris les commandes SSH sur le nœud et les corrections après un échec, s’appliqueront sans nouveau clic.',
                      'All further plans in this request, including SSH commands on the node and corrections after a failure, will run without another click.',
                    )
                  : l(
                      'Les plans suivants pour ce CT s’appliqueront sans nouveau clic jusqu’à la fin de cette demande.',
                      'Further plans for this CT will run without another click until this request ends.',
                    )}
              </p>
            </div>
          )}
          <div className="pili-decide">
            <button type="button" className="secondary" onClick={() => void submit('cancel')}>
              {l('Annuler', 'Cancel')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={expired || !!revision.trim() || (migration && !backup)}
              onClick={(event) => {
                if (event.isTrusted) void submit('apply', continueAutomatically ? 'delegate' : undefined)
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

function operationStatus(result: MemoryOperation, view?: PlanView) {
  const action = view?.action ?? result.action
  const statuses = {
    partial: l('Modifications partielles ou incertaines', 'Partial or uncertain changes'),
    verified:
      action === 'ssh_commands'
        ? l('Contrôles SSH réussis', 'SSH checks passed')
        : action === 'host_bridge'
          ? l('Bridge enregistré, activation en attente', 'Bridge staged, activation pending')
          : action === 'router_migration'
            ? l('Configuration, API et SSH vérifiés', 'Configuration, API and SSH verified')
            : view?.move || action === 'move'
              ? l('Configuration du déplacement vérifiée', 'Move configuration verified')
              : l('Résultat vérifié', 'Verified result'),
    cancelled: l('Plan annulé', 'Plan cancelled'),
    expired: l('Plan expiré', 'Plan expired'),
    unverified: l('Résultat non confirmé', 'Result unconfirmed'),
    refused: l('Aucun plan préparé', 'No plan prepared'),
    failed: l('Opération en échec', 'Operation failed'),
  }
  return statuses[result.status]
}

export function SavedOperations({ items }: { items: MemoryOperation[] }) {
  return items.map((item, i) => (
    <div className="pili-outcome" key={i} data-status={item.status}>
      <b>{operationStatus(item)}</b>
      <small>
        {new Date(item.at).toLocaleString()}
        {item.action && ' · ' + operationLabel(item.action)}
        {item.id && ' · ' + item.id}
        {item.automatic && l(' · Approbation automatique', ' · Automatic approval')}
      </small>
      {item.action === 'host_bridge' && item.error && (
        <div>{operationReason({ action: item.action, error: item.error, detail: item.reason })}</div>
      )}
    </div>
  ))
}

function OperationResult({
  result,
  view,
  transcript,
}: {
  result: Outcome
  view?: PlanView
  transcript?: Transcript
}) {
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
    <div className="pili-outcome" role="status" data-status={result.status}>
      <b>
        {verified ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}{' '}
        {operationStatus(result, view)}
      </b>
      {result.automatic && <small>{l('Approbation automatique', 'Automatic approval')}</small>}
      {view && (
        <div>
          {view.kind && view.kind + ' ' + view.guest + ' · '}
          {operationLabel(view.action)}
        </div>
      )}
      <MoveResult result={result} />
      <FirewallReports
        items={
          view?.api
            ? result.reports?.map((report) => {
                const row = view.api?.[report.index - 1]
                const read = result.observations?.find((r) => r.index === report.index)
                const ref = row?.path ?? report.ref
                return {
                  ...report,
                  ref,
                  result:
                    read?.value !== undefined
                      ? (row?.verify?.field ?? '') + ' = ' + String(read.value)
                      : undefined,
                }
              })
            : result.reports
        }
      />
      {view?.ssh && (
        <details open={!!transcript && !verified}>
          <summary>
            {transcript
              ? l('Commandes et sorties locales', 'Commands and local output')
              : l('Commandes proposées', 'Proposed commands')}
          </summary>
          <strong>{view.ssh.target}</strong>
          <SshSteps plan={view.ssh} transcript={transcript} />
        </details>
      )}
      {view?.api && (
        <details>
          <summary>{l('Appels et contrôles approuvés', 'Approved requests and checks')}</summary>
          <ApiSteps items={view.api} />
        </details>
      )}
      {changes && (verified || result.observed) && <Changes items={changes} />}
      {(view?.move || view?.action === 'router_migration' || view?.action === 'proxmox_config') &&
        !verified &&
        result.reports &&
        changes && (
          <details>
            <summary>
              {l('Plan approuvé à comparer au résultat', 'Compare approved plan to result')}
            </summary>
            <Changes items={changes} />
          </details>
        )}
      {result.error && (
        <div>
          {refusal[result.error] ??
            operationReason({ action: result.action, error: result.error, detail: result.reason })}
        </div>
      )}
      {result.observed?.networkUnchanged && (
        <div>
          {l(
            'Réseau relu après la tentative. Aucun changement détecté.',
            'Network checked after the attempt. No changes detected.',
          )}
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
  | {
      type: 'outcome'
      value: Outcome
      view?: PlanView
      transcript?: Transcript
      delegated?: boolean
    }
  | { type: 'input'; input: unknown }
  | { type: 'reset' | 'analyze' }
  | { type: 'read'; id?: number; name: string }
  | { type: 'part'; id: number; part: string }
  | { type: 'result'; id?: number; name: string; value: Reading }

function errorMessage(code: string) {
  if (code === 'call_invalid')
    return l('Appel refusé, à corriger par Pili', 'Call refused, Pili must correct it')
  if (code === 'ssh_output_unavailable') return l('Extrait indisponible', 'Excerpt unavailable')
  if (code === 'ssh_output_offset') return l('Position hors de la sortie', 'Position outside output')
  if (code === 'result_offset') return l('Position hors du résultat', 'Position outside result')
  if (code.startsWith('router_') || code.startsWith('pve_') || code === 'tls' || code === 'remote')
    return sshMessage(code)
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
    <div className="pili-facts">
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
    <div className="pili-local">
      <div className="pili-actions">
        <button className="secondary" type="button" onClick={() => void inspect()}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <ScanEye size={15} />}
          {busy
            ? l('Annuler la lecture', 'Cancel read')
            : l('Examiner les services du CT', 'Inspect CT services')}
        </button>
        {ask && (
          <button className="secondary" type="button" disabled={busy} onClick={() => ask(id, access)}>
            <Sparkles size={15} />
            {l('Demander à Pili', 'Ask Pili')}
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
  if (name === 'read_tool_result')
    return l('Relecture d’un résultat résumé', 'Reviewing a summarized result')
  if (name === 'read_conversation') return l('Échanges précédents', 'Previous messages')
  if (name === 'list_ssh_outputs') return l('Résultats SSH précédents', 'Previous SSH results')
  if (name === 'read_ssh_output') return l('Relecture de la sortie SSH', 'Reviewing SSH output')
  if (name === 'discover_proxmox_api') return l('Méthodes de l’API Proxmox', 'Proxmox API methods')
  if (name === 'discover_opnsense_api') return l('Catalogue de l’API OPNsense', 'OPNsense API catalog')
  if (name === 'read_opnsense_api') return l('Lecture de l’API OPNsense', 'OPNsense API read')
  if (name === 'inspect_opnsense_interfaces')
    return l('Ports et affectations OPNsense', 'OPNsense ports and assignments')
  if (name === 'prepare_opnsense_interface')
    return l('Affectation d’une interface OPNsense', 'OPNsense interface assignment')
  if (name === 'prepare_opnsense_api')
    return l('Préparation des appels OPNsense', 'Preparing OPNsense requests')
  if (name === 'read_proxmox_api') return l('Lecture de l’API Proxmox', 'Proxmox API read')
  if (name === 'prepare_proxmox_api')
    return l('Préparation des appels Proxmox', 'Preparing Proxmox requests')
  if (name === 'inspect_proxmox') return l('Configuration Proxmox', 'Proxmox configuration')
  if (name === 'prepare_proxmox') return l('Préparation Proxmox', 'Proxmox review')
  if (name === 'inspect_router') return l('Affectations WAN/LAN · VM ', 'WAN/LAN assignments · VM ') + id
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
  const outcome = events.some((e) => e.type === 'outcome')
  const guests = results.find((e) => e.value.guests)?.value.guests
  const covered = new Set(results.filter((e) => e.name === 'inspect_ct').map((e) => e.id))
  const remaining = guests?.filter((g) => g.kind === 'CT' && g.state === 'running' && !covered.has(g.id))
  return (
    <div className="pili-trace">
      {events.map((item, i) => {
        if (item.type === 'outcome')
          return (
            <OperationResult key={i} result={item.value} view={item.view} transcript={item.transcript} />
          )
        if (item.type !== 'result') return null
        const { value: v, name, id } = item
        const network = networkTitle(name, id)
        const router = name === 'inspect_router' ? (v as RouterReport) : undefined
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
        const api =
          name.endsWith('_proxmox_api') ||
          name.endsWith('_opnsense_api') ||
          name === 'inspect_opnsense_interfaces'
        const config = name === 'inspect_proxmox' || api
        const page =
          name === 'read_ssh_output' || name === 'read_conversation' || name === 'read_tool_result'
            ? (v as Reading & SshPage)
            : undefined
        const past =
          name === 'list_ssh_outputs' ? (v as Reading & { results: SshRecord[] }).results : undefined
        const data = network && !filter && !config && !page && !past ? (v as NetworkReading) : undefined
        const issue =
          !!v.error ||
          !!v.configurations?.some((c) => c.error) ||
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
          ? network +
            (v.error
              ? ' · ' + errorMessage(v.error)
              : router?.migration === 'blocked'
                ? l(' · Migration bloquée', ' · Migration blocked')
                : router?.source === 'overview'
                  ? l(' · Lecture de compatibilité', ' · Compatibility read')
                  : '')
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
          <details key={i} className="pili-result">
            <summary>
              {issue ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
              <span>{title}</span>
              <small>{new Date(v.at).toLocaleTimeString()}</small>
            </summary>
            {past ? (
              <div className="pili-facts">
                {past.map((row) => (
                  <div key={row.ref}>
                    <b>
                      {row.phase === 'verify' ? l('Contrôle', 'Check') : l('Commande', 'Command')}{' '}
                      {row.index}
                    </b>
                    {' · '}
                    {row.stream === 'stderr' ? l('Erreurs', 'Errors') : l('Sortie', 'Output')}
                    {row.exit !== undefined && ' · ' + l('Code ', 'Exit ') + row.exit}
                    <small>
                      {new Date(row.at).toLocaleString()} · {row.effect}
                    </small>
                  </div>
                ))}
              </div>
            ) : page ? (
              <>
                {page.text === '' && <small>{l('Sortie vide', 'Empty output')}</small>}
                {page.text && <pre dir="ltr">{page.text}</pre>}
                {page.matches?.map((m) => (
                  <pre dir="ltr" key={m.offset}>
                    {m.text}
                  </pre>
                ))}
                {page.matches?.length === 0 && <small>{l('Aucune occurrence', 'No matches')}</small>}
              </>
            ) : api ? (
              <small>{(v as { path?: string }).path}</small>
            ) : config && !v.error ? (
              <div className="pili-facts">
                {v.resources?.join(' · ')}
                {v.configurations?.map((c) => (
                  <div key={c.resource}>
                    <b>{c.resource}</b> ·{' '}
                    {c.error ? errorMessage(c.error) : Object.keys(c.values ?? {}).join(', ')}
                  </div>
                ))}
              </div>
            ) : router ? (
              <RouterFacts report={router} />
            ) : name === 'inspect_move' ? (
              <small>
                {v.error
                  ? errorMessage(v.error)
                  : l(
                      'Simulation sans écriture. Voir les effets par référence ci-dessous.',
                      'Read-only simulation. See effects by reference below.',
                    )}
              </small>
            ) : filter && !v.error ? (
              <div className="pili-facts">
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
      {busy && !pending && (
        <div className="pili-stage" role="status">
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
        <details className="pili-input">
          <summary>
            <ShieldCheck size={14} />
            {l('Contexte et question envoyés', 'Sent context and question')}
          </summary>
          <small>
            {l(
              'Les appels suivants reprennent ce contexte et les résultats filtrés. Si nécessaire, PiVErt résume les résultats et raccourcit l’historique.',
              'Later requests include this context and filtered results. PiVErt summarizes results and shortens the history when needed.',
            )}
          </small>
          <pre>{JSON.stringify(first.input, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}
