import { createHmac, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { SshError, requireValue as check } from './ssh-keys.mjs'
import { getPve } from './guests.mjs'
import { execute } from './ssh-session.mjs'
import { guestConfig } from './network-read.mjs'
import { address, unique, subnet } from './network-links.mjs'
import { identifier, readError } from './inspection.mjs'

// Private snapshots contain fields needed to compare and reverse operations.
// Only firewallView may turn a snapshot into a tool result. References are
// opaque, stable within this process and are never authority to apply a plan.
const key = randomBytes(32)
export const stamp = (value) =>
  createHmac('sha256', key)
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
const ref = (prefix, ...data) => prefix + stamp(data).slice(0, 12)
const token = (s) => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(s)
export const uuid = (id) =>
  typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)
export const flag = (v) =>
  [true, '1', 1].includes(v) ? true : [false, '0', 0].includes(v) ? false : null
export const split = (s) =>
  String(s ?? '')
    .split(/[,\s]+/)
    .filter(Boolean)
const bounded = (rows, n = 512) => {
  check(
    Array.isArray(rows) && rows.every((r) => r && typeof r === 'object' && !Array.isArray(r)),
    'unsupported',
  )
  check(rows.length <= n, 'limit')
  return rows
}
export function scalar(v) {
  if (v && typeof v === 'object')
    return Object.entries(v)
      .filter(([, opt]) => flag(opt?.selected))
      .map(([k]) => k)
      .join(',')
  return typeof v === 'boolean' ? String(Number(v)) : v == null ? '' : String(v)
}
export function fields(raw) {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), 'unsupported')
  return Object.fromEntries(
    Object.entries(raw)
      .filter(
        ([k]) =>
          !k.startsWith('%') &&
          !k.startsWith('alias_meta_') &&
          ![
            'uuid',
            'sort_order',
            'pf_rules',
            'packets',
            'bytes',
            'states',
            'evaluations',
            'last_match',
          ].includes(k),
      )
      .map(([k, v]) => [k, scalar(v)]),
  )
}
export async function search(call, what, issues) {
  const name = what === 'rules' ? 'filter/searchRule' : 'alias/searchItem'
  const result = await call(name + '?current=1&rowCount=-1' + (what === 'rules' ? '&show_all=1' : ''))
  const rows = bounded(result?.rows, 4096)
  if (rows.length > 512 || result.total == null || Number(result.total) !== rows.length)
    issues['opnsense.' + what] = 'partial'
  return rows.slice(0, 512)
}
export async function opnItem(call, alias, id) {
  check(uuid(id), 'unsupported')
  const result = await call((alias ? 'alias/getItem/' : 'filter/getRule/') + id)
  const data = fields(alias ? result?.alias : result?.rule)
  check(flag(data.enabled) !== null && (alias ? token(data.name) : !!data.action), 'unsupported')
  return data
}
async function opnRead(api, attempt, issues, runtime) {
  const { call, origin, profile } = api
  const defaults = await attempt('opnsense.interfaces', async () => {
    const result = await call('filter/getRule')
    const opts = result?.rule?.interface
    check(opts && typeof opts === 'object', 'unsupported')
    return {
      interfaces: Object.keys(opts).filter(token),
      sequence: Object.hasOwn(result.rule, 'sequence'),
    }
  })
  const rules = await attempt('opnsense.rules', () => search(call, 'rules', issues))
  const aliases = await attempt('opnsense.aliases', () => search(call, 'aliases', issues))
  const out = {
    origin,
    profile,
    interfaces: defaults?.interfaces ?? [],
    rules: rules && [],
    aliases: aliases && [],
  }
  for (const [which, rows] of [
    ['rules', rules],
    ['aliases', aliases],
  ]) {
    const alias = which === 'aliases'
    // GETs only, with bounded concurrency. Keep the order supplied by searchRule.
    for (let start = 0; start < (rows?.length ?? 0); start += 4) {
      const batch = await Promise.all(
        rows.slice(start, start + 4).map(async (row, offset) => {
          const legacy = flag(row.legacy) === true || !!(row.legacy && row.legacy !== '0')
          const system = flag(row.automatic) === true || flag(row.internal) === true
          const id = uuid(row.uuid) ? row.uuid : null
          const data =
            id && !legacy && !system
              ? await attempt('opnsense.' + which + '.details', () => opnItem(call, alias, id))
              : null
          const raw =
            data ||
            fields(
              Object.fromEntries(
                Object.entries(row).filter(([k]) =>
                  [
                    'name',
                    'type',
                    'enabled',
                    'content',
                    'interface',
                    'interfacenot',
                    'direction',
                    'action',
                    'quick',
                    'ipprotocol',
                    'protocol',
                    'source_net',
                    'source_not',
                    'source_port',
                    'destination_net',
                    'destination_not',
                    'destination_port',
                    'sequence',
                    'prio_group',
                    'schedule',
                  ].includes(k),
                ),
              ),
            )
          const kind = legacy ? 'legacy' : system ? 'automatic' : data ? 'api' : 'read_only'
          if (alias && !token(raw.name)) {
            issues['opnsense.aliases.details'] = 'unsupported'
            return null
          }
          const item = {
            id,
            raw,
            kind,
            priority: row.prio_group,
            ref: ref(alias ? 'A' : 'O', origin, id ?? [start + offset, raw]),
          }
          // PF statistics describe a label at read time. Keep changing counters
          // outside the configuration fingerprint used to authorize writes.
          if (!alias) {
            const counts = {}
            for (const k of ['pf_rules', 'packets', 'bytes', 'evaluations', 'states']) {
              const value = row[k]
              if (
                ['string', 'number'].includes(typeof value) &&
                /^\d{1,16}$/.test(String(value)) &&
                Number.isSafeInteger(Number(value))
              ) {
                counts[k === 'pf_rules' ? 'pfRules' : k] = Number(value)
              }
            }
            if (counts.pfRules > 0) runtime[item.ref] = counts
          }
          if (
            alias &&
            token(raw.name) &&
            ['host', 'network'].includes(raw.type) &&
            split(raw.content).some((v) => v.includes('.') && !address(v))
          ) {
            item.table = await attempt('opnsense.tables', async () =>
              bounded((await call('alias_util/list/' + raw.name + '?current=1&rowCount=-1')).rows)
                .map((r) => address(r.ip ?? r.address))
                .filter(Boolean),
            )
          }
          return item
        }),
      )
      out[which].push(...batch.filter(Boolean))
    }
  }
  out.sequence =
    !!defaults?.sequence || !!out.rules?.some((r) => r.kind === 'api' && /^\d+$/.test(r.raw.sequence))
  return out
}
export const pveObjectRef = (layer, name) =>
  name.startsWith('+') ? ref('S', layer, name.slice(1)) : ref('L', layer, name)
