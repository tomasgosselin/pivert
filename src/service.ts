import { l } from './locale.ts'
import { privateRequest, type VaultInfo } from './ssh-client.ts'
import type { Lane } from './exploration.ts'

export type Options = {
  bridges: string[]
  targets: { name: string; kind: string; avail: number }[]
  templates: string[]
  next: number | null
  download?: string
}
export type Scope = { source: string; guest?: number; iface?: string }
export type Route = Scope & { local: boolean; label?: string }
export type Link = { id: string; label: string; networks: string[] }
export type RouterZone = Lane & { id: string }
export type Vault = VaultInfo & {
  count: number
  saved: { id: string; origin: string }[]
  connection?: {
    id: string
    origin: string
    saved: boolean
    profile?: string
    interfaces: { id: string; label: string }[]
  }
  disconnected?: boolean
}
export function selectedFirewall(vault: Vault, id: string) {
  const selected = id || vault.connection?.profile
  if (selected) return vault.saved.find((v) => v.id === selected)
  if (!vault.disconnected && !vault.connection && vault.saved.length === 1) return vault.saved[0]
}
export type Job = {
  token: string
  retryToken?: string
  phase: 'review' | 'running' | 'failed' | 'done'
  plan: {
    id: number
    name: string
    media: string
    storage: string
    bridge: string
    tag: number | null
    cores: number
    memory: number
    disk: number
    ip: string
    gw: string
    app: { image: string; name: string; internal: number; port: number }
  }
  cluster: boolean
  download?: boolean
  zone?: string
  routes: Route[]
  router?: string
  rules: { uuid?: string; description: string }[]
  stage?: string
  finished: string[]
  ip?: string
  address?: string
  error?: string
  created?: boolean
  pve?: number
  guard?: boolean
  cleanup?: boolean
  stopFailed?: boolean
  canRetry?: boolean
}
export const service = <T>(access: string, action: string, fields: object = {}) =>
  privateRequest<T>('ssh/service', { access, action, ...fields })
