import { lazy, useState, useRef, useEffect, type ReactNode, type FormEvent } from 'react'
import {
  Play,
  RotateCw,
  Power,
  RefreshCw,
  Save,
  SquareTerminal,
  Plus,
  BrickWall,
  CheckCircle2,
} from 'lucide-react'
import { type Board, type Guest, segmentKey, segmentTitle } from './exploration.ts'
import { type Host } from './useHost.tsx'
import { privateRequest, sshMessage } from './ssh-client.ts'
import { l, locale } from './locale.ts'
import { Notice, Status, useUI } from './ui.tsx'
import { GuestKey, Unlock } from './GuestKey.tsx'
import { VmKey, type AgentReading } from './VmKey.tsx'
import { PowerFeedback } from './CtPower.tsx'

const TerminalWindow = lazy(() => import('./Terminal.tsx'))
type Port = {
  nic: string
  bridge: string
  tag: string
  firewall: boolean
  ip?: string
  gw?: string
  trunks?: string
}
type Config = {
  digest: string
  state: string
  cores: number | null
  sockets: number
  memory: number | null
  onboot: boolean
  agent?: boolean
  swap?: number
  ports: Port[]
  disks: { slot: string; size?: string; storage?: string }[]
}
type Snap = { name: string; snaptime?: number }
type Change = (action: string, data: object, description: string) => void

