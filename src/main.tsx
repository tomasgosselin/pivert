import { useLibrary } from './useLibrary.tsx'
import { tr } from './messages.ts'
import { Gate, UserContext, RuntimeContext } from './Gate.tsx'
import { GuestDetails, InventoryView, sourceName } from './Inventory.tsx'
import { useHost, type Host } from './useHost.tsx'
import { ActivityCenter } from './Activity.tsx'
import { PowerCenter } from './CtPower.tsx'
import type { RuleSeed } from './Opnsense.tsx'
import { useConnections } from './useConnections.ts'
import { sshMessage } from './ssh-client.ts'
import { HostPicker } from './HostPicker.tsx'
import type { Library } from './useLibrary.tsx'
import { lazy, Suspense, useContext, useState, useEffect, useRef, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Folders,
  AppWindow,
  Boxes,
  Container,
  PanelLeft,
  BookOpen,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  LogOut,
  HardDrive,
  Shield,
  History as HistoryIcon,
  KeyRound,
  LayoutDashboard,
  Layers,
  Menu,
  Moon,
  Network,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  FlaskConical,
  BrickWall,
  SquareTerminal,
  DownloadCloud,
  Workflow,
} from 'lucide-react'
import {
  pages,
  useUI,
  AppContext,
  Shell,
  Logo,
  Wordmark,
  PlanList,
  Notice,
  type Popup,
  type Page,
  type UI,
} from './ui.tsx'
import { host, initLab, type Lab } from './model.ts'
import { catalog } from './catalog.ts'
import { Dashboard, InstanceList } from './dashboard.tsx'
import { Catalog, Deploy, Details, Remove } from './deploy.tsx'
import { Topology, Zones, Rules, ZoneForm, Access, History } from './network.tsx'
import { useUpdates } from './useUpdates.ts'
import { Exploration } from './explore.tsx'
import { Diagnostics } from './diagnostics.tsx'
import { language, setLanguage, l } from './locale.ts'
import { activityFor } from './assistant-activity.ts'
import { observed, segmentKey, segmentTitle, type Board } from './exploration.ts'
import './style.css'
import './forms.css'
import './explore.css'
import './theme.css'
import './assistant.css'
import './fleet.css'
import './inventory.css'
import './administration.css'

