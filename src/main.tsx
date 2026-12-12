import { useLibrary } from './useLibrary.tsx'
import { tr } from './messages.ts'
import { Gate, UserContext } from './Gate.tsx'
import { lazy, Suspense, useContext, useState, useEffect, useRef, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Folders,
  AppWindow,
  Boxes,
  PanelLeft,
  BookOpen,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  Download,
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
  exportLab,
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
import './ssh-client.ts'
import { Exploration } from './explore.tsx'
import { Diagnostics } from './diagnostics.tsx'
import { language, setLanguage, l } from './locale.ts'
import { Assistant } from './assistant.tsx'
import { example, withReport, type Board } from './exploration.ts'
import './style.css'
import './forms.css'
import './explore.css'
import './theme.css'
import './assistant.css'
import './fleet.css'

const Projects = lazy(() => import('./Projects.tsx'))
const SSH = lazy(() => import('./ssh.tsx'))
const storageKey = 'pve-manager.demo.v1'
const groups: [string, Page[]][] = [
  ['Infrastructure', ['home', 'projects', 'explore', 'instances', 'storage', 'catalog']],
  ['Réseau', ['map', 'zones', 'access', 'firewall']],
  ['Administration', ['history', 'ssh']],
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
function fromHash(): Page {
  const path = window.location.hash.slice(1)
  return Object.hasOwn(pages, path) ? (path as Page) : 'home'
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
function Sidebar({ page, close, map }: { page: Page; close: () => void; map?: Board }) {
  const { lab, go, open, focus } = useUI()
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
        <span className="host-icon">
          <Server size={19} />
          {!map && page !== 'ssh' && <i className="green-dot" />}
        </span>
        <span className="host-caption">
          <b title={map?.report.name}>
            {map
              ? map.report.name
              : page === 'ssh'
                ? tr('Connexion SSH')
                : host.name + ' ' + tr('· démo')}
          </b>
          <small>
            {map
              ? tr('Carte locale')
              : page === 'ssh'
                ? tr('Lecture seule')
                : 'Proxmox VE ' + host.version}
          </small>
        </span>
        <ChevronsUpDown size={15} />
      </button>
      <nav>
        {groups.map(([group, items]) => (
          <div className="nav-group" key={group}>
            <div className="nav-title">{tr(group)}</div>
            {items.map((key) => {
              const Icon = icons[key]
              return (
                <button
                  key={key}
                  title={pages[key]}
                  aria-label={pages[key]}
                  aria-current={page === key ? 'page' : undefined}
                  onClick={() => {
                    focus('')
                    go(key)
                  }}
                >
                  <Icon size={18} />
                  <span>{pages[key]}</span>
                  {key === 'instances' && !map && page !== 'ssh' && (
                    <small>{lab.instances.length}</small>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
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
function SearchDialog() {
  const { lab, go, inspect, deploy, focus } = useUI()
  const [query, set] = useState('')
  const entries = [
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
    ...Object.entries(pages).map(([id, title]) => ({
      title,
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
          placeholder={tr('Instance, IP, zone ou application…')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') entries[0]?.click()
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
function Dialogs({ popup: p, board }: { popup: Popup; board: Board }) {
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
      return <SearchDialog />
    case 'event':
      return (
        <Shell title={lab.events[p.index].title} kicker={tr('Historique · Simulation')}>
          <PlanList changes={lab.events[p.index].changes} />
        </Shell>
      )
    case 'host':
      return (
        <Shell title={tr('Hôte et mode de connexion')}>
          <div className="identity">
            <Workflow size={22} />
            <div>
              <h3>{board.report.name}</h3>
              <p>
                {tr('Carte locale')} · {board.report.guests.length} instances ·{' '}
                {board.origin === 'example'
                  ? tr('Exemple fictif')
                  : board.origin === 'drawing'
                    ? tr('Dessin libre')
                    : board.origin === 'ssh'
                      ? tr('Inventaire SSH')
                      : tr('Relevé local')}
              </p>
            </div>
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => go('storage')}>
              <HardDrive size={16} />
              {tr('Stockages')}
            </button>
            <button className="secondary" onClick={() => go('firewall')}>
              <Shield size={16} />
              {tr('Pare-feu hôte')}
            </button>
          </div>
          <div className="identity">
            <Server size={22} />
            <div>
              <h3>
                {host.name} {tr('· démo')}
              </h3>
              <p>
                {host.ip} · Proxmox VE {host.version}
              </p>
            </div>
            <Check size={18} />
          </div>
          <Notice>
            {tr(
              'Les déploiements, mesures, réseaux et règles de cette démo sont fictifs. Toute modification reste dans ce navigateur.',
            )}
          </Notice>
          <button className="option" onClick={() => go('ssh')}>
            <KeyRound size={17} />
            {tr('Ouvrir l’inventaire SSH en lecture seule')}
            <ChevronRight size={16} />
          </button>
          <button className="option" onClick={() => go('explore')}>
            <Workflow size={17} />
            {tr('Explorer un relevé ou dessiner une carte')}
            <ChevronRight size={16} />
          </button>
          <button className="option" onClick={() => exportLab(lab)}>
            <Download size={17} />
            {tr('Exporter la simulation en JSON')}
          </button>
        </Shell>
      )
    case 'guide':
      return (
        <Shell title={tr('Prendre en main PiVErt')} kicker={tr('Un hôte · Une VM OPNsense')}>
          <Notice>
            {tr(
              'La démo et l’exploration sont séparées. Les changements sur les cartes restent locaux.',
            )}
          </Notice>
          <button className="option" onClick={() => go('explore')}>
            <Workflow size={17} />
            {tr('Explorer un relevé ou dessiner mon infrastructure')}
            <ChevronRight size={15} />
          </button>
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
  const [lang, changeLang] = useState(language)
  useLayoutEffect(() => {
    setLanguage(lang)
  }, [lang])
  const [board, setBoard] = useState(example)
  const [assistant, showAssistant] = useState(() =>
    new URLSearchParams(location.search).has('assistant'),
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
  const [page, setPage] = useState<Page>(fromHash)
  const [lab, setLab] = useState<Lab>(initial)
  const [popup, setPopup] = useState<Popup | null>(null)
  const [focusZone, focus] = useState('')
  const [compact, collapse] = useState(false)
  const [mobile, showMenu] = useState(false)
  const [message, setMessage] = useState('')
  const timer = useRef<number>(0)
  const open = (p: Popup | null) => {
    showMenu(false)
    setPopup(p)
  }
  const go = (next: Page) => {
    open(null)
    setPage(next)
    if (fromHash() !== next) location.hash = next
    window.scrollTo(0, 0)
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
      setPage(fromHash())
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
  const ui: UI = {
    lab,
    open,
    save,
    go,
    deploy: (app, zone) => open({ type: 'deploy', app, zone }),
    inspect: (item) => open({ type: 'instance', item }),
    notify,
    focusZone,
    focus,
  }
  const library = useLibrary(board, setBoard, notify)
  const fleet = page === 'projects'
  const diagnostic = page === 'storage' || page === 'firewall'
  const map = fleet || page === 'explore' || diagnostic ? board : undefined
  const View =
    page === 'projects' || page === 'explore' || page === 'ssh' || diagnostic ? null : views[page]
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
        <Sidebar page={page} map={map} close={() => showMenu(false)} />
        <div className="workspace">
          <header className="topbar">
            <button
              className="icon-btn desktop"
              aria-label={compact ? tr('Développer le menu') : tr('Réduire le menu')}
              onClick={() => collapse(!compact)}
            >
              <PanelLeft size={18} />
            </button>
            <button className="icon-btn mobile" aria-label="Menu" onClick={() => showMenu(true)}>
              <Menu size={21} />
            </button>
            <div className="crumb">
              <span>
                {page === 'ssh'
                  ? 'Administration'
                  : fleet || page === 'explore' || diagnostic
                    ? 'Infrastructure'
                    : host.name}
              </span>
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
            {fleet || page === 'explore' || diagnostic ? (
              <span className="mode ssh-mode">
                <ShieldCheck size={15} />
                {tr('Carte locale')}
              </span>
            ) : page === 'ssh' ? (
              <span className="mode ssh-mode">
                <ShieldCheck size={15} />
                {tr('Lecture seule')}
              </span>
            ) : (
              <button className="mode" onClick={() => open({ type: 'host' })}>
                <FlaskConical size={14} />
                Simulation
              </button>
            )}
            {!user && (
              <button
                className="ask-assistant"
                aria-label="Assistant"
                title="Assistant"
                aria-expanded={assistant}
                aria-controls="assistant"
                onClick={() => showAssistant(!assistant)}
              >
                <Sparkles size={16} /> <span>Assistant</span>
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
            {library.error && <Notice error>{library.error}</Notice>}
            {library.dialog}
            <Suspense fallback={<p role="status">…</p>}>
              {page === 'projects' ? (
                <Projects board={board} library={library} />
              ) : diagnostic ? (
                <Diagnostics storage={page === 'storage'} board={board} update={setBoard} />
              ) : page === 'explore' ? (
                <Exploration board={board} update={setBoard} library={library} />
              ) : page === 'ssh' ? (
                <SSH
                  explore={(report) => {
                    if (
                      board.origin !== 'example' &&
                      board.origin !== 'drawing' &&
                      !window.confirm(tr('Remplacer la carte et les affectations en mémoire ?'))
                    )
                      return
                    setBoard(withReport(report, board, 'ssh'))
                    go('explore')
                  }}
                />
              ) : View ? (
                <View />
              ) : null}
            </Suspense>
          </main>
        </div>
        {!user && (
          <Assistant
            open={assistant}
            close={() => showAssistant(false)}
            source={fleet ? null : (map ?? (page === 'ssh' ? null : lab))}
            update={setBoard}
          />
        )}
        {popup && <Dialogs popup={popup} board={board} />}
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