function errorText(code: string) {
  const messages: Record<string, string> = {
    partial: l(
      'État actualisé. Proxmox n’a pas renvoyé la configuration active. Les interfaces et les disques affichés datent du dernier relevé.',
      'Status refreshed. Active configuration unavailable. Interfaces and disks still show the last reading.',
    ),
    account: l(
      'Vérifie le nom du compte Linux et son dossier personnel dans cette instance.',
      'Check the Linux account and its home directory in the guest.',
    ),
    keyFile: l(
      'Écriture non confirmée. Vérifie le compte, les droits et le fichier authorized_keys dans l’instance.',
      'Write unconfirmed. Check account, permissions and authorized_keys in the guest.',
    ),
    publicKey: l(
      'Clé publique OpenSSH invalide. Utilise Ed25519, ECDSA ou RSA ≥ 2048 bits.',
      'Invalid OpenSSH public key. Use Ed25519, ECDSA or RSA ≥ 2048 bits.',
    ),
    keyBusy: l('Un ajout de clé est déjà en cours.', 'A key is being added.'),
    qga: l(
      'Ajout non confirmé par QEMU. Teste la connexion SSH avec cette clé avant de réessayer. Vérifie aussi les droits sur guest-exec.',
      'QEMU did not confirm the change. Test SSH with this key before retrying. Check guest-exec permissions too.',
    ),
    opnMismatch: l(
      'Aucune adresse MAC commune entre la VM et le profil OPNsense. Vérifie le profil et l’accès à la vue des interfaces.',
      'No matching MAC address between this VM and OPNsense. Check the profile and interface overview access.',
    ),
    opnPlugin: l(
      'Extension os-qemu-guest-agent indisponible. Vérifie les dépôts et les droits sur les extensions OPNsense.',
      'os-qemu-guest-agent unavailable. Check the OPNsense repositories and plugin permissions.',
    ),
    opnBusy: l(
      'Une opération de maintenance OPNsense est en cours. Réessaie après sa fin.',
      'OPNsense maintenance in progress. Try again when it finishes.',
    ),
    opnInstall: l(
      'Installation non confirmée. Vérifie le journal des mises à jour OPNsense.',
      'Installation unconfirmed. Check the OPNsense firmware log.',
    ),
    opnEnable: l(
      'OPNsense n’a pas confirmé l’activation du service QEMU.',
      'OPNsense did not confirm the QEMU service setting.',
    ),
    opnAccount: l(
      'Compte OPNsense introuvable ou désactivé. Vérifie son nom et les droits de l’API.',
      'OPNsense account missing or disabled. Check its name and API permissions.',
    ),
    opnKeys: l(
      'Impossible de confirmer la liste des clés dans OPNsense. Vérifie le compte avant de réessayer.',
      'Could not verify the key list in OPNsense. Check the account before retrying.',
    ),
    denied: l(
      'Accès API refusé. Vérifie les droits OPNsense sur les interfaces, puis sur les extensions et le service QEMU ou les utilisateurs selon l’action.',
      'API access denied. Check OPNsense interface permissions and the requested plugin, service or user access.',
    ),
    remote: l(
      'API OPNsense inaccessible. Vérifie son adresse et la prise en charge de cette action.',
      'OPNsense API unavailable. Check its address and support for this action.',
    ),
    uncertain: l(
      'Réponse OPNsense interrompue. Vérifie le résultat dans OPNsense avant de réessayer.',
      'OPNsense response interrupted. Check the result in OPNsense before retrying.',
    ),
    tls: l(
      'Certificat OPNsense refusé. Vérifie le nom du serveur et son certificat dans le profil.',
      'OPNsense certificate rejected. Check the hostname and profile certificate.',
    ),
    stale: l(
      'La configuration a changé. Recharge-la avant de modifier cette instance.',
      'Configuration has changed. Reload before editing this guest.',
    ),
    management: l(
      'Le profil doit pouvoir exécuter pct ou qm sur ce nœud. Vérifie les droits de ta clé SSH.',
      'Your profile must have access to pct or qm on this node. Check SSH key permissions.',
    ),
    config: l(
      'Configuration indisponible. Vérifie les droits pvesh sur ce nœud.',
      'Configuration unavailable. Check pvesh access on this node.',
    ),
    edit: l(
      'Modification refusée. Vérifie les valeurs, le verrouillage de l’instance et les droits du compte.',
      'Change refused. Check settings, guest locks and account permissions.',
    ),
    power: l(
      'Commande interrompue ou refusée. Actualise l’état de l’instance.',
      'Operation interrupted or refused. Refresh guest status.',
    ),
    snapshot: l(
      'Vérifie le nom du snapshot et la compatibilité des disques et du stockage.',
      'Check snapshot name, disk and storage support.',
    ),
    snapName: l(
      'Utilise de 2 à 40 lettres, chiffres, tirets ou _ en commençant par une lettre.',
      'Use 2–40 letters, digits, hyphens or _, starting with a letter.',
    ),
    clone: l(
      'Clonage non confirmé. Vérifie l’ID libre, le stockage et les tâches Proxmox.',
      'Clone unconfirmed. Check the ID, storage and Proxmox tasks.',
    ),
    address: l(
      'Vérifie l’adresse IPv4 avec son préfixe et la passerelle.',
      'Check your IPv4 address, prefix and gateway.',
    ),
    unverified: l(
      'Commande envoyée. Résultat non confirmé, actualise avant de réessayer.',
      'Command sent. Result unconfirmed, refresh before retrying.',
    ),
    timeout: l(
      'Délai dépassé. Vérifie la tâche côté Proxmox avant de réessayer.',
      'Timed out. Check the Proxmox task before retrying.',
    ),
    invalid: l('Vérifie les champs et les limites indiquées.', 'Check your input and the limits shown.'),
  }
  return messages[code] ?? sshMessage(code)
}

function Resources({ cfg, change }: { cfg: Config; change: Change }) {
  const [unchanged, hint] = useState(false)
  const fields = [
    ['cores', l('Cœurs', 'Cores'), 1, 8192],
    ['memory', l('RAM (Mio)', 'RAM (MiB)'), 64, 16777216],
    ['swap', l('Swap (Mio)', 'Swap (MiB)'), 0, 16777216],
  ] as const
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const changes: Record<string, number | boolean> = {}
    for (const [key] of fields)
      if (form.get(key) && Number(form.get(key)) !== cfg[key]) changes[key] = Number(form.get(key))
    for (const key of ['onboot', 'agent'] as const)
      if (cfg[key] !== undefined && cfg[key] !== form.has(key)) changes[key] = form.has(key)
    hint(!Object.keys(changes).length)
    if (Object.keys(changes).length)
      change(
        'settings',
        { changes, digest: cfg.digest },
        Object.entries(changes)
          .map(([k, v]) => k + ' → ' + v)
          .join(' · '),
      )
  }
  return (
    <form className="adm-stack" onSubmit={save} onChange={() => hint(false)}>
      <div className="adm-grid">
        {fields.map(
          ([key, title, min, max]) =>
            cfg[key] !== undefined && (
              <label key={key}>
                {title}
                {key === 'cores' && cfg.sockets > 1 ? ' × ' + cfg.sockets + ' sockets' : ''}
                <input
                  name={key}
                  type="number"
                  min={min}
                  max={max}
                  defaultValue={cfg[key] ?? ''}
                  placeholder={l('Par défaut', 'Default')}
                />
              </label>
            ),
        )}
      </div>
      <label className="adm-check">
        <input type="checkbox" name="onboot" defaultChecked={cfg.onboot} />
        {l('Démarrer avec le nœud', 'Start on boot')}
      </label>
      {cfg.agent !== undefined && (
        <label className="adm-check">
          <input type="checkbox" name="agent" defaultChecked={cfg.agent} />
          QEMU Guest Agent
        </label>
      )}
      {!!cfg.disks.length && (
        <small>{cfg.disks.map((d) => [d.slot, d.size].join(' ')).join(' · ')}</small>
      )}
      <small>
        {l(
          'Certains changements prennent effet après un arrêt complet puis un démarrage.',
          'Some changes take effect after a full shutdown and start.',
        )}
      </small>
      {unchanged && <small>{l('Aucune modification.', 'No changes.')}</small>}
      <div>
        <button className="primary">
          <Save size={15} />
          {l('Appliquer les modifications', 'Apply changes')}
        </button>
      </div>
    </form>
  )
}

