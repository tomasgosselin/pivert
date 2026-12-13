import { useState, useContext } from 'react'
import {
  ArrowRight,
  Box,
  Boxes,
  Container,
  ChevronRight,
  Cpu,
  Folders,
  HardDrive,
  KeyRound,
  Layers,
  MemoryStick,
  Monitor,
  Network,
  Save,
  Search,
  Server,
  Shield,
  SquareTerminal,
  Upload,
} from 'lucide-react'
import { l, locale } from './locale.ts'
import { tr } from './messages.ts'
import { RuntimeContext } from './Gate.tsx'
import {
  type Board,
  type Guest,
  type Placement,
  placements,
  segment,
  segmentKey,
  segmentTitle,
  describePort,
  observed,
} from './exploration.ts'
import { Heading, Notice, pages, Shell, Status, useUI, type Page } from './ui.tsx'
import { size } from './FleetStats.tsx'
import { ImportReport } from './explore.tsx'
import type { Library } from './useLibrary.tsx'
import { RefreshHost, type Host } from './useHost.tsx'

const percent = (v?: number) =>
  v == null ? '—' : v.toLocaleString(locale(), { style: 'percent', maximumFractionDigits: 1 })
const flag = (v?: boolean | null) =>
  v == null ? l('Non lu', 'Not read') : v ? l('Activé', 'On') : l('Désactivé', 'Off')

export function sourceName(board: Board) {
  if (board.report.sample) return tr('Exemple fictif')
  switch (board.origin) {
    case 'ssh':
      return tr('Inventaire SSH')
    case 'example':
      return tr('Exemple fictif')
    case 'drawing':
      return tr('Dessin libre')
    case 'report':
      return tr('Relevé local')
  }
}

function State({ guest }: { guest: Guest }) {
  const state = guest.metrics?.status
  return state === 'running' || state === 'stopped' ? <Status on={state === 'running'} /> : state || '—'
}

function GuestButton({ guest, detail }: { guest: Guest; detail?: string }) {
  const { open } = useUI()
  const Icon = guest.kind === 'VM' ? Monitor : Box
  return (
    <button
      className={detail ? 'pv-guest' : 'row-name'}
      onClick={() => open({ type: 'guest', id: guest.id })}
    >
      <Icon size={16} />
      <span>
        {guest.name}
        {detail && (
          <small>
            {guest.kind} {guest.id} · {detail}
          </small>
        )}
      </span>
    </button>
  )
}

export function GuestDetails({ board, id }: { board: Board; id: number }) {
  const { ssh } = useContext(RuntimeContext)
  const guest = board.report.guests.find((g) => g.id === id)
  const { go } = useUI()
  if (!guest) return null
  const m = guest.metrics
  const ports = placements({ ...board, report: { ...board.report, guests: [guest] }, gateway: null })
  return (
    <Shell
      title={guest.name}
      kicker={board.report.name + ' · ' + guest.kind + ' ' + id}
      wide
      footer={
        <>
          {ssh && guest.kind === 'CT' && board.origin === 'ssh' && !board.report.sample && (
            <button className="primary" onClick={() => go('containers', id)}>
              <Container size={15} />
              {l('Gérer le CT et Docker', 'Manage CT and Docker')}
            </button>
          )}
          {ssh && !board.report.sample && board.origin !== 'drawing' && board.origin !== 'example' && (
            <button className="secondary" onClick={() => go('terminal', id)}>
              <SquareTerminal size={15} />
              {l('Console Proxmox', 'Proxmox console')}
            </button>
          )}
          <button className="secondary" onClick={() => go('map')}>
            <Network size={15} />
            {pages.map}
          </button>
        </>
      }
    >
      <div className="split">
        <State guest={guest} />
        {id === board.gateway && <span className="tag blue">OPNsense</span>}
        <span>
          CPU · {percent(m?.cpu)}
          {m?.maxcpu != null && ' / ' + m.maxcpu + ' vCPU'}
        </span>
        <span>
          RAM · {size(m?.mem)} / {size(m?.maxmem)}
        </span>
      </div>
      <h3>{l('Interfaces observées', 'Observed interfaces')}</h3>
      {ports.map((p) => (
        <div key={p.key} className="split">
          <b>{p.port?.nic}</b>
          <span>{describePort(p)}</span>
          {p.port && (
            <small>
              {l('Filtrage', 'Filtering')} · {flag(p.port.firewall)}
            </small>
          )}
        </div>
      ))}
      <h3>{l('Disques identifiés', 'Identified disks')}</h3>
      {guest.disks?.length ? (
        guest.disks.map((disk) => (
          <div key={disk.slot} className="split">
            <b>{disk.slot}</b>
            <span>{disk.storage}</span>
          </div>
        ))
      ) : (
        <p>
          {guest.disks
            ? l('Aucun disque identifié.', 'No disk identified.')
            : tr('Configuration non lue')}
        </p>
      )}
    </Shell>
  )
}

