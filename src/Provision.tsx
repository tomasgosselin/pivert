import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Box,
  Monitor,
  Container,
  Plus,
  CheckCircle2,
  BrickWall,
  RefreshCw,
} from 'lucide-react'
import { Heading, Logo, Notice, pages, Shell, useUI } from './ui.tsx'
import { l } from './locale.ts'
import { catalog } from './catalog.ts'
import { type Board, segmentTitle } from './exploration.ts'
import type { Host } from './useHost.tsx'
import { privateRequest, sshMessage } from './ssh-client.ts'
import { Unlock } from './GuestKey.tsx'
import { size } from './FleetStats.tsx'
import { Operations } from './Operations.tsx'
import { ServiceDeploy } from './ServiceDeploy.tsx'

type Options = {
  bridges: string[]
  targets: { name: string; kind: string; avail: number }[]
  media: string[]
  next: number | null
  failed: string[]
}
type App = {
  name: string
  image: string
  bind: string
  port: number
  internal: number
  installDocker: boolean
}
type Plan = {
  action: 'create' | 'install'
  id: number
  kind: 'CT' | 'VM'
  name: string
  storage: string
  media: string
  cores: number
  memory: number
  disk: number
  bridge: string
  tag: number | null
  ip: string
  gw: string
  start: boolean
  app?: App
}
type Result = {
  id: number
  created?: boolean
  started?: boolean
  app?: { name: string; port: string }
  partial?: string
}
const apps = catalog.filter(
  (a) =>
    (a.id.startsWith('community-') && a.engine === 'Docker') ||
    [
      'nginx',
      'caddy',
      'grafana',
      'uptime',
      'gitea',
      'jellyfin',
      'prometheus',
      'vault',
      'custom',
    ].includes(a.id),
)
const call = <T,>(access: string, body: object) =>
  privateRequest<T>('ssh/provision', { ...body, access })