function NetworkEditor({
  cfg,
  guest,
  board,
  change,
  initial,
}: {
  cfg: Config
  guest: Guest
  board: Board
  change: Change
  initial?: string
}) {
  const { go } = useUI()
  const [selected, pick] = useState(
    cfg.ports.find((p) => p.nic === initial)?.nic ?? cfg.ports[0]?.nic ?? '',
  )
  const port = cfg.ports.find((p) => p.nic === selected)
  let free = 0
  while (cfg.ports.some((p) => p.nic === 'net' + free)) free++
  const nic = port?.nic ?? 'net' + free
  const [bridge, setBridge] = useState(port?.bridge ?? '')
  const [tag, setTag] = useState(port?.tag ?? '')
  const target = board.moves[guest.id + '/' + nic]
  const lane = board.lanes.find((z) => segmentKey(z) === target)
  const [editIp, toggle] = useState(false)
  const [ip, address] = useState(port?.ip ?? 'dhcp')
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const changeIp = guest.kind === 'CT' && (!port || editIp)
    const firewall = data.has('firewall')
    const gw = String(data.get('gw') ?? '')
    change(
      'network',
      {
        nic,
        create: !port,
        bridge,
        tag: tag ? Number(tag) : null,
        firewall,
        digest: cfg.digest,
        ...(changeIp ? { ip, gw } : {}),
      },
      [
        nic + ' → ' + bridge,
        tag ? 'VLAN ' + tag : l('Sans VLAN', 'Untagged'),
        'Firewall ' + (firewall ? 'ON' : 'OFF'),
        changeIp ? ip + ' ' + gw : '',
      ]
        .filter(Boolean)
        .join(' · ') +
        '\n' +
        l(
          'Le réseau de cette instance peut être interrompu.',
          'The network connection of this guest may be interrupted.',
        ),
    )
  }
  return (
    <form className="adm-stack" onSubmit={save}>
      {initial && !cfg.ports.some((p) => p.nic === initial) && (
        <Notice error>
          {l(
            'L’interface du relevé a disparu. Vérifie la sélection.',
            'The recorded adapter is gone. Check the selection.',
          )}
        </Notice>
      )}
      {port && lane && (lane.bridge !== port.bridge || String(lane.tag ?? '') !== port.tag) && (
        <div className="split">
          <small>
            {l('Cible du schéma', 'Map target')} · {lane.name} · {segmentTitle(lane)}
          </small>
          <button
            type="button"
            className="link"
            onClick={() => {
              setBridge(lane.bridge)
              setTag(String(lane.tag ?? ''))
            }}
          >
            {l('Utiliser la cible', 'Use target')}
          </button>
        </div>
      )}
      <div className="adm-grid">
        <label>
          Interface
          <select
            value={selected}
            onChange={(e) => {
              const p = cfg.ports.find((p) => p.nic === e.target.value)
              pick(e.target.value)
              setBridge(p?.bridge ?? '')
              setTag(p?.tag ?? '')
              toggle(false)
              address(p?.ip ?? 'dhcp')
            }}
          >
            {cfg.ports.map((p) => (
              <option key={p.nic} value={p.nic}>
                {p.nic} · {p.bridge} {p.ip}
              </option>
            ))}
            <option value="">
              {l('Ajouter une interface', 'Add interface')} · net{free}
            </option>
          </select>
        </label>
        <label>
          {l('Zone de la carte', 'Map zone')}
          <select
            value={board.lanes.findIndex((z) => z.bridge === bridge && String(z.tag ?? '') === tag)}
            onChange={(e) => {
              const z = board.lanes[Number(e.target.value)]
              if (z) {
                setBridge(z.bridge)
                setTag(String(z.tag ?? ''))
              }
            }}
          >
            <option value="-1">{l('Personnalisée', 'Custom')}</option>
            {board.lanes.map((z, i) => (
              <option key={segmentKey(z)} value={i}>
                {z.name} · {segmentTitle(z)} {target === segmentKey(z) ? l('· cible', '· target') : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bridge
          <input
            value={bridge}
            onChange={(e) => setBridge(e.target.value)}
            placeholder="vmbr0"
            required
            maxLength={15}
          />
        </label>
        <label>
          VLAN
          <input
            type="number"
            min="1"
            max="4094"
            placeholder={l('Sans tag', 'Untagged')}
            value={tag}
            onChange={(e) => setTag(e.target.value)}
          />
        </label>
      </div>
      <div key={nic} className="adm-stack">
        <label className="adm-check">
          <input name="firewall" type="checkbox" defaultChecked={port?.firewall ?? true} />
          {l('Filtrage Proxmox sur cette interface', 'Proxmox firewall on this interface')}
        </label>
        {port?.trunks && <small>Trunks · {port.trunks}</small>}
        {guest.kind === 'CT' && (
          <>
            {port && (
              <label className="adm-check">
                <input type="checkbox" checked={editIp} onChange={(e) => toggle(e.target.checked)} />
                {l('Modifier l’IPv4 et la passerelle', 'Change IPv4 and gateway')}
              </label>
            )}
            {(!port || editIp) && (
              <div className="adm-grid">
                <label>
                  IPv4 / CIDR · dhcp · manual
                  <input
                    required
                    value={ip}
                    onChange={(e) => address(e.target.value)}
                    placeholder="10.0.2.20/24"
                  />
                </label>
                <label>
                  {l('Passerelle', 'Gateway')}
                  <input
                    name="gw"
                    disabled={ip === 'dhcp' || ip === 'manual'}
                    defaultValue={port?.gw ?? ''}
                    placeholder="10.0.2.1"
                  />
                </label>
              </div>
            )}
          </>
        )}
      </div>
      <div className="actions">
        <button className="primary">
          <Save size={15} />
          {port ? l('Appliquer le réseau', 'Apply network') : l('Ajouter la carte', 'Add adapter')}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            go('opnsense', guest.id, {
              name: guest.name,
              destination: port?.ip?.includes('/') ? port.ip.split('/')[0] : undefined,
            })
          }
        >
          <BrickWall size={15} />
          {l('Règle OPNsense', 'OPNsense rule')}
        </button>
      </div>
    </form>
  )
}

function Copies({ snapshots, change }: { snapshots: Snap[]; change: Change }) {
  return (
    <div className="adm-stack">
      <form
        className="adm-stack"
        onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name'))
          change('snapshot', { name }, 'Snapshot · ' + name)
        }}
      >
        <label>
          {l('Nom du snapshot', 'Snapshot name')}
          <input name="name" required maxLength={40} placeholder="avant-update" />
        </label>
        <div>
          <button className="primary">
            <Plus size={15} />
            {l('Créer un snapshot', 'Take snapshot')}
          </button>
        </div>
      </form>
      {snapshots.map((s) => (
        <div className="split" key={s.name}>
          <b>{s.name}</b>
          <small>{s.snaptime && new Date(s.snaptime * 1000).toLocaleString(locale())}</small>
        </div>
      ))}
      <details>
        <summary>{l('Cloner cette instance', 'Clone this guest')}</summary>
        <form
          className="adm-stack"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const newId = Number(data.get('id'))
            const name = String(data.get('name'))
            change(
              'clone',
              { newId, name },
              l('Clone complet', 'Full clone') + ' → ' + newId + ' · ' + name,
            )
          }}
        >
          <div className="adm-grid">
            <label>
              VMID
              <input type="number" min={100} max={999999999} required name="id" />
            </label>
            <label>
              {l('Nom du clone', 'Clone name')}
              <input required maxLength={63} name="name" />
            </label>
          </div>
          <small>
            {l(
              'Le clone complet occupe du stockage. Vérifie ses adresses avant de le démarrer.',
              'A full clone consumes storage. Check its addresses before starting it.',
            )}
          </small>
          <div>
            <button className="secondary">{l('Créer le clone', 'Create clone')}</button>
          </div>
        </form>
      </details>
    </div>
  )
}