export function pveRow(layer, raw, context = '') {
  const { digest, pos, ...content } = raw
  return { ref: ref('P', layer, context, pos, content), raw }
}
export function pveRows(layer, list, context = '') {
  return bounded(list).map((r, i) => {
    check(r.pos === i && typeof r.type === 'string' && typeof r.action === 'string', 'unsupported')
    return pveRow(layer, r, context)
  })
}
export async function readFirewall(client, reading, current, id, policy, guard, loadApi) {
  guard()
  const guest = current.guests.find((g) => g.id === id)
  const bound = reading.guests.get(id)
  check(
    current.name === reading.node &&
      bound &&
      guest?.kind === bound.kind &&
      guest.name === bound.name &&
      (policy.only === undefined || policy.only === id),
    'changed',
  )
  const node = '/nodes/' + reading.node
  const target = await guestConfig(client, node, guest, guard)
  const issues = { ...target.errors }
  const runtime = {}
  const cards = (target.cards ?? []).map(
    ({ nic, firewall, disconnected, configured, active, addressIssue }) => ({
      nic,
      firewall,
      disconnected,
      configured,
      active,
      addressIssue,
    }),
  )
  async function attempt(source, run) {
    guard()
    try {
      return await run()
    } catch (e) {
      issues[source] =
        e instanceof SshError && ['multiple_profiles', 'tls', 'remote'].includes(e.message)
          ? e.message
          : readError(e)
      return null
    } finally {
      guard()
    }
  }
  const layers = {}
  const groups = []
  const paths = { guest: node + '/' + (guest.kind === 'VM' ? 'qemu' : 'lxc') + '/' + id + '/firewall' }
  if (policy.only === undefined)
    Object.assign(paths, { datacenter: '/cluster/firewall', node: node + '/firewall' })
  else issues.scope = 'guest_only'
  for (const [layer, path] of Object.entries(paths)) {
    const read = (part, parse) =>
      attempt(layer + '.' + part, async () => parse(await getPve(client, path + '/' + part)))
    const options = await read('options', (v) => {
      check(v && typeof v === 'object' && !Array.isArray(v), 'unsupported')
      return v
    })
    const rules = await read('rules', (v) => pveRows(layer, v, id))
    const data = (layers[layer] = { path, options, rules, aliases: [], sets: [] })
    if (layer === 'node') continue
    data.aliases = await read('aliases', (v) =>
      bounded(v).map((a) => {
        check(token(a.name) && address(a.cidr), 'unsupported')
        return { name: a.name, cidr: a.cidr }
      }),
    )
    const sets = await read('ipset', (v) => bounded(v, 64))
    for (const { name } of sets ?? []) {
      const members = await attempt(layer + '.sets', async () => {
        check(token(name), 'unsupported')
        return bounded(await getPve(client, path + '/ipset/' + name)).map((m) => ({
          cidr: m.cidr,
          nomatch: flag(m.nomatch),
        }))
      })
      data.sets.push({ name, members })
    }
    if (layer === 'datacenter') {
      for (const { group } of (await read('groups', (v) => bounded(v, 64))) ?? []) {
        const rules = await attempt('datacenter.groupRules', async () => {
          check(token(group), 'unsupported')
          return pveRows('group', await getPve(client, path + '/groups/' + group), group)
        })
        groups.push({ name: group, rules })
      }
    }
  }
  let service = null,
    api
  if (policy.only === undefined) {
    const nft = flag(layers.node.options?.nftables)
    service = await attempt('node.service', async () => {
      const out = await execute(
        client,
        nft
          ? '/usr/bin/systemctl is-active proxmox-firewall.service'
          : '/usr/bin/systemctl is-active pve-firewall.service',
        'config',
        { codes: { 3: 'inactive' } },
      ).catch((e) => {
        if (e.message === 'inactive') return 'inactive'
        throw e
      })
      const state = out.toString().trim()
      return ['active', 'inactive'].includes(state) ? state : 'unknown'
    })
    if (policy.router !== 'off') {
      api = await attempt('opnsense', loadApi)
      if (api) layers.opnsense = await opnRead(api, attempt, issues, runtime)
    } else issues.opnsense = 'off'
  }
  guard()
  return {
    snapshot: {
      id,
      kind: guest.kind,
      name: guest.name,
      version: target.version,
      state: target.state,
      cards,
      layers,
      groups,
      issues,
      service,
    },
    api,
    runtime,
  }
}

