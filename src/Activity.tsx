import { useState, useEffect, useRef } from 'react'
import { Activity, Check, ChevronDown, CircleAlert, LoaderCircle, ArrowRight } from 'lucide-react'
import {
  type Field,
  type Plan,
  type Review,
  operations,
  privateRequest,
  sshMessage,
  launched,
} from './ssh-client.ts'
import { MoveInfo, MoveResult, moveLabel } from './MoveInfo.tsx'
import { FirewallNotes, FirewallReports, firewallLabel } from './FirewallInfo.tsx'
import { ctError } from './containers-client.ts'
import { stepNames, problem } from './service.ts'
import { l, locale } from './locale.ts'
import { Shell, Notice } from './ui.tsx'
import './activity.css'

export type Entry = Partial<Plan> & {
  automatic?: boolean
  live?: string
  connectivity?: string
  scope?: string
  ruleId?: string
  reports?: import('./ssh-client.ts').FirewallReport[]
  id: string
  node: string
  action: string
  started: number
  finished?: number
  state: string
  steps: { name: string; state: string; at: number }[]
  error?: string
  detail?: string
  pending?: boolean
  failedAt?: string
  cleanup?: boolean
  stopFailed?: boolean
}
type Page = { items: Entry[]; before?: number }

export { label as operationLabel, warning as operationWarning, reason as operationReason }
function label(key: string) {
  const values: Record<string, string> = {
    settings: l('Modifier les ressources', 'Change resources'),
    proxmox_config: l('Modifier la configuration Proxmox', 'Change Proxmox configuration'),
    proxmox_api: l('Opérations de l’API Proxmox', 'Proxmox API operations'),
    opnsense_api: l('Opérations de l’API OPNsense', 'OPNsense API operations'),
    ssh_commands: l('Commandes SSH sur le nœud', 'SSH commands on the node'),
    host_bridge: l('Préparer un bridge privé sur l’hôte', 'Stage a private host bridge'),
    router_migration: l('Migrer OPNsense et ses CT', 'Migrate OPNsense and its CTs'),
    router_interfaces: l(
      'Configurer les IP et la passerelle dans OPNsense',
      'Configure IPs and the gateway in OPNsense',
    ),
    router_cards: l(
      'Raccorder les cartes de la VM et vérifier les accès',
      'Connect VM adapters and check access',
    ),
    router_cts: l(
      'Raccorder les CT et tester leur passerelle en marche',
      'Connect CTs and test the gateway on running CTs',
    ),
    update: l('Mettre à jour les paquets du CT', 'Update CT packages'),
    packages: l('Paquets APT', 'APT packages'),
    apt_index: l(
      'Actualiser les index et comparer les versions',
      'Refresh indexes and compare versions',
    ),
    apt_upgrade: l('Mettre à niveau les paquets approuvés', 'Upgrade approved packages'),
    move: l('Déplacer entre zones', 'Move between zones'),
    move_stage: l('Préparer les règles désactivées', 'Stage disabled rules'),
    move_nic: l('Changer la carte et son adressage', 'Change NIC and addressing'),
    move_check: l(
      'Relire le lien, les adresses et tester la passerelle si possible',
      'Check link, IPs and gateway where possible',
    ),
    move_filters: l('Basculer les règles et alias', 'Switch rules and aliases'),
    gw6: l('Passerelle IPv6', 'IPv6 gateway'),
    ip6: 'IPv6',
    zone: 'Zone',
    network: l('Configurer la carte', 'Configure adapter'),
    snapshot: l('Créer un snapshot', 'Create snapshot'),
    clone: l('Créer un clone complet', 'Create full clone'),
    start: l('Démarrer', 'Start'),
    shutdown: l('Éteindre', 'Shut down'),
    reboot: l('Redémarrer', 'Reboot'),
    enableAgent: l('Activer l’agent QEMU', 'Enable QEMU agent'),
    opnAgent: l('Installer et activer QEMU sur OPNsense', 'Install and enable QEMU on OPNsense'),
    authorize: l('Ajouter une clé SSH', 'Add SSH key'),
    opnKey: l('Ajouter une clé sur OPNsense', 'Add key on OPNsense'),
    pull: l('Télécharger une image', 'Pull an image'),
    save: l('Enregistrer le fichier Compose', 'Save Compose file'),
    'container-start': l('Démarrer le conteneur', 'Start container'),
    'container-stop': l('Arrêter le conteneur', 'Stop container'),
    'container-restart': l('Redémarrer le conteneur', 'Restart container'),
    'compose-up': 'Compose · Up',
    'compose-stop': 'Compose · Stop',
    'compose-restart': 'Compose · Restart',
    'compose-pull': 'Compose · Pull',
    create: l('Créer l’instance', 'Create guest'),
    install: l('Installer l’application', 'Install application'),
    deploy: l('Déployer l’application', 'Deploy app'),
    retry: l('Reprendre le déploiement', 'Retry deployment'),
    'rule-create': l('Créer une règle désactivée', 'Create disabled rule'),
    'rule-enable': l('Activer la règle', 'Enable rule'),
    'rule-disable': l('Désactiver la règle', 'Disable rule'),
    checks: l('Contrôler la configuration', 'Check configuration'),
    verify: l('Vérifier le résultat', 'Verify outcome'),
    rollback: l('Retour arrière', 'Rollback'),
    reload: l('Recharger le filtre', 'Reload filter'),
    running: l('En cours', 'Running'),
    done: l('Terminé', 'Completed'),
    unverified: l('Non confirmé', 'Unconfirmed'),
    failed: l('Échec', 'Failed'),
    partial: l('Partiel', 'Partial'),
    state: l('État', 'State'),
    memory: 'RAM',
    cores: l('Cœurs', 'Cores'),
    onboot: l('Démarrage automatique', 'Start at boot'),
    swap: 'Swap',
    agent: 'QEMU',
    ip: 'IP',
    gw: l('Passerelle', 'Gateway'),
    tag: 'VLAN',
    bridge: 'Bridge',
    firewall: l('Filtrage', 'Firewall'),
    account: l('Compte', 'Account'),
    key: l('Empreinte', 'Fingerprint'),
    file: l('Version du fichier', 'File version'),
    media: l('Support', 'Media'),
    storage: l('Stockage', 'Storage'),
    disk: l('Disque', 'Disk'),
    service: 'Service',
    image: 'Image',
    port: 'Port',
    docker: l('Installer Docker si nécessaire', 'Install Docker if required'),
    path: l('Fichier', 'File'),
    project: l('Projet', 'Project'),
    container: l('Conteneur', 'Container'),
    target: l('Instance', 'Guest'),
    services: l('Services en marche', 'Running services'),
    copy: l('Copie', 'Copy'),
    rule: l('Règle active', 'Rule enabled'),
  }
  return values[key] ?? key
}
function stage(action: string, key: string) {
  if (action === 'ssh_commands' && key === 'checks')
    return l('Vérifier le serveur et le profil SSH', 'Check the server and SSH profile')
  if (action === 'deploy' || action === 'retry') return stepNames()[key] ?? key
  return label(key === 'execute' ? action : key)
}
function describe(plan: Partial<Plan>) {
  return [plan.node, plan.kind && plan.kind + ' ' + plan.guest, plan.name, plan.nic]
    .filter(Boolean)
    .join(' · ')
}
function format(field: string, value: Field['after']) {
  if (value === null || value === '') return '—'
  if (typeof value === 'boolean') return value ? l('Oui', 'Yes') : l('Non', 'No')
  if (field === 'state' || field === 'services')
    return value === 'running'
      ? l('En marche', 'Running')
      : value === 'stopped'
        ? l('Arrêté', 'Stopped')
        : value
  return (
    String(value) +
    (['memory', 'swap'].includes(field) ? l(' Mio', ' MiB') : field === 'disk' ? ' GiB' : '')
  )
}
export function Changes({ items }: { items: Field[] }) {
  if (!items.length) return null
  return (
    <div className="op-changes">
      <div>
        <b>{l('Paramètre', 'Setting')}</b>
        <b>{l('Avant', 'Before')}</b>
        <span />
        <b>{l('Après', 'After')}</b>
      </div>
      {items.map(({ field, before, after, operation }) => (
        <div key={field} className={operation ? 'op-rule' : undefined}>
          <span>
            {operation && <b>{firewallLabel(operation)} · </b>}
            {label(field === 'clone' ? 'copy' : field)}
          </span>
          <span>{format(field, before)}</span>
          <ArrowRight size={14} />
          <strong>{format(field, after)}</strong>
        </div>
      ))}
    </div>
  )
}
export function PlanStages({ plan }: { plan: Plan }) {
  return (
    <ol className="plan-list">
      {plan.stages.map((key) => (
        <li key={key}>{stage(plan.action, key)}</li>
      ))}
    </ol>
  )
}
function warning(action: string, changes: Field[] = []) {
  if (action === 'ssh_commands')
    return l(
      '« Appliquer » exécute les commandes et les contrôles ci-dessus avec les droits de ce compte. Au premier échec, PiVErt s’arrête. Les changements effectués restent en place.',
      'Apply runs the commands and checks above with this account’s privileges. PiVErt stops at the first failure. Changes already made remain in place.',
    )
  if (action === 'opnsense_api')
    return l(
      'Ces appels modifient le routeur OPNsense sélectionné. Une application peut interrompre le réseau. PiVErt vérifie chaque étape et s’arrête au premier échec. Les changements effectués restent en place.',
      'These requests change the selected OPNsense router. Applying changes may interrupt connectivity. PiVErt checks each step and stops at the first failure. Changes already made remain in place.',
    )
  if (action === 'proxmox_api')
    return l(
      'PiVErt exécute ces appels dans l’ordre et vérifie chaque étape. En cas d’échec, il s’arrête. Les changements effectués restent en place.',
      'PiVErt runs these requests in order and checks each step. On failure it stops. Changes already made remain in place.',
    )
  if (action === 'proxmox_config')
    return l(
      'PiVErt vérifie chaque modification et tente de restaurer les précédentes en cas d’échec. Une coupure peut empêcher la restauration. Les contrôles portent sur la configuration Proxmox.',
      'PiVErt checks each change and tries to roll back earlier changes on failure. Disconnection can prevent recovery. Checks cover Proxmox configuration.',
    )
  if (action === 'host_bridge')
    return l(
      'Configuration en attente, sans port physique ni adresse. Vérifie et applique le changement dans Proxmox pour activer le bridge. PiVErt ne recharge pas le réseau de gestion.',
      'Staged configuration without physical ports or addresses. Review and apply in Proxmox to activate the bridge. PiVErt does not reload the management network.',
    )
  if (action === 'router_migration')
    return l(
      'Une coupure est possible. Les IP de gestion Proxmox, règles et NAT restent inchangés. Le plan conserve les IP statiques et le mode DHCP des CT. Il vérifie SSH, l’API et la passerelle des CT déplacés en marche. L’accès Internet et la console sur le port 8006 restent à tester. En cas d’échec, PiVErt tente de restaurer les changements en sens inverse. Une rupture d’accès, un arrêt de PiVErt ou une modification concurrente peut empêcher ce retour.',
      'An outage is possible. Proxmox management IPs, rules and NAT stay unchanged. CTs keep static IPs or DHCP. The plan checks SSH, the API and the gateway of moved running CTs. Internet access and the web console on port 8006 need separate tests. On failure PiVErt tries to restore changes in reverse order. Access loss, closing PiVErt or concurrent edits can prevent recovery.',
    )
  if (action === 'update')
    return l(
      'PiVErt actualise les index. Si la liste ou les versions changent, l’installation attendra un nouveau plan. Certains services peuvent redémarrer. Prévois une sauvegarde. Aucun redémarrage du CT ni retour arrière automatique.',
      'PiVErt refreshes indexes. If packages or versions change, installation requires a new plan. Services may restart. Make a backup first. No CT reboot or automatic rollback.',
    )
  if (action === 'move')
    return l(
      'En cas d’échec, PiVErt tente de restaurer la carte, les règles et les alias modifiés après relecture. Une écriture concurrente ou une perte de liaison peut empêcher cette restauration. Pas de transaction atomique.',
      'On failure, PiVErt attempts to restore the NIC, rules and aliases after reading them back. Concurrent edits or a lost connection can prevent recovery. No atomic transaction.',
    )
  if (action === 'firewall')
    return l(
      'Une règle peut ouvrir un accès ou interrompre la connexion, y compris celle de PiVErt. En cas d’échec, PiVErt tente d’annuler les étapes vérifiées dans l’ordre inverse. Une suppression restaurée peut changer d’identifiant. Aucun test de flux.',
      'Rules may expose services or disconnect PiVErt. If the operation fails, PiVErt attempts to reverse verified steps in reverse order. A restored object may have a new ID. Traffic is not tested.',
    )
  if (action === 'settings' && changes.length === 1) {
    const { field, before, after } = changes[0]
    if (field === 'onboot')
      return after
        ? l(
            'Le CT démarrera avec le nœud. Son état actuel reste inchangé.',
            'The CT will start with the node. Its current state stays unchanged.',
          )
        : l(
            'Le CT ne démarrera plus avec le nœud. Son état actuel reste inchangé.',
            'The CT will no longer start with the node. Its current state stays unchanged.',
          )
    if (field === 'cores') {
      if (before == null)
        return l('Le CT aura une limite de cœurs explicite.', 'The CT will have an explicit core limit.')
      return typeof after === 'number' && typeof before === 'number' && after < before
        ? l(
            'Le CT aura moins de cœurs disponibles. Certains services peuvent ralentir.',
            'Fewer cores will be available. Some services may slow down.',
          )
        : l(
            'Le CT pourra utiliser plus de cœurs et partagera le CPU du nœud avec les autres invités.',
            'The CT can use more cores and will share the node CPU with other guests.',
          )
    }
    if (field === 'memory' || field === 'swap')
      return typeof before === 'number' && typeof after === 'number' && after < before
        ? l(
            'Une baisse de la limite peut interrompre des services si la mémoire disponible devient insuffisante.',
            'Lowering the limit may interrupt services if memory runs low.',
          )
        : field === 'memory'
          ? l(
              'Le CT pourra utiliser davantage de RAM. Vérifie la mémoire disponible sur le nœud.',
              'The CT can use more RAM. Check available memory on the node.',
            )
          : l(
              'Le swap utilise le stockage du nœud et peut ralentir les services.',
              'Swap uses node storage and may slow services.',
            )
  }
  if (action === 'shutdown' && changes.length)
    return l(
      'PiVErt demande un arrêt propre. Les services resteront indisponibles jusqu’au prochain démarrage.',
      'PiVErt requests a graceful shutdown. Services will be unavailable until the next start.',
    )
  if (action === 'opnAgent')
    return l(
      'PiVErt installe os-qemu-guest-agent si nécessaire, active et démarre son service dans OPNsense. Le pare-feu reste en marche.',
      'PiVErt installs os-qemu-guest-agent if needed, enables and starts its service in OPNsense. The firewall stays up.',
    )
  if (action === 'enableAgent')
    return l(
      'PiVErt active l’option dans Proxmox. La VM reste en marche si elle était démarrée. Vérifie le service dans la VM.',
      'PiVErt enables the Proxmox option without restarting the VM. Check the service inside the VM.',
    )
  if (action === 'authorize' || action === 'opnKey')
    return l(
      'Vérifie le compte et l’empreinte. Cette clé donne un accès SSH au compte si le service SSH l’autorise.',
      'Check the account and fingerprint. The key grants access to the account if allowed by the SSH service.',
    )
  if (action === 'snapshot')
    return l(
      'Vérifie l’espace libre et la prise en charge des snapshots par le stockage.',
      'Check free space and storage snapshot support.',
    )
  if (action === 'network')
    return l(
      'La connexion de l’instance peut être interrompue. Vérifie le bridge, le VLAN et l’accès à la console.',
      'The guest may lose connectivity. Check bridge, VLAN and console access.',
    )
  if (action === 'save')
    return l(
      'Le fichier sera validé et sauvegardé avant remplacement. Les services resteront inchangés.',
      'The file will be checked and backed up before replacement. Services remain unchanged.',
    )
  if (action === 'clone')
    return l(
      'Le clone occupera du stockage. Vérifie ses adresses avant de le démarrer.',
      'Cloning consumes storage. Check addresses before starting it.',
    )
  if (action === 'create' || action === 'install')
    return l(
      'En cas d’erreur, PiVErt conserve l’instance créée. Un port publié peut être immédiatement accessible.',
      'A partially created guest is kept. Published ports may be immediately accessible.',
    )
  if (action === 'pull' || action === 'compose-pull')
    return l(
      'Les services en cours gardent leur image jusqu’à leur recréation.',
      'Running services keep their image until recreated.',
    )
  if (
    [
      'shutdown',
      'reboot',
      'container-stop',
      'container-restart',
      'compose-stop',
      'compose-restart',
      'compose-up',
    ].includes(action)
  )
    return l(
      'Cette opération peut interrompre les services concernés.',
      'This operation can interrupt the affected services.',
    )
  if (action === 'start' || action === 'container-start')
    return l(
      'Les services au démarrage pourront devenir accessibles.',
      'Services may become reachable at startup.',
    )
  return l(
    'Les changements ne sont pas annulés automatiquement.',
    'Changes are not automatically reverted.',
  )
}
function reason(e: Pick<Entry, 'error' | 'detail'> & { action?: string }) {
  if (e.action === 'host_bridge' && e.error === 'stale') {
    const changes: Record<string, string> = {
      host_interfaces: l(
        'La liste ou le type des interfaces du nœud a changé depuis l’aperçu.',
        'Host interfaces or their types changed since the preview.',
      ),
      host_ports: l(
        'Les ports d’un bridge ont changé depuis l’aperçu.',
        'Bridge ports changed since the preview.',
      ),
      host_addresses: l(
        'L’adressage ou la passerelle du nœud a changé depuis l’aperçu.',
        'Host addressing or gateway changed since the preview.',
      ),
    }
    return (
      (changes[e.detail ?? ''] ?? l('Le réseau du nœud a changé.', 'The host network changed.')) +
      l(
        ' Aucun bridge créé. Pili relira les interfaces à la prochaine demande.',
        ' No bridge was created. Pili will read the interfaces again on your next request.',
      )
    )
  }
  if (e.error?.startsWith('router_') || e.error?.startsWith('pve_') || e.error?.startsWith('packages'))
    return sshMessage(e.error)
  const messages: Record<string, string> = {
    denied: l(
      'Accès refusé. Vérifie les droits du compte.',
      'Permission denied. Check account permissions.',
    ),
    space: l('Espace libre insuffisant.', 'Not enough free space.'),
    ssh_target: l(
      'PiVErt n’a pas pu identifier le nœud par SSH.',
      'PiVErt could not identify the node over SSH.',
    ),
    ssh_command: l(
      'La commande SSH a échoué. Vérifie les changements éventuels.',
      'SSH command failed. Check for possible changes.',
    ),
    ssh_verify: l(
      'La commande a terminé. Le contrôle SSH a échoué.',
      'The command completed. The SSH check failed.',
    ),
    ssh_output_limit: l(
      'La collecte SSH a atteint 8 Mio. La fin de la sortie et le résultat restent inconnus.',
      'SSH capture reached 8 MiB. The end of the output and the outcome are unknown.',
    ),
    ssh_mismatch: l(
      'Le résultat du contrôle diffère de la valeur attendue.',
      'The check returned a different value than expected.',
    ),
    command: l(
      'Une commande requise est indisponible sur ce système.',
      'Required command unavailable on this system.',
    ),
    interrupted: l(
      'PiVErt a été interrompu. Consulte les tâches distantes avant de recommencer.',
      'PiVErt was interrupted. Check remote tasks before retrying.',
    ),
    edit: l(
      'Modification refusée par Proxmox. Vérifie les options et les droits.',
      'Proxmox rejected the change. Check options and permissions.',
    ),
    config: l('Configuration illisible sur ce nœud.', 'Unable to read the configuration.'),
    snapshot: l(
      'Vérifie les snapshots et les capacités du stockage.',
      'Check snapshots and storage support.',
    ),
    clone: l('Vérifie le VMID et les tâches de clonage.', 'Check VMID and cloning tasks.'),
    taken: l('VMID déjà utilisé.', 'VMID already taken.'),
    uncertain: l(
      'Réponse interrompue. Vérifie les règles dans OPNsense avant de recommencer.',
      'Response interrupted. Check OPNsense before retrying.',
    ),
  }
  const code = e.detail || e.error || 'unverified'
  if (
    firewallLabel(code) !== code &&
    (code.startsWith('firewall_') ||
      ['alias_in_use', 'ambiguous_address', 'interface', 'conflict', 'rejected', 'apply'].includes(code))
  )
    return firewallLabel(code)
  return moveLabel(code) ?? messages[code] ?? problem(code, (c) => ctError(Error(c)))
}
function RecordView({ entry: e }: { entry: Entry }) {
  const date = new Date(e.started)
  return (
    <details className={'op-entry op-' + e.state}>
      <summary>
        <span className="op-icon">
          {e.state === 'running' ? (
            <LoaderCircle className="spin" />
          ) : e.state === 'done' ? (
            <Check />
          ) : (
            <CircleAlert />
          )}
        </span>
        <span>
          <b>{label(e.action)}</b>
          <small>{describe(e)}</small>
        </span>
        <span>
          <strong>{label(e.state)}</strong>
          <small>{date.toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' })}</small>
        </span>
        <ChevronDown size={16} />
      </summary>
      {e.automatic && <small>{l('Approbation automatique', 'Automatic approval')}</small>}
      {e.ruleId && <small>UUID · {e.ruleId}</small>}
      <FirewallReports items={e.reports} />
      <MoveResult result={e} />
      {e.changes && <Changes items={e.changes} />}
      <ol>
        {e.steps.map((s, i) => (
          <li key={i}>
            <time>{new Date(s.at).toLocaleTimeString(locale())}</time> · {stage(e.action, s.name)} ·{' '}
            {label(s.state)}
          </li>
        ))}
      </ol>
      {e.finished && (
        <small>
          {l('Fin', 'Ended')} · {new Date(e.finished).toLocaleTimeString(locale())}
        </small>
      )}
      {e.error && (
        <Notice error>
          {reason(e)} ({e.error})
        </Notice>
      )}
      {e.pending && (
        <Notice>
          {l(
            'Configuration enregistrée. Vérifie les modifications en attente dans Proxmox.',
            'Saved. Check pending changes in Proxmox.',
          )}
        </Notice>
      )}
      {(e.cleanup === false || e.stopFailed) && (
        <Notice error>
          {e.action === 'move' || e.action === 'router_migration'
            ? l(
                'Restauration incomplète. Contrôle les éléments signalés et les adresses actives de la carte.',
                'Incomplete recovery. Check flagged items and live IPs.',
              )
            : l(
                'Retour arrière incomplet. Vérifie les règles et le service.',
                'Incomplete rollback. Check rules and service.',
              )}
        </Notice>
      )}
    </details>
  )
}
export function ActivityCenter({ recent }: { recent: (items: Entry[]) => void }) {
  const [open, show] = useState(false)
  const [review, setReview] = useState<Review>()
  const pending = useRef<Review | undefined>(undefined)
  const [page, set] = useState<Page>()
  const [error, warn] = useState('')
  const [before, more] = useState<number>()
  const history = useRef<number[]>([])
  const [tick, refresh] = useState(0)
  const active = page?.items.filter((e) => e.state === 'running') ?? []
  const tracking = useRef(new Set<string>())
  const working = useRef(0)
  const [now, clock] = useState(Date.now)
  useEffect(() => {
    function ask(raw: Event) {
      if (pending.current) return
      raw.preventDefault()
      const request = (raw as CustomEvent<Review>).detail
      pending.current = request
      clock(Date.now())
      setReview(request)
    }
    function change(e: Event) {
      if (e.type === 'started') working.current++
      else working.current = Math.max(0, working.current - 1)
      refresh((n) => n + 1)
    }
    operations.addEventListener('review', ask)
    operations.addEventListener('started', change)
    operations.addEventListener('finished', change)
    return () => {
      operations.removeEventListener('review', ask)
      operations.removeEventListener('started', change)
      operations.removeEventListener('finished', change)
      pending.current?.decide(false)
    }
  }, [])
  useEffect(() => {
    if (!review) return
    const id = setInterval(() => clock(Date.now()), 1000)
    return () => clearInterval(id)
  }, [review])
  useEffect(() => {
    if (!launched) return
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await privateRequest<Page>('ssh/activity', { before })
        if (cancelled) return
        warn('')
        set(result)
        if (!before) {
          recent(result.items)
          const running = new Set(result.items.filter((e) => e.state === 'running').map((e) => e.id))
          if ([...tracking.current].some((id) => !running.has(id)))
            operations.dispatchEvent(new Event('settled'))
          tracking.current = running
        }
      } catch {
        if (cancelled) return
        warn(l('Journal local indisponible.', 'Local history unavailable.'))
      }
      if (open || working.current || tracking.current.size) timer = setTimeout(read, 1000)
    }
    void read()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, before, tick, recent])
  function decide(ok: boolean) {
    const req = pending.current
    pending.current = undefined
    setReview(undefined)
    req?.decide(ok)
  }
  if (!launched) return null
  const p = review?.plan
  return (
    <>
      <button
        className="secondary op-button"
        onClick={() => {
          more(undefined)
          history.current = []
          show(true)
        }}
        title={l('Activité', 'Activity')}
        aria-label={l('Activité', 'Activity')}
      >
        <Activity size={17} />
        <span>{l('Activité', 'Activity')}</span>
        {active.length > 0 && <b>{active.length}</b>}
      </button>
      {p && (
        <Shell
          wide={!!p.move}
          title={label(p.action)}
          kicker={describe(p)}
          onClose={() => decide(false)}
          footer={
            <>
              <button className="secondary" onClick={() => decide(false)}>
                {l('Annuler', 'Cancel')}
              </button>
              <button className="primary" disabled={p.expires <= now} onClick={() => decide(true)}>
                {l('Appliquer', 'Apply')}
              </button>
            </>
          }
        >
          <Changes items={p.changes} />
          <MoveInfo plan={p} />
          <FirewallNotes plan={p} />
          <PlanStages plan={p} />
          <Notice>{warning(p.action, p.kind === 'CT' ? p.changes : undefined)}</Notice>
          {p.expires <= now && (
            <Notice error>
              {l('Plan expiré. Recommence la préparation.', 'Plan expired. Prepare another plan.')}
            </Notice>
          )}
        </Shell>
      )}
      {open && (
        <Shell
          wide
          title={l('Activité', 'Activity')}
          kicker={l('Journal local', 'Local history')}
          onClose={() => {
            show(false)
            more(undefined)
          }}
          footer={
            <>
              {before && (
                <button className="secondary" onClick={() => more(history.current.pop())}>
                  {l('Plus récentes', 'Newer')}
                </button>
              )}
              {page?.before && (
                <button
                  className="secondary"
                  onClick={() => {
                    if (before) history.current.push(before)
                    more(page.before)
                  }}
                >
                  {l('Plus anciennes', 'Older')}
                </button>
              )}
              <button className="secondary" onClick={() => refresh((n) => n + 1)}>
                {l('Actualiser', 'Refresh')}
              </button>
            </>
          }
        >
          {error && <Notice error>{error}</Notice>}
          {page && !page.items.length && (
            <p>
              {l('Aucune opération enregistrée sur ce poste.', 'No operations recorded on this device.')}
            </p>
          )}
          {active.length > 0 && (
            <>
              <h3>{l('En cours', 'In progress')}</h3>
              {active.map((e) => (
                <RecordView key={e.id} entry={e} />
              ))}
            </>
          )}
          {page?.items.some((e) => e.state !== 'running') && <h3>{l('Historique', 'History')}</h3>}
          {page?.items
            .filter((e) => e.state !== 'running')
            .map((e) => (
              <RecordView key={e.id} entry={e} />
            ))}
        </Shell>
      )}
    </>
  )
}