export default function GuestActions({
  guest,
  board,
  host,
  children,
  keys,
  nic,
  busy,
  work,
}: {
  guest: Guest
  board: Board
  host: Host
  children: ReactNode
  keys?: boolean
  nic?: string
  busy: boolean
  work: (b: boolean) => void
}) {
  const { go, notify } = useUI()
  const [tab, select] = useState(keys ? 'keys' : 'summary')
  const [cfg, configure] = useState<Config>()
  const [agent, readAgent] = useState<AgentReading>()
  const [operation, setOperation] = useState('')
  const [refreshed, markRefreshed] = useState('')
  const [snaps, list] = useState<Snap[]>()
  const [error, warn] = useState('')
  const [result, report] = useState('')
  const [terminal, show] = useState(false)
  const feedback = useRef<HTMLDivElement>(null)
  const profile = host.profile!
  const target = guest.kind + ' ' + guest.id + ' · ' + guest.name + ' · ' + profile.host
  const running = guest.metrics?.status === 'running'
  const vm = guest.kind === 'VM'
  const job = host.power.latest(guest)
  const powering = host.power.active(guest)
  const [dismissed, dismiss] = useState<string>()
  const jobError = job && job.key !== dismissed ? job.error : undefined
  const vmKeys = vm && tab === 'keys'
  const binding = { id: guest.id, kind: guest.kind, access: profile.access! }
  function clearFeedback() {
    warn('')
    report('')
  }
  function testing(active: boolean) {
    if (active) clearFeedback()
    setOperation(active ? 'access' : '')
    work(active)
  }
  const tabs = [
    ['summary', l('Résumé', 'Summary')],
    ['resources', l('Ressources', 'Resources')],
    ['network', l('Réseau', 'Network')],
    ['keys', l('Clé SSH', 'SSH key')],
    ['copies', l('Snapshots et clone', 'Snapshots and clone')],
  ]
  async function call(action: string, data: object = {}, description?: string) {
    if (busy || host.busy || powering) return
    if (
      description &&
      !confirm(
        target +
          '\n\n' +
          description +
          '\n\n' +
          l('Confirmer cette opération ?', 'Confirm this operation?'),
      )
    )
      return
    if (!vm && description && (action === 'start' || action === 'shutdown' || action === 'reboot')) {
      clearFeedback()
      void host.power.start(guest, action)
      return
    }
    dismiss(job?.key)
    work(true)
    setOperation(action)
    warn('')
    report('')
    if (action === 'agentStatus') readAgent(undefined)
    const track = (outcome: 'succeeded' | 'failed' | 'unverified') => {
      if (
        action === 'settings' ||
        action === 'network' ||
        action === 'snapshot' ||
        action === 'clone' ||
        action === 'start' ||
        action === 'shutdown' ||
        action === 'reboot'
      )
        host.activity.record(guest, action, outcome)
    }
    let scroll = !['refresh', 'agentStatus', 'enableAgent', 'opnAgent'].includes(action)
    let completed = false
    try {
      const reply = await privateRequest<
        Config &
          Partial<AgentReading> & {
            snapshots?: Snap[]
            metrics?: Guest['metrics']
            partial?: boolean
            outcome?: string
            account?: string
            fingerprint?: string
            id?: number
          }
      >('ssh/guest', {
        ...data,
        action,
        ...binding,
        confirmed: !!description,
      })
      completed = true
      track('succeeded')
      if (reply.snapshots) list(reply.snapshots)
      if (reply.digest && action !== 'refresh') configure(reply)
      if (['refresh', 'agentStatus', 'config', 'snapshots'].includes(action)) {
        markRefreshed(new Date().toLocaleTimeString())
        if (reply.partial) warn('partial')
      }
      if (reply.qga && reply.vault)
        readAgent({ qga: reply.qga, vault: reply.vault, service: reply.service })
      if (reply.state) {
        const metrics = {
          ...reply.metrics,
          status: reply.state,
          ...(reply.memory ? { maxmem: reply.memory * 1048576 } : {}),
          ...(reply.cores ? { maxcpu: reply.cores * reply.sockets } : {}),
        }
        if (reply.digest && (description || action === 'refresh')) {
          host.updateGuest(guest.id, {
            metrics,
            ...(action === 'refresh'
              ? {
                  disks: reply.disks.flatMap(({ slot, storage }) =>
                    storage ? [{ slot, storage }] : [],
                  ),
                }
              : {}),
            ports: reply.ports.map((p) => ({
              nic: p.nic,
              bridge: p.bridge || null,
              tag: p.tag ? Number(p.tag) : null,
              firewall: p.firewall,
              trunk: !!p.trunks,
            })),
          })
        } else if (reply.metrics || reply.state !== guest.metrics?.status)
          host.updateGuest(guest.id, { metrics })
      }
      if (action === 'clone') await host.refresh(profile, notify, reply.id)
      if (vmKeys && ['shutdown', 'start', 'reboot'].includes(action)) {
        readAgent(undefined)
        readAgent(await privateRequest<AgentReading>('ssh/guest', { ...binding, action: 'agentStatus' }))
      }
      if (description && !reply.qga)
        report(
          reply.outcome
            ? (reply.outcome === 'added'
                ? l('Clé ajoutée', 'Key added')
                : l('Clé déjà présente', 'Key already authorized')) +
                ' · ' +
                reply.account +
                ' · ' +
                reply.fingerprint
            : action === 'clone'
              ? l('Clone créé', 'Clone created') + ' · ' + reply.id
              : l('Opération terminée', 'Operation complete'),
        )
    } catch (e) {
      const code = (e as Error).message || 'invalid'
      if (!completed) track(['unverified', 'timeout'].includes(code) ? 'unverified' : 'failed')
      scroll = true
      if (vmKeys && ['stale', 'locked', 'changed', 'unverified', 'missing'].includes(code))
        readAgent(undefined)
      warn(code)
    } finally {
      work(false)
      setOperation('')
      if (scroll) requestAnimationFrame(() => feedback.current?.scrollIntoView({ block: 'nearest' }))
    }
  }
  function view(next: string) {
    if (next !== tab) markRefreshed('')
    select(next)
    warn('')
    report('')
    if (['resources', 'network'].includes(next)) {
      if (next !== tab) configure(undefined)
      void call('config')
    } else if (next === 'keys' && vm) {
      void call('agentStatus')
    } else if (next === 'copies') {
      if (next !== tab) list(undefined)
      void call('snapshots')
    }
  }
  function refresh() {
    if (vmKeys || ['resources', 'network', 'copies'].includes(tab)) view(tab)
    else void call('refresh')
  }
  const refreshing = ['refresh', 'agentStatus', 'config', 'snapshots'].includes(operation)
  const change: Change = (action, data, description) => void call(action, data, description)
  useEffect(() => {
    if (nic) view('network')
    else if (keys && vm) view('keys')
  }, [nic, keys, guest.id])
  return (
    <div className="guest-actions adm-stack">
      {job && job.key !== dismissed && <PowerFeedback job={job} />}
      <fieldset className="adm-form" disabled={busy || host.busy || powering}>
        <div className="split">
          <div className="actions">
            {running || guest.metrics?.status === 'stopped' ? (
              <Status on={running} />
            ) : (
              <small>{guest.metrics?.status || '—'}</small>
            )}
            {refreshed && !refreshing && <small>{refreshed}</small>}
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={refresh}>
              <RefreshCw size={15} />
              {refreshing ? l('Actualisation…', 'Refreshing…') : l('Actualiser', 'Refresh')}
            </button>
            {running ? (
              <>
                <button
                  className="secondary"
                  onClick={() =>
                    change(
                      'reboot',
                      {},
                      l(
                        'Redémarrer cette instance et interrompre ses services',
                        'Reboot this guest and interrupt its services',
                      ),
                    )
                  }
                >
                  <RotateCw size={15} />
                  {l('Redémarrer', 'Reboot')}
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    change(
                      'shutdown',
                      {},
                      l(
                        'Éteindre cette instance et interrompre ses services',
                        'Shut down this guest and interrupt its services',
                      ),
                    )
                  }
                >
                  <Power size={15} />
                  {l('Éteindre', 'Shut down')}
                </button>
                {guest.kind === 'CT' && (
                  <button className="secondary" onClick={() => show(true)}>
                    <SquareTerminal size={15} />
                    {l('Console intégrée', 'Built-in console')}
                  </button>
                )}
              </>
            ) : (
              <button
                className="primary"
                onClick={() => change('start', {}, l('Démarrer cette instance', 'Start this guest'))}
              >
                <Play size={15} />
                {l('Démarrer', 'Start')}
              </button>
            )}
          </div>
        </div>
        <div className="adm-tabs">
          {tabs.map(([key, title]) => (
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => view(key)}>
              {title}
            </button>
          ))}
        </div>
        {tab === 'summary' && (
          <>
            {children}
            <div className="actions">
              {guest.kind === 'CT' && (
                <button className="secondary" onClick={() => go('catalog', guest.id)}>
                  <Plus size={14} />
                  {l('Installer une application', 'Install an app')}
                </button>
              )}
              <button
                className="secondary"
                onClick={() => go('opnsense', guest.id, { name: guest.name })}
              >
                <BrickWall size={15} />
                {l('Règle OPNsense', 'OPNsense rule')}
              </button>
            </div>
          </>
        )}
        {tab === 'keys' &&
          (vm ? (
            <VmKey
              binding={binding}
              testing={testing}
              appliance={
                board.gateway === guest.id ||
                profile.opnsenseVmid === guest.id ||
                /opn[-_ ]?sense/i.test(guest.name)
              }
              running={running}
              reading={agent}
              operation={operation}
              change={change}
              refresh={() => void call('agentStatus')}
              clearFeedback={() => {
                clearFeedback()
                if (agent?.service) readAgent({ ...agent, service: undefined })
              }}
            />
          ) : running ? (
            <GuestKey
              method="ct"
              binding={binding}
              testing={testing}
              clearFeedback={clearFeedback}
              submit={(account, publicKey, label) =>
                change(
                  'authorize',
                  { account, publicKey },
                  l('Autoriser cette clé SSH pour ', 'Authorize this SSH key for ') +
                    account +
                    '\n' +
                    label,
                )
              }
            />
          ) : (
            <Notice>
              {l('Démarre cette instance pour y ajouter une clé.', 'Start this guest to add a key.')}
            </Notice>
          ))}
        {tab === 'resources' && cfg && <Resources key={cfg.digest} cfg={cfg} change={change} />}
        {tab === 'network' && cfg && (
          <NetworkEditor
            key={cfg.digest}
            cfg={cfg}
            guest={guest}
            board={board}
            change={change}
            initial={nic}
          />
        )}
        {tab === 'copies' && snaps && <Copies snapshots={snaps} change={change} />}
      </fieldset>
      <div ref={feedback} className="adm-feedback">
        {busy && !refreshing && !['access', 'enableAgent', 'opnAgent'].includes(operation) && (
          <p role="status">{l('Opération en cours…', 'Working…')}</p>
        )}
        {result && (
          <div className="actions" role="status">
            <CheckCircle2 size={16} />
            {result}
          </div>
        )}
        {error && <Notice error>{errorText(error)}</Notice>}
        {(error === 'locked' || jobError === 'locked') && <Unlock done={() => view(tab)} />}
        {(error || jobError) &&
          !busy &&
          (['resources', 'network', 'copies'].includes(tab) ||
            ['unverified', 'power', 'timeout', 'state', 'partial', 'stale'].includes(
              jobError || error,
            )) && (
            <button type="button" className="secondary" onClick={refresh}>
              <RefreshCw size={15} />
              {l('Actualiser maintenant', 'Refresh now')}
            </button>
          )}
      </div>
      {terminal && <TerminalWindow profile={profile} guest={guest} close={() => show(false)} />}
    </div>
  )
}
