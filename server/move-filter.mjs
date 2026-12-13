import { isIP } from 'node:net'
import { requireValue as check } from './ssh-keys.mjs'
import { address, unique } from './network-links.mjs'
import { aliasLinks, cardIPs, contains, firewallView, flag, split } from './firewall-read.mjs'
import { prepareFirewall } from './firewall-plan.mjs'
import { host } from './move-address.mjs'

const change = (layer, op, ref, data = {}) => ({
  layer,
  op,
  ref,
  changes: Object.entries(data).map(([field, value]) => ({ field, value: String(value) })),
})
const exact = (v) =>
  address(v) && (!v.includes('/') || Number(v.split('/')[1]) === (isIP(host(v)) === 4 ? 32 : 128))
const matches = (list, nic) => list.includes(nic) || list.includes('!' + nic)

// A shared ingress rule may be reproduced for a single source only when
// all its selectors can be expressed by the closed firewall editor.
function scopedCopy(r, iface, ips, sequence, selected) {
  const keys = [
    'source_net',
    'destination_net',
    'source_port',
    'destination_port',
    'enabled',
    'action',
    'direction',
    'interface',
    'quick',
    'ipprotocol',
    'protocol',
    'sequence',
    'prio_group',
    'description',
    'source_not',
    'destination_not',
    'interfacenot',
  ]
  if (Object.entries(r).some(([k, v]) => !keys.includes(k) && v && v !== '0')) return
  const family = r.ipprotocol === 'inet6' ? 6 : r.ipprotocol === 'inet' ? 4 : 0
  const source = ips.find(
    ([a]) => (contains(r.source_net, a) || (selected && r.source_net === 'any')) && isIP(a) === family,
  )?.[1]
  const protocol = r.protocol?.toLowerCase()
  if (
    !source ||
    !flag(r.quick) ||
    !flag(r.enabled) ||
    r.direction !== 'in' ||
    r.action !== 'pass' ||
    !['tcp', 'udp'].includes(protocol) ||
    !address(r.destination_net, family) ||
    !/^[1-9]\d{0,4}$/.test(r.destination_port) ||
    Number(r.destination_port) > 65535 ||
    (r.source_port && r.source_port !== 'any' && !/^\d+$/.test(r.source_port)) ||
    !sequence ||
    sequence > 999999
  )
    return
  return change('opnsense', 'create', '', {
    direction: 'in',
    interface: iface,
    action: 'pass',
    family: r.ipprotocol,
    source,
    destination: r.destination_net,
    protocol,
    port: r.destination_port,
    sport: r.source_port || 'any',
    enabled: 1,
    position: sequence,
  })
}