export function contains(cidr, ip) {
  if (!address(cidr) || !isIP(ip)) return false
  const [addr, bits] = cidr.split('/')
  if (isIP(addr) !== isIP(ip)) return false
  const mask = '/' + (bits ?? (isIP(ip) === 4 ? 32 : 128))
  return subnet(addr + mask) === subnet(ip + mask)
}
export function aliasLinks(opn, name) {
  const found = new Set([name]),
    refs = new Set()
  for (let size = 0; size !== found.size;) {
    size = found.size
    for (const a of opn.aliases ?? [])
      if (split(a.raw.content).some((v) => found.has(v))) {
        found.add(a.raw.name)
        refs.add(a.ref)
      }
  }
  for (const r of opn.rules ?? [])
    if (
      ['source_net', 'destination_net', 'source_port', 'destination_port'].some((k) =>
        split(r.raw[k]).some((v) => found.has(v)),
      )
    )
      refs.add(r.ref)
  return [...refs]
}
export const cardIPs = (c) => unique([...c.configured, ...(c.active ?? [])].map((v) => v.split('/')[0]))
export function singleIP(cards, nic, family = 4) {
  const card = cards.find((c) => c.nic === nic)
  check(card && !card.addressIssue && !card.disconnected, 'ambiguous_address')
  const ips = cardIPs(card).filter((ip) => isIP(ip) === family && !/^fe[89ab]/i.test(ip))
  check(ips.length === 1, 'ambiguous_address')
  return ips[0]
}