function reason(code: string) {
  const messages: Record<string, string> = {
    config: l(
      'Vérifie les droits de ton profil sur les stockages et le réseau du nœud.',
      'Check access to storage and networks on your node.',
    ),
    media: l(
      'Ce support n’est plus disponible. Recharge la liste.',
      'Media no longer available. Reload the list.',
    ),
    bridge: l('Bridge non disponible sur ce nœud.', 'Bridge unavailable on this node.'),
    taken: l('Ce VMID est déjà utilisé.', 'This VMID is already in use.'),
    storage: l(
      'Stockage indisponible ou espace libre insuffisant.',
      'Storage offline or insufficient free space.',
    ),
    creation: l(
      'Création non confirmée. Vérifie le VMID et les tâches Proxmox avant toute nouvelle tentative.',
      'Creation unconfirmed. Check VMID and Proxmox tasks before retrying.',
    ),
    engine: l(
      'Docker ne répond pas. Vérifie le moteur et l’accès aux dépôts depuis le CT.',
      'Docker is unavailable. Check the engine and repository connectivity in the CT.',
    ),
    run: l(
      'Le lancement Docker a échoué. Vérifie le nom, les ports et les logs du CT. Un conteneur peut déjà exister.',
      'Docker startup failed. Check name, ports and CT logs. A container might already exist.',
    ),
    image: l(
      'Vérifie l’image et le nom du service. Commence le nom par une lettre minuscule.',
      'Check the image and service name. Start the name with a lowercase letter.',
    ),
    address: l(
      'Indique dhcp ou une IPv4 avec son préfixe et une passerelle facultative.',
      'Enter dhcp or IPv4 with its prefix and an optional gateway.',
    ),
    power: l(
      'Démarrage non confirmé. Vérifie la tâche dans Proxmox.',
      'Start unconfirmed. Check the Proxmox task.',
    ),
    invalid: l(
      'Vérifie le nom, les identifiants, les ressources et le réseau.',
      'Check the name, identifiers, resources and network.',
    ),
    unverified: l(
      'Résultat non confirmé. Actualise les instances avant de réessayer.',
      'Result not confirmed. Refresh guests before retrying.',
    ),
    timeout: l(
      'Délai dépassé. La tâche peut continuer sur le nœud. Vérifie son état.',
      'Timed out. The task may still be running on the node. Check its status.',
    ),
  }
  return messages[code] ?? sshMessage(code)
}
export default function Provision({
  board,
  host,
  guestId,
}: {
  board: Board
  host: Host
  guestId?: number
}) {
  const { go, open, notify } = useUI()
  const profile = host.profile
  const cts = board.report.guests.filter((g) => g.kind === 'CT')
  const [mode, pick] = useState(guestId ? 'existing' : 'service')
  const service = mode === 'service'
  const [appId, choose] = useState(guestId ? 'nginx' : '')
  const [ctId, target] = useState(guestId ?? cts.find((g) => g.metrics?.status === 'running')?.id)
  const [options, set] = useState<Options>()
  const [error, warn] = useState('')
  const [loading, wait] = useState(false)
  const [busy, work] = useState(false)
  const [plan, review] = useState<Plan>()
  const [result, report] = useState<Result>()
  const [bridge, link] = useState('')
  const [tag, vlan] = useState('')
  const [ip, address] = useState('dhcp')
  const [bind, expose] = useState('127.0.0.1')
  const [source, allow] = useState('')
  const [destination, aim] = useState('')
  const [revision, reload] = useState(0)
  const existing = mode === 'existing'
  const vm = mode === 'VM'
  const app = vm ? undefined : apps.find((a) => a.id === appId)
  const ct = cts.find((g) => g.id === ctId)
  const stores = options?.targets.filter((s) => s.kind === (vm ? 'images' : 'rootdir')) ?? []
  const media = options?.media.filter((m) => m.includes(vm ? ':iso/' : ':vztmpl/')) ?? []
  const zones = board.lanes.filter((z) => options?.bridges.includes(z.bridge))
  useEffect(() => {
    if (!profile?.access || existing || plan || service) return
    let active = true
    wait(true)
    warn('')
    set(undefined)
    call<Options>(profile.access, { action: 'options' })
      .then((data) => {
        if (!active) return
        set(data)
        link((b) => (data.bridges.includes(b) ? b : (data.bridges[0] ?? '')))
      })
      .catch((e) => {
        if (active) warn(e.message)
      })
      .finally(() => {
        if (active) wait(false)
      })
    return () => {
      active = false
    }
  }, [profile?.access, existing, revision, service])
  function prepare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (k: string) => String(data.get(k) ?? '').trim()
    const num = (k: string) => Number(field(k))
    warn('')
    review({
      action: existing ? 'install' : 'create',
      kind: vm ? 'VM' : 'CT',
      id: existing ? ctId! : num('id'),
      name: existing ? ct!.name : field('name'),
      bridge,
      tag: tag ? Number(tag) : null,
      ip: existing ? destination : ip,
      gw: field('gw'),
      storage: field('storage'),
      media: field('media'),
      cores: num('cores'),
      memory: num('memory'),
      disk: num('disk'),
      start: !!app || data.has('start'),
      app: app
        ? {
            name: field('service'),
            image: field('image'),
            bind,
            port: num('port'),
            internal: num('internal'),
            installDocker: data.has('docker'),
          }
        : undefined,
    })
  }
  async function run(p: Plan) {
    if (busy || !profile?.access) return
    work(true)
    warn('')
    try {
      const reply = await call<Result>(profile.access, { ...p, confirmed: true })
      report(reply)
      if (reply.created) await host.refresh(profile, notify, reply.id)
    } catch (e) {
      warn((e as Error).message || 'unverified')
    } finally {
      work(false)
    }
  }
  function close() {
    if (busy) return
    if (result) {
      report(undefined)
      reload((v) => v + 1)
    }
    review(undefined)
    warn('')
  }
  const title = existing
    ? l('Installer dans un CT', 'Install in a CT')
    : vm
      ? l('Créer une VM', 'Create VM')
      : l('Créer un CT', 'Create CT')
  if (!profile?.access || board.report.sample || board.origin !== 'ssh')
    return (
      <>
        <Heading title={pages.catalog} />
        <section className="panel adm-panel">
          <h2>
            {l(
              'Créer une instance ou installer une application',
              'Create a guest or install an application',
            )}
          </h2>
          <p>
            {l(
              'Connecte un nœud pour utiliser ses modèles LXC, ses ISO ou un CT existant.',
              'Connect a node to use its LXC templates, ISO images or an existing CT.',
            )}
          </p>
          <div>
            <button className="primary" onClick={() => go('ssh')}>
              {pages.ssh}
            </button>
          </div>
        </section>
        <Operations />
      </>
    )
  return (
    <>
      <Heading
        title={pages.catalog}
        subtitle={board.report.name + ' · ' + profile.user + '@' + profile.host}
      >
        <button className="secondary" onClick={() => go('instances')}>
          {pages.instances}
          <ArrowRight size={15} />
        </button>
      </Heading>
      <div className="panel adm-stack provision">
        <div className="adm-tabs">
          {(
            [
              ['service', Container, l('Déployer une application', 'Deploy an app')],
              ['CT', Box, l('Nouveau CT', 'New CT')],
              ['VM', Monitor, l('Nouvelle VM', 'New VM')],
              ['existing', Container, l('CT existant', 'Existing CT')],
            ] as const
          ).map(([key, Icon, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              onClick={() => {
                if (key === mode) return
                pick(key)
                warn('')
                wait(false)
                choose(key === 'existing' ? 'nginx' : '')
                expose('127.0.0.1')
                allow('')
                aim('')
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        {service ? (
          <ServiceDeploy board={board} host={host} apps={apps} reason={reason} />
        ) : (
          <form className="adm-stack" onSubmit={prepare}>
            {existing ? (
              <label>
                {l('CT de destination', 'Target CT')}
                <select
                  value={ctId ?? ''}
                  required
                  onChange={(e) => {
                    target(Number(e.target.value))
                    aim('')
                  }}
                >
                  <option value="">{l('Sélectionner', 'Select')}</option>
                  {cts.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.id} · {g.name} · {g.metrics?.status}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <div className="split">
                  <h2>{l('Modèles et stockage du nœud', 'Node media and storage')}</h2>
                  <button
                    className="link"
                    type="button"
                    disabled={loading}
                    onClick={() => reload((v) => v + 1)}
                  >
                    <RefreshCw size={14} />
                    {l('Actualiser', 'Refresh')}
                  </button>
                </div>
                {loading && <p role="status">{l('Chargement du nœud…', 'Loading node…')}</p>}
                {options && (
                  <div className="adm-grid" key={mode}>
                    <label>
                      {l('Nom de l’instance', 'Guest name')}
                      <input name="name" required maxLength={63} placeholder="web-01" />
                    </label>
                    <label>
                      VMID
                      <input
                        type="number"
                        name="id"
                        required
                        min={100}
                        max={999999999}
                        defaultValue={options.next ?? ''}
                      />
                    </label>
                    <label>
                      {vm ? 'ISO' : l('Modèle LXC', 'LXC template')}
                      <select name="media" required>
                        {media.map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {l('Stockage', 'Storage')}
                      <select required name="storage">
                        {stores.map((s) => (
                          <option value={s.name} key={s.name}>
                            {s.name} · {size(s.avail)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {l('Zone réseau', 'Network zone')}
                      <select
                        value={zones.findIndex(
                          (z) => z.bridge === bridge && String(z.tag ?? '') === tag,
                        )}
                        onChange={(e) => {
                          const zone = zones[Number(e.target.value)]
                          if (zone) {
                            link(zone.bridge)
                            vlan(String(zone.tag ?? ''))
                          }
                        }}
                      >
                        <option value="-1">{l('Personnalisée', 'Custom')}</option>
                        {zones.map((z, i) => (
                          <option key={i} value={i}>
                            {z.name} · {segmentTitle(z)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="adm-grid">
                      <label>
                        Bridge
                        <select value={bridge} onChange={(e) => link(e.target.value)} required>
                          {options.bridges.map((b) => (
                            <option key={b}>{b}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        VLAN
                        <input
                          type="number"
                          min="1"
                          max="4094"
                          placeholder="—"
                          value={tag}
                          onChange={(e) => vlan(e.target.value)}
                        />
                      </label>
                    </div>
                    {!vm && (
                      <>
                        <label>
                          IPv4 / CIDR · dhcp
                          <input value={ip} onChange={(e) => address(e.target.value)} required />
                        </label>
                        <label>
                          {l('Passerelle', 'Gateway')}
                          <input name="gw" placeholder="10.0.2.1" disabled={ip === 'dhcp'} />
                        </label>
                      </>
                    )}
                  </div>
                )}
                {options && (!media.length || !stores.length || !options.bridges.length) && (
                  <Notice error>
                    {l(
                      'Il faut un support disponible, un stockage compatible et un bridge sur ce nœud.',
                      'Provide installation media, compatible storage and a bridge on this node.',
                    )}{' '}
                    {vm ? 'ISO' : 'LXC · vztmpl'}
                  </Notice>
                )}
                {!!options?.failed.length && (
                  <small>
                    {l('Supports indisponibles', 'Media unavailable')} · {options.failed.join(', ')}
                  </small>
                )}
              </>
            )}
            {existing && (
              <>
                <h2>{l('Application Docker', 'Docker application')}</h2>
                <div className="app-options">
                  {apps.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      aria-pressed={appId === a.id}
                      onClick={() => choose(a.id)}
                    >
                      <Logo id={a.id} size={19} />
                      {a.name}
                    </button>
                  ))}
                </div>
                {app && (
                  <div className="adm-stack" key={app.id}>
                    <div className="adm-grid">
                      <label>
                        Image
                        <input
                          name="image"
                          required
                          defaultValue={app.image}
                          placeholder="nginx:stable-alpine"
                        />
                      </label>
                      <label>
                        {l('Nom du service', 'Service name')}
                        <input name="service" required defaultValue={app.id} maxLength={48} />
                      </label>
                      <label>
                        {l('Port du CT', 'CT port')}
                        <input
                          name="port"
                          type="number"
                          min={1}
                          max={65535}
                          required
                          defaultValue={app.port}
                        />
                      </label>
                      <label>
                        {l('Port du conteneur Docker', 'Docker container port')}
                        <input
                          name="internal"
                          type="number"
                          min={1}
                          max={65535}
                          required
                          defaultValue={app.port}
                        />
                      </label>
                    </div>
                    <label className="adm-check">
                      <input type="checkbox" name="docker" defaultChecked={!existing} />
                      {l(
                        'Installer docker.io si absent (Debian ou Ubuntu avec APT)',
                        'Install docker.io if missing (Debian or Ubuntu with APT)',
                      )}
                    </label>
                    <label>
                      {l('Publier le port TCP', 'Publish TCP port')}
                      <select value={bind} onChange={(e) => expose(e.target.value)}>
                        <option value="127.0.0.1">
                          {l('Dans le CT uniquement', 'Only inside the CT')} · 127.0.0.1
                        </option>
                        <option value="0.0.0.0">
                          {l('Sur toutes les interfaces IPv4 du CT', 'All CT IPv4 interfaces')} · 0.0.0.0
                        </option>
                      </select>
                    </label>
                    {bind === '0.0.0.0' && (
                      <>
                        <Notice>
                          {l(
                            'Le service sera joignable selon le filtrage actuel. Tu pourras créer une règle OPNsense après installation. Elle ne limite pas à elle seule les autres accès.',
                            'The service will be reachable under the current firewall policy. You can create an OPNsense rule after installation. That rule alone does not restrict other access.',
                          )}
                        </Notice>
                        <div className="adm-grid">
                          <label>
                            {l(
                              'Source à autoriser dans OPNsense (facultatif)',
                              'Source for OPNsense (optional)',
                            )}
                            <input
                              value={source}
                              placeholder="10.1.0.0/24"
                              onChange={(e) => allow(e.target.value)}
                            />
                          </label>
                          {(existing || ip === 'dhcp') && (
                            <label>
                              {l('IPv4 du CT pour la règle', 'CT IPv4 for the rule')}
                              <input
                                value={destination}
                                placeholder="10.0.2.10"
                                onChange={(e) => aim(e.target.value)}
                              />
                            </label>
                          )}
                        </div>
                      </>
                    )}
                    <small>
                      {l(
                        'Un conteneur Docker avec redémarrage automatique. Configure ensuite les comptes et la persistance des données propres à l’image.',
                        'One Docker container with automatic restart. Configure image-specific accounts and data persistence afterwards.',
                      )}
                    </small>
                  </div>
                )}
              </>
            )}
            {!existing && (
              <div className="adm-stack" key={mode + appId}>
                <h2>{l('Ressources', 'Resources')}</h2>
                <div className="triple">
                  <label>
                    vCPU
                    <input
                      name="cores"
                      type="number"
                      min={1}
                      max={256}
                      required
                      defaultValue={app?.cpu ?? 2}
                    />
                  </label>
                  <label>
                    {l('RAM (Mio)', 'RAM (MiB)')}
                    <input
                      name="memory"
                      type="number"
                      min={128}
                      max={1048576}
                      required
                      defaultValue={Math.max(app?.ram ?? (vm ? 2048 : 1024), 1024)}
                    />
                  </label>
                  <label>
                    {l('Disque (Gio)', 'Disk (GiB)')}
                    <input
                      name="disk"
                      type="number"
                      min={1}
                      max={16384}
                      required
                      defaultValue={Math.max(app?.disk ?? (vm ? 32 : 8), 8)}
                    />
                  </label>
                </div>
                {!app && (
                  <label className="adm-check">
                    <input type="checkbox" name="start" defaultChecked />
                    {l('Démarrer après création', 'Start after creation')}
                  </label>
                )}
              </div>
            )}
            {error && !plan && <Notice error>{reason(error)}</Notice>}
            {error === 'locked' && !plan && (
              <button type="button" className="link" onClick={() => go('ssh')}>
                {pages.ssh}
              </button>
            )}
            {existing && ct && ct.metrics?.status !== 'running' && (
              <button className="link" type="button" onClick={() => open({ type: 'guest', id: ct.id })}>
                {l('Gérer ce CT pour le démarrer', 'Open this CT to start it')}
              </button>
            )}
            <div>
              <button
                className="primary"
                disabled={
                  existing
                    ? !ct || ct.metrics?.status !== 'running'
                    : loading || !stores.length || !media.length || !bridge
                }
              >
                <Plus size={16} />
                {l('Vérifier le plan', 'Review plan')}
              </button>
            </div>
          </form>
        )}
      </div>
      {!service && <Operations />}
      {plan && (
        <Shell
          title={result ? l('Résultat', 'Result') : title}
          kicker={board.report.name + ' · ' + profile.host}
          onClose={close}
          footer={
            result ? (
              <>
                <button className="secondary" onClick={close}>
                  {l('Fermer', 'Close')}
                </button>
                {board.report.guests.some((g) => g.id === plan.id) && (
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() => {
                      close()
                      open({ type: 'guest', id: plan.id })
                    }}
                  >
                    {l('Gérer l’instance', 'Manage guest')}
                  </button>
                )}
              </>
            ) : (
              <>
                <button className="secondary" disabled={busy} onClick={close}>
                  {l('Annuler', 'Cancel')}
                </button>
                <button className="primary" disabled={busy || !!error} onClick={() => void run(plan)}>
                  {title}
                </button>
              </>
            )
          }
        >
          <b>
            {plan.kind} {plan.id} · {plan.name}
          </b>
          {!existing && (
            <>
              <p>
                {plan.media} · {plan.storage} · {plan.disk} GiB
              </p>
              <p>
                {plan.cores} vCPU · {plan.memory} MiB · {plan.bridge} {plan.tag && '· VLAN ' + plan.tag}{' '}
                {vm ? '' : '· ' + plan.ip + ' ' + plan.gw}
              </p>
              <small>
                {vm
                  ? l(
                      'Démarre l’installation depuis la console de la VM.',
                      'Install the OS using the VM console.',
                    )
                  : l(
                      'CT non privilégié. Utilise la console intégrée pour le premier accès.',
                      'Unprivileged CT. Use the built-in console for first access.',
                    )}{' '}
                {plan.start && l('Démarrage après création.', 'Start after creation.')}
              </small>
            </>
          )}
          {plan.app && (
            <>
              <p>
                {plan.app.image} · pivert-{plan.app.name} · {plan.app.bind}:{plan.app.port} →{' '}
                {plan.app.internal}/TCP
              </p>
              {plan.app.installDocker && (
                <small>
                  {l('Installation de docker.io si nécessaire.', 'Install docker.io if required.')}
                </small>
              )}
              {!existing && <small>LXC · nesting, keyctl</small>}
            </>
          )}
          {busy && <p role="status">{l('En cours sur Proxmox…', 'Running on Proxmox…')}</p>}
          {result && (
            <div className="adm-stack" role="status">
              <h2>
                <CheckCircle2 size={17} />
                {result.created
                  ? l('Instance créée', 'Guest created')
                  : l('Application installée', 'App installed')}
              </h2>
              {result.started && <span>{l('Instance démarrée', 'Guest started')}</span>}
              {result.app && (
                <span>
                  {result.app.name} · {l('En marche', 'Running')}
                </span>
              )}
              {result.partial && <Notice error>{reason(result.partial)}</Notice>}
              {host.error && <Notice error>{host.error}</Notice>}
              {result.app && plan.app?.bind === '0.0.0.0' && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    go('opnsense', plan.id, {
                      name: plan.name + ' ' + plan.app!.name,
                      source,
                      destination: plan.ip.includes('/') ? plan.ip.split('/')[0] : destination,
                      port: plan.app!.port,
                    })
                  }
                >
                  <BrickWall size={15} />
                  {l('Créer la règle OPNsense', 'Create OPNsense rule')}
                </button>
              )}
            </div>
          )}
          {error && <Notice error>{reason(error)}</Notice>}
          {error === 'locked' && <Unlock done={() => warn('')} />}
        </Shell>
      )}
    </>
  )
}