export function moveFilters(s, card, from, to, families, body, guests) {
  const { nic } = card
  const opn = s.layers.opnsense
  const old = from.interface?.id,
    target = to.interface?.id
  const { policy, keep } = body
  const preserve = policy === 'preserve'
  const selected = policy === 'selected'
  const writes = policy !== 'network'
  const view = firewallView(s, { addresses: true, names: false })
  const filtered = cardIPs(card).map(host)
  const ips = [],
    dedicated = new Set()
  for (const f of families) {
    const source = unique(filtered.filter((ip) => isIP(ip) === f.family && !/^fe[89ab]/i.test(ip)))
    const ip = host(f.ip)
    if (source.length !== 1 || card.addressIssue || !address(f.oldIP)) continue
    const seen = guests.some((g) =>
      g.cards?.some((c) => c !== card && cardIPs(c).map(host).includes(source[0])),
    )
    if (!seen) {
      dedicated.add(source[0])
      if (ip) ips.push([source[0], ip])
    }
  }
  const replace = new Map(ips)
  const impact = [],
    aliases = [],
    updates = [],
    copies = []
  const moved = new Map(),
    singletons = new Set()
  const dependencies = new Set()
  const tracked = new Set()
  const canEdit =
    opn?.rules && opn.aliases && !Object.keys(s.issues).some((k) => /^opnsense\.(rules|aliases)/.test(k))
  const allowed = (ref) => preserve || (selected && keep.includes(ref))
  const newIPs = families.flatMap((f) => (f.ip ? [host(f.ip)] : []))
  const future = firewallView(
    { ...s, cards: [{ ...card, configured: newIPs, active: null }] },
    { addresses: true, names: false },
  )
  const futureRules = new Map(future.rules.map((r) => [r.ref, r]))
  // Never rewrite shared address lists. For a singleton host, enumerate
  // transitive references before accepting the change.
  for (const a of view.aliases) {
    if (!matches(a.match, nic)) continue
    const item = opn?.aliases?.find((v) => v.ref === a.ref)
    let effect = 'review'
    const reusable = a.reusableFor?.includes(nic) && dedicated.has(host(a.members[0]))
    if (reusable && item) singletons.add(item.raw.name)
    const ip = reusable && replace.get(host(a.members[0]))
    if (canEdit && a.editable && item && ip) {
      const links = aliasLinks(opn, item.raw.name)
      const affected = view.rules.filter((r) => links.includes(r.ref))
      if (
        writes &&
        (preserve ||
          (selected &&
            affected.some((r) => keep.includes(r.ref)) &&
            affected.every((r) => !r.enabled || r.action !== 'PASS' || keep.includes(r.ref))))
      ) {
        aliases.push(change('alias', 'update', a.ref, { members: ip }))
        moved.set(item.raw.name, ip)
        links.forEach((v) => dependencies.add(v))
        effect = 'adapt'
      }
    }
    impact.push({ ref: a.ref, layer: a.layer, type: a.type, effect, links: a.references ?? [] })
  }
  let sequence =
    canEdit && opn.sequence ? Math.max(0, ...opn.rules.map((v) => Number(v.raw.sequence) || 0)) + 1 : 0
  for (const r of view.rules) {
    const remote = r.layer === 'opnsense',
      guest = r.layer === 'guest'
    const row = s.layers[r.layer]?.rules?.[r.position]?.raw
    const before = matches(r.match.source, nic) || matches(r.match.destination, nic)
    const after = futureRules.get(r.ref)
    const next = matches(after.match.source, nic) || matches(after.match.destination, nic)
    const via = dependencies.has(r.ref)
    const ingress = remote && old && split(r.interface).includes(old)
    const destination = remote && target && split(r.interface).includes(target)
    const onNic = guest && (!row.iface || row.iface === nic)
    if (
      !before &&
      !next &&
      !ingress &&
      !destination &&
      !via &&
      !onNic &&
      !(remote && r.interface === 'any')
    )
      continue
    const allow = ['PASS', 'ACCEPT'].includes(r.action)
    let effect = !r.enabled
      ? 'inactive'
      : via
        ? 'indirect'
        : (destination && !ingress) || (next && !before)
          ? 'gain'
          : (before && !next) || ingress
            ? 'loss'
            : 'retain'
    const editable = r.editable && (remote ? canEdit : onNic && !r.macro && r.direction !== 'group')
    const valid =
      editable &&
      !r.sourceNot &&
      !r.destinationNot &&
      !r.interfaceNot &&
      (!remote || !r.interface.includes(','))
    const data = {}
    const local = remote
      ? r.direction === 'in'
        ? 'source'
        : r.direction === 'out'
          ? 'destination'
          : null
      : null
    let scoped = false,
      switchable = false,
      dedicatedRule = false
    if (valid) {
      for (const field of ['source', 'destination']) {
        const val = row[remote ? field + '_net' : field === 'source' ? 'source' : 'dest']
        const ip = exact(val) && replace.get(host(val))
        if ((exact(val) && dedicated.has(host(val))) || (remote && singletons.has(val)))
          dedicatedRule = true
        if (ip) data[field] = ip
        if (ip || (remote && moved.has(val))) {
          scoped = true
          if (local === field) switchable = true
        }
      }
      if (ingress && switchable && target && opn.interfaces.includes(target) && old !== target)
        data.interface = target
    }
    const specific =
      valid && (dedicatedRule || (guest && (row.iface === nic || (!row.iface && s.cards.length === 1))))
    if (writes && r.enabled && allow && !allowed(r.ref) && specific) {
      updates.push(change(r.layer, 'disable', r.ref))
      effect = 'disable'
    } else if (writes && valid && (!allow || allowed(r.ref)) && Object.keys(data).length) {
      updates.push(change(r.layer, 'update', r.ref, data))
      effect = ingress && local && matches(r.match[local], nic) && !data.interface ? 'review' : 'adapt'
    } else if (
      valid &&
      allowed(r.ref) &&
      ingress &&
      (before || (selected && row.source_net === 'any')) &&
      !scoped &&
      target &&
      opn.interfaces.includes(target) &&
      sequence
    ) {
      const copy = scopedCopy(row, target, ips, sequence, selected)
      if (copy) {
        sequence++
        copies.push(copy)
        effect = 'copy'
      }
    }
    if (via && ingress && local && matches(r.match[local], nic) && !data.interface) effect = 'review'
    if (!r.enabled) effect = 'inactive'
    if (selected && keep.includes(r.ref)) {
      check(onNic || (remote && (before || via || effect === 'copy')), 'move_access')
      check(
        allow && r.enabled && ['adapt', 'copy', 'retain', 'indirect'].includes(effect),
        'move_access',
      )
      tracked.add(r.ref)
    }
    impact.push({
      ref: r.ref,
      layer: r.layer,
      effect,
      action: r.action,
      protocol: r.protocol,
      port: r.port,
      source: r.source,
      destination: r.destination,
      interface: r.interface,
      direction: r.direction,
      origin: r.origin,
      position: r.sequence ?? r.position,
    })
  }
  check(
    keep.every((ref) => tracked.has(ref)),
    'move_access',
  )
  const steps = [...copies, ...aliases, ...updates]
  check(steps.length <= 12, 'move_limit')
  // A modified singleton can also be a member of an alias shared by
  // several guests. Make even the unedited intermediate objects visible.
  for (const item of impact) if (dependencies.has(item.ref) && item.type) item.effect = 'indirect'
  const plan = steps.length
    ? prepareFirewall(s, { steps })
    : {
        program: [],
        view: { changes: [], firewall: { warnings: [], risks: [], gaps: Object.keys(s.issues) } },
      }
  return { impact, program: plan.program, changes: plan.view.changes, firewall: plan.view.firewall }
}
