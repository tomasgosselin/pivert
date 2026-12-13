import { lazy, useState, useEffect } from 'react'
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderLock,
  HardDrive,
  Monitor,
  RefreshCw,
  SquareTerminal,
} from 'lucide-react'
import type { Board } from './exploration.ts'
import type { Host } from './useHost.tsx'
import { Heading, Notice, pages, useUI } from './ui.tsx'
import { l } from './locale.ts'
import { launched, privateRequest, sshMessage, sshRequest } from './ssh-client.ts'

const TerminalWindow = lazy(() => import('./Terminal.tsx'))

type Release = {
  latest: string | null
  available?: boolean
  desktop?: boolean
  installer?: boolean
  sha256?: string
}
const releases = 'https://github.com/tomasgosselin/pivert/releases'
function Updates() {
  const [busy, work] = useState(false)
  const [error, warn] = useState(false)
  const [release, set] = useState<Release>()
  async function check() {
    work(true)
    warn(false)
    set(undefined)
    try {
      set(await privateRequest<Release>('updates', {}))
    } catch {
      warn(true)
    } finally {
      work(false)
    }
  }
  return (
    <>
      <Heading
        title={pages.updates}
        subtitle={l(
          'Vérifie les versions stables publiées sur GitHub.',
          'Check stable releases published on GitHub.',
        )}
      />
      <section className="panel adm-panel">
        <div className="split">
          <h2>
            <HardDrive size={19} /> PiVErt <span className="tag neutral">v{__PIVERT_VERSION__}</span>
          </h2>
          <button className="primary" disabled={!launched || busy} onClick={check}>
            <RefreshCw size={15} />
            {busy
              ? l('Vérification…', 'Checking…')
              : l('Vérifier les mises à jour', 'Check for updates')}
          </button>
        </div>
        {!launched && <Notice>{sshMessage('launch')}</Notice>}
        {error && (
          <Notice error>
            {l(
              'GitHub est indisponible. Réessaie plus tard.',
              'GitHub is unavailable. Try again later.',
            )}
          </Notice>
        )}
        {release && (
          <div role="status" className="adm-result">
            <b>
              {!release.latest
                ? l(
                    'Aucune version stable publiée sur GitHub. Les préversions et les compilations de test sont exclues.',
                    'No stable release published on GitHub. Previews and test builds are excluded.',
                  )
                : release.available
                  ? l('Nouvelle version disponible', 'New release available')
                  : l(
                      'PiVErt est à jour. Dernière version stable',
                      'PiVErt is up to date. Latest stable release',
                    )}{' '}
              {release.latest}
            </b>
            {release.desktop && (
              <a
                className="secondary"
                target="_blank"
                rel="noreferrer"
                href={
                  releases +
                  '/download/' +
                  release.latest +
                  '/PiVErt-Windows-x64.' +
                  (release.installer ? 'msi' : 'exe')
                }
              >
                <Download size={15} />
                {release.installer
                  ? l('Télécharger le MSI Windows x64', 'Download Windows x64 MSI')
                  : l('Télécharger pour Windows x64', 'Download for Windows x64')}
              </a>
            )}
            {release.sha256 && (
              <small>
                SHA-256 · <code>{release.sha256}</code>
              </small>
            )}
          </div>
        )}
        <p>
          {l(
            'La vérification ne transmet aucun inventaire. Le téléchargement et le remplacement restent manuels.',
            'The check sends no inventory. Download and replacement are manual.',
          )}
        </p>
        <a className="link" href={releases} target="_blank" rel="noreferrer">
          {l('Toutes les versions et préversions', 'All releases and previews')}{' '}
          <ExternalLink size={14} />
        </a>
      </section>
      <section className="panel adm-panel">
        <h2>
          <FolderLock size={19} />
          {l('Conserver tes données', 'Keep your data')}
        </h2>
        <p>
          {l(
            'Enregistre ta carte, ferme PiVErt et sauvegarde tes données. Lance le nouveau fichier MSI avec le même compte Windows. Si tu utilises la version portable, remplace son fichier .exe.',
            'Save your map, close PiVErt and back up your data. Run the new MSI with the same Windows account. For the portable edition, replace the .exe file.',
          )}
        </p>
        <div className="adm-result">
          <b>{l('Dossier par défaut sous Windows', 'Default Windows folder')}</b>
          <code>%USERPROFILE%\.pivert</code>
          <small>
            {l(
              'Si PIVERT_DATA_DIR est défini, ce dossier personnalisé reste prioritaire.',
              'If set, PIVERT_DATA_DIR takes precedence.',
            )}
          </small>
        </div>
        <div className="actions">
          <CheckCircle2 size={16} />
          {l(
            'Projets et historique · Profils SSH · Coffre et accès OPNsense enregistrés',
            'Projects and history · SSH profiles · Vault and saved OPNsense connections',
          )}
        </div>
      </section>
    </>
  )
}

