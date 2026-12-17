import { l } from './locale.ts'
import { normalizeReport, type Guest, type Report } from './exploration.ts'

type Usage = { cpu: number | null; mem: number | null; maxmem: number | null }
type LivePort = { partial?: boolean; addresses: string[] | null; configured?: string; gateway?: string }
export type Live = {
  scope?: string
  stale?: number[]
  bridges: string[] | null
  ports: Record<number, Record<string, LivePort>>
}
export type Inventory = Omit<Report, 'guests'> &
  Usage & {
    requestedVmid?: number | null
    live?: Live
    guests: (Guest & Usage & { firewall: boolean; active: boolean; status: string })[]
  }
export type ReadProfile = Profile & { detailed: boolean; access?: string; live?: Live; remember?: false }
export type ReceiveInventory = (data?: Inventory, profile?: ReadProfile) => void
export function sshReport(data: Inventory): Report {
  const { metrics, storage, firewall, collectedAt } = data
  return { ...normalizeReport(data.name, data.guests), metrics, storage, firewall, collectedAt }
}

export type Identity = { name: string; type: string; fingerprint: string; publicKey: string }
export type Method = 'agent' | 'vault' | 'once'
export type Profile = {
  detailed?: boolean
  host: string
  user: string
  port: number
  opnsenseVmid: number | null
  hostKey: string
  method: 'agent' | 'vault'
  identity: string
}
export type VaultInfo = {
  exists: boolean
  expires: number | 'session' | null
  canPersist?: boolean
  pin?: boolean
  protectionFailed?: boolean
}
export type VaultStatus = VaultInfo & {
  keys: Identity[]
  profiles: Profile[]
}
export type Reply = VaultStatus & {
  preferred?: number
  agents?: Identity[]
  added?: Identity
  data?: Inventory
  access?: string
}

// Remove the private launcher fragment before the router and any share/export UI
// read location. No key, passphrase or launch capability in browser storage.
const launcher = () =>
  location.hostname === '127.0.0.1' && /^#(home|explore|ssh)\?ssh=([\w-]{43})$/.exec(location.hash)
