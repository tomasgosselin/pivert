import { tr } from './messages.ts'
import type { RuleSeed } from './Opnsense.tsx'
import { l } from './locale.ts'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useId,
  type ReactNode,
  type CSSProperties,
} from 'react'
import { Box, Cloud, Database, Globe, House, Layers, Shield, X } from 'lucide-react'
import {
  siOpnsense,
  siCaddy,
  siNginx,
  siWordpress,
  siNextcloud,
  siGitea,
  siJellyfin,
  siPostgresql,
  siRedis,
  siGrafana,
  siPrometheus,
  siUptimekuma,
  siVaultwarden,
  siDocker,
  type SimpleIcon,
} from 'simple-icons'
import { type Lab, type Zone, type Instance, type Draft } from './model.ts'

export function Wordmark() {
  return (
    <span className="wordmark" role="img" aria-label="PiVErt">
      <span>P</span>i<span>VE</span>rt
    </span>
  )
}

export const pages = {
  get projects() {
    return tr('Mon parc')
  },
  get home() {
    return tr('Vue d’ensemble')
  },
  get explore() {
    return tr('Exploration')
  },
  instances: 'Instances',
  get catalog() {
    return tr('Catalogue')
  },
  get map() {
    return tr('Topologie')
  },
  get zones() {
    return tr('Zones réseau')
  },
  get access() {
    return tr('Règles d’accès')
  },
  get history() {
    return tr('Historique')
  },
  get ssh() {
    return tr('Connexion SSH')
  },
  get opnsense() {
    return l('Règles OPNsense', 'OPNsense rules')
  },
  get terminal() {
    return l('Shell et consoles', 'Shell and consoles')
  },
  get containers() {
    return l('CT et Docker', 'CTs and Docker')
  },
  get updates() {
    return l('Mises à jour', 'Updates')
  },
  get storage() {
    return tr('Stockages')
  },
  get firewall() {
    return tr('Pare-feu hôte')
  },
} as const
export type Page = keyof typeof pages
export type Popup =
  | { type: 'guest'; id: number; keys?: boolean; nic?: string }
  | { type: 'deploy'; app?: string; zone?: string; edit?: Instance }
  | { type: 'zone'; zone?: Zone }
  | { type: 'instance'; item: Instance }
  | { type: 'remove'; item: Instance }
  | { type: 'rules'; item?: Instance }
  | { type: 'search' | 'guide' | 'reset' | 'host' }
  | { type: 'event'; index: number }
export type UI = {
  lab: Lab
  canPersist: boolean
  pin: boolean
  open: (popup: Popup | null) => void
  askPili: (id: number, access: string) => void
  save: (lab: Lab, message?: string) => void
  go: (page: Page, guestId?: number, rule?: RuleSeed) => void
  deploy: (app?: string, zone?: string) => void
  inspect: (item: Instance) => void
  notify: (message: string) => void
  focusZone: string
  focus: (zone: string) => void
}
export const AppContext = createContext<UI | null>(null)
export function useUI() {
  return useContext(AppContext)!
}
const icons: Record<string, SimpleIcon> = {
  opnsense: siOpnsense,
  caddy: siCaddy,
  nginx: siNginx,
  wordpress: siWordpress,
  nextcloud: siNextcloud,
  gitea: siGitea,
  jellyfin: siJellyfin,
  postgres: siPostgresql,
  redis: siRedis,
  grafana: siGrafana,
  prometheus: siPrometheus,
  uptime: siUptimekuma,
  vault: siVaultwarden,
  custom: siDocker,
}
const brandColors: Record<string, string> = {
  caddy: '#1190cc',
  opnsense: '#dd541d',
  uptime: '#24ad7a',
  wordpress: '#21759b',
  jellyfin: '#8051d6',
  vault: '#324152',
  gitea: '#55a638',
  postgres: '#336791',
  grafana: '#f47715',
}
export function Logo({ id, size = 22 }: { id: string; size?: number }) {
  const icon = icons[id]
  if (!icon) return <Box size={size} />
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={brandColors[id] || '#' + icon.hex}
    >
      <path d={icon.path} />
    </svg>
  )
}
export const zoneSymbols: Record<string, typeof Globe> = {
  globe: Globe,
  shield: Shield,
  layers: Layers,
  database: Database,
  cloud: Cloud,
  house: House,
}
export function ZoneIcon({ z }: { z: Zone }) {
  const Glyph = zoneSymbols[z.icon] || Globe
  return (
    <span className={'zone-icon ' + z.color}>
      <Glyph size={19} />
    </span>
  )
}
export function ZoneTag({ id }: { id: string }) {
  const { lab } = useUI()
  const z = lab.zones.find((z) => z.id === id)
  return z ? (
    <span className={'tag ' + z.color}>
      <i />
      {z.name}
    </span>
  ) : (
    <span className="tag neutral">{tr('Système')}</span>
  )
}
export function Status({ on }: { on: boolean }) {
  return (
    <span className={'status ' + (on ? 'on' : 'off')}>
      <i />
      {on ? tr('En marche') : tr('Arrêtée')}
    </span>
  )
}
export function Heading({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children?: ReactNode
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Shell({
  title,
  kicker,
  children,
  footer,
  wide = false,
  onClose,
}: {
  title: string
  kicker?: string
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  onClose?: () => void
}) {
  const { open } = useUI()
  const close = onClose ?? (() => open(null))
  const heading = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      // Only the caller closes: a busy dialog that ignores Escape must stay on screen, and Chrome
      // closes on a second Escape whatever the first cancel answered.
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClose={() => ref.current?.isConnected && !ref.current.open && ref.current.showModal()}
      aria-labelledby={heading}
      // A text selection released over the backdrop is not a click on the backdrop.
      onMouseDown={(e) => {
        pressed.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (pressed.current && e.target === ref.current) close()
      }}
    >
      <div className="modal-inner">
        <header className="modal-head">
          <div>
            {kicker && <div className="eyebrow">{kicker}</div>}
            <h2 id={heading}>{title}</h2>
          </div>
          <button className="icon-btn" aria-label={tr('Fermer')} onClick={close}>
            <X />
          </button>
        </header>
        <div className="modal-body" key={title}>
          {children}
        </div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </dialog>
  )
}
export function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.download = name + '.json'
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function exportLab(lab: Lab) {
  download('pivert-simulation', { mode: 'simulation', ...lab })
}
export function asDraft(lab: Lab, item: Instance): Draft {
  return { ...item, sources: lab.rules.filter((r) => r.target === item.id).map((r) => r.source) }
}
export function css(props: Record<string, unknown>) {
  return props as CSSProperties
}
export function PlanList({ changes }: { changes: string[] }) {
  return (
    <ol className="plan-list">
      {changes.map((c, i) => (
        <li key={i}>{c}</li>
      ))}
    </ol>
  )
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div role={error ? 'alert' : 'note'} className={'notice' + (error ? ' error' : '')}>
      {children}
    </div>
  )
}