// Resolve only literal networks and known dependencies. Keep a separate
// indication for wildcards, exclusions, DNS, interface networks and cycles.
export function firewallView(s, policy, page = 0, runtime = {}) {
  const { names, addresses, local } = policy
  const { layers, groups, cards, issues, id, kind, service } = s
  const safeName = (v, fallback) => (names && identifier(v) && !policy.sensitive?.(v) && v) || fallback
  const canEditAliases =
    !!layers.opnsense?.aliases &&
    !!layers.opnsense?.rules &&
    !Object.keys(issues).some((k) => /^opnsense\.(rules|aliases)/.test(k))
  const addr = (v) => (address(v) ? (addresses ? v : 'masked') : null)
  const limits = {
    ...issues,
    connectivity: 'not_tested',
    runtime: Object.keys(runtime).length ? 'partial' : 'not_verified',
  }
  const objects = []
  const groupName = (n) => safeName(n, ref('G', n))
  for (const [layer, data] of Object.entries(layers)) {
    if (layer === 'opnsense') {
      for (const item of data.aliases ?? []) {
        const a = item.raw
        const type = [
          'host',
          'network',
          'port',
          'url',
          'urltable',
          'external',
          'geoip',
          'networkgroup',
          'dynipv6host',
        ].includes(a.type)
          ? a.type
          : 'other'
        const list = ['host', 'network', 'port', 'networkgroup'].includes(type) ? split(a.content) : []
        objects.push({
          layer,
          name: a.name,
          ref: item.ref,
          type,
          list,
          enabled: flag(a.enabled),
          table: item.table,
          editable: canEditAliases && item.kind === 'api' && type === 'host' && list.length <= 64,
          references: aliasLinks(data, a.name),
        })
      }
    } else {
      for (const a of data.aliases ?? [])
        objects.push({
          layer,
          name: a.name,
          ref: pveObjectRef(layer, a.name),
          type: 'alias',
          list: [a.cidr],
        })
      for (const set of data.sets)
        objects.push({
          layer,
          name: '+' + set.name,
          ref: pveObjectRef(layer, '+' + set.name),
          type: 'ipset',
          list: (set.members ?? []).map((m) => (m.nomatch ? '!' : '') + m.cidr),
          partial: !set.members,
        })
    }
  }
  function lookup(layer, value) {
    const [, sign, scope, name] = /^(\+?)(?:(dc|guest)\/)?(.+)$/.exec(value) ?? []
    const target = scope === 'dc' ? 'datacenter' : scope === 'guest' ? 'guest' : layer
    return (
      objects.find((o) => o.layer === target && o.name === sign + name) ??
      (!scope && ['guest', 'node', 'group'].includes(layer)
        ? objects.find((o) => o.layer === 'datacenter' && o.name === value)
        : null)
    )
  }
  function resolve(layer, value, seen = new Set()) {
    if (address(value)) return { ips: [value] }
    const obj = lookup(layer, value)
    if (!obj || seen.has(obj) || seen.size > 20) return { ips: [], partial: true }
    seen.add(obj)
    const result = {
      ips: [...(obj.table ?? [])],
      partial: !!obj.partial || !obj.list.length || obj.enabled === false,
    }
    for (const entry of obj.list.slice(0, 512)) {
      const nested = resolve(obj.layer, entry, seen)
      result.ips.push(...nested.ips.slice(0, 512 - result.ips.length))
      if (nested.partial || result.ips.length >= 512 || obj.list.length > 512) result.partial = true
    }
    return result
  }
  const port = (v) => (/^\d{1,5}(?:[:-]\d{1,5})?$/.test(v) ? v : null)
  function display(layer, v, isPort = false) {
    if (!v || v === 'any') return 'any'
    if (split(v).length > 64) limits.fields = 'partial'
    return split(v)
      .slice(0, 64)
      .map((value) => {
        const exclude = value.startsWith('!')
        const t = exclude ? value.slice(1) : value
        const obj = lookup(layer, t)
        return (
          (exclude ? '!' : '') + (obj?.ref || (isPort ? port(t) : addr(t)) || safeName(t, 'unknown'))
        )
      })
      .join(',')
  }
  function match(layer, text, invert = false) {
    if (!text || text === 'any') return [invert ? 'excluded' : 'any']
    const networks = split(text).map((v) => resolve(layer, v))
    const result = cards
      .filter((c) =>
        cardIPs(c).some((ip) => networks.some((r) => r.ips.some((net) => contains(net, ip)))),
      )
      .map((c) => (invert ? '!' : '') + c.nic)
    if (
      networks.some((n) => n.partial) ||
      cards.some((c) => !cardIPs(c).length || c.addressIssue) ||
      !cards.length ||
      invert
    )
      result.push('uncertain')
    return result
  }
  function rule(layer, item, index, group) {
    const { raw: r } = item,
      op = layer === 'opnsense'
    const iface = op ? r.interface : r.iface
    const direction = op ? r.direction : r.type
    const a = op ? r.source_net : r.source,
      b = op ? r.destination_net : r.dest
    const isGroup = direction === 'group'
    const src = match(layer, a, flag(r.source_not)),
      dst = match(layer, b, flag(r.destination_not))
    const num = (v) => (/^\d{1,9}$/.test(v) ? Number(v) : null)
    const proto = String(op ? (r.protocol ?? '') : (r.proto ?? '')).toLowerCase()
    const action = String(r.action).toUpperCase()
    const labels = split(iface).map((v) =>
      /^(?:net\d+|lan|wan|opt\d+)$/.test(v) ? v : safeName(v, ref('I', v)),
    )
    const candidate =
      layer === 'guest'
        ? cards.filter((c) => !iface || iface === c.nic).map((c) => c.nic)
        : unique([...src, ...dst].filter((v) => /^net\d+$/.test(v)))
    return {
      layer,
      group,
      ref: item.ref,
      position: index,
      origin: item.kind ?? 'proxmox',
      enabled: flag(op ? r.enabled : r.enable),
      editable: op
        ? item.kind === 'api' && !issues['opnsense.rules']
        : layer !== 'group' && !r.errors && /^[a-f0-9]{40}$/.test(r.digest),
      direction: ['in', 'out', 'forward', 'group', 'any'].includes(direction) ? direction : 'unknown',
      action: isGroup
        ? groupName(r.action)
        : ['PASS', 'BLOCK', 'MATCH', 'ACCEPT', 'REJECT', 'DROP'].includes(action)
          ? action
          : 'unknown',
      interface: labels.join(',') || 'any',
      protocol: /^(?:tcp|udp|tcp\/udp|icmp|icmpv6|ipv6-icmp|any|esp|ah|sctp|\d{1,3})$/.test(proto)
        ? proto
        : proto
          ? 'other'
          : 'any',
      source: display(layer, a),
      destination: display(layer, b),
      sourcePort: display(layer, op ? r.source_port : r.sport, true),
      port: display(layer, op ? r.destination_port : r.dport, true),
      match: { source: src, destination: dst, cards: candidate },
      ...(r.macro && { macro: safeName(r.macro, 'masked') }),
      ...(r.errors && { invalid: true }),
      ...(op && {
        runtime: runtime[item.ref],
        sequence: num(r.sequence),
        priority: num(item.priority ?? r.prio_group),
        quick: flag(r.quick),
        family: ['inet', 'inet6', 'inet46'].includes(r.ipprotocol) ? r.ipprotocol : 'unknown',
        sourceNot: !!flag(r.source_not),
        destinationNot: !!flag(r.destination_not),
        interfaceNot: !!flag(r.interfacenot),
        scheduled: !!r.schedule,
      }),
      ...(local && { label: String(r.description ?? r.comment ?? '').slice(0, 180) }),
    }
  }
  const levels = {},
    rows = []
  for (const [layer, data] of Object.entries(layers)) {
    if (layer === 'opnsense') {
      levels.opnsense = {
        interfaces: data.interfaces.map((v) =>
          /^(lan|wan|opt\d+)$/.test(v) ? v : safeName(v, ref('I', v)),
        ),
        legacy: data.rules?.some((r) => r.kind === 'legacy') ? 'visible_partial' : 'unknown',
        rollback: 'compensating',
        sequence: data.sequence,
        canEditAliases,
        canCreate: !!data.rules && !issues['opnsense.rules'] && data.interfaces.length > 0,
        ...(local && { origin: data.origin }),
      }
    } else {
      const opt = data.options
      const policy = (v) => (['ACCEPT', 'DROP', 'REJECT'].includes(v) ? v : null)
      const defaults = []
      function option(k, fallback) {
        if (!opt) return null
        if (opt[k] != null) return opt[k]
        if (fallback != null) defaults.push(k)
        return fallback
      }
      levels[layer] = {
        defaults,
        enabled: flag(option('enable', layer === 'node')),
        in: policy(option('policy_in', layer === 'node' ? null : 'DROP')),
        out: policy(option('policy_out', layer === 'node' ? null : 'ACCEPT')),
        forward: policy(opt?.policy_forward),
        ...(layer === 'node' && { nftables: flag(opt?.nftables), service }),
      }
    }
    levels[layer].count = data.rules?.length ?? null
    for (const [i, row] of (data.rules ?? []).entries()) rows.push(rule(layer, row, i))
  }
  for (const g of groups)
    for (const [i, r] of (g.rules ?? []).entries()) rows.push(rule('group', r, i, groupName(g.name)))
  const aliases = objects.map((obj) => {
    const { layer, name, ref: reference, type, enabled, editable, references } = obj
    const solved = resolve(layer, name)
    return {
      layer,
      ref: reference,
      name: safeName(name.replace(/^\+/, ''), reference),
      type,
      enabled,
      editable,
      references,
      members: obj.list.slice(0, 64).map((v) => display(layer, v, type === 'port')),
      partial:
        (type === 'port' ? obj.list.some((v) => !port(v)) : solved.partial) ||
        obj.list.length > 64 ||
        solved.ips.length > 64,
      resolved: addresses ? unique(solved.ips).slice(0, 64) : undefined,
      match: match(layer, name),
      ...(layer === 'opnsense' &&
        type === 'host' && {
          reusableFor: cards
            .filter(
              (c) =>
                enabled &&
                obj.list.length === 1 &&
                isIP(obj.list[0]) &&
                !c.disconnected &&
                !c.addressIssue &&
                cardIPs(c).filter((ip) => isIP(ip) === isIP(obj.list[0])).length === 1 &&
                cardIPs(c).includes(obj.list[0]),
            )
            .map((c) => c.nic),
        }),
    }
  })
  const window = (items) => (page ? items.slice((page - 1) * 60, page * 60) : items)
  const pages = Math.max(1, Math.ceil(Math.max(rows.length, aliases.length) / 60))
  return {
    at: Date.now(),
    id,
    kind,
    state: s.state,
    levels,
    limits,
    exhaustive: false,
    groups: groups.map((g) => groupName(g.name)),
    cards: cards.map((c) => ({
      nic: c.nic,
      firewall: c.firewall,
      disconnected: c.disconnected,
      activation: [
        levels.datacenter?.enabled,
        levels.guest?.enabled,
        c.firewall,
        !c.disconnected,
        service === 'active' ? true : service === 'inactive' ? false : null,
      ].includes(false)
        ? 'disabled'
        : levels.datacenter?.enabled && levels.guest?.enabled && c.firewall && service === 'active'
          ? 'enabled_unverified'
          : 'unknown',
      addresses: addresses ? cardIPs(c) : undefined,
    })),
    rules: window(rows),
    aliases: window(aliases),
    pages,
    page: page || undefined,
    ...(local && { version: stamp(s) }),
  }
}
