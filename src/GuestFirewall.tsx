import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { l } from './locale.ts'
import {
  approve,
  privateRequest,
  privateResponse,
  sshMessage,
  type FirewallReport,
} from './ssh-client.ts'
import { NetworkSource } from './LiveNetworks.tsx'
import { FirewallReports, firewallLabel as label } from './FirewallInfo.tsx'
import './firewall.css'

type Rule = {
  layer: string
  ref: string
  group?: string
  position: number
  sequence?: number
  priority?: number
  runtime?: { pfRules: number; packets?: number }
  enabled: boolean | null
  editable: boolean
  origin: string
  action: string
  direction: string
  interface: string
  protocol: string
  source: string
  destination: string
  sourcePort: string
  port: string
  label: string
  quick?: boolean
  scheduled?: boolean
  sourceNot?: boolean
  destinationNot?: boolean
  interfaceNot?: boolean
  macro?: string
  family?: string
  invalid?: boolean
  match: { cards: string[]; source: string[]; destination: string[] }
}
type Alias = {
  layer: string
  ref: string
  name: string
  type: string
  enabled?: boolean
  members: string[]
  references?: string[]
  editable: boolean
  partial: boolean
  match: string[]
  reusableFor?: string[]
  resolved?: string[]
}
type Level = {
  enabled: boolean | null
  in: string | null
  out: string | null
  defaults?: string[]
  forward: string | null
  count: number | null
  service?: string
  interfaces?: string[]
  sequence?: boolean
  canCreate?: boolean
  canEditAliases?: boolean
  legacy?: string
  origin?: string
}
type Reading = {
  version: string
  at: number
  levels: Record<string, Level>
  cards: {
    nic: string
    activation: string
    firewall: boolean | null
    addresses: string[]
    disconnected: boolean
  }[]
  limits: Record<string, string>
  rules: Rule[]
  aliases: Alias[]
  groups: string[]
}
type Step = { layer: string; op: string; ref: string; changes: { field: string; value: string }[] }
type Draft = { layer: string; row?: Rule; alias?: Alias }
type Outcome = { reports: FirewallReport[]; error?: string; status: string }
const state = (on: boolean | null) =>
  on === true
    ? l('Activé', 'Enabled')
    : on === false
      ? l('Désactivé', 'Disabled')
      : l('Inconnu', 'Unknown')
const issue = (code: string) => (label(code) !== code ? label(code) : sshMessage(code))
const association = (items: string[]) =>
  items.map((v) => label(v === 'uncertain' ? 'uncertainMatch' : v)).join(', ') || '—'