function address(text: string) {
  try {
    if (!/^https:\/\/[a-z\d.:\[\]-]+\/?$/i.test(text.trim())) return
    const url = new URL(text.trim())
    if (url.protocol === 'https:' && url.host && url.port !== '0') return url.origin
  } catch {
    /* Invalid addresses are never opened. */
  }
}
type Props = {
  page: 'terminal' | 'updates'
  board: Board
  host: Host
  guestId?: number
  project?: string
}
export default function Administration(props: Props) {
  return props.page === 'updates' ? <Updates /> : <Terminal {...props} />
}
function Terminal({ board, host, guestId, project }: Props) {
  const { go } = useUI()
  const [connected, show] = useState(false)
  const valid = !board.report.sample && ['ssh', 'report'].includes(board.origin)
  const guests = valid ? board.report.guests : []
  const pref = project
    ? 'pivert.console.' + project
    : host.profile
      ? 'pivert.console.' + host.profile.host
      : undefined
  const [origin, site] = useState(() => {
    try {
      const known = pref && localStorage.getItem(pref)
      if (known && address(known)) return known
    } catch {
      /* Optional */
    }
    return host.profile ? 'https://' + host.profile.host + ':8006' : ''
  })
  const [node, name] = useState(valid ? board.report.name : '')
  const [hosts, list] = useState<string[]>([])
  useEffect(() => {
    if (launched)
      void sshRequest('status', {})
        .then(({ profiles }) => {
          list([...new Set(profiles.map((p) => p.host))])
        })
        .catch(() => {})
  }, [])
  const [selection, choose] = useState(String(guestId ?? ''))
  const [remember, save] = useState(false)
  const [storageError, warn] = useState(false)
  const selected = guests.find((g) => String(g.id) === selection)
  const type = selected ? (selected.kind === 'CT' ? 'lxc' : 'kvm') : 'shell'
  const params = new URLSearchParams({
    console: type,
    [type === 'kvm' ? 'novnc' : 'xtermjs']: '1',
    node,
  })
  if (selected) params.set('vmid', String(selected.id))
  const server = address(origin)
  const url =
    server && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(node) && (!selection || selected)
      ? server + '/?' + params
      : undefined
  const external = { target: '_blank', rel: 'noopener noreferrer' }
  const desktop = !!(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview
  function rememberAddress() {
    if (remember && pref && server && url)
      try {
        localStorage.setItem(pref, server)
      } catch {
        warn(true)
      }
  }
  return (
    <>
      <Heading
        title={pages.terminal}
        subtitle={l(
          'Choisis le nœud ou une instance. Les commandes agissent sur la machine sélectionnée.',
          'Choose the node or a guest. Commands affect the selected machine.',
        )}
      />
      <section className="panel adm-panel">
        <div className="adm-grid">
          <label>
            {l('Console à ouvrir', 'Console to open')}
            <select value={selection} onChange={(e) => choose(e.target.value)}>
              <option value="">{l('Shell du nœud', 'Node shell')}</option>
              {guests.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.kind} {g.id} · {g.name}
                </option>
              ))}
            </select>
          </label>
          <div className="adm-stack">
            {type === 'kvm' ? (
              <p>
                {l(
                  'Utilise la console graphique noVNC de Proxmox ci-dessous.',
                  'Use the Proxmox noVNC graphical console below.',
                )}
              </p>
            ) : host.profile?.access && (!selection || selected) ? (
              <>
                <small>
                  SSH · {host.profile.user}@{host.profile.host}:{host.profile.port} · {board.report.name}
                </small>
                <div className="actions">
                  <button className="primary" onClick={() => show(true)}>
                    <SquareTerminal size={16} />{' '}
                    {l('Ouvrir la console intégrée', 'Open built-in console')}
                  </button>
                  {selected && (
                    <button className="secondary" onClick={() => go('containers', selected.id)}>
                      {pages.containers}
                    </button>
                  )}
                </div>
                {connected && (
                  <TerminalWindow profile={host.profile} guest={selected} close={() => show(false)} />
                )}
              </>
            ) : (
              <>
                <small>
                  {l(
                    'Pour le terminal intégré du nœud et des CT, ouvre un relevé avec un profil SSH mémorisé.',
                    'For the built-in node and CT terminal, open a live inventory with a saved SSH profile.',
                  )}
                </small>
                <button className="link" onClick={() => go('ssh')}>
                  {pages.ssh}
                </button>
              </>
            )}
          </div>
        </div>
      </section>
      <section className="panel adm-split">
        <div className="adm-panel">
          <h2>
            <Monitor size={19} /> Proxmox VE
          </h2>
          <label>
            {l('Adresse HTTPS de Proxmox', 'Proxmox HTTPS address')}
            <input
              type="url"
              list="console-hosts"
              value={origin}
              onChange={(e) => site(e.target.value)}
              placeholder="https://pve.example.net:8006"
              spellCheck={false}
            />
          </label>
          <datalist id="console-hosts">
            {hosts.map((h) => (
              <option key={h} value={'https://' + h + ':8006'} />
            ))}
          </datalist>
          {!origin && hosts.length === 1 && (
            <button className="link" onClick={() => site('https://' + hosts[0] + ':8006')}>
              {l('Utiliser le profil', 'Use profile')} · {hosts[0]}
            </button>
          )}
          <label>
            {l('Nom du nœud', 'Node name')}
            <input
              value={node}
              onChange={(e) => name(e.target.value)}
              placeholder="pve"
              maxLength={100}
            />
          </label>
          {!valid && (
            <small>
              {l(
                'Pour choisir un CT ou une VM, ouvre un inventaire réel.',
                'Open a real inventory to select a CT or VM.',
              )}
            </small>
          )}
          {pref && (
            <label className="adm-check">
              <input type="checkbox" checked={remember} onChange={(e) => save(e.target.checked)} />
              {l('Mémoriser cette adresse à l’ouverture', 'Remember this address when opening')}
            </label>
          )}
          {storageError && (
            <Notice error>{l('Adresse non enregistrée.', 'Address could not be saved.')}</Notice>
          )}
        </div>
        <div className="adm-panel adm-aside">
          <h2>
            <SquareTerminal size={19} />
            {selected ? selected.name : l('Shell du nœud', 'Node shell')}
          </h2>
          <div className="adm-result">
            <span className="eyebrow">
              {type === 'kvm' ? 'noVNC' : 'xterm.js'} ·{' '}
              {selected ? selected.kind + ' ' + selected.id : 'Proxmox VE'}
            </span>
            <b>{server || l('Adresse HTTPS requise', 'HTTPS address required')}</b>
            <small>
              {l('Nœud', 'Node')} · {node || '—'}
            </small>
          </div>
          <p>
            {desktop
              ? l(
                  'Dans la fenêtre PiVErt, utilise « Proxmox VE » pour te connecter, puis « Console ». Si ton fournisseur de connexion nécessite une autre adresse, utilise le navigateur.',
                  'In the PiVErt window, select “Proxmox VE” to sign in, then “Console”. If your sign-in provider needs a separate address, use the browser.',
                )
              : l(
                  'Connecte-toi d’abord dans Proxmox avec ton compte habituel. La console utilise tes droits Proxmox et peut modifier le système. PiVErt ne transmet aucune clé SSH.',
                  'Sign in to Proxmox first with your own account. The console uses your Proxmox permissions and can change the system. PiVErt sends no SSH key.',
                )}
          </p>
          {selected?.metrics?.status === 'stopped' && (
            <Notice>
              {l('Instance arrêtée lors du dernier relevé.', 'Guest was stopped at last read.')}
            </Notice>
          )}
          <div className="actions">
            {desktop && (
              <a
                {...external}
                className="primary"
                aria-disabled={!url}
                href={url ? url + '#pivert-console' : undefined}
                onClick={rememberAddress}
              >
                <SquareTerminal size={16} /> {l('Ouvrir dans PiVErt', 'Open in PiVErt')}
              </a>
            )}
            {server && (
              <a {...external} className="secondary" href={server + '/'}>
                {l('Ouvrir Proxmox', 'Open Proxmox')} <ExternalLink size={15} />
              </a>
            )}
            <a
              {...external}
              className={desktop ? 'secondary' : 'primary'}
              aria-disabled={!url}
              href={url}
              onClick={rememberAddress}
            >
              {desktop
                ? l('Dans le navigateur', 'Open in browser')
                : selected
                  ? l('Ouvrir la console', 'Open console')
                  : l('Ouvrir le shell', 'Open shell')}
              <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
      </section>
    </>
  )
}