function Start({ library }: { library: Library }) {
  const { go } = useUI()
  const { ssh } = useContext(RuntimeContext)
  const [dialog, show] = useState(false)
  const options = [
    ...(ssh
      ? [
          {
            icon: KeyRound,
            title: pages.ssh,
            text: l(
              'Lire les ressources de ton nœud Proxmox et ses interfaces.',
              'Read resources and interfaces from your Proxmox node.',
            ),
            start: () => go('ssh'),
          },
        ]
      : []),
    {
      icon: Upload,
      title: tr('Importer un relevé'),
      text: l(
        'Charger le JSON d’un relevé ou récupérer le script de collecte.',
        'Load a JSON report or get the collection script.',
      ),
      start: () => show(true),
    },
    {
      icon: Folders,
      title: pages.projects,
      text: l(
        'Ouvrir un inventaire enregistré et retrouver ses versions.',
        'Open a saved inventory and review its history.',
      ),
      start: () => go('projects'),
    },
  ]
  return (
    <>
      <section className="panel inv-start">
        <div className="pv-hub">
          <Server size={24} />
        </div>
        <h2>{l('Choisis ton hôte Proxmox', 'Choose your Proxmox host')}</h2>
        <p>
          {l(
            'La vue d’ensemble, les instances et le réseau partagent le même relevé.',
            'Overview, instances and networking use the same inventory.',
          )}
        </p>
        <div className="inv-options">
          {options.map(({ title, text, icon: Icon, start }) => (
            <button key={title} onClick={start}>
              <Icon size={22} />
              <b>
                {title}
                <ArrowRight size={16} />
              </b>
              <small>{text}</small>
            </button>
          ))}
        </div>
      </section>
      {dialog && (
        <ImportReport board={library.board} update={library.update} close={() => show(false)} />
      )}
    </>
  )
}

