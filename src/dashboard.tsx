import { tr } from './messages.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  GripVertical,
  HardDrive,
  MemoryStick,
  Network,
  Plus,
  Search,
  Server,
} from 'lucide-react'
import { kind, type Instance, type Lab, type Zone } from './model.ts'
import { css, Heading, Logo, Status, useUI, ZoneIcon, ZoneTag } from './ui.tsx'

// Fixed example samples for the simulation. No invented measurements in SSH view.
const traces = [
  [
    15, 16, 16, 16, 14, 13, 16, 16, 18, 16, 16, 14, 14, 17, 20, 19, 17, 16, 20, 21, 21, 23, 20, 20, 22,
    22, 23, 23, 24, 24,
  ],
  [
    13, 14, 16, 11, 12, 16, 15, 19, 31, 16, 15, 17, 10, 14, 17, 14, 22, 27, 17, 15, 18, 14, 19, 28, 21,
    20, 25, 30, 18, 24,
  ],
  [
    11, 14, 15, 13, 11, 14, 16, 16, 18, 19, 21, 17, 15, 16, 19, 18, 15, 20, 22, 21, 24, 23, 22, 26, 24,
    24, 27, 26, 26, 28,
  ],
  [
    9, 10, 10, 11, 11, 12, 13, 12, 12, 13, 15, 15, 14, 17, 17, 18, 19, 20, 19, 19, 20, 22, 23, 22, 23,
    24, 24, 24, 26, 27,
  ],
]
function Spark({ index }: { index: number }) {
  const values = traces[index]
  const points = values.map((n, k) => [k * 4, 38 - n] as const)
  let d = 'M' + points[0].join(' ')
  for (let n = 1; n < points.length; n++) {
    const [x, y] = points[n],
      [px, py] = points[n - 1]
    d += ` C${px + 1.6} ${py} ${x - 1.6} ${y} ${x} ${y}`
  }
  return (
    <svg className="spark" aria-hidden="true" viewBox="0 0 116 40" preserveAspectRatio="none">
      <defs>
        <linearGradient id={'g' + index} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".23" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' L116 40 L0 40 Z'} fill={'url(#g' + index + ')'} />
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
function Stats({ lab }: { lab: Lab }) {
  const count = lab.instances.length,
    running = lab.instances.filter((i) => i.active).length
  const ram = lab.instances.filter((i) => i.active).reduce((a, i) => a + i.ram, 0) / 1024
  const disk = lab.instances.reduce((a, i) => a + i.disk, 0)
  const metrics = [
    {
      label: 'Instances',
      icon: Boxes,
      value: count,
      unit: '',
      detail: (
        <>
          <span className="green-dot" />
          {running} {tr('en marche')}
        </>
      ),
      color: '#18845f',
    },
    {
      label: tr('Processeur'),
      icon: Cpu,
      value: 24,
      unit: '%',
      detail: tr('16 cœurs'),
      color: '#f36c21',
    },
    {
      label: tr('Mémoire'),
      icon: MemoryStick,
      value: ram.toLocaleString(tr('fr-FR'), { maximumFractionDigits: 1 }),
      unit: tr('Gio'),
      detail: tr('sur 64 Gio'),
      color: '#8560e7',
    },
    {
      label: tr('Stockage'),
      icon: HardDrive,
      value: disk,
      unit: tr('Gio'),
      detail: tr('sur 1 Tio'),
      color: '#397ff2',
    },
  ]
  return (
    <div className="metrics">
      {metrics.map(({ label, icon: Icon, value, unit, detail, color }, index) => (
        <section key={label} className="panel metric" style={css({ '--tone': color })}>
          <div className="metric-name">
            <Icon size={17} />
            {label}
          </div>
          <div className="metric-value">
            {value}
            <span>{unit}</span>
          </div>
          <div className="metric-sub">{detail}</div>
          <Spark index={index} />
        </section>
      ))}
    </div>
  )
}
export function DeployButton() {
  const { deploy } = useUI()
  return (
    <button className="primary" onClick={() => deploy()}>
      <Plus size={18} />
      {tr('Déployer')}
    </button>
  )
}
export function Dashboard() {
  const { lab, go } = useUI()
  return (
    <>
      <Heading title={tr('Vue d’ensemble')}>
        <DeployButton />
      </Heading>
      <Stats lab={lab} />
      <section className="panel topology">
        <div className="panel-head">
          <h2>{tr('Topologie réseau')}</h2>
          <button className="link" onClick={() => go('map')}>
            {tr('Explorer')}
            <ArrowUpRight size={16} />
          </button>
        </div>
        <MapCanvas />
      </section>
      <InstanceList compact />
    </>
  )
}
function ZoneBox({ z, expanded }: { z: Zone; expanded: boolean }) {
  const { lab, focus, focusZone, go, inspect, deploy, open } = useUI()
  const list = lab.instances.filter((i) => i.zone === z.id)
  const [over, setOver] = useState(false)
  return (
    <div
      className={
        'zone-wrap ' +
        z.color +
        (expanded && focusZone === z.id ? ' selected' : '') +
        (over ? ' drop-target' : '')
      }
      onDragOver={(e) => {
        if (expanded && e.dataTransfer.types.includes('application/x-pve-instance')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (!expanded) return
        e.preventDefault()
        const id = Number(e.dataTransfer.getData('application/x-pve-instance'))
        const item = lab.instances.find((i) => i.id === id && i.app !== 'opnsense')
        if (item && item.zone !== z.id) open({ type: 'deploy', edit: item, zone: z.id })
      }}
    >
      <button
        className="zone-box"
        onClick={() => {
          focus(z.id)
          if (!expanded) go('map')
        }}
        aria-label={tr('Explorer la zone ') + z.name}
      >
        <span className="zone-head">
          <ZoneIcon z={z} />
          <span className="zone-text">
            <b>{z.name}</b>
            <span>VLAN {z.vlan}</span>
          </span>
        </span>
        <span className="zone-foot">
          <span className="minilogos">
            {list.slice(0, list.length > 3 ? 2 : 3).map((i) => (
              <span key={i.id} title={i.name}>
                <Logo id={i.app} size={15} />
              </span>
            ))}
            {list.length > 3 && <span>+{list.length - 2}</span>}
          </span>
          <span>
            {list.length} {list.length === 1 ? 'instance' : 'instances'}
          </span>
        </span>
      </button>
      {expanded && (
        <div className="zone-children">
          <span className="mono">{z.network}</span>
          {list.map((i) => (
            <button
              key={i.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('application/x-pve-instance', String(i.id))
              }}
              onClick={() => inspect(i)}
            >
              <GripVertical size={13} className="handle" />
              <Logo id={i.app} size={17} />
              <span>{i.name}</span>
              <i className={i.active ? 'green-dot' : 'grey-dot'} />
            </button>
          ))}
          <button className="add-small" onClick={() => deploy(undefined, z.id)}>
            <Plus size={14} /> {tr('Déployer')}
          </button>
        </div>
      )}
    </div>
  )
}
export function MapCanvas({ expanded = false }: { expanded?: boolean }) {
  const { lab, inspect } = useUI()
  const row = useRef<HTMLDivElement>(null)
  const [cols, setCols] = useState(4)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      setCols(w >= 1150 ? 6 : w >= 960 ? 5 : w >= 655 ? 4 : w >= 490 ? 3 : 2)
    })
    observer.observe(row.current!)
    return () => observer.disconnect()
  }, [])
  const groups = Array.from({ length: Math.ceil(lab.zones.length / cols) }, (_, i) =>
    lab.zones.slice(i * cols, (i + 1) * cols),
  )
  const firewall = lab.instances.find((i) => i.app === 'opnsense')!
  return (
    <div className={'map-canvas' + (expanded ? ' full-map' : '')}>
      <div className="router-row" ref={row}>
        <div className="wan">
          <Cloud size={18} />
          Internet
          <span />
        </div>
        <button className="router" onClick={() => inspect(firewall)}>
          <span className="router-logo">
            <Logo id="opnsense" size={25} />
          </span>
          <span>
            <b>OPNsense</b>
            <small>VM {firewall.id}</small>
          </span>
          <i className="green-dot" />
        </button>
      </div>
      {groups.map((group, index) => (
        <div key={index} className="branch" style={css({ '--columns': group.length })}>
          {groups.length > 1 && <div className="bus" />}
          <div className="wiring" aria-hidden="true">
            {!index && <div className="stem" />}
            {group.map((z, i) => {
              const x = ((i + 0.5) * 100) / group.length
              const side = x < 50 ? 'left' : x > 50 ? 'right' : 'center'
              return (
                <span
                  key={z.id}
                  className={`wire ${side} ${z.color}`}
                  style={css({ left: Math.min(x, 50) + '%', width: Math.abs(50 - x) + '%' })}
                >
                  <i />
                </span>
              )
            })}
          </div>
          <div className="zone-grid">
            {group.map((z) => (
              <ZoneBox key={z.id} z={z} expanded={expanded} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
export function InstanceList({ compact = false }: { compact?: boolean }) {
  const { lab, go, inspect, focus, focusZone } = useUI()
  const [query, setQuery] = useState('')
  const [state, setState] = useState('all')
  const [sort, setSort] = useState<'default' | 'name' | 'id'>('default')
  const [zone, setZone] = useState(!compact ? focusZone : '')
  const list = lab.instances.filter(
    (i) =>
      (!zone || i.zone === zone) &&
      (state === 'all' || i.active === (state === 'running')) &&
      [i.name, i.ip, i.id, i.app].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'id') list.sort((a, b) => a.id - b.id)
  return (
    <>
      {!compact && (
        <Heading title="Instances" subtitle={tr('Conteneurs et machines virtuelles de pve-01')}>
          <DeployButton />
        </Heading>
      )}
      <section className="panel list-panel">
        {compact ? (
          <div className="panel-head">
            <h2>
              Instances <span className="count">{list.length}</span>
            </h2>
            <button
              className="link"
              onClick={() => {
                focus('')
                go('instances')
              }}
            >
              {tr('Tout voir')} <ArrowRight size={15} />
            </button>
          </div>
        ) : (
          <div className="filters">
            <label className="search-field">
              <Search size={16} />
              <input
                aria-label={tr('Filtrer les instances')}
                placeholder={tr('Nom, IP ou ID…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select
              aria-label="Zone"
              value={zone}
              onChange={(e) => {
                setZone(e.target.value)
                focus(e.target.value)
              }}
            >
              <option value="">{tr('Toutes les zones')}</option>
              {lab.zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
            <select aria-label={tr('État')} value={state} onChange={(e) => setState(e.target.value)}>
              <option value="all">{tr('Tous les états')}</option>
              <option value="running">{tr('En marche')}</option>
              <option value="stopped">{tr('Arrêtée')}</option>
            </select>
          </div>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>
                  <button onClick={() => setSort(sort === 'name' ? 'default' : 'name')}>
                    {tr('Nom')} {sort === 'name' && <ChevronDown size={13} />}
                  </button>
                </th>
                <th>
                  <button onClick={() => setSort(sort === 'id' ? 'default' : 'id')}>
                    Type / ID {sort === 'id' && <ChevronDown size={13} />}
                  </button>
                </th>
                <th>Zone</th>
                <th>{tr('Adresse IP')}</th>
                <th>{tr('État')}</th>
                {!compact && <th>{tr('Ressources')}</th>}
                <th aria-label={tr('Détails')} />
              </tr>
            </thead>
            <tbody>
              {(compact ? list.slice(0, 5) : list).map((i) => (
                <InstanceRow key={i.id} item={i} compact={compact} select={() => inspect(i)} />
              ))}
            </tbody>
          </table>
        </div>
        {!list.length && (
          <div className="empty">
            <Server />
            {tr('Aucune instance trouvée.')}
          </div>
        )}
      </section>
    </>
  )
}
function InstanceRow({
  item: i,
  compact,
  select,
}: {
  item: Instance
  compact: boolean
  select: () => void
}) {
  return (
    <tr onClick={select} className="clickable">
      <td>
        <button className="row-name">
          <Logo id={i.app} />
          {i.name}
        </button>
      </td>
      <td>
        <span className="kind">{kind(i)}</span> <span className="mono muted">{i.id}</span>
      </td>
      <td>
        {i.app === 'opnsense' ? (
          <span className="system">
            <Network size={13} />
            {tr('Toutes')}
          </span>
        ) : (
          <ZoneTag id={i.zone} />
        )}
      </td>
      <td className="mono">{i.ip}</td>
      <td>
        <Status on={i.active} />
      </td>
      {!compact && (
        <td>
          {i.cpu} vCPU · {i.ram} {tr('Mio')}
        </td>
      )}
      <td>
        <ChevronRight size={16} className="muted" />
      </td>
    </tr>
  )
}
