import { isIP } from 'node:net'
import { requireValue as check } from './ssh-keys.mjs'
import { guestConfig } from './network-read.mjs'
import { address, subnet } from './network-links.mjs'
import { aliasLinks, singleIP, split, stamp, flag, pveObjectRef } from './firewall-read.mjs'

const layers = ['guest', 'node', 'datacenter', 'opnsense', 'alias']
const operations = ['create', 'update', 'enable', 'disable', 'delete', 'move']
const fields = [
  'direction',
  'action',
  'interface',
  'protocol',
  'source',
  'destination',
  'sport',
  'port',
  'enabled',
  'position',
  'family',
  'name',
  'members',
]
const choice = (values) => ({ type: 'string', enum: values })
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
// Project the same accepted fields onto the sources available for this question.
export function firewallLayers(only, routerAvailable) {
  if (only !== undefined) return ['guest']
  return routerAvailable ? layers : layers.filter((v) => !['opnsense', 'alias'].includes(v))
}
function firewallFields({ only, allowed }) {
  const routerAvailable = allowed.includes('opnsense')
  const keys = routerAvailable
    ? fields
    : fields.filter((v) => !['family', 'name', 'members'].includes(v))
  const change = object({ field: choice(keys), value: { type: 'string' } })
  return {
    id: {
      type: 'integer',
      description: 'VMID déjà examiné par inspect_firewall dans cette demande.',
      ...(only !== undefined && { enum: [only] }),
    },
    steps: {
      type: 'array',
      description: [
        'Lot ordonné de 1 à 12 étapes. ref vide en création, sinon référence exacte relue, une fois par lot. changes vide pour enable, disable et delete. move exige position.',
        'Création de règle avec direction in/out, action, protocol tcp/udp/icmp/any, source et destination IP/CIDR, alias compatible ou any, enabled 0/1. Pour TCP/UDP, port requis et sport facultatif, numériques ou any. @net0 désigne une IP locale unique.',
        only === undefined && 'Pour une carte d’un autre invité autorisé, utilise @VMID/netN.',
        'Proxmox accepte ACCEPT/DROP/REJECT, position finale dès 0, interface netN obligatoire sur invité.',
        routerAvailable &&
          'OPNsense accepte pass/block/reject, interface d’entrée relue obligatoire, position libre dès 1, family inet (défaut) ou inet6 à la création. Réutilise les alias compatibles par référence ou nom. Alias host uniquement, create avec name et members, update remplace members (IP séparées par virgules), delete sans dépendances. Crée avant usage.',
      ]
        .filter(Boolean)
        .join(' '),
      items: object({
        layer: choice(allowed),
        op: choice(operations),
        ref: { type: 'string' },
        changes: { type: 'array', items: change },
      }),
    },
  }
}
export const firewallProposal = [
  'Modifier les règles de pare-feu par invité et les alias hôte OPNsense',
  firewallFields,
  'Relis les pages utiles avant de préparer un seul lot. Respecte les couches proposées et les éléments modifiables. Déduis le sens du trajet, vérifie les autres autorisations et limite la portée, les protocoles et les ports. Ne convertis pas de règle historique.',
]
function exact(o, keys) {
  return (
    o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).length === keys.length &&
    keys.every((k) => Object.hasOwn(o, k))
  )
}
export function validSteps(steps) {
  return (
    Array.isArray(steps) &&
    steps.length > 0 &&
    steps.length <= 12 &&
    steps.every(
      (s) =>
        exact(s, ['layer', 'op', 'ref', 'changes']) &&
        layers.includes(s.layer) &&
        operations.includes(s.op) &&
        typeof s.ref === 'string' &&
        (s.op === 'create' ? s.ref === '' : /^[AOP][a-f0-9]{12}$/.test(s.ref)) &&
        Array.isArray(s.changes) &&
        s.changes.length <= fields.length &&
        new Set(s.changes.map((c) => c?.field)).size === s.changes.length &&
        s.changes.every(
          (c) =>
            exact(c, ['field', 'value']) &&
            fields.includes(c.field) &&
            typeof c.value === 'string' &&
            c.value.length <= 1024 &&
            /^[a-zA-Z0-9@_:./,+-]+$/.test(c.value),
        ),
    )
  )
}
export function validFirewall(args) {
  return exact(args, ['id', 'steps']) && Number.isSafeInteger(args.id) && validSteps(args.steps)
}
const adapter = /^@(?:(\d{3,9})\/)?(net\d{1,3})$/
export async function resolvePeers(client, reading, current, body, guard) {
  const peers = {}
  for (const s of body.steps)
    for (const { field, value } of s.changes) {
      if (!['source', 'destination', 'members'].includes(field)) continue
      for (const entry of value.split(',')) {
        const id = Number(adapter.exec(entry)?.[1])
        if (!id || id === body.id || peers[id]) continue
        const g = reading.guests.get(id)
        check(
          body.only === undefined &&
            g &&
            current.guests.some((r) => r.id === id && r.kind === g.kind && r.name === g.name),
          'changed',
        )
        guard()
        const peer = await guestConfig(
          client,
          '/nodes/' + reading.node,
          current.guests.find((row) => row.id === id),
          guard,
        )
        check(peer.version && peer.cards, 'changed')
        peers[id] = { version: peer.version, cards: peer.cards }
      }
    }
  return peers
}
function integer(v, min, max) {
  check(/^(?:0|[1-9]\d*)$/.test(v) && Number(v) >= min && Number(v) <= max, 'firewall_value')
  return Number(v)
}
const text = (v) => v || 'any'
function describe(layer, row, pos) {
  if (!row) return null
  const r = row.raw
  if (layer === 'alias') return r.name + ' = ' + split(r.content).join(', ')
  const op = layer === 'opnsense'
  const src = op ? r.source_net : r.source,
    dst = op ? r.destination_net : r.dest
  const common = [
    op ? 'seq ' + (r.sequence ?? '?') : 'n° ' + pos,
    flag(op ? r.enabled : r.enable) ? 'ON' : 'OFF',
    r.action,
    op ? r.direction : r.type,
    (flag(r.interfacenot) ? '!' : '') + text(op ? r.interface : r.iface),
    r.ipprotocol,
    text(op ? r.protocol : r.proto),
    r.macro,
    (flag(r.source_not) ? '!' : '') + text(src) + ' · ' + text(op ? r.source_port : r.sport),
    '→',
    (flag(r.destination_not) ? '!' : '') + text(dst) + ' · ' + text(op ? r.destination_port : r.dport),
    op && flag(r.quick) && 'quick',
    r.schedule && 'schedule',
    r.gateway && 'gateway',
  ]
  return common.filter(Boolean).join(' ')
}
export function prepareFirewall(s, body, peers = {}) {
  check(s.version && validSteps(body.steps), 'firewall_value')
  const inventory = structuredClone(s.layers)
  const program = [],
    changes = [],
    risks = new Set(),
    nics = new Set()
  const labels = {
    guest: 'Proxmox · ' + s.kind + ' ' + s.id,
    node: 'Proxmox · Nœud',
    datacenter: 'Proxmox · Datacenter',
    opnsense: 'OPNsense',
    alias: 'OPNsense · Alias',
  }
  const opn = inventory.opnsense
  const touched = new Set()
  const warnings = []
  function ip(v, family) {
    const match = adapter.exec(v)
    if (!match) return v
    const id = Number(match[1] ?? s.id)
    const cards = id === s.id ? s.cards : peers[id]?.cards
    check(cards, 'ambiguous_address')
    nics.add(id + '/' + match[2])
    return singleIP(cards, match[2], family)
  }
  for (const [index, entry] of body.steps.entries()) {
    const { layer, op, ref } = entry
    const alias = layer === 'alias',
      remote = alias || layer === 'opnsense',
      create = op === 'create'
    const scope = remote ? opn : inventory[layer]
    const rows = alias ? scope?.aliases : scope?.rules
    check(
      rows && (!remote || !s.issues['opnsense.' + (alias ? 'aliases' : 'rules')]),
      'firewall_unavailable',
    )
    const pos = create ? -1 : rows.findIndex((r) => r.ref === ref)
    check(create || pos >= 0, 'stale')
    const before = rows[pos]
    const r = before?.raw
    check(
      !before || (remote ? before.kind === 'api' : !r.errors && /^[a-f0-9]{40}$/.test(r.digest)),
      'firewall_readonly',
    )
    check(!ref || !touched.has(ref), 'firewall_duplicate')
    if (ref) touched.add(ref)
    const input = Object.fromEntries(entry.changes.map((c) => [c.field, c.value]))
    const only = (...keys) =>
      check(
        Object.keys(input).every((k) => keys.includes(k)),
        'firewall_value',
      )
    if (['delete', 'disable', 'enable'].includes(op)) only()
    if (op === 'move') {
      only('position')
      check(input.position !== undefined, 'firewall_value')
    }
    const patch = {}
    let to = pos,
      dependencies = []
    if (alias) {
      check(['create', 'update', 'delete'].includes(op), 'firewall_value')
      only(...(create ? ['name', 'members'] : ['members']))
      check(
        opn.rules && !Object.keys(s.issues).some((k) => /^opnsense\.(rules|aliases)/.test(k)),
        'firewall_unavailable',
      )
      if (create) {
        check(
          input.name && /^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(input.name) && !/^any$/i.test(input.name),
          'firewall_value',
        )
        check(!rows.some((a) => a.raw.name.toLowerCase() === input.name.toLowerCase()), 'conflict')
        Object.assign(patch, {
          name: input.name,
          type: 'host',
          enabled: '1',
          description: 'PiVErt - ' + s.kind + ' ' + s.id,
        })
      } else {
        // A truncated member list cannot serve as the basis for a replacement.
        check(r.type === 'host' && split(r.content).length <= 64, 'firewall_readonly')
        dependencies = aliasLinks(opn, r.name)
        if (op === 'delete') check(!dependencies.length, 'alias_in_use')
        if (dependencies.length) risks.add('dependencies')
      }
      if (op !== 'delete') {
        check(input.members, 'firewall_value')
        const ips = input.members.split(',').map((v) => ip(v, 4))
        check(
          ips.length <= 64 &&
            ips.every((v) => isIP(v) && !v.includes('%')) &&
            new Set(ips).size === ips.length,
          'firewall_value',
        )
        patch.content = ips.join('\n')
      }
      risks.add('alias')
    } else {
      only(
        'action',
        'direction',
        'protocol',
        'interface',
        'source',
        'destination',
        'sport',
        'port',
        'enabled',
        'position',
        'family',
      )
      if (create) {
        if (['tcp', 'udp'].includes(input.protocol)) check(input.port, 'firewall_value')
        for (const k of ['action', 'direction', 'protocol', 'source', 'destination', 'enabled'])
          check(input[k] !== undefined, 'firewall_value')
        if (layer === 'guest' || remote) check(input.interface, 'interface')
        if (remote)
          Object.assign(patch, {
            quick: '1',
            ipprotocol: input.family ?? 'inet',
            description: 'PiVErt - ' + s.kind + ' ' + s.id,
          })
        else patch.comment = 'PiVErt - ' + s.kind + ' ' + s.id
      }
      if (input.family !== undefined)
        check(remote && create && ['inet', 'inet6'].includes(input.family), 'firewall_value')
      if (op === 'enable' || op === 'disable') input.enabled = op === 'enable' ? '1' : '0'
      if (input.enabled !== undefined) {
        check(['1', '0'].includes(input.enabled), 'firewall_value')
        patch[remote ? 'enabled' : 'enable'] = remote ? input.enabled : Number(input.enabled)
      }
      if (input.action !== undefined) {
        check(
          (remote ? ['pass', 'block', 'reject'] : ['ACCEPT', 'DROP', 'REJECT']).includes(input.action),
          'firewall_value',
        )
        patch.action = input.action
      }
      if (input.direction !== undefined) {
        check(['in', 'out'].includes(input.direction), 'firewall_value')
        patch[remote ? 'direction' : 'type'] = input.direction
      }
      if (input.interface !== undefined) {
        const iface = input.interface
        if (remote) check(scope.interfaces.includes(iface), 'interface')
        else if (layer === 'guest')
          check(
            s.cards.some((c) => c.nic === iface),
            'interface',
          )
        else check(/^[A-Za-z][A-Za-z0-9_.-]{0,14}$/.test(iface), 'interface')
        patch[remote ? 'interface' : 'iface'] = iface
      }
      if (r?.type === 'group' || r?.macro)
        check(['move', 'delete', 'enable', 'disable'].includes(op), 'firewall_readonly')
      if (input.protocol !== undefined) {
        check(['tcp', 'udp', 'icmp', 'any'].includes(input.protocol), 'firewall_value')
        patch[remote ? 'protocol' : 'proto'] = remote
          ? input.protocol === 'any'
            ? 'any'
            : input.protocol.toUpperCase()
          : input.protocol === 'any'
            ? null
            : input.protocol
      }
      const proto = (input.protocol ?? r?.protocol ?? r?.proto ?? '').toLowerCase()
      for (const field of ['port', 'sport']) {
        const k = remote
          ? field === 'port'
            ? 'destination_port'
            : 'source_port'
          : field === 'port'
            ? 'dport'
            : 'sport'
        const v = input[field]
        if (v !== undefined) {
          if (v !== 'any') integer(v, 1, 65535)
          patch[k] = v === 'any' ? (remote ? '' : null) : v
        }
        if ((v !== undefined || input.protocol !== undefined) && !['tcp', 'udp'].includes(proto))
          check(!textPort(v ?? r?.[k]), 'firewall_value')
      }
      const family = (patch.ipprotocol ?? r?.ipprotocol) === 'inet6' ? 6 : 4
      for (const field of ['source', 'destination']) {
        if (input[field] === undefined) continue
        const v = ip(input[field], family)
        const k = remote ? field + '_net' : field === 'source' ? 'source' : 'dest'
        if (v === 'any') patch[k] = remote ? 'any' : null
        else if (address(v)) {
          check(!remote || isIP(v.split('/')[0]) === family, 'firewall_value')
          if (v.includes('/')) {
            const [base, mask] = v.split('/')
            const full = isIP(base) === 4 ? 32 : 128
            check(
              subnet(v)?.split('/')[0] === subnet(base + '/' + full)?.split('/')[0] && Number(mask) > 0,
              'firewall_value',
            )
          }
          patch[k] = v
        } else if (remote) {
          const a = opn.aliases?.find((a) => a.ref === v || a.raw.name === v)
          check(
            a?.kind === 'api' &&
              flag(a.raw.enabled) &&
              ['host', 'network', 'networkgroup'].includes(a.raw.type),
            'firewall_alias',
          )
          patch[k] = a.raw.name
          dependencies.push(a.ref)
        } else {
          const sources = [...new Set([layer, 'datacenter'])].filter((key) => inventory[key])
          const matches = sources.flatMap((layer) => {
            const d = inventory[layer]
            return [
              ...(d.aliases ?? []).map((a) => a.name),
              ...d.sets.filter((a) => a.members).map((a) => '+' + a.name),
            ].map((name) => ({ name, layer, ref: pveObjectRef(layer, name) }))
          })
          const resolved = matches.filter((o) => o.name === v || o.ref === v)
          check(
            resolved.length === 1 && matches.filter((o) => o.name === resolved[0].name).length === 1,
            'firewall_alias',
          )
          patch[k] = resolved[0].name
        }
      }
      if (remote) {
        if (input.position !== undefined)
          check(opn.sequence && (create || r.sequence !== undefined), 'firewall_readonly')
        if (create && !opn.sequence) risks.add('implicit_order')
        if (input.position !== undefined || (create && opn.sequence)) {
          const seq =
            input.position !== undefined
              ? integer(input.position, 1, 999999)
              : Math.max(0, ...rows.map((a) => Number(a.raw.sequence) || 0)) + 1
          check(
            seq <= 999999 && !rows.some((a) => a !== before && Number(a.raw.sequence) === seq),
            'firewall_position',
          )
          patch.sequence = String(seq)
        }
      } else
        to =
          input.position === undefined
            ? create
              ? 0
              : pos
            : integer(input.position, 0, rows.length - (create ? 0 : 1))
      if (layer === 'guest') {
        const nic = patch.iface ?? r?.iface
        if (nic) nics.add(s.id + '/' + nic)
        if (
          !flag(inventory.datacenter?.options?.enable) ||
          !flag(scope.options?.enable) ||
          s.cards.some((c) => (!nic || nic === c.nic) && !c.firewall) ||
          s.service !== 'active'
        )
          risks.add('inactive')
      } else if (!remote) risks.add('shared')
      if (op === 'move' || create || input.position !== undefined) risks.add('order')
      const next = { ...r, ...patch }
      if (op !== 'delete' && flag(remote ? next.enabled : next.enable)) {
        if (['ACCEPT', 'pass'].includes(next.action)) risks.add('allow')
        if (['DROP', 'block', 'REJECT', 'reject'].includes(next.action)) risks.add('deny')
      }
      if (op === 'disable' || op === 'delete') risks.add('fallback')
    }
    const after =
      op === 'delete'
        ? null
        : {
            ...before,
            ref: ref || '+' + (index + 1),
            kind: before?.kind ?? 'api',
            raw: { ...r, ...patch },
          }
    if (!create && after && to === pos)
      check(
        Object.entries(patch).some(([k, v]) => String(r[k] ?? '') !== String(v ?? '')),
        'unchanged',
      )
    if (remote) risks.add('reload')
    if (!create) rows.splice(pos, 1)
    if (after) rows.splice(remote ? (create ? rows.length : pos) : to, 0, after)
    const field =
      index +
      1 +
      ' · ' +
      labels[layer] +
      ' · ' +
      (ref || '+') +
      (dependencies.length ? ' · ↔ ' + dependencies.join(', ') : '')
    changes.push({
      field,
      operation: op,
      before: describe(layer, before, pos),
      after: describe(layer, after, to),
    })
    program.push({ layer, op, ref, pos, to, patch, before, after })
  }
  const remote = risks.has('reload')
  if (remote) warnings.push(opn.origin)
  const gaps = Object.keys(s.issues)
  return {
    program,
    guard: stamp([s, peers, program]),
    view: {
      guest: s.id,
      kind: s.kind,
      name: s.name,
      nic: [...nics].join(', ') || undefined,
      changes,
      action: 'firewall',
      stages: ['checks', 'execute', ...(remote ? ['reload'] : []), 'verify'],
      firewall: { warnings, risks: [...risks], gaps },
    },
  }
}
function textPort(v) {
  return v && v !== 'any'
}