function Overview({ board }: { board: Board }) {
  const { go } = useUI()
  const { report } = board
  const { guests, metrics: m, storage, firewall } = report
  const vm = guests.filter((g) => g.kind === 'VM').length
  const read = guests.filter((g) => g.ports !== null).length
  const networks = observed(report)
  const stats = [
    [Boxes, pages.instances, guests.length, vm + ' VM · ' + (guests.length - vm) + ' CT'],
    [Cpu, l('CPU de l’hôte', 'Host CPU'), percent(m?.cpu), m?.maxcpu == null ? '—' : m.maxcpu + ' CPU'],
    [
      MemoryStick,
      l('Mémoire utilisée', 'Memory used'),
      percent(m?.maxmem && m.mem != null ? m.mem / m.maxmem : undefined),
      size(m?.mem) + ' / ' + size(m?.maxmem),
    ],
    [
      Network,
      l('Réseaux observés', 'Observed networks'),
      read || !guests.length ? networks.length : '—',
      read + '/' + guests.length + l(' configurations lues', ' configurations read'),
    ],
  ] as const
  const running = guests.filter((g) => g.metrics?.status === 'running').length
  const stopped = guests.filter((g) => g.metrics?.status === 'stopped').length
  const other = guests.length - running - stopped
  return (
    <>
      <div className="metrics inv-stats">
        {stats.map(([Icon, title, value, sub]) => (
          <section className="metric panel" key={title}>
            <div className="metric-name">
              <Icon size={17} />
              {title}
            </div>
            <div className="metric-value">{value}</div>
            <div className="metric-sub">{sub}</div>
          </section>
        ))}
      </div>
      <section className="panel inv-overview">
        <div className="panel-head">
          <h2>
            <Server size={18} />
            {report.name}
          </h2>
          <div className="actions">
            {m?.status && (
              <span className="tag neutral">
                {m.status === 'online'
                  ? l('En ligne', 'Online')
                  : m.status === 'offline'
                    ? l('Hors ligne', 'Offline')
                    : m.status}
              </span>
            )}
            <span className="tag teal">
              {running} {l('en marche', 'running')}
            </span>
            <span className="tag neutral">
              {stopped} {l('à l’arrêt', 'stopped')}
            </span>
            {!!other && (
              <span className="tag amber">
                {other} {l('autres ou inconnues', 'other or unknown')}
              </span>
            )}
          </div>
        </div>
        {guests.length > 0 && (
          <div className="inv-bar">
            <i style={{ width: (running / guests.length) * 100 + '%' }} />
            <i style={{ width: (stopped / guests.length) * 100 + '%' }} />
          </div>
        )}
        <div className="inv-links">
          <button onClick={() => go('map')}>
            <Network size={16} />
            {pages.map}
            <small>
              {networks.length
                ? networks.slice(0, 2).map(segmentTitle).join(' / ') + (networks.length > 2 ? ' …' : '')
                : '—'}
            </small>
            <ChevronRight size={15} />
          </button>
          <button onClick={() => go('storage')}>
            <HardDrive size={16} />
            {pages.storage}
            <small>{storage?.length ?? '—'}</small>
            <ChevronRight size={15} />
          </button>
          <button onClick={() => go('firewall')}>
            <Shield size={16} />
            {pages.firewall}
            <small>{flag(firewall?.host)}</small>
            <ChevronRight size={15} />
          </button>
        </div>
      </section>
    </>
  )
}

