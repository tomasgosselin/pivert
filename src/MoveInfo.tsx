import type { Plan } from './ssh-client.ts'
import { l } from './locale.ts'
import { firewallLabel } from './FirewallInfo.tsx'

export type MoveDetails = {
  state: string
  policy: string
  cloud: boolean
  agent: boolean
  device?: string
  dhcpGaps: number
  incomplete: boolean
  others: string[]
  peers: number[]
  service?: string
  active?: string[]
  prefixes: string[]
  routes?: string[]
  issues: string[]
  families: {
    family: number
    mode: string
    availability?: string
    explicit?: boolean
    ranges: number
    reserved?: string
  }[]
  impacts: {
    ref: string
    layer: string
    type?: string
    action?: string
    effect: string
    source?: string
    destination?: string
    port?: string
    protocol?: string
    interface?: string
    origin?: string
    direction?: string
    position?: number
    links?: string[]
  }[]
}
export function moveLabel(code: string) {
  const values: Record<string, string> = {
    preserve: l('Préserver les accès dédiés', 'Preserve dedicated access'),
    zone: l('Adopter la politique de destination', 'Use destination policy'),
    selected: l('Garder les exceptions sélectionnées', 'Keep selected exceptions'),
    network: l('Sans modification des pare-feu', 'Leave firewalls unchanged'),
    loss: l('Perte possible', 'Possible loss'),
    gain: l('Nouvel accès ou blocage possible', 'New access or block possible'),
    adapt: l('Adaptation', 'Adjustment'),
    retain: l('Inchangée', 'Unchanged'),
    disable: l('Désactivation', 'Disable'),
    inactive: l('Inactive', 'Inactive'),
    indirect: l('Via un alias modifié', 'Via updated alias'),
    review: l('À examiner', 'Review needed'),
    copy: l('Copie limitée à cette IP', 'Copy limited to this IP'),
    move_nic: l(
      'Sélectionne la carte à déplacer (net0, net1…).',
      'Select a single adapter (net0, net1…).',
    ),
    move_zone: l(
      'Choisis une zone existante avec un bridge identifié et un VLAN non ambigu.',
      'Choose an existing zone with a known bridge and unambiguous VLAN.',
    ),
    move_link: l(
      'Vérifie le lien, le trunk et les passerelles de la carte.',
      'Check link, trunks and gateways.',
    ),
    move_router: l('La VM du routeur est exclue du déplacement.', 'The router VM cannot be moved.'),
    move_overlap: l(
      'Une autre carte de cet invité utilise déjà cette zone.',
      'Another adapter of this guest already uses this zone.',
    ),
    move_dhcp: l(
      'Aucune plage ni réservation identifiée. Confirme DHCP ou précise une adresse.',
      'No range or reservation found. Confirm DHCP or enter an address.',
    ),
    move_access: l(
      'Vérifie les références des accès. Une règle partagée ou ambiguë peut nécessiter un traitement manuel.',
      'Check the access references. A shared or ambiguous rule may require manual work.',
    ),
    move_limit: l(
      'Plus de 12 changements de filtrage. Réduis le périmètre des accès.',
      'More than 12 firewall changes. Narrow access scope.',
    ),
    move_gateway: l(
      'Vérifie le mode et les routes des autres cartes avant de modifier la passerelle.',
      'Check addressing and routes on other adapters before changing the gateway.',
    ),
    move_conflict: l(
      'Adresse inutilisable, déjà référencée, réservée à une autre MAC ou comprise dans une plage DHCP.',
      'Unusable address, known allocation, reservation for another MAC or DHCP pool.',
    ),
    move_ipv4: l(
      'Précise une adresse IPv4 et un préfixe de la zone.',
      'Specify IPv4 address and prefix for this zone.',
    ),
    move_ipv6: l(
      'Précise une IPv6 et son préfixe ou un mode IPv6.',
      'Specify IPv6 and its prefix or IPv6 mode.',
    ),
    move_gateway4: l(
      'Précise la passerelle IPv4 ou indique « none » pour la retirer.',
      'Specify the IPv4 gateway or enter “none” to remove it.',
    ),
    move_gateway6: l(
      'Précise la passerelle IPv6 ou indique « none » pour la retirer.',
      'Specify the IPv6 gateway or enter “none” to remove it.',
    ),
    move_mismatch: l(
      'Adresse ou route active différente du plan. Consulte le détail de la restauration.',
      'Live IP or route differs from the plan. Check recovery details.',
    ),
    move_vm: l(
      'Vérifie dans la VM les adresses, les routes et le DNS sur la carte indiquée. Applique la configuration dans le système si nécessaire.',
      'Check addresses, routes and DNS on this NIC in the VM. Apply guest settings if needed.',
    ),
    move_manual: l(
      'Configuration interne manuelle. Vérifie le mode et configure les adresses dans le système.',
      'Manual guest settings. Check the mode and configure IPs in the OS.',
    ),
    move_unobserved: l(
      'Configuration enregistrée. Vérifie les adresses et routes actives dans le CT.',
      'Configuration saved. Check live addresses and routes in the CT.',
    ),
    move_pending: l(
      'Changement en attente. Prévois un arrêt et démarrage de la VM puis vérifie son réseau.',
      'Change pending. Schedule a VM stop and start, then check networking.',
    ),
    move_read: l(
      'Relis les zones et simule le déplacement avant de préparer le plan.',
      'Read zones and simulate the move before preparing a plan.',
    ),
    reply: l('Réponse ICMP de la passerelle', 'Gateway replied to ICMP'),
    mixed: l('Réponses ICMP partielles', 'Partial ICMP replies'),
    inconclusive: l('ICMP non concluant, filtrage possible', 'Inconclusive ICMP, filtering possible'),
    not_tested: l('Passerelle non testée', 'Gateway not tested'),
    observed: l('Adresse active observée', 'Live IP observed'),
    unobserved: l('État interne à vérifier', 'Check guest state'),
    stopped: l('Invité arrêté', 'Stopped guest'),
    pending: l('En attente', 'Pending'),
    mismatch: l('Écart avec le plan', 'Plan mismatch'),
    restored: l('Retour contrôlé', 'Recovery checked'),
  }
  return values[code]
}
export function MoveInfo({ plan }: { plan: Plan }) {
  const m = plan.move
  if (!m) return null
  const vm = plan.kind === 'VM'
  return (
    <section className="move-info">
      <strong>
        {moveLabel(m.policy)} · {plan.nic} {m.device}
      </strong>
      {m.others.length > 0 && (
        <div>
          {l('Cartes inchangées', 'Unchanged NICs')} · {m.others.join(', ')}
        </div>
      )}
      <div>
        {l('Préfixes de destination', 'Destination prefixes')} · {m.prefixes.join(', ') || '—'}
      </div>
      <div>
        {l('Adresses observées avant', 'Observed IPs before')} · {m.active?.join(', ') || '—'}
      </div>
      <div>
        {l('Routes par défaut observées', 'Observed default routes')} · {m.routes?.join(', ') || '—'}
      </div>
      {m.families
        .filter((f) => f.mode !== 'unknown')
        .map((f) => (
          <div key={f.family}>
            IPv{f.family} · {f.mode}
            {f.availability &&
              ' · ' +
                (f.availability === 'reserved'
                  ? l('réservation correspondant à la MAC', 'reservation matches MAC')
                  : l('candidate, disponibilité non prouvée', 'candidate, availability unproven'))}
            {f.reserved && ' · ' + l('réservation', 'reservation') + ' ' + f.reserved}
            {' · '}
            {f.ranges} {l('plage(s) DHCP lue(s)', 'DHCP range(s) read')}
            {f.mode === 'dhcp' && !f.ranges && ' · ' + l('service à confirmer', 'confirm service')}
          </div>
        ))}
      {!!(m.incomplete || m.dhcpGaps || m.issues.length) && (
        <div className="danger">
          {l(
            'Couverture partielle du réseau, des routes ou du DHCP. Contrôle les attributions externes.',
            'Partial network, route or DHCP data. Check external allocations.',
          )}
        </div>
      )}
      {m.families.some((f) => f.mode === 'manual') && (
        <div className="danger">{moveLabel('move_manual')}</div>
      )}
      <div>
        {m.state === 'running'
          ? l(
              'Coupure réseau possible à chaud. Aucun redémarrage automatique.',
              'Live network interruption possible. No automatic reboot.',
            )
          : l(
              'Invité arrêté. Contrôle du lien et des services au prochain démarrage.',
              'Guest stopped. Check link and services at next boot.',
            )}
      </div>
      {vm && (
        <div className="danger">
          {m.cloud
            ? l(
                'Cloud-init disponible. Vérifie sa prise en compte au prochain démarrage.',
                'Cloud-init available. Check adoption at next boot.',
              )
            : l(
                'Seuls le bridge et le VLAN sont écrits par Proxmox. Les valeurs IP proposées sont à appliquer dans la VM.',
                'Proxmox only writes the bridge and VLAN. Apply proposed IP settings in the VM.',
              )}{' '}
          {m.agent
            ? l('Agent en lecture seule.', 'Read-only guest agent.')
            : l('Agent désactivé.', 'Agent disabled.')}{' '}
          {moveLabel('move_vm')}{' '}
          {l(
            'Si la carte reste en attente, prévois un arrêt et démarrage.',
            'If the NIC remains pending, schedule a stop and start.',
          )}
        </div>
      )}
      <strong>
        {l('Effets possibles sur les accès', 'Potential access changes')} · {m.impacts.length}
      </strong>
      <div>
        {l('Service de filtrage Proxmox', 'Proxmox firewall service')} ·{' '}
        {firewallLabel(m.service ?? 'unknown')}
      </div>
      {m.peers.length > 0 && (
        <div>
          {l(
            'Autres invités dans la zone, potentiellement joignables directement',
            'Other guests in this zone, potentially directly reachable',
          )}{' '}
          · {m.peers.join(', ')}
        </div>
      )}
      <div>
        {l(
          'Les règles collectives et historiques restent en place. La nouvelle zone peut autoriser ou bloquer d’autres flux. Contrôle les services et le NAT.',
          'Shared and legacy rules stay in place. The new zone may allow or block other flows. Check services and NAT.',
        )}
      </div>
      <div className="move-impacts">
        {m.impacts.map((r, i) => (
          <div key={i}>
            <b>{moveLabel(r.effect)}</b> ·{' '}
            {[
              firewallLabel(r.layer),
              r.position != null ? '#' + r.position : '',
              r.interface,
              r.direction,
              r.action,
              r.protocol,
              r.port,
              r.type,
              r.origin && firewallLabel(r.origin),
            ]
              .filter(Boolean)
              .join(' · ')}
            {r.source && (
              <div>
                {r.source} → {r.destination}
              </div>
            )}
            <small>
              {r.ref}
              {r.links?.length ? ' ↔ ' + r.links.join(', ') : ''}
            </small>
          </div>
        ))}
      </div>
    </section>
  )
}

export function MoveResult({ result }: { result: { live?: string; connectivity?: string } }) {
  if (!result.live) return null
  return (
    <div>
      {moveLabel(result.live)} · {moveLabel(result.connectivity ?? 'not_tested')}
    </div>
  )
}