export function stepNames(): Record<string, string> {
  return {
    checks: l('Contrôler le nœud et les sources', 'Check node and sources'),
    template: l('Télécharger le modèle LXC', 'Download LXC template'),
    create: l('Créer le CT non privilégié', 'Create unprivileged CT'),
    isolate: l('Activer le filtrage du CT puis démarrer', 'Enable CT firewall and start'),
    network: l('Vérifier l’IPv4 de la zone', 'Check zone IPv4'),
    pve: l('Appliquer les accès Proxmox', 'Apply Proxmox rules'),
    engine: l('Installer Docker et nftables', 'Install Docker and nftables'),
    guard: l('Protéger le port dans le CT', 'Protect the port in the CT'),
    image: l('Télécharger et préparer l’image', 'Pull and prepare image'),
    router: l('Appliquer les règles OPNsense', 'Apply OPNsense rules'),
    publish: l('Démarrer et vérifier le port TCP', 'Start and check TCP port'),
    rollback: l('Retirer les autorisations du déploiement', 'Withdraw deployment rules'),
    done: l('Application déployée', 'Application deployed'),
  }
}
export function problem(code: string, fallback: (s: string) => string) {
  const messages: Record<string, string> = {
    source: l(
      'Choisis une IPv4 ou un réseau CIDR valide, par exemple 10.0.1.0/24.',
      'Enter an IPv4 address or network such as 10.0.1.0/24.',
    ),
    sourceGuest: l(
      'IPv4 indisponible. Vérifie que le CT est démarré ou que la VM dispose de QEMU Guest Agent. Tu peux aussi saisir l’IP.',
      'No IPv4 found. Check the CT or QEMU Guest Agent, or enter an IP.',
    ),
    sourceChanged: l(
      'L’adresse d’une machine autorisée a changé. Vérifie sa nouvelle IP.',
      'A source guest address changed. Check its new IP.',
    ),
    router: l(
      'Choisis le profil OPNsense pour les accès entre réseaux. Pour une IP de la zone du CT, sélectionne « Même réseau ».',
      'Select OPNsense for routed access, or Same subnet for a local address.',
    ),
    audience: l('Ajoute au moins une source autorisée.', 'Add at least one allowed source.'),
    overlap: l(
      'Ces accès se chevauchent. Conserve une seule fois chaque adresse ou plage.',
      'Overlapping grants. Specify each address or range only once.',
    ),
    ingress: l(
      'Interface d’entrée incertaine. Sélectionne le réseau d’origine dans la liste à côté de la source.',
      'Ambiguous ingress. Select the incoming interface next to the source.',
    ),
    gateway: l(
      'Ajoute la passerelle du CT pour joindre les autres réseaux.',
      'Add the CT gateway to reach other networks.',
    ),
    routed: l(
      'La source choisie est sur un autre réseau. Il faut son interface OPNsense.',
      'This source is on a different network. Select its OPNsense interface.',
    ),
    routeChanged: l(
      'Le réseau d’entrée OPNsense a changé. Vérifie les accès.',
      'OPNsense ingress changed. Check access.',
    ),
    zoneMismatch: l(
      'L’IPv4 du CT ne correspond pas au sous-réseau de la zone OPNsense. Vérifie la zone et le bail DHCP.',
      'The CT IPv4 does not match the OPNsense subnet. Check the zone and DHCP lease.',
    ),
    filterChanged: l(
      'La configuration globale Proxmox a changé. Vérifie le plan.',
      'Proxmox global firewall changed. Review the plan.',
    ),
    guestFilter: l(
      'Impossible de confirmer la politique ou les règles du CT. Vérifie le pare-feu de cette instance dans Proxmox.',
      'CT policy or rules could not be verified. Check the guest firewall in Proxmox.',
    ),
    destination: l(
      'Le CT ne fournit pas une IPv4 exploitable sur eth0. Vérifie le VLAN et le DHCP.',
      'No usable IPv4 on eth0. Check VLAN and DHCP.',
    ),
    ipChanged: l(
      'L’IPv4 réelle du CT a changé. Vérifie son bail et les règles.',
      'CT address changed. Check its lease and rules.',
    ),
    guard: l(
      'Le filtre local du CT n’a pas pu être installé. Vérifie nftables et systemd dans le CT.',
      'Could not install local protection. Check nftables and systemd in the CT.',
    ),
    pull: l(
      'Téléchargement de l’image impossible. Vérifie sa référence et l’accès au registre.',
      'Image download failed. Check image reference and registry access.',
    ),
    run: l(
      'Le conteneur ne démarre pas. Vérifie ses journaux dans CT et Docker.',
      'Container did not start. Check its logs in CTs and Docker.',
    ),
    ready: l(
      'Le service n’a pas répondu sur son port TCP. Vérifie le port interne et les journaux Docker.',
      'Service did not respond. Check its internal port and Docker logs.',
    ),
    binding: l(
      'Le port publié par Docker diffère du port choisi.',
      'Docker published a different port.',
    ),
    targetChanged: l(
      'Le CT ne correspond plus à celui créé. Vérifie son identité et sa configuration.',
      'The CT no longer matches the original deployment. Verify its identity and settings.',
    ),
    containerChanged: l(
      'Création ou identité Docker incertaine. Vérifie le conteneur avant de reprendre.',
      'Docker creation or identity unconfirmed. Verify the container.',
    ),
    ruleChanged: l(
      'Une règle diffère du plan. Vérifie sa configuration dans OPNsense.',
      'A rule differs from the plan. Check it in OPNsense.',
    ),
    conflict: l(
      'Une règle de même nom existe déjà dans OPNsense.',
      'A rule with this name already exists in OPNsense.',
    ),
    denied: l(
      'L’API OPNsense refuse cet accès. Vérifie le compte et les droits de filtrage.',
      'OPNsense access denied. Check firewall API permissions.',
    ),
    tls: l(
      'Certificat refusé. Vérifie l’adresse du profil et son certificat.',
      'TLS error. Check the profile address and certificate.',
    ),
    remote: l(
      'OPNsense ne répond pas. Vérifie le profil enregistré et sa connexion.',
      'OPNsense is unreachable. Check the saved profile and connection.',
    ),
    rejected: l(
      'OPNsense a refusé la règle. Vérifie les paramètres et les droits API.',
      'OPNsense rejected the rule. Check settings and API permissions.',
    ),
    uncertain: l(
      'Réponse OPNsense interrompue. Vérifie les règles signalées.',
      'OPNsense response interrupted. Check the listed rules.',
    ),
    apply: l(
      'Rechargement du filtrage non confirmé par OPNsense.',
      'OPNsense did not confirm the firewall reload.',
    ),
    cleanup: l(
      'Le retrait des règles précédentes reste à vérifier dans OPNsense.',
      'Verify previous rule removal in OPNsense.',
    ),
    search: l(
      'Impossible de vérifier les règles existantes dans OPNsense.',
      'Could not check existing OPNsense rules.',
    ),
    plan: l(
      'Ce plan a expiré ou a déjà servi. Vérifie à nouveau les choix.',
      'This plan expired or was already used. Review your choices again.',
    ),
    media: l(
      'Le modèle n’est plus disponible. Recharge le catalogue.',
      'Template unavailable. Reload the catalog.',
    ),
    credentials: l(
      'Fichier API incomplet. Sélectionne le fichier de clé OPNsense.',
      'Incomplete API file. Select the downloaded OPNsense key.',
    ),
    url: l(
      'Indique l’adresse HTTPS du pare-feu sans chemin.',
      'Enter the firewall HTTPS address without a path.',
    ),
    ca: l('Choisis le certificat public au format PEM.', 'Choose the public PEM certificate.'),
  }
  return messages[code] ?? fallback(code)
}