function Instances({ board, compact }: { board: Board; compact: boolean }) {
  const { go } = useUI()
  const [query, search] = useState('')
  const [kind, filter] = useState('')
  const [status, choose] = useState('')
  const words = query.toLowerCase().trim().split(/\s+/)
  const { guests } = board.report
  const rows = guests.filter((g) => {
    if (kind && g.kind !== kind) return false
    const state = g.metrics?.status
    if (status && (status === 'other' ? state === 'running' || state === 'stopped' : state !== status))
      return false
    const text = [
      g.name,
      g.id,
      g.kind,
      ...(g.ports ?? []).map((p) => [p.nic, p.bridge, p.tag == null ? '' : 'VLAN ' + p.tag].join(' ')),
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          <Boxes size={17} />
          {pages.instances} <span className="count">{rows.length}</span>
        </h2>
        {compact ? (
          <button className="link" onClick={() => go('instances')}>
            {l('Toutes les instances', 'All instances')}
            <ChevronRight size={15} />
          </button>
        ) : (
          <div className="actions inv-filters">
            <label className="search-field">
              <Search size={16} />
              <input
                aria-label={l('Filtrer les instances', 'Filter instances')}
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={l('Nom, VMID, bridge, VLAN…', 'Name, VMID, bridge, VLAN…')}
              />
            </label>
            <select aria-label="Type" value={kind} onChange={(e) => filter(e.target.value)}>
              <option value="">{l('Tous les types', 'All types')}</option>
              <option>VM</option>
              <option>CT</option>
            </select>
            <select aria-label={tr('État')} value={status} onChange={(e) => choose(e.target.value)}>
              <option value="">{l('Tous les états', 'All states')}</option>
              <option value="running">{tr('En marche')}</option>
              <option value="stopped">{tr('Arrêtée')}</option>
              <option value="other">{l('Autre ou inconnu', 'Other or unknown')}</option>
            </select>
          </div>
        )}
      </div>
      {!rows.length ? (
        <p className="empty">{tr('Aucun résultat.')}</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{tr('Nom')}</th>
                <th>Type / ID</th>
                <th>{tr('État')}</th>
                <th>CPU</th>
                <th>{tr('Mémoire')}</th>
                <th>{l('Interfaces observées', 'Observed interfaces')}</th>
              </tr>
            </thead>
            <tbody>
              {(compact ? rows.slice(0, 20) : rows).map((g) => (
                <tr key={g.id}>
                  <td>
                    <GuestButton guest={g} />
                    {g.id === board.gateway && <small>OPNsense</small>}
                  </td>
                  <td>
                    <span className="kind">{g.kind}</span> {g.id}
                  </td>
                  <td>
                    <State guest={g} />
                  </td>
                  <td>{percent(g.metrics?.cpu)}</td>
                  <td>
                    {size(g.metrics?.mem)} / {size(g.metrics?.maxmem)}
                  </td>
                  <td>
                    {g.ports?.length
                      ? g.ports.map((port) => (
                          <small key={port.nic}>
                            {port.nic} · {describePort({ port, guest: g, actual: segment(port) })}
                          </small>
                        ))
                      : g.ports
                        ? tr('Aucune carte déclarée')
                        : tr('Configuration non lue')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Networks({ board, zones }: { board: Board; zones: boolean }) {
  const { focusZone, focus, go } = useUI()
  const groups = new Map<string, Placement[]>()
  const targets = new Map<string, number>()
  // A router is still a guest on the observed topology, even when excluded from desired assignments.
  for (const p of placements({ ...board, gateway: null })) {
    const key = p.actual ? segmentKey(p.actual) : ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
    if (p.lane && board.gateway !== p.guest.id) {
      const target = segmentKey(p.lane)
      targets.set(target, (targets.get(target) ?? 0) + 1)
    }
  }
  const lanes = new Map([...observed(board.report), ...board.lanes].map((z) => [segmentKey(z), z]))
  const keys = [...groups.keys()]
  const active = groups.has(focusZone) && focusZone ? [focusZone] : keys
  return (
    <section className="panel pv-map">
      <div className="split">
        <h2>
          <Layers size={17} />
          {zones
            ? l('Zones et affectations', 'Zones and assignments')
            : l('Raccordements observés', 'Observed connections')}
        </h2>
        {!zones && keys.some(Boolean) && (
          <select
            aria-label={l('Réseau observé', 'Observed network')}
            value={groups.has(focusZone) ? focusZone : ''}
            onChange={(e) => focus(e.target.value)}
          >
            <option value="">{l('Tous les réseaux', 'All networks')}</option>
            {keys.filter(Boolean).map((key) => (
              <option key={key} value={key}>
                {segmentTitle(lanes.get(key)!)}
              </option>
            ))}
          </select>
        )}
        <button className="secondary" onClick={() => go('explore')}>
          {l('Modifier la cible', 'Edit target')}
          <ArrowRight size={15} />
        </button>
      </div>
      {zones ? (
        <>
          <p>
            {l(
              'Les cibles sont celles du dessin local, hors VM OPNsense confirmée. Un tiret indique une cible absente.',
              'Targets come from the local plan, excluding the confirmed OPNsense VM. A dash means no target was defined.',
            )}
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Bridge / VLAN</th>
                  <th>{l('Interfaces observées', 'Observed interfaces')}</th>
                  <th>{l('Affectations cibles', 'Target assignments')}</th>
                </tr>
              </thead>
              <tbody>
                {[...lanes].map(([key, lane]) => (
                  <tr key={key}>
                    <td>
                      {groups.has(key) ? (
                        <button
                          className="link"
                          onClick={() => {
                            focus(key)
                            go('map')
                          }}
                        >
                          {lane.name}
                          <ChevronRight size={14} />
                        </button>
                      ) : (
                        lane.name
                      )}
                    </td>
                    <td>{segmentTitle(lane)}</td>
                    <td>
                      {groups.get(key)?.length ??
                        (board.report.guests.some((g) => g.ports === null) ? '—' : 0)}
                    </td>
                    <td>{board.lanes.includes(lane) ? (targets.get(key) ?? 0) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!lanes.size && <p>{l('Aucune zone identifiée.', 'No zones identified.')}</p>}
        </>
      ) : (
        <>
          <div className="pv-tree inv-tree">
            <div className="pv-hub">
              <Server size={19} />
              <b>{board.report.name}</b>
            </div>
            <div className="pv-branches">
              {active.map((key) => (
                <div className="pv-branch" key={key}>
                  <div className="pv-host">
                    <Network size={17} />
                    <b>
                      {key ? segmentTitle(lanes.get(key)!) : l('Réseau indéterminé', 'Network unknown')}
                    </b>
                  </div>
                  {groups.get(key)!.map((p) => (
                    <GuestButton
                      key={p.key}
                      guest={p.guest}
                      detail={key ? p.port!.nic : (p.port ? p.port.nic + ' · ' : '') + describePort(p)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <p>
            {l(
              'Un groupe par bridge et tag observés. Les trunks et les configurations non lues restent à vérifier.',
              'Grouped by observed bridge and tag. Verify trunks and unread configurations separately.',
            )}
          </p>
        </>
      )}
    </section>
  )
}

export function InventoryView({ page, library, host }: { page: Page; library: Library; host: Host }) {
  const { board, active } = library
  const { report } = board
  const { go } = useUI()
  const { ssh } = useContext(RuntimeContext)
  const missing = report.guests.filter((g) => g.ports === null).length
  const date = report.collectedAt ?? active?.saved
  const caption = [
    report.name,
    active ? active.name + ' · r' + active.rev : sourceName(board),
    date
      ? (report.collectedAt ? l('Relevé du ', 'Collected ') : l('Enregistré le ', 'Saved ')) +
        new Date(date).toLocaleString(locale())
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <Heading title={pages[page]} subtitle={library.empty ? undefined : caption}>
        {!library.empty && (
          <>
            <RefreshHost host={host} library={library} />
            {ssh && active && !host.profile && !report.sample && board.origin !== 'drawing' && (
              <button className="secondary" onClick={() => go('ssh')}>
                <KeyRound size={15} />
                {l('Relire par SSH', 'Read over SSH')}
              </button>
            )}
            {library.writable && (
              <button
                className="secondary"
                disabled={library.busy || host.busy}
                onClick={() => library.showSave()}
              >
                <Save size={15} />
                {l('Enregistrer', 'Save')}
                {library.dirty && active ? ' *' : ''}
              </button>
            )}
            <button className="primary" onClick={() => go('explore')}>
              <Network size={15} />
              {l('Explorer la carte', 'Explore map')}
            </button>
          </>
        )}
      </Heading>
      {library.empty ? (
        <Start library={library} />
      ) : (
        <>
          {page === 'home' && <Overview board={board} />}
          {host.error && (
            <Notice error>
              {host.error}{' '}
              {l('Le relevé précédent reste affiché.', 'Still showing your previous inventory.')}
            </Notice>
          )}
          {missing > 0 && (
            <Notice>
              {missing}/{report.guests.length} ·{' '}
              {l(
                'Configurations non lues. Pour identifier les réseaux manquants, importe un relevé détaillé dans Exploration.',
                'Unread configurations. Import a detailed report in Discovery to identify missing networks.',
              )}
              {board.origin === 'ssh' && (
                <button className="link" onClick={() => go('ssh')}>
                  {l('Relevé détaillé par SSH', 'Detailed inventory over SSH')}
                  <ChevronRight size={14} />
                </button>
              )}
            </Notice>
          )}
          {page === 'home' || page === 'instances' ? (
            <Instances key={page} board={board} compact={page === 'home'} />
          ) : (
            <Networks board={board} zones={page === 'zones'} />
          )}
        </>
      )}
    </>
  )
}