function Editor({
  draft,
  data,
  close,
  submit,
}: {
  draft: Draft
  data: Reading
  close: () => void
  submit: (step: Step) => void
}) {
  const { layer, row, alias } = draft
  const opn = layer === 'opnsense'
  const creating = !row && !alias
  const initial: Record<string, string> =
    layer === 'alias'
      ? { name: alias?.name ?? '', members: alias?.members.join(',') ?? '' }
      : {
          interface: row?.interface ?? (layer === 'guest' ? (data.cards[0]?.nic ?? '') : ''),
          direction: row?.direction ?? 'in',
          action: row?.action ?? (opn ? 'BLOCK' : 'DROP'),
          protocol: row?.protocol ?? 'tcp',
          source: row?.source ?? '',
          destination: row?.destination ?? '',
          port: row?.port ?? '',
          sport: row?.sourcePort ?? 'any',
          enabled: row?.enabled ? '1' : '0',
          position: String((opn ? row?.sequence : row?.position) ?? ''),
          ...(opn && { family: row?.family ?? 'inet' }),
        }
  const [values, set] = useState(initial)
  const target = useRef<HTMLDivElement>(null)
  useEffect(() => {
    target.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const fields = Object.entries(values).filter(([k, v]) => v.trim() && (creating || v !== initial[k]))
  function control(key: string, title: string, options?: string[], hint?: string) {
    const value = values[key]
    const update = (v: string) => set({ ...values, [key]: v })
    return (
      <label>
        {title}
        {options ? (
          <select value={value} onChange={(e) => update(e.target.value)}>
            {!options.includes(value) && <option value={value}>{value || '—'}</option>}
            {options.map((v) => (
              <option key={v} value={v}>
                {key === 'enabled' ? state(v === '1') : v}
              </option>
            ))}
          </select>
        ) : (
          <input value={value} placeholder={hint} onChange={(e) => update(e.target.value)} />
        )}
      </label>
    )
  }
  return (
    <div ref={target} className="fw-editor">
      <strong>
        {label(layer)} · {creating ? label('create') : label('update')} {row?.ref ?? alias?.name}
      </strong>
      <div className="fw-fields">
        {layer === 'alias' ? (
          <>
            {creating && control('name', l('Nom de l’alias', 'Alias name'))}
            {control(
              'members',
              l('Adresses séparées par des virgules', 'Comma-separated addresses'),
              undefined,
              '@net0',
            )}
          </>
        ) : (
          <>
            {control(
              'interface',
              'Interface',
              opn
                ? data.levels.opnsense.interfaces
                : layer === 'guest'
                  ? data.cards.map((c) => c.nic)
                  : undefined,
            )}
            {control('direction', 'Direction', ['in', 'out'])}
            {control(
              'action',
              'Action',
              opn ? ['PASS', 'BLOCK', 'REJECT'] : ['ACCEPT', 'DROP', 'REJECT'],
            )}
            {control('protocol', l('Protocole', 'Protocol'), ['tcp', 'udp', 'icmp', 'any'])}
            {control('source', 'Source', undefined, 'IP / CIDR / alias / any')}
            {control('destination', 'Destination', undefined, '@net0')}
            {control('sport', l('Port source', 'Source port'))}
            {control('port', l('Port destination', 'Destination port'), undefined, '443 / any')}
            {(!opn || data.levels.opnsense.sequence) &&
              control(
                'position',
                opn ? l('Séquence libre', 'Free sequence') : l('Position dès 0', 'Position from 0'),
                undefined,
                opn ? l('Fin', 'End') : '0',
              )}
            {control('enabled', l('État souhaité', 'Desired state'), ['0', '1'])}
            {opn && creating && control('family', l('Famille IP', 'IP family'), ['inet', 'inet6'])}
          </>
        )}
      </div>
      <small>
        {layer === 'alias'
          ? l(
              'L’édition remplace tous les membres de l’alias hôte.',
              'Editing replaces all host alias members.',
            )
          : l(
              'Utilise any pour tous les ports ou toutes les adresses. @net0 désigne l’adresse unique de cette carte.',
              'Use any for all ports or addresses. @net0 selects the unique address of that adapter.',
            )}
      </small>
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>
          {l('Annuler', 'Cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={
            !fields.length ||
            (creating &&
              layer !== 'alias' &&
              (!values.source ||
                !values.destination ||
                (['tcp', 'udp'].includes(values.protocol) && !values.port)))
          }
          onClick={() =>
            submit({
              layer,
              ref: row?.ref ?? alias?.ref ?? '',
              op: creating
                ? 'create'
                : fields.length === 1 && fields[0][0] === 'position'
                  ? 'move'
                  : 'update',
              changes: fields.map(([field, v]) => ({
                field,
                value: opn && field === 'action' ? v.toLowerCase() : v.trim(),
              })),
            })
          }
        >
          {l('Préparer le plan', 'Review plan')}
        </button>
      </div>
    </div>
  )
}

export default function GuestFirewall({
  access,
  id,
  work,
}: {
  access: string
  id: number
  work: (active: boolean) => void
}) {
  const [router, select] = useState('')
  const [data, set] = useState<Reading>()
  const [draft, edit] = useState<Draft>()
  const [error, warn] = useState('')
  const [result, report] = useState<Outcome>()
  const [filter, search] = useState('')
  const [related, restrict] = useState(true)
  const [tick, refresh] = useState(0)
  const [loading, wait] = useState(true)
  const source = { access, id, router: router || undefined }
  useEffect(() => {
    const request = new AbortController()
    set(undefined)
    edit(undefined)
    warn('')
    wait(true)
    void privateResponse('ssh/firewall', source, request.signal)
      .then((r) => r.json())
      .then((v) => {
        if (!request.signal.aborted) set(v)
      })
      .catch((e) => {
        if (!request.signal.aborted) warn(issue(e.message))
      })
      .finally(() => {
        if (!request.signal.aborted) wait(false)
      })
    return () => request.abort()
  }, [access, id, router, tick])
  async function submit(step: Step) {
    if (!data) return
    work(true)
    report(undefined)
    warn('')
    try {
      const token = await approve('firewall', {
        ...source,
        action: 'firewall',
        version: data.version,
        steps: [step],
      })
      const reply = await privateRequest<Outcome>('ssh/apply', { token })
      report(reply)
      refresh((n) => n + 1)
    } catch (e) {
      warn(issue((e as Error).message))
    } finally {
      work(false)
    }
  }
  const facts = data?.levels
  const gaps = Object.entries(data?.limits ?? {}).filter(
    ([key]) => !['connectivity', 'runtime'].includes(key),
  )
  const aliases = data?.aliases ?? []
  const display = (value: string) =>
    value
      .split(',')
      .map((v) => aliases.find((a) => a.ref === v)?.name ?? label(v))
      .join(', ')
  const endpoint = (addr: string, port: string, invert?: boolean) => (
    <span>
      {invert ? '! ' : ''}
      {display(addr)}
      {port !== 'any' && <b> · {display(port)}</b>}
    </span>
  )
  const match = (row: Rule) =>
    !filter ||
    [
      row.label,
      row.ref,
      row.interface,
      row.action,
      row.protocol,
      row.group,
      display(row.source),
      display(row.destination),
      row.port,
      row.sourcePort,
    ]
      .join(' ')
      .toLowerCase()
      .includes(filter.toLowerCase())
  const groupRefs = data?.rules
    .filter((r) => r.direction === 'group' && r.layer === 'guest')
    .map((r) => r.action)
  function section(layer: string) {
    if (!data || (!facts?.[layer] && layer !== 'group')) return null
    const level = facts?.[layer]
    const opn = layer === 'opnsense'
    const items = data.rules.filter(
      (r) =>
        r.layer === layer &&
        match(r) &&
        (!related ||
          layer === 'guest' ||
          r.match.cards.length ||
          (r.group && groupRefs?.includes(r.group)) ||
          [...r.match.source, ...r.match.destination].some((s) => ['any', 'uncertain'].includes(s))),
    )
    if (layer === 'group' && !items.length) return null
    return (
      <section className="fw-level" key={layer}>
        <div className="split">
          <b>
            {label(layer)} · {items.length}
            {level?.count != null && items.length !== level.count ? ' / ' + level.count : ''}
          </b>
          {level?.count != null && level.canCreate !== false && (
            <button type="button" className="secondary" onClick={() => edit({ layer })}>
              <Plus size={14} />
              {l('Nouvelle règle', 'New rule')}
            </button>
          )}
        </div>
        {level && !opn && (
          <small>
            {[
              state(level.enabled),
              !!level.defaults?.length &&
                l('Défauts appliqués · ', 'Defaults · ') + level.defaults.join(', '),
              level.in && 'IN ' + level.in,
              level.out && 'OUT ' + level.out,
              level.forward && 'FORWARD ' + level.forward,
              level.service && l('Moteur ', 'Engine ') + label(level.service),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        )}
        {opn && (
          <small>
            {level?.origin} ·{' '}
            {level?.legacy === 'visible_partial'
              ? l('Certaines règles historiques sont visibles.', 'Some legacy rules are visible.')
              : l('Couverture des règles historiques inconnue.', 'Legacy rule coverage is unknown.')}
          </small>
        )}
        {opn && !level?.sequence && (
          <small>
            {l(
              'Positionnement manuel indisponible sur cette API.',
              'Manual ordering unavailable for this API.',
            )}
          </small>
        )}
        {items.map((r) => (
          <details key={r.ref} className="fw-row">
            <summary>
              <div className="fw-caption">
                <b>
                  {opn ? '#' + (r.sequence ?? '—') : 'n° ' + r.position} · {r.group} {r.action}{' '}
                  {r.direction.toUpperCase()}
                </b>
                <span>
                  {r.interfaceNot ? '! ' : ''}
                  {display(r.interface)} · {r.protocol.toUpperCase()}
                </span>
                <span className="fw-state" data-on={r.enabled}>
                  {state(r.enabled)}
                </span>
                <ChevronDown size={14} />
              </div>
              <div className="fw-flow">
                {endpoint(r.source, r.sourcePort, r.sourceNot)}
                <ArrowRight size={14} />
                {endpoint(r.destination, r.port, r.destinationNot)}
              </div>
              {r.label && <small>{r.label}</small>}
            </summary>
            <div className="fw-detail">
              <small>
                {[
                  label(r.origin),
                  r.ref,
                  r.macro,
                  r.invalid && l('Erreur de règle', 'Rule error'),
                  r.family && r.family !== 'unknown' && r.family,
                  r.quick === true ? 'quick' : r.quick === false ? 'non-quick' : '',
                  r.priority != null && l('Priorité ', 'Priority ') + r.priority,
                  r.scheduled && l('Horaire', 'Schedule'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {opn && (
                <div>
                  {r.runtime ? (
                    <>
                      {l('Règles chargées dans PF pour ce repère', 'Rules loaded in PF for this label')}{' '}
                      · {r.runtime.pfRules}
                      {r.runtime.packets != null && (
                        <>
                          {' '}
                          · {l('Paquets', 'Packets')} {r.runtime.packets}
                        </>
                      )}
                      <small>
                        {l(
                          'Ces compteurs ne confirment ni la version de la règle ni le trafic de cet invité.',
                          'These counters do not confirm the rule version or traffic from this guest.',
                        )}
                      </small>
                    </>
                  ) : (
                    l('Chargement dans PF inconnu', 'PF load status unknown')
                  )}
                </div>
              )}
              <div>
                {l('Cartes possibles', 'Candidate adapters')} · {association(r.match.cards)}
              </div>
              <div>
                Source · {association(r.match.source)}　 Destination · {association(r.match.destination)}
              </div>
              {r.editable ? (
                <div className="actions">
                  {r.direction !== 'group' && !r.macro && (
                    <button className="secondary" type="button" onClick={() => edit({ layer, row: r })}>
                      {label('update')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      submit({ layer, op: r.enabled ? 'disable' : 'enable', ref: r.ref, changes: [] })
                    }
                  >
                    {label(r.enabled ? 'disable' : 'enable')}
                  </button>
                  <button
                    type="button"
                    className="secondary danger"
                    onClick={() => submit({ layer, op: 'delete', ref: r.ref, changes: [] })}
                  >
                    {label('delete')}
                  </button>
                </div>
              ) : (
                <small>{label('read_only')}</small>
              )}
            </div>
          </details>
        ))}
      </section>
    )
  }
  function objects(remote: boolean) {
    const rows = aliases.filter((a) => (a.layer === 'opnsense') === remote)
    return (
      <details className="fw-level">
        <summary>
          {remote ? 'Alias OPNsense' : l('Alias et ensembles d’adresses', 'Aliases and IP sets')} ·{' '}
          {rows.length}
        </summary>
        {remote && facts?.opnsense?.canEditAliases && (
          <button className="secondary" type="button" onClick={() => edit({ layer: 'alias' })}>
            <Plus size={14} />
            {l('Alias hôte', 'Host alias')}
          </button>
        )}
        {rows.map((a) => (
          <div key={a.ref} className="fw-detail">
            <strong>
              {a.name} · {a.type}
            </strong>
            <small>
              {label(a.layer)} · {a.ref} {a.enabled != null && state(a.enabled)}
            </small>
            <div>
              {a.members.map(display).join(', ') || '—'} {a.partial && l('(partiel)', '(partial)')}
            </div>
            {!!a.resolved?.length && <small>IP · {a.resolved.join(', ')}</small>}
            {!!a.reusableFor?.length && (
              <small>
                {l('Réutilisable pour', 'Reusable for')} {a.reusableFor.join(', ')}
              </small>
            )}
            {!!a.references?.length && (
              <small>
                {l('Références visibles', 'Visible references')} · {a.references.join(', ')}
              </small>
            )}
            {a.editable && (
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => edit({ layer: 'alias', alias: a })}
                >
                  {label('update')}
                </button>
                <button
                  type="button"
                  className="secondary danger"
                  disabled={!!a.references?.length}
                  onClick={() => submit({ layer: 'alias', ref: a.ref, op: 'delete', changes: [] })}
                >
                  {label('delete')}
                </button>
              </div>
            )}
          </div>
        ))}
      </details>
    )
  }
  return (
    <div className="guest-firewall">
      <div className="split">
        <NetworkSource
          value={router}
          choose={(v) => {
            select(v)
            report(undefined)
          }}
          disabled={loading}
        />
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw size={14} />
          {l('Relire les règles', 'Refresh rules')}
        </button>
      </div>
      {loading && <small role="status">{l('Lecture des pare-feu…', 'Reading firewalls…')}</small>}
      {error && (
        <div className="danger" role="alert">
          {error}
        </div>
      )}
      {result && (
        <div role="status">
          <b>{label(result.status)}</b> {result.error && issue(result.error)}
          <FirewallReports items={result.reports} />
        </div>
      )}
      {data && (
        <>
          <small>
            {new Date(data.at).toLocaleTimeString()} ·{' '}
            {l(
              'Configuration visible. L’activation ne prouve ni le filtrage effectif ni la connectivité.',
              'Visible configuration. Enabled settings do not prove enforcement or connectivity.',
            )}
          </small>
          {!!gaps.length && (
            <div className="fw-gaps">
              {l('Lecture partielle', 'Partial read')} ·{' '}
              {gaps.map(([key, v]) => key + ' — ' + label(v)).join(' · ')}
            </div>
          )}
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
            aria-label={l('Filtrer les règles', 'Filter rules')}
            placeholder={l(
              'Rechercher une IP, un port, une interface ou un alias',
              'Search by IP, port, interface or alias',
            )}
          />
          <label className="fw-filter">
            <input type="checkbox" checked={related} onChange={(e) => restrict(e.target.checked)} />
            {l(
              'Correspondances possibles, règles générales et cas incertains',
              'Possible matches, general rules and uncertain cases',
            )}
          </label>
          {draft && (
            <Editor
              key={draft.row?.ref ?? draft.alias?.ref ?? draft.layer}
              data={data}
              draft={draft}
              close={() => edit(undefined)}
              submit={submit}
            />
          )}
          <h3>
            <ShieldCheck size={17} /> Proxmox VE
          </h3>
          {data.cards.map((c) => (
            <small key={c.nic}>
              {c.nic} · {state(c.firewall)} · {c.addresses.join(', ')} ·{' '}
              {c.activation === 'disabled'
                ? l('Filtrage inactif à un niveau', 'Filtering disabled at one level')
                : c.activation === 'enabled_unverified'
                  ? l(
                      'Activation configurée, application non prouvée',
                      'Configured on, enforcement unverified',
                    )
                  : l('Activation globale incertaine', 'Overall activation uncertain')}
              {c.disconnected && l('Déconnectée', 'Disconnected')}
            </small>
          ))}
          {['guest', 'group', 'node', 'datacenter'].map(section)}
          {objects(false)}
          <h3>
            <ShieldCheck size={17} /> OPNsense
          </h3>
          {facts?.opnsense ? (
            <>
              {section('opnsense')}
              {objects(true)}
            </>
          ) : (
            <small>{label(data.limits.opnsense ?? 'unavailable')}</small>
          )}
        </>
      )}
    </div>
  )
}
