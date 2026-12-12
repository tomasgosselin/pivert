import { l } from './locale.ts'
import type { Project } from './projects.ts'

export const defaults = {
  maxUpdates: 25,
  allowUntagged: true,
  allowedVlans: '',
  checkAdmins: false,
  requireFiltering: false,
}
export type Policy = typeof defaults
export function normalizePolicy(raw: Policy = defaults) {
  const { maxUpdates, allowedVlans } = raw
  if (
    !Number.isInteger(maxUpdates) ||
    maxUpdates < 0 ||
    maxUpdates > 10000 ||
    typeof allowedVlans !== 'string' ||
    allowedVlans.length > 500 ||
    (allowedVlans.trim() !== '' &&
      allowedVlans.split(',').some((t) => !/^\d{1,4}$/.test(t.trim()) || +t < 1 || +t > 4094))
  )
    throw new Error(l('Vérifie les VLAN et le seuil de mises à jour.', 'Check VLANs and update limit.'))
  return {
    maxUpdates,
    allowedVlans: allowedVlans.trim(),
    allowUntagged: raw.allowUntagged !== false,
    checkAdmins: raw.checkAdmins === true,
    requireFiltering: raw.requireFiltering === true,
  }
}
export function controls(p: Project) {
  const i = p.infra,
    policy = p.policy ?? defaults
  const issues: { name: string; evidence: string; action: string }[] = []
  const vlans = policy.allowedVlans ? policy.allowedVlans.split(',').map(Number) : []
  const add = (name: string, evidence: string, action: string) => issues.push({ name, evidence, action })
  if (i?.updates != null && i.updates > policy.maxUpdates)
    add(
      p.board.report.name,
      i.updates + l(' mises à jour disponibles', ' updates available'),
      l('Planifie la maintenance du nœud.', 'Schedule node maintenance.'),
    )
  if (policy.checkAdmins) {
    if (!i?.acl || !i.users)
      add(
        'ACL',
        l('Comptes ou droits non lus', 'Accounts or permissions unavailable'),
        l('Vérifie les autorisations du collecteur.', 'Check collector permissions.'),
      )
    const disabled = new Set(i?.users?.filter((u) => u.enabled === false).map((u) => u.name))
    for (const a of i?.acl ?? []) {
      if (['Administrator', 'PVEAdmin'].includes(a.role) && a.scope === '/')
        add(
          a.subject,
          a.role + ' · /',
          l(
            'Confirme le besoin des privilèges sur tout le parc.',
            'Confirm that full-scope privileges are required.',
          ),
        )
      if (disabled.has(a.subject))
        add(
          a.subject,
          a.role + ' · ' + a.scope,
          l('Examine les droits du compte désactivé.', 'Review the disabled account’s grants.'),
        )
    }
  }
  for (const g of p.board.report.guests) {
    if (g.ports === null && (policy.requireFiltering || vlans.length || !policy.allowUntagged))
      add(
        g.name,
        l('Interfaces inconnues', 'Unknown interfaces'),
        l('Complète le relevé.', 'Complete the inventory.'),
      )
    for (const port of g.ports ?? []) {
      const name = g.name + ' · ' + port.nic
      if ((vlans.length || !policy.allowUntagged) && (port.trunk || port.tag === 'unknown'))
        add(
          name,
          l('VLAN à confirmer', 'Unconfirmed VLAN'),
          l('Contrôle la liste des VLAN sur le port.', 'Review allowed VLANs on this port.'),
        )
      if (
        !port.trunk &&
        ((port.tag === null && !policy.allowUntagged) ||
          (typeof port.tag === 'number' && vlans.length && !vlans.includes(port.tag)))
      )
        add(
          name,
          'VLAN · ' + (port.tag ?? l('sans tag', 'untagged')),
          l('Compare ce segment à la liste autorisée.', 'Compare segment against allowed list.'),
        )
      if (policy.requireFiltering && port.firewall === null)
        add(
          name,
          l('Filtrage non lu', 'Unknown filtering'),
          l('Vérifie le filtrage de cette interface.', 'Review filtering on this interface.'),
        )
    }
  }
  return issues
}
