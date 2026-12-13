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
export type ReadProfile = Profile & { detailed: boolean; access?: string; live?: Live }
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
export type VaultStatus = {
  exists: boolean
  expires: number | null
  keys: Identity[]
  profiles: Profile[]
}
export type Reply = VaultStatus & {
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
export const reloaded = launched && !launch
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
  reason?: string
  index: number
  layer: string
  op: string
  ref: string
  result?: string
  state: string
}
export type Plan = {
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
    return await (await privateResponse(path, body)).json()
  } finally {
    if (write) operations.dispatchEvent(new Event('finished'))
  }
}
export function sshMessage(code: string) {
  const messages: Record<string, string> = {
    cancelled: '',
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