const launch = launcher()
if (launch) history.replaceState(null, '', '#' + launch[1])
// Pasting the private link in an already open tab can be a same-document navigation.
window.addEventListener('hashchange', () => {
  if (launcher()) location.reload()
})
// This opaque tab id is paired with an HttpOnly cookie on the local server.
// A fresh navigation never inherits a previous tab's SSH access.
const tab = (() => {
  const id = launch ? crypto.randomUUID() : ''
  try {
    const key = 'pivert.session.tab'
    if (launch) sessionStorage.setItem(key, id)
    else if (
      (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type === 'reload'
    )
      return sessionStorage.getItem(key) ?? ''
    else sessionStorage.removeItem(key)
  } catch {
    /* Reload requires tab storage. Initial access remains available. */
  }
  return id
})()
export const launched = !!tab
export function launchHeaders(): Record<string, string> {
  if (!tab) return {}
  return {
    'X-Pivert-Tab': tab,
    ...(launch ? { 'X-Pivert-SSH': launch[2] } : { 'X-Pivert-Resume': '1' }),
  }
}

export async function sshRequest(action: string, body: object): Promise<Reply> {
  return privateRequest('ssh/' + action, body)
}
export async function privateResponse(path: string, body: object, signal?: AbortSignal) {
  if (!launched) throw new Error('launch')
  const response = await fetch('/api/' + path, {
    signal,
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'X-PVE-Request': 'local',
      ...launchHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (response.status === 403) throw new Error('launch')
  if (!response.ok) throw new Error((await response.json()).error)
  return response
}
export type Field = {
  operation?: string
  field: string
  before: string | number | boolean | null
  after: string | number | boolean | null
}
export type FirewallReport = {
  exit?: number
  checkExit?: number
  warnings?: number
  reason?: string
  index: number
  layer: string
  op: string
  ref: string
  result?: string
  state: string
}
type ApiParams = { name: string; value: string }[]
export type ApiStep = {
  router?: string
  body?: Record<string, unknown>
  path: string
  method: 'POST' | 'PUT' | 'DELETE'
  effect: string
  datacenter: boolean
  parameters: ApiParams
  present?: boolean
  previous?: number
  before?: string | boolean | number
  verify: null | {
    path: string
    parameters: ApiParams
    where: ApiParams
    field: string
    test: 'absent' | 'present' | 'equals' | 'changed'
    expected: string | null
  }
}
export type Plan = {
  ssh?: {
    target: string
    shareOutput: boolean
    steps: { effect: string; command: string; verify: string; expected: string | null }[]
  }
  api?: ApiStep[]
  packages?: Field[]
  move?: import('./MoveInfo.tsx').MoveDetails
  firewall?: { warnings: string[]; risks: string[]; gaps: string[] }
  token: string
  expires: number
  node: string
  guest: number
  kind: 'CT' | 'VM'
  name: string
  action: string
  stages: string[]
  changes: Field[]
  nic?: string
}
export type Review = { plan: Plan; decide: (ok: boolean) => void }
export const operations = new EventTarget()
export function watchVault(update: (vault: VaultStatus) => void) {
  function changed(event: Event) {
    const { path, result } = (event as CustomEvent).detail
    if (['ssh/unlock', 'ssh/create', 'ssh/lock', 'ssh/pin'].includes(path)) update(result)
  }
  operations.addEventListener('access', changed)
  return () => operations.removeEventListener('access', changed)
}
export function moved(access: string, id: number, router: string) {
  operations.dispatchEvent(new CustomEvent('moved', { detail: { access, id, router } }))
}
export async function approve(
  family: 'guest' | 'ct' | 'provision' | 'firewall' | 'move',
  input: object,
) {
  const plan = await privateRequest<Plan>('ssh/plan', { family, input })
  const approved = await new Promise<boolean>((resolve) => {
    const event = new CustomEvent<Review>('review', {
      detail: { plan, decide: resolve },
      cancelable: true,
    })
    if (operations.dispatchEvent(event)) resolve(false)
  })
  if (!approved) {
    await privateRequest('ssh/cancel', { token: plan.token }).catch(() => {})
    throw Error('cancelled')
  }
  return plan.token
}
export async function privateRequest<T>(path: string, body: object): Promise<T> {
  const input = body as { action?: string; confirmed?: boolean; access?: string }
  const family = path.slice(4)
  if (
    path.startsWith('ssh/') &&
    input.confirmed &&
    (family === 'ct' || family === 'guest' || family === 'provision')
  ) {
    const token = await approve(family, body)
    return privateRequest<T>('ssh/apply', { token })
  }
  const write =
    path === 'ssh/apply' ||
    path === 'opnsense/create' ||
    path === 'opnsense/applyChange' ||
    (path === 'ssh/service' && (input.action === 'apply' || input.action === 'retry'))
  if (write) operations.dispatchEvent(new Event('started'))
  try {
    const result = await (await privateResponse(path, body)).json()
    if (
      /^(ssh\/(activate|lock|unlock|pin|create|forget|remove|disconnect)|opnsense\/(connect|disconnect|save|forget|resume))$/.test(
        path,
      )
    ) {
      operations.dispatchEvent(new CustomEvent('access', { detail: { path, result } }))
    }
    return result
  } catch (e) {
    if (path === 'ssh/unlock' && (e as Error).message === 'pin_blocked')
      operations.dispatchEvent(new Event('pin-removed'))
    throw e
  } finally {
    if (write) operations.dispatchEvent(new Event('finished'))
  }
}
export function sshMessage(code: string) {
  const messages: Record<string, string> = {
    cancelled: '',
    tls: l(
      'La vérification du certificat TLS d’OPNsense a échoué.',
      'OPNsense TLS certificate verification failed.',
    ),
    remote: l(
      'L’API OPNsense ne répond pas ou a renvoyé un contenu illisible.',
      'The OPNsense API is unreachable or returned unreadable data.',
    ),
    pve_path: l(
      'La ressource est hors du périmètre actif.',
      'This resource is outside the active scope.',
    ),
    pve_api_method: l(
      'Cette méthode ne figure pas dans l’API du serveur.',
      'The server does not publish this method.',
    ),
    pve_api_required: l(
      'Il manque un paramètre requis par le serveur.',
      'A required server parameter is missing.',
    ),
    pve_api_private: l(
      'Les secrets, scripts et consoles sont exclus de ce canal.',
      'Secrets, scripts and consoles are excluded from this channel.',
    ),
    pve_api_read: l(
      'Impossible de relire la ressource Proxmox.',
      'The Proxmox resource could not be read.',
    ),
    pve_api_write: l(
      'La requête Proxmox a échoué. Vérifie la dernière étape avant de réessayer.',
      'The Proxmox request failed. Check the last step before trying again.',
    ),
    pve_api_ambiguous: l(
      'Le contrôle identifie plusieurs résultats. Il faut une cible unique.',
      'The check matches multiple results. Select a unique target.',
    ),
    pve_api_check: l(
      'La valeur attendue n’a pas été confirmée.',
      'The expected result could not be confirmed.',
    ),
    pve_api_task: l('Proxmox signale une erreur sur la tâche lancée.', 'Proxmox reports a failed task.'),
    pve_api_no_task: l(
      'Proxmox n’a pas retourné la tâche attendue. L’effet reste à vérifier.',
      'Proxmox did not return the expected task. The result is unverified.',
    ),
    pve_api_already: l(
      'Le contrôle est déjà satisfait avant la modification.',
      'The proposed check is already satisfied before the change.',
    ),
    pve_schema: l(
      'Impossible de lire les options modifiables de cette ressource avec pvesh.',
      'Unable to read editable options for this resource using pvesh.',
    ),
    pve_option: l(
      'Option absente ou non modifiable dans le périmètre de partage actuel.',
      'This option is missing or cannot be edited in the current sharing scope.',
    ),
    pve_bridge: l(
      'Le bridge de destination est absent ou inactif.',
      'The destination bridge is missing or inactive.',
    ),
    pve_bridge_exists: l(
      'Une interface porte déjà ce nom sur le nœud. Aucun bridge créé.',
      'An interface with this name already exists on the node. No bridge was created.',
    ),
    pve_value: l(
      'La valeur proposée ne convient pas à cette option Proxmox.',
      'The proposed value is invalid for this Proxmox option.',
    ),
    pve_reset: l(
      'Proxmox ne permet pas de rétablir cette option sur cette ressource.',
      'Proxmox cannot reset this option on this resource.',
    ),
    pve_pending: l(
      'La configuration en service diffère du réglage enregistré. Vérifie les changements en attente dans Proxmox.',
      'The active configuration differs from saved settings. Check pending changes in Proxmox.',
    ),
    router_device: l(
      'Port indisponible ou nom d’interface déjà utilisé.',
      'Port unavailable or interface name already in use.',
    ),
    router_settings: l(
      'Cette API permet l’affectation seule. Activation et IPv4 nécessitent les réglages d’interface.',
      'This API only supports assignment. Enabling the interface and setting IPv4 require interface settings.',
    ),
    router_ambiguous: l(
      'Plusieurs résultats correspondent au contrôle OPNsense.',
      'Multiple results match the OPNsense check.',
    ),
    router_already: l(
      'Le contrôle OPNsense est déjà satisfait avant la modification.',
      'The OPNsense check already passes before the change.',
    ),
    router_check: l(
      'La relecture OPNsense ne confirme pas le changement.',
      'The OPNsense readback does not confirm the change.',
    ),
    router_api: l(
      'Plusieurs valeurs sélectionnées dans un champ d’interface OPNsense.',
      'Multiple values selected in an OPNsense interface field.',
    ),
    router_denied: l(
      'OPNsense a refusé la requête. Vérifie le compte API et ses droits pour la fonction indiquée.',
      'OPNsense denied the request. Check the API account and its privileges for the indicated endpoint.',
    ),
    router_endpoint: l(
      'Cette API est indisponible sur le routeur. Vérifie sa version et le chemin indiqué.',
      'This API is unavailable on the router. Check its version and the indicated path.',
    ),
    router_response: l(
      'Réponse OPNsense inattendue. Aucune modification autorisée.',
      'Unexpected OPNsense response. Changes blocked.',
    ),
    router_interface: l(
      'Interface WAN ou LAN inconnue dans les affectations OPNsense.',
      'Unknown WAN or LAN interface in OPNsense assignments.',
    ),
    router_overview: l(
      'La configuration et les interfaces actives ne concordent pas dans la vue d’ensemble OPNsense.',
      'Configuration and active interfaces do not match in the OPNsense overview.',
    ),
    router_disabled: l(
      'Le WAN et le LAN doivent être actifs, sans remplacement de MAC.',
      'WAN and LAN must be enabled without MAC spoofing.',
    ),
    router_static: l(
      'Le WAN et le LAN doivent être configurés en IPv4 statique avec un préfixe valide.',
      'WAN and LAN require static IPv4 addresses with valid prefixes.',
    ),
    router_routes: l(
      'Liste des passerelles incomplète ou illisible.',
      'Incomplete or invalid gateway list.',
    ),
    router_gateway_missing: l(
      'Aucune passerelle IPv4 active déclarée pour le WAN. Vérifie Système → Passerelles dans OPNsense.',
      'No enabled IPv4 gateway configured for WAN. Check System → Gateways in OPNsense.',
    ),
    router_readonly: l(
      'IP et passerelle en lecture seule sur cette API. Les cartes et CT peuvent être déplacés une fois les valeurs cibles configurées dans OPNsense.',
      'IP addresses and gateway are read-only on this API. NICs and CTs can be moved once the target values are configured in OPNsense.',
    ),
    router_pending: l(
      'Changements réseau en attente ou impossibles à isoler. Vérifie Proxmox et OPNsense.',
      'Pending or unidentifiable changes. Check Proxmox and OPNsense.',
    ),
    router_management: l(
      'L’API utilise une interface à déplacer. Choisis un accès de gestion indépendant.',
      'The API uses an interface that would move. Choose an independent management connection.',
    ),
    router_gateway: l(
      'Il faut une seule passerelle WAN IPv4 statique identifiable.',
      'A single identifiable static IPv4 WAN gateway is needed.',
    ),
    router_private: l(
      'Le WAN bloque les réseaux privés. Vérifie ce réglage dans OPNsense avant d’utiliser une IP privée.',
      'The WAN blocks private networks. Review this setting in OPNsense before using a private IP.',
    ),
    router_address: l(
      'Vérifie les conflits d’adresses, les sous-réseaux et les passerelles des CT.',
      'Check address conflicts, subnets and CT gateways.',
    ),
    router_ct: l(
      'Vérifie la liste des invités concernés. Chaque CT doit avoir une seule carte non taguée avec une IPv4 statique ou DHCP.',
      'Review affected guests. Each CT needs a single untagged NIC with static IPv4 or DHCP.',
    ),
    router_link: l(
      'Les cartes WAN/LAN doivent correspondre par MAC, sans VLAN ni trunk.',
      'WAN/LAN NICs must match by MAC, without VLAN or trunk.',
    ),
    router_read: l(
      'Relis tous les réseaux puis les affectations du routeur.',
      'Read all networks and then router assignments.',
    ),
    router_bridge: l(
      'Il faut deux bridges Linux actifs, dont un LAN privé sans port physique ni passerelle hôte.',
      'Two active Linux bridges are required, with a private LAN without physical ports or host gateway.',
    ),
    router_connectivity: l(
      'Les contrôles de connectivité ont échoué. Vérifie la restauration dans Activité.',
      'Connectivity checks failed. Check recovery in Activity.',
    ),
    router_apply: l(
      'OPNsense n’a pas confirmé le changement. Contrôle les interfaces et la passerelle.',
      'OPNsense did not confirm the change. Check interfaces and gateway.',
    ),
    packages: l(
      'APT ou dpkg indisponible. Vérifie le CT et ses dépôts.',
      'APT or dpkg unavailable. Check the CT and its repositories.',
    ),
    packages_changed: l(
      'Index actualisés. La liste a changé, aucun paquet installé. Demande un nouveau plan.',
      'Updated indexes. The list changed, no packages installed. Request a new plan.',
    ),
    plan: l(
      'Plan expiré ou déjà utilisé. Prépare un nouveau plan.',
      'Plan expired or already used. Prepare a new plan.',
    ),
    stale: l(
      'La configuration a changé. Vérifie les nouvelles valeurs avant de recommencer.',
      'Configuration changed. Review the current values first.',
    ),
    management: l(
      'État Proxmox indisponible. Vérifie les permissions du compte.',
      'Cannot read Proxmox state. Check permissions.',
    ),
    launch: l(
      'Relance PiVErt Desktop ou rouvre le lien privé de Start.cmd ou pnpm start pour utiliser cette fonction.',
      'Restart PiVErt Desktop or reopen the private link from Start.cmd or pnpm start to use this feature.',
    ),
    locked: l(
      'Le coffre est verrouillé. Déverrouille-le dans cet onglet.',
      'The vault is locked. Unlock it in this tab.',
    ),
    protection: l(
      'Reprise du coffre indisponible avec ce compte Windows. La phrase du coffre reste utilisable. Verrouillage après 10 minutes d’inactivité.',
      'Vault resume is unavailable with this Windows account. The vault passphrase still works. Locks after 10 minutes of inactivity.',
    ),
    pin_wrong: l('PIN incorrect. Le coffre reste fermé.', 'Wrong PIN. The vault stays locked.'),
    pin_blocked: l(
      'PIN désactivé. Utilise la phrase du coffre, puis définis un nouveau PIN.',
      'PIN disabled. Use the vault passphrase, then set a new PIN.',
    ),
    pin_format: l('Utilise un PIN de 6 à 12 chiffres.', 'Use a PIN of 6 to 12 digits.'),
    password: l(
      'Utilise une phrase de 14 à 512 caractères.',
      'Use a passphrase between 14 and 512 characters.',
    ),
    match: l('Les deux phrases ne correspondent pas.', 'The passphrases do not match.'),
    unlock: l(
      'Phrase incorrecte ou coffre endommagé. Le coffre reste fermé.',
      'Wrong passphrase or damaged vault. The vault stays locked.',
    ),
    changed: l(
      'Les données ont changé. Rouvre la rubrique Connexion SSH.',
      'The data has changed. Reopen SSH connection.',
    ),
    key: l(
      'Clé privée ou phrase de clé invalide. Vérifie le format OpenSSH, Ed25519, ECDSA ou RSA ≥ 2048 bits.',
      'Invalid private key or key passphrase. Check the OpenSSH format, Ed25519, ECDSA or RSA ≥ 2048 bits.',
    ),
    agent: l(
      'Agent inaccessible. Sous Windows, vérifie le service OpenSSH Authentication Agent. Sous Linux ou macOS, vérifie SSH_AUTH_SOCK.',
      'Agent unavailable. Check the OpenSSH Authentication Agent service on Windows or SSH_AUTH_SOCK on Linux and macOS.',
    ),
    full: l('Le coffre contient déjà 32 clés.', 'The vault already holds 32 keys.'),
    duplicate: l(
      'Ce nom ou cette clé existe déjà dans le coffre.',
      'This name or key is already in the vault.',
    ),
    missing: l(
      'La clé choisie est indisponible. Vérifie les identités proposées.',
      'Selected key unavailable. Review the listed identities.',
    ),
    endpoint: l(
      'Vérifie l’adresse, le port, le compte Linux et le VMID éventuel.',
      'Check the address, port, Linux username and optional VMID.',
    ),
    fingerprint: l(
      'Colle l’empreinte SHA256 de la clé hôte Ed25519 depuis la console Proxmox.',
      'Paste the SHA256 fingerprint of the Ed25519 host key from the Proxmox console.',
    ),
    pin: l(
      'Empreinte de l’hôte différente. Connexion bloquée avant authentification. Vérifie le serveur depuis sa console.',
      'Host fingerprint mismatch. Connection blocked before authentication. Verify the server from its console.',
    ),
    connect: l(
      'Connexion SSH impossible. Vérifie l’adresse, le port et la disponibilité de la clé hôte Ed25519.',
      'SSH connection failed. Check the address, port and availability of the Ed25519 host key.',
    ),
    auth: l(
      'Authentification refusée. Vérifie le compte, la clé publique autorisée et l’accord de l’agent.',
      'Authentication failed. Check the account, authorized public key and agent approval.',
    ),
    timeout: l('Délai de connexion SSH dépassé.', 'SSH connection timed out.'),
    terminal: l(
      'Session indisponible. Vérifie que le compte et la clé autorisent un terminal interactif.',
      'Session unavailable. Check that the account and key allow interactive terminals.',
    ),
    state: l(
      'L’état de cette instance ne permet pas cette action. Actualise son état.',
      'This guest state does not allow this action. Refresh its status.',
    ),
    pct: l(
      'Accès à pct impossible. Vérifie les droits du compte sur ce nœud. Une clé limitée à l’inventaire ne suffit pas.',
      'Cannot run pct. Check account permissions on this node. An inventory-only key cannot manage CTs.',
    ),
    report: l(
      'Relevé détaillé impossible. Vérifie Python 3, les droits de lecture et la présence d’un seul nœud. Tu peux décocher le relevé détaillé pour lire les ressources seules.',
      'Detailed inventory unavailable. Check Python 3, read permissions and single-node configuration. Uncheck detailed inventory to read resources only.',
    ),
    inventory: l(
      'Inventaire inaccessible. Vérifie les droits sur la commande pvesh et la présence d’un seul nœud.',
      'Inventory unavailable. Check permission for the pvesh command and that there is a single node.',
    ),
    limit: l('Le relevé dépasse 2 Mio.', 'The report exceeds 2 MiB.'),
    busy: l(
      'Une opération SSH est en cours. Réessaie dans un instant.',
      'An SSH operation is in progress. Try again shortly.',
    ),
    invalid: l('Vérifie les champs et la taille de la clé.', 'Check the fields and key size.'),
  }
  return (
    messages[code] ??
    l(
      'Vérifie le serveur local et l’accès au dossier de données PiVErt.',
      'Check the local server and access to the PiVErt data directory.',
    )
  )
}