const Projects = lazy(() => import('./Projects.tsx'))
const Assistant = lazy(() => import('./assistant.tsx'))
const SSH = lazy(() => import('./ssh.tsx'))
const Opnsense = lazy(() => import('./Opnsense.tsx'))
const Administration = lazy(() => import('./Administration.tsx'))
const Containers = lazy(() => import('./Containers.tsx'))
const Provision = lazy(() => import('./Provision.tsx'))
const personal = (page: Page) => ['containers', 'terminal', 'opnsense', 'updates'].includes(page)
const storageKey = 'pve-manager.demo.v1'
const groups: [string, Page[]][] = [
  ['Infrastructure', ['home', 'instances', 'catalog', 'containers', 'terminal', 'storage']],
  ['Réseau', ['map', 'zones', 'explore', 'firewall', 'opnsense']],
  ['Administration', ['projects', 'ssh', 'updates']],
]
const demoGroups: [string, Page[]][] = [
  ['Simulation', ['home', 'instances', 'catalog']],
  ['Réseau', ['map', 'zones', 'access']],
  ['Administration', ['history']],
]
const icons = {
  projects: Folders,
  home: LayoutDashboard,
  explore: Workflow,
  instances: Boxes,
  catalog: AppWindow,
  map: Network,
  zones: Layers,
  access: ShieldCheck,
  history: HistoryIcon,
  ssh: KeyRound,
  opnsense: BrickWall,
  terminal: SquareTerminal,
  containers: Container,
  updates: DownloadCloud,
  storage: HardDrive,
  firewall: Shield,
}
const views = {
  home: Dashboard,
  instances: InstanceList,
  catalog: Catalog,
  map: Topology,
  zones: Zones,
  access: Access,
  history: History,
}
function fromHash() {
  const demo = location.hash.startsWith('#demo/')
  const path = location.hash.slice(demo ? 6 : 1) as Page
  const page: Page = (demo ? demoGroups : groups).some(([, items]) => items.includes(path))
    ? path
    : 'home'
  return { page, demo }
}
function initial(): Lab {
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey) ?? localStorage.getItem('astra.demo.v1') ?? 'null',
    )
    if (
      saved?.version === 1 &&
      Array.isArray(saved.events) &&
      Array.isArray(saved.rules) &&
      saved.zones?.length &&
      saved.instances?.some((i: { app: string }) => i.app === 'opnsense')
    )
      return saved
  } catch {
    /* Storage may be disabled in private browsing. */
  }
  return initLab()
}
function Sidebar({
  page,
  update,
  close,
  map,
  demo,
  switchMode,
}: {
  page: Page
  update: string | null
  close: () => void
  map?: Board
  demo: boolean
  switchMode: (demo: boolean) => void
}) {
  const { lab, go, open, focus } = useUI()
  const { team, ssh } = useContext(RuntimeContext)
  const name = demo
    ? host.name + ' ' + tr('· démo')
    : (map?.report.name ?? l('Choisir un hôte', 'Choose a host'))
  return (
    <aside>
      <div className="brand">
        <img src="/pivert.svg" alt="" width="39" height="39" />
        <Wordmark />
        <button className="mobile icon-btn" aria-label={tr('Masquer le menu')} onClick={close}>
          <X size={18} />
        </button>
      </div>
      <button
        className="host-picker"
        onClick={() => open({ type: 'host' })}
        aria-label={tr('Hôte et mode de connexion')}
      >
        <span className="host-icon">{demo ? <FlaskConical size={19} /> : <Server size={19} />}</span>
        <span className="host-caption">
          <b title={name}>{name}</b>
          <small>
            {demo ? 'Simulation' : map ? sourceName(map) : l('Aucun relevé', 'No inventory')}
          </small>
        </span>
        <ChevronsUpDown size={15} />
      </button>
      <nav>
        {(demo ? demoGroups : groups).map(([group, items]) => (
          <div className="nav-group" key={group}>
            <div className="nav-title">{tr(group)}</div>
            {items
              .filter(
                (key) =>
                  (!team || key !== 'ssh') && (ssh || (!personal(key) && (demo || key !== 'catalog'))),
              )
              .map((key) => {
                const Icon = icons[key]
                const newer = key === 'updates' && update
                const hint = newer
                  ? l('PiVErt ' + newer + ' disponible', 'PiVErt ' + newer + ' available')
                  : undefined
                return (
                  <button
                    key={key}
                    title={hint ?? pages[key]}
                    className={newer ? 'update-available' : undefined}
                    aria-label={pages[key]}
                    aria-description={hint}
                    aria-current={page === key ? 'page' : undefined}
                    onClick={() => {
                      focus('')
                      go(key)
                    }}
                  >
                    <Icon size={18} />
                    <span>{pages[key]}</span>
                    {newer && <small className="update-version">{newer}</small>}
                    {key === 'instances' && (demo || map) && (
                      <small>{demo ? lab.instances.length : map?.report.guests.length}</small>
                    )}
                  </button>
                )
              })}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <button
          className="guide inv-switch"
          title={
            demo
              ? l('Quitter la simulation', 'Exit simulation')
              : l('Ouvrir la simulation', 'Open simulation')
          }
          onClick={() => switchMode(!demo)}
        >
          {demo ? <LogOut size={17} /> : <FlaskConical size={17} />}
          <span>
            {demo
              ? l('Quitter la simulation', 'Exit simulation')
              : l('Ouvrir la simulation', 'Open simulation')}
          </span>
        </button>
        <button
          className="guide"
          title={tr('Guide de démarrage')}
          onClick={() => open({ type: 'guide' })}
        >
          <BookOpen size={17} />
          <span>{tr('Guide de démarrage')}</span>
        </button>
        <div className="local">
          <i /> <span>{tr('Instance locale')}</span>
          <small>v{__PIVERT_VERSION__}</small>
        </div>
      </div>
    </aside>
  )
}
function SearchDialog({ demo, board }: { demo: boolean; board: Board }) {
  const { lab, go, inspect, deploy, focus, open } = useUI()
  const { team, ssh } = useContext(RuntimeContext)
  const [query, set] = useState('')
  const items = demo
    ? [
        ...lab.instances.map((i) => ({
          title: i.name,
          detail: i.ip + ' · ' + i.id,
          icon: <Logo id={i.app} size={19} />,
          click: () => inspect(i),
        })),
        ...lab.zones.map((z) => ({
          title: z.name,
          detail: 'VLAN ' + z.vlan,
          icon: <Layers size={18} />,
          click: () => {
            focus(z.id)
            go('map')
          },
        })),
        ...catalog.map((r) => ({
          title: r.name,
          detail: tr('Catalogue'),
          icon: <Logo id={r.id} size={19} />,
          click: () => deploy(r.id),
        })),
      ]
    : [
        ...board.report.guests.map((g) => ({
          title: g.name,
          detail: g.kind + ' · ' + g.id,
          icon: <Boxes size={18} />,
          click: () => open({ type: 'guest', id: g.id }),
        })),
        ...observed(board.report).map((s) => ({
          title: segmentTitle(s),
          detail: pages.map,
          icon: <Layers size={18} />,
          click: () => {
            focus(segmentKey(s))
            go('map')
          },
        })),
      ]
  const entries = [
    ...items,
    ...(demo ? demoGroups : groups)
      .flatMap(([, keys]) => keys)
      .filter((id) => (!team || id !== 'ssh') && (ssh || (!personal(id) && (demo || id !== 'catalog'))))
      .map((id) => ({
        title: pages[id],
        detail: 'Page',
        icon: <ArrowIcon />,
        click: () => {
          focus('')
          go(id as Page)
        },
      })),
  ].filter((e) => (e.title + ' ' + e.detail).toLowerCase().includes(query.toLowerCase()))
  return (
    <Shell title={tr('Recherche rapide')}>
      <label className="search-field">
        <Search size={16} />
        <input
          autoFocus
          aria-label={tr('Recherche rapide')}
          value={query}
          onChange={(e) => set(e.target.value)}
          placeholder={
            demo
              ? tr('Instance, IP, zone ou application…')
              : l('Instance, VMID, réseau ou page…', 'Instance, VMID, network or page…')
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              entries[0]?.click()
            }
          }}
        />
      </label>
      <div className="results">
        {entries.map((item, k) => (
          <button key={k} className="option" onClick={item.click}>
            {item.icon}
            {item.title}
            <small>{item.detail}</small>
          </button>
        ))}
      </div>
      {!entries.length && <p>{tr('Aucun résultat.')}</p>}
    </Shell>
  )
}
function ArrowIcon() {
  return <ChevronRight size={17} />
}
function Dialogs({
  popup: p,
  host,
  library,
  demo,
  switchMode,
}: {
  popup: Popup
  host: Host
  library: Library
  demo: boolean
  switchMode: (demo: boolean, page?: Page) => void
}) {
  const { board } = library
  const { lab, go, open, save, deploy } = useUI()
  switch (p.type) {
    case 'deploy':
      return <Deploy {...p} />
    case 'instance':
      return <Details item={p.item} />
    case 'zone':
      return <ZoneForm zone={p.zone} />
    case 'remove':
      return <Remove item={p.item} />
    case 'rules':
      return <Rules item={p.item} />
    case 'search':
      return <SearchDialog demo={demo} board={board} />
    case 'guest':
      return <GuestDetails key={p.id} board={board} id={p.id} host={host} keys={p.keys} nic={p.nic} />
    case 'event':
      return (
        <Shell title={lab.events[p.index].title} kicker={tr('Historique · Simulation')}>
          <PlanList changes={lab.events[p.index].changes} />
        </Shell>
      )
    case 'host':
      return <HostPicker demo={demo} library={library} switchMode={switchMode} />
    case 'guide':
      return (
        <Shell title={tr('Prendre en main PiVErt')}>
          <Notice>
            {l(
              'Connecte ton nœud en SSH. Dans Instances, ouvre Gérer pour changer les ressources ou le réseau, ajouter une clé et ouvrir la console. Le Catalogue crée une VM, un CT ou installe une application.',
              'Connect your node over SSH. Under Instances, use Manage to edit resources or networking, authorize a key or open a console. Use the catalog to create a VM, a CT or install an app.',
            )}
          </Notice>
          <button className="option" onClick={() => switchMode(false, 'explore')}>
            <Workflow size={17} />
            {tr('Explorer un relevé ou dessiner mon infrastructure')}
            <ChevronRight size={15} />
          </button>
          {!demo ? (
            <button className="option" onClick={() => switchMode(true)}>
              <FlaskConical size={17} />
              {l('Ouvrir la simulation', 'Open simulation')}
              <ChevronRight size={15} />
            </button>
          ) : (
            <>
              <h3>{tr('Essayer un déploiement simulé')}</h3>
              <ol className="setup">
                <li>
                  {tr('Choisis Nginx dans le catalogue. Donne un nom au CT et sélectionne la zone Web.')}
                </li>
                <li>
                  {tr(
                    'Autorise Management dans les zones, puis caddy-proxy dans les instances. Compare les deux chemins de filtrage dans le plan.',
                  )}
                </li>
                <li>
                  {tr(
                    'Applique le plan à la démo, ouvre la topologie et déplace ton CT dans Applications avec « Modifier ».',
                  )}
                </li>
                <li>
                  {tr(
                    'Retrouve les anciennes et nouvelles règles dans l’historique. Tu peux y réinitialiser la démo.',
                  )}
                </li>
              </ol>
              <button className="primary" onClick={() => deploy('nginx')}>
                {tr('Essayer avec Nginx')}
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </Shell>
      )
    case 'reset':
      return (
        <Shell
          title={tr('Réinitialiser la simulation ?')}
          footer={
            <>
              <button className="secondary" onClick={() => open(null)}>
                {tr('Annuler')}
              </button>
              <button
                className="destructive"
                onClick={() => {
                  save(initLab(), tr('Simulation réinitialisée'))
                  go('home')
                }}
              >
                {tr('Réinitialiser')}
              </button>
            </>
          }
        >
          <p>
            {tr(
              'Les modifications et l’historique de ce navigateur seront effacés. L’hôte réel et la configuration SSH resteront intacts.',
            )}
          </p>
        </Shell>
      )
  }
}
function App() {
  const user = useContext(UserContext)
  const { ssh } = useContext(RuntimeContext)
  const [adminGuest, selectGuest] = useState<number>()
  const [asked, setAsked] = useState<{ id: number; hostKey: string; node: string; name: string }>()
  const [seed, preFill] = useState<RuleSeed>()
  const [lang, changeLang] = useState(language)
  useLayoutEffect(() => {
    setLanguage(lang)
  }, [lang])
  const [assistant, showAssistant] = useState<boolean | null>(
    () => new URLSearchParams(location.search).has('assistant') || null,
  )
  const [dark, setDark] = useState(() => {
    try {
      return (
        (localStorage.getItem('pve-manager.theme') ?? localStorage.getItem('astra.theme')) !== 'light'
      )
    } catch {
      return true
    }
  })
  useLayoutEffect(() => {
    const theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        'content',
        getComputedStyle(document.documentElement).getPropertyValue('--base').trim(),
      )
    try {
      localStorage.setItem('pve-manager.theme', theme)
    } catch {
      /* Private browsing. */
    }
  }, [dark])
  const [{ page, demo }, setRoute] = useState(fromHash)
  const updates = useUpdates(ssh && !demo)
  const [lab, setLab] = useState<Lab>(initial)
  const [popup, setPopup] = useState<Popup | null>(null)
  const [focusZone, focus] = useState('')
  const [compact, collapse] = useState(false)
  const [mobile, showMenu] = useState(false)
  const [message, setMessage] = useState('')
  const timer = useRef<number>(0)
  const open = (p: Popup | null) => {
    setAsked(undefined)
    showMenu(false)
    setPopup(p)
  }
  const navigate = (next: Page, simulation: boolean) => {
    open(null)
    const hash = '#' + (simulation ? 'demo/' : '') + next
    setRoute({ page: next, demo: simulation })
    if (location.hash !== hash) location.hash = hash
    window.scrollTo(0, 0)
  }
  const go = (next: Page, guestId?: number, rule?: RuleSeed) => {
    preFill(next === 'opnsense' ? rule : undefined)
    selectGuest(next === 'terminal' || next === 'containers' || next === 'catalog' ? guestId : undefined)
    navigate(next, demo)
  }
  const switchMode = (simulation: boolean, next: Page = 'home') => {
    focus('')
    navigate(next, simulation)
  }
  const notify = (text: string) => {
    setMessage(text)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 3600)
  }
  const save = (next: Lab, message?: string) => {
    setLab(next)
    open(null)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      notify(message ?? next.events[0].title + tr(' · Simulation enregistrée'))
    } catch {
      notify(tr('Stockage indisponible. Modifications conservées en mémoire uniquement.'))
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog:modal')) open({ type: 'search' })
      }
      if (e.key === 'Escape') showMenu(false)
    }
    function hash() {
      setRoute(fromHash())
      open(null)
      window.scrollTo(0, 0)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('hashchange', hash)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('hashchange', hash)
    }
  }, [])
  const connections = useConnections(ssh && !demo)
  const ui: UI = {
    lab,
    canPersist: connections.canPersist,
    pin: connections.pin,
    open,
    askPili(id, access) {
      open(null)
      const guest = board.report.guests.find((g) => g.id === id && g.kind === 'CT')
      const profile = activeHost.profile
      if (profile?.access === access && guest)
        setAsked({ id, hostKey: profile.hostKey, node: board.report.name, name: guest.name })
      showAssistant(true)
    },
    save,
    go,
    deploy: (app, zone) => open({ type: 'deploy', app, zone }),
    inspect: (item) => open({ type: 'instance', item }),
    notify,
    focusZone,
    focus,
  }
  const library = useLibrary(notify)
  const { board, update: setBoard } = library
  const activeHost = useHost(library, connections.ready)
  useEffect(() => {
    const bridge = (window as Window & { chrome?: { webview?: { postMessage: (s: string) => void } } })
      .chrome?.webview
    bridge?.postMessage(library.dirty ? 'dirty' : 'saved')
  }, [library.dirty])
  const fleet = page === 'projects'
  // Navigation changes the page in the optional activity, never the active host.
  const chatBoard = demo || library.empty ? null : board
  const chatGuest =
    popup?.type === 'guest'
      ? popup.id
      : asked &&
          activeHost.profile?.access &&
          asked.hostKey === activeHost.profile.hostKey &&
          asked.node === board.report.name &&
          board.report.guests.some((g) => g.kind === 'CT' && g.id === asked.id && g.name === asked.name)
        ? asked.id
        : page === 'containers'
          ? (adminGuest ?? board.report.guests.find((g) => g.kind === 'CT')?.id)
          : undefined
  const diagnostic = page === 'storage' || page === 'firewall'
  const View = demo && page in views ? views[page as keyof typeof views] : null
  const name = demo
    ? host.name
    : page === 'ssh' || personal(page)
      ? page === 'opnsense'
        ? tr('Réseau')
        : 'Administration'
      : fleet || library.empty
        ? 'Infrastructure'
        : board.report.name
  if (library.restoring)
    return <main role="status">{l('Ouverture du projet…', 'Opening project…')}</main>
  if (connections.starting)
    return <main role="status">{l('Reprise des connexions…', 'Restoring connections…')}</main>
  return (
    <AppContext.Provider value={ui}>
      <div
        className={
          'app' +
          (compact ? ' compact-nav' : '') +
          (mobile ? ' mobile-show' : '') +
          (assistant ? ' ai-open' : '')
        }
      >
        {mobile && (
          <button aria-label={tr('Fermer le menu')} className="veil" onClick={() => showMenu(false)} />
        )}
        <Sidebar
          page={page}
          update={updates.available}
          demo={demo}
          switchMode={switchMode}
          map={library.empty ? undefined : board}
          close={() => showMenu(false)}
        />
        <div className="workspace">
          <header className="topbar">
            <button
              className="icon-btn desktop"
              aria-label={compact ? tr('Développer le menu') : tr('Réduire le menu')}
              onClick={() => collapse(!compact)}
            >
              <PanelLeft size={18} />
            </button>
            <button
              className={'icon-btn mobile' + (updates.available ? ' update-available' : '')}
              aria-label="Menu"
              onClick={() => showMenu(true)}
            >
              <Menu size={21} />
            </button>
            <div className="crumb">
              <span title={name}>{name}</span>
              <ChevronRight size={14} />
              <b>{pages[page]}</b>
            </div>
            <div className="spacer" />
            <button
              className="search"
              aria-label={tr('Rechercher')}
              onClick={() => open({ type: 'search' })}
            >
              <Search size={16} />
              <span>{tr('Rechercher…')}</span>
              <kbd>Ctrl K</kbd>
            </button>
            <span className="divider" />
            {personal(page) ? (
              <span className="tag neutral">
                {page === 'opnsense'
                  ? 'API HTTPS'
                  : page === 'containers'
                    ? 'SSH · LXC'
                    : page === 'terminal'
                      ? 'Proxmox VE'
                      : 'PiVErt'}
              </span>
            ) : demo || (board.report.sample && !fleet && page !== 'ssh') ? (
              <button className="mode" onClick={() => open({ type: 'host' })}>
                <FlaskConical size={14} />
                {demo ? 'Simulation' : tr('Exemple fictif')}
              </button>
            ) : (
              <button className="mode ssh-mode" onClick={() => open({ type: 'host' })}>
                <ShieldCheck size={15} />
                {activeHost.profile?.access
                  ? l('Hôte connecté', 'Connected host')
                  : page === 'ssh'
                    ? 'SSH'
                    : tr('Carte locale')}
              </button>
            )}
            {ssh && !demo && <ActivityCenter recent={activeHost.setActivity} />}
            <PowerCenter power={activeHost.power} />
            {!user && (
              <button
                className="ask-assistant"
                aria-label="Pili"
                title={tr('Pili, l’assistante de PiVErt')}
                aria-expanded={!!assistant}
                aria-controls="assistant"
                onClick={() => showAssistant(!assistant)}
              >
                <Sparkles size={16} /> <span>Pili</span>
              </button>
            )}
            <button
              className="icon-btn"
              aria-label={dark ? tr('Activer le thème clair') : tr('Activer le thème sombre')}
              title={dark ? tr('Thème clair') : tr('Thème sombre')}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              className="icon-btn language"
              aria-label={lang === 'fr' ? 'English' : 'Français'}
              title={lang === 'fr' ? 'English' : 'Français'}
              onClick={() => {
                const next = lang === 'fr' ? 'en' : 'fr'
                setLanguage(next)
                // Translate the untouched example label only. Preserve imported and custom names.
                const original = l('Data', 'Données')
                if (!lab.events.length)
                  setLab({
                    ...lab,
                    zones: lab.zones.map((z) =>
                      z.id === 'db' && z.name === original ? { ...z, name: tr('Données') } : z,
                    ),
                  })
                if (board.origin === 'example')
                  setBoard({
                    ...board,
                    lanes: board.lanes.map((z) =>
                      z.bridge === 'vmbr0' && z.tag === 30 && z.name === original
                        ? { ...z, name: tr('Données') }
                        : z,
                    ),
                  })
                changeLang(next)
              }}
            >
              {lang === 'fr' ? 'EN' : 'FR'}
            </button>
            <button className="icon-btn" aria-label={tr('Aide')} onClick={() => open({ type: 'guide' })}>
              <CircleHelp size={19} />
            </button>
          </header>
          <main>
            {!demo && connections.error && <Notice error>{sshMessage(connections.error)}</Notice>}
            {library.error && <Notice error>{library.error}</Notice>}
            {library.dialog}
            <Suspense fallback={<p role="status">…</p>}>
              {page === 'projects' ? (
                <Projects library={library} />
              ) : diagnostic ? (
                <Diagnostics
                  storage={page === 'storage'}
                  board={board}
                  update={setBoard}
                  host={activeHost}
                  library={library}
                />
              ) : page === 'explore' ? (
                <Exploration
                  board={board}
                  update={setBoard}
                  library={library}
                  live={!!activeHost.profile?.access}
                />
              ) : page === 'ssh' ? (
                <SSH host={activeHost} library={library} />
              ) : personal(page) && !ssh ? (
                <Notice>
                  {l(
                    'Ouvre PiVErt en mode personnel sur ton poste.',
                    'Open PiVErt in personal mode on your computer.',
                  )}
                </Notice>
              ) : page === 'opnsense' ? (
                <Opnsense seed={seed} resume={connections.router} />
              ) : page === 'catalog' && !demo && ssh ? (
                <Provision key={adminGuest} guestId={adminGuest} board={board} host={activeHost} />
              ) : page === 'containers' ? (
                <Containers
                  key={activeHost.profile?.hostKey}
                  guestId={adminGuest}
                  selectGuest={selectGuest}
                  board={board}
                  host={activeHost}
                />
              ) : page === 'terminal' || page === 'updates' ? (
                <Administration
                  updates={updates}
                  key={
                    page +
                    '-' +
                    (adminGuest ?? '') +
                    '-' +
                    (library.active?.id ?? '') +
                    '-' +
                    board.report.name
                  }
                  page={page}
                  guestId={adminGuest}
                  board={board}
                  host={activeHost}
                  project={library.active?.id}
                />
              ) : View ? (
                <View />
              ) : (
                <InventoryView page={page} library={library} host={activeHost} />
              )}
            </Suspense>
          </main>
        </div>
        {!user && assistant !== null && (
          <Suspense fallback={null}>
            <Assistant
              open={assistant}
              close={() => {
                showAssistant(false)
                setAsked(undefined)
              }}
              source={demo ? lab : chatBoard}
              access={
                chatBoard?.origin === 'ssh' && !chatBoard.report.sample
                  ? activeHost.profile?.access
                  : undefined
              }
              selectedId={chatGuest}
              project={activeHost.project}
              hostKey={activeHost.profile?.hostKey}
              host={demo ? undefined : activeHost}
              activity={activityFor(
                page,
                chatBoard,
                chatGuest,
                activeHost.profile?.live?.scope,
                activeHost.activity,
              )}
              update={setBoard}
            />
          </Suspense>
        )}
        {popup && (
          <Suspense fallback={null}>
            <Dialogs
              popup={popup}
              library={library}
              host={activeHost}
              demo={demo}
              switchMode={switchMode}
            />
          </Suspense>
        )}
        {message && (
          <div className="toast" role="status">
            <Check size={16} />
            {message}
          </div>
        )}
      </div>
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(
  <Gate>
    <App />
  </Gate>,
)
