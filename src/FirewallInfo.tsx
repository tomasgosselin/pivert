import type { Plan, FirewallReport } from './ssh-client.ts'
import { l } from './locale.ts'

export function firewallLabel(key: string) {
  const values: Record<string, string> = {
    active: l('actif', 'active'),
    inactive: l('inactif', 'inactive'),
    guest: l('Invité', 'Guest'),
    network: l('Carte réseau', 'Network adapter'),
    checking: l('Contrôle', 'Checking'),
    unverified: l('Résultat non confirmé', 'Result unconfirmed'),
    written: l('Écriture relue', 'Write read back'),
    node: l('Nœud', 'Node'),
    datacenter: 'Datacenter',
    group: l('Groupe', 'Group'),
    opnsense: 'OPNsense',
    alias: 'Alias',
    create: l('Créer', 'Create'),
    update: l('Modifier', 'Edit'),
    delete: l('Supprimer', 'Delete'),
    move: l('Déplacer', 'Move'),
    enable: l('Activer', 'Enable'),
    disable: l('Désactiver', 'Disable'),
    verified: l('Configuration vérifiée', 'Configuration verified'),
    task_ok: l('Tâche terminée avec succès', 'Task completed successfully'),
    failed: l('Échec', 'Failed'),
    partial: l('Partiel', 'Partial'),
    config_restored: l('Carte restaurée, adresses actives à vérifier', 'NIC restored, check live IPs'),
    restored: l('État initial rétabli', 'Initial state restored'),
    recreated: l('Recréé avec un nouvel identifiant', 'Recreated with a new ID'),
    uncertain: l('Écriture incertaine', 'Write uncertain'),
    reload_unverified: l('Rechargement non confirmé', 'Reload unconfirmed'),
    rollback_failed: l('Restauration à vérifier', 'Check recovery'),
    skipped: l('Non exécuté', 'Skipped'),
    denied: l('Accès refusé', 'Access denied'),
    missing: l('Profil absent', 'No profile'),
    multiple_profiles: l('Choisis un profil', 'Select a profile'),
    off: l('Lecture désactivée', 'Reading disabled'),
    locked: l('Coffre verrouillé', 'Vault locked'),
    unavailable: l('Indisponible', 'Unavailable'),
    unsupported: l('API incompatible', 'Unsupported API'),
    limit: l('Limite atteinte', 'Limit reached'),
    uncertainMatch: l('À confirmer', 'Uncertain'),
    any: l('Tous', 'Any'),
    unknown: l('Inconnu', 'Unknown'),
    masked: l('Masqué', 'Hidden'),
    legacy: l('Historique', 'Legacy'),
    automatic: l('Automatique', 'Automatic'),
    read_only: l('Lecture seule', 'Read only'),
    api: 'API',
    proxmox: 'Proxmox',
    firewall_unavailable: l(
      'Inventaire incomplet ou API indisponible pour cette opération.',
      'Incomplete inventory or unavailable API for this operation.',
    ),
    firewall_value: l(
      'Vérifie les champs, les adresses et les ports du plan.',
      'Check the fields, addresses and ports.',
    ),
    firewall_position: l(
      'Séquence occupée ou hors limites. Choisis une séquence libre.',
      'Sequence taken or out of range. Choose an available sequence.',
    ),
    firewall_readonly: l(
      'Cette règle ou cet alias est en lecture seule.',
      'This rule or alias is read-only.',
    ),
    firewall_duplicate: l(
      'Regroupe les changements de la même règle dans une étape.',
      'Combine edits to the same rule in one step.',
    ),
    firewall_alias: l(
      'Alias absent, incompatible ou ambigu.',
      'Missing, incompatible or ambiguous alias.',
    ),
    firewall_read_first: l('Relis le pare-feu de cet invité.', 'Read this guest’s firewall first.'),
    alias_in_use: l(
      'Cet alias est encore utilisé. Consulte ses références.',
      'Alias still in use. Check its references.',
    ),
    ambiguous_address: l(
      'Adresse de carte inconnue, multiple ou incertaine. Précise une IP.',
      'Unknown, multiple or uncertain interface addresses. Specify an IP.',
    ),
    interface: l('Vérifie la carte ou l’interface du filtre.', 'Check adapter or filter interface.'),
    conflict: l('Ce nom existe déjà.', 'This name is taken.'),
    unchanged: l('Valeur déjà configurée.', 'Already configured.'),
    rejected: l('Opération refusée par le pare-feu.', 'Operation rejected by the firewall.'),
    apply: l('Échec du rechargement du filtre.', 'Filter reload failed.'),
  }
  return values[key] ?? key
}
export function FirewallNotes({ plan }: { plan: Pick<Plan, 'firewall' | 'nic'> }) {
  const messages: Record<string, string> = {
    inactive: l(
      'Vérifie les niveaux d’activation et le service. Cette règle pourrait rester sans effet.',
      'Check activation levels and service. This rule may remain inactive.',
    ),
    alias: l(
      'Les références visibles sont indiquées par ↔. D’autres usages peuvent exister hors de l’API.',
      'Visible references follow ↔. Other consumers may exist outside the API.',
    ),
    allow: l(
      'La règle autorise le trafic correspondant si son ordre et les autres filtres le permettent.',
      'The rule allows matching traffic if its position and other filters permit it.',
    ),
    deny: l(
      'La règle peut bloquer les flux correspondants, y compris les accès d’administration.',
      'Matching traffic may be blocked, including management access.',
    ),
    fallback: l(
      'Le trafic précédemment traité pourra atteindre les règles suivantes ou la politique par défaut.',
      'Previously matched traffic may reach later rules or the default policy.',
    ),
    dependencies: l(
      'La modification de l’alias change aussi les règles qui le référencent.',
      'Changing this alias also affects its consumers.',
    ),
    implicit_order: l(
      'Cette API ne publie pas de séquence. La position sera choisie par OPNsense.',
      'This API provides no sequence. OPNsense will choose the position.',
    ),
    order: l(
      'La position peut changer la première règle qui correspond au flux.',
      'Position can change the first matching rule.',
    ),
    shared: l(
      'Le périmètre hôte ou datacenter dépasse cet invité. Vérifie ton accès d’administration.',
      'Host or datacenter rules affect more than this guest. Check management access.',
    ),
    reload: l(
      'Le rechargement OPNsense applique aussi les autres changements en attente. Les règles historiques peuvent rester invisibles.',
      'OPNsense reload also applies other pending changes. Legacy rules may remain invisible.',
    ),
  }
  const info = plan.firewall
  if (!info) return null
  return (
    <div className="fw-notes">
      <strong>{[...info.warnings, plan.nic].filter(Boolean).join(' · ')}</strong>
      {info.risks.map((r) => (
        <div key={r}>{messages[r]}</div>
      ))}
      {info.gaps.length > 0 && (
        <div>
          {l('Lecture partielle', 'Partial read')} · {info.gaps.join(', ')}
        </div>
      )}
    </div>
  )
}
export function FirewallReports({ items }: { items?: FirewallReport[] }) {
  if (!items?.length) return null
  if (items.every((r) => r.layer === 'ssh'))
    return (
      <div className="fw-notes">
        {items.map((r) => (
          <div key={r.index}>
            <b>
              {r.index} ·{' '}
              {r.state === 'verified' ? l('Contrôle réussi', 'Check passed') : firewallLabel(r.state)}
            </b>
            {r.exit !== undefined &&
              l('Code de sortie de la commande · ', 'Command exit code · ') + r.exit}
            {r.checkExit !== undefined && (
              <div>{l('Code de sortie du contrôle · ', 'Check exit code · ') + r.checkExit}</div>
            )}
          </div>
        ))}
      </div>
    )
  return (
    <div className="fw-notes">
      {items.map((r) => (
        <div key={r.index}>
          <b>
            {r.index} · {firewallLabel(r.layer)} · {firewallLabel(r.op)}
          </b>{' '}
          {r.ref} —{' '}
          {r.layer === 'proxmox' && r.state === 'verified' && ['POST', 'PUT', 'DELETE'].includes(r.op)
            ? l('Contrôle réussi', 'Check passed')
            : firewallLabel(r.state)}{' '}
          {r.reason === 'stale'
            ? l('· écart détecté, contrôle manuel requis', '· changed, manual check required')
            : r.reason}{' '}
          {r.result && r.result !== r.ref ? r.result : ''}
          {!!r.warnings &&
            l(
              ' · Avertissements dans le journal de la tâche Proxmox',
              ' · Warnings in the Proxmox task log',
            )}
        </div>
      ))}
      {!items.some((r) => r.layer === 'network' || r.layer === 'proxmox') && (
        <small>{l('Connectivité non testée.', 'Connectivity not tested.')}</small>
      )}
      {items.some((r) => ['rollback_failed', 'uncertain', 'reload_unverified'].includes(r.state)) && (
        <div className="danger">
          {items.some((r) => r.layer === 'proxmox')
            ? l(
                'Relis les ressources signalées avant de reprendre.',
                'Check the listed resources before continuing.',
              )
            : l(
                'Relis les éléments signalés avant toute reprise. Compare-les aux valeurs avant et après du plan, puis vérifie le chargement du filtre.',
                'Re-read marked items before retrying. Compare to the reviewed values and check that the filter was loaded.',
              )}
        </div>
      )}
    </div>
  )
}
