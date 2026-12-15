// The model describes desired fields, never an executable or a command line.
// Resolve resources on the live node and discover PUT options on its installed
// PVE version. Configuration, schema text and digests stay in this process.
import { isIP } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { getPve, powerState, bridgeName } from './guests.mjs'
import { execute, quote } from './ssh-session.mjs'
import { step, progress } from './activity.mjs'
import { stamp, flag } from './firewall-read.mjs'
import { identifier, readError } from './inspection.mjs'
import { address } from './network-links.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

const resource = {
  type: 'string',
  description: 'Chemin relatif retourné par inspect_proxmox, sans /nodes ni nom de nœud.',
}
export const configRead = {
  resources: {
    type: 'array',
    items: resource,
    description: '[] pour découvrir les ressources. Sinon 1 à 64 chemins.',
  },
}
export const configProposal = [
  'Appliquer ensemble des changements de configuration Proxmox sur le nœud, les CT et les VM',
  {
    changes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['resource', 'field', 'value'],
        properties: {
          resource,
          field: {
            type: 'string',
            description:
              'Option de la ressource. Pour une propriété composée, indique le sous-champ précis, p. ex. net2.bridge, net1.ip ou ipconfig0.gw.',
          },
          value: {
            type: ['string', 'null'],
            description:
              'Valeur finale en texte, y compris les nombres. Booléens 1/0. null retire explicitement le réglage.',
          },
        },
      },
    },
  },
  'Un plan, plusieurs ressources. Les options non citées sont conservées. Utilise inspect_proxmox pour connaître les champs et les cartes. Groupe par ressource dans l’ordre voulu, sans doublon. Le plan ne modifie que Proxmox. Les modifications de bridge gardent la MAC et les autres options. Aucun changement de routage, NAT ou filtrage implicite.',
]

const guestPath = /^(lxc|qemu)\/([1-9]\d{2,8})\/(config|firewall\/options)$/
const nodePaths = ['config', 'dns', 'time', 'firewall/options']
const validPath = (p) => typeof p === 'string' && (nodePaths.includes(p) || guestPath.test(p))
const option = /^[a-z][a-z0-9_-]{0,47}(?:\.[a-z][a-z0-9_-]{0,31})?$/
const text = (v) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= 512 &&
  v === v.trim() &&
  !/[\p{Cc}\p{Cf}]/u.test(v)

export function validConfigRead(args) {
  return (
    args &&
    Object.keys(args).length === 1 &&
    Array.isArray(args.resources) &&
    args.resources.length <= 64 &&
    args.resources.every(validPath)
  )
}
export function validConfigProposal(args) {
  const rows = args.changes
  if (Object.keys(args).length !== 1 || !Array.isArray(rows) || !rows.length || rows.length > 256)
    return false
  const seen = new Set()
  for (const row of rows) {
    if (
      !row ||
      Object.keys(row).length !== 3 ||
      !validPath(row.resource) ||
      typeof row.field !== 'string' ||
      !option.test(row.field) ||
      (row.value !== null && !text(row.value))
    )
      return false
    const key = row.resource + '/' + row.field
    if (seen.has(key)) return false
    seen.add(key)
  }
  return new Set(rows.map((r) => r.resource)).size <= 64
}

export function resolveResource(reading, path, only) {
  check(validPath(path), 'pve_path')
  const match = guestPath.exec(path)
  const guest = match && reading.guests.get(Number(match[2]))
  if (match) check(guest?.kind === (match[1] === 'lxc' ? 'CT' : 'VM'), 'changed')
  check(only === undefined || (guest?.kind === 'CT' && guest.id === only), 'pve_path')
  const id = guest?.id
  return {
    path,
    guest,
    id,
    type: match?.[3] ?? path,
    api: '/nodes/' + reading.node + '/' + path,
    ref: guest ? guest.kind + ' ' + id + (match[3] === 'config' ? '' : ' · ' + match[3]) : path,
  }
}

// Expose typed scalars and structured network properties. Never pass through
// arbitrary config text, arguments, storage paths, credentials or hook scripts.
const reserved =
  /^(?:delete|digest|node|vmid|force|revert|skiplock|lock|background_delay|pending|current|template|unprivileged|target|pool|upgrade|reboot|running|live-restore|autostart|quiet|output-format|noproxy|protected|protection|destroy-unreferenced-disks|unlink|purge|experimental|unique|human-readable|noborder|noheader)$|password|token|key(?!board)|secret|cert|script|hook|args|credential|^unused|^serial|^hostpci|^usb|^dev\d|^mp\d|^lxc|^rootfs|^efidisk|^(?:scsi|ide|sata|virtio)\d/
const compound = /^(?:net|ipconfig)\d{1,3}$/
const addresses = /^(?:dns[123]|nameserver|ip|ip6|gw|gw6)$/
const named = /^(?:hostname|name|search|searchdomain|tags|bridge)$/
const scalar =
  /^(?:timezone|keyboard|startup|boot|bios|ostype|arch|cpu|cores|memory|machine|scsihw|hotplug|vga|agent|features|affinity|log_level_in|log_level_out|policy_in|policy_out|policy_forward|log_level_forward|macfilter|ebtables|rate_limit)$/
const connectionFields = ['tag', 'trunks', 'rate', 'mtu', 'firewall', 'link_down']
function children(key, guest, policy) {
  if (!guest || !compound.test(key)) return []
  const network = key.startsWith('net')
  return [
    ...(network ? connectionFields : []),
    ...(network && policy.names ? ['bridge'] : []),
    ...(network && guest.kind === 'VM' ? ['queues'] : []),
    ...(policy.addresses && (guest.kind === 'CT' || !network) ? ['ip', 'gw', 'ip6', 'gw6'] : []),
  ]
}
async function options(client, item, policy) {
  const data = await execute(
    client,
    '/usr/bin/pvesh usage ' + quote(item.api) + ' --command set --verbose 1',
    'pve_schema',
    { limit: 512 * 1024 },
  )
  const opts = new Map()
  const flags = new Set()
  for (const [, name, format] of data
    .toString()
    .matchAll(/^\s*--([a-z][a-z0-9_-]*(?:\[n\])?)\s+([^\r\n]+)/gm)) {
    flags.add(name)
    if (reserved.test(name)) continue
    const type = /^(?:<)?(boolean|integer|number)\b/.exec(format)?.[1]
    if (name === 'net[n]' || name === 'ipconfig[n]' || compound.test(name)) {
      if (item.guest && item.type === 'config') opts.set(name, 'properties')
    } else if (
      type ||
      scalar.test(name) ||
      (policy.names && named.test(name)) ||
      (policy.addresses && addresses.test(name))
    )
      opts.set(name, type ?? 'string')
  }
  check(flags.size, 'pve_schema')
  return { opts, digest: flags.has('digest'), reset: flags.has('delete') }
}
const optionType = (schema, k) => schema.opts.get(k) ?? schema.opts.get(k.replace(/\d+$/, '[n]'))
function split(value) {
  const fields = new Map()
  if (value == null) return fields
  for (const part of String(value).split(',')) {
    const m = /^([\w-]+)=(.+)$/.exec(part)
    check(m && !fields.has(m[1]) && text(m[2]), 'config')
    fields.set(m[1], m[2])
  }
  return fields
}
const join = (fields) => [...fields].map(([k, v]) => k + '=' + v).join(',') || null
function normalize(v, type) {
  if (v == null) return null
  if (type === 'boolean' && typeof v === 'boolean') return v ? '1' : '0'
  if (type === 'properties') return join(new Map([...split(v)].sort(([a], [b]) => a.localeCompare(b))))
  return String(v)
}
function visible(value, type) {
  if (value == null) return null
  const v = normalize(value, type)
  if (!text(v) || /password|secret|token|private.key|api.key|(?:sk|ghp)-|[a-z0-9]{40,}/i.test(v))
    return null
  if (type === 'integer' || type === 'number' || type === 'boolean')
    return /^-?\d+(?:\.\d+)?$/.test(v) ? v : null
  return /^[\w.,:/;=+ -]+$/.test(v) ? v : null
}
function project(item, cfg, schema, policy) {
  const values = {}
  for (const [k, v] of Object.entries(cfg)) {
    const type = optionType(schema, k)
    if (!type) continue
    if (type !== 'properties') {
      const value = visible(v, type)
      if (value !== null) values[k] = value
      continue
    }
    const parts = split(v)
    values[k] = Object.fromEntries(
      children(k, item.guest, policy).map((field) => [field, visible(parts.get(field), 'string')]),
    )
    if (policy.names && parts.has('name')) values[k].name = identifier(parts.get('name'))
    if (policy.addresses) {
      const mac = [...parts.values()].find((s) => /^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(s))
      if (mac) values[k].mac = mac
    }
  }
  return { resource: item.path, values, fields: Object.fromEntries(schema.opts), reset: schema.reset }
}
function identify(current, item) {
  if (!item.guest) return
  const g = current.guests.find((g) => g.id === item.id)
  check(g && g.kind === item.guest.kind && g.name === item.guest.name, 'changed')
  return g.status
}
async function read(client, item, schema, current = false) {
  const cfg = await getPve(client, item.api, current ? ' --current 1' : '')
  check(
    cfg && typeof cfg === 'object' && !Array.isArray(cfg) && !cfg.lock && !flag(cfg.template),
    'config',
  )
  if (schema.digest)
    check(typeof cfg.digest === 'string' && /^[a-f0-9]{40,64}$/.test(cfg.digest), 'stale')
  // The node clock advances during review. Only the zone is configuration.
  if (item.path === 'time') {
    check(text(cfg.timezone), 'config')
    return { timezone: cfg.timezone, digest: cfg.digest }
  }
  return cfg
}
const version = (cfg, state, schema) =>
  stamp([cfg, state, [...schema.opts], schema.digest, schema.reset])

export async function inspectProxmox(client, reading, current, paths, policy, versions, guard) {
  check(current.name === reading.node, 'changed')
  if (!paths.length) {
    const guests = current.guests.filter(
      (g) =>
        (policy.only == null || policy.only === g.id) &&
        g.kind === reading.guests.get(g.id)?.kind &&
        reading.guests.get(g.id).name === g.name,
    )
    const resources = policy.only == null ? [...nodePaths] : []
    for (const g of guests.slice(0, 512)) {
      const root = (g.kind === 'CT' ? 'lxc/' : 'qemu/') + g.id
      resources.push(root + '/config', root + '/firewall/options')
    }
    return { at: Date.now(), resources, truncated: guests.length > 512 }
  }
  const items = [...new Set(paths)].map((p) => resolveResource(reading, p, policy.only))
  const configurations = []
  const schemas = new Map()
  for (const item of items) {
    guard()
    versions.delete(item.path)
    try {
      const state = identify(current, item)
      const key = item.path.replace(/\/\d+\//, '/')
      if (!schemas.has(key)) schemas.set(key, await options(client, item, policy))
      const schema = schemas.get(key)
      const cfg = await read(client, item, schema)
      configurations.push({ ...project(item, cfg, schema, policy), state })
      versions.set(item.path, version(cfg, state, schema))
    } catch (e) {
      if (!(e instanceof SshError)) throw e
      configurations.push({
        resource: item.path,
        error: e.message === 'pve_schema' ? e.message : readError(e),
      })
      versions.set(item.path, null)
    }
  }
  return { at: Date.now(), configurations }
}

function validateValue(k, v, type) {
  if (v === null) return
  check(text(v) && !v.startsWith('--'), 'pve_value')
  if (type === 'boolean') check(/^[01]$/.test(v), 'pve_value')
  if (type === 'integer') check(/^-?\d+$/.test(v), 'pve_value')
  if (type === 'number') check(/^-?\d+(\.\d+)?$/.test(v), 'pve_value')
  if (k === 'bridge') check(bridgeName(v), 'pve_value')
  if (/^dns[123]$/.test(k)) check(isIP(v), 'pve_value')
  if (k === 'ip' || k === 'ip6')
    check(
      ['dhcp', 'manual', ...(k === 'ip6' ? ['auto'] : [])].includes(v) ||
        (v.includes('/') && address(v, k === 'ip' ? 4 : 6)),
      'pve_value',
    )
  if (k === 'gw' || k === 'gw6') check(isIP(v) === (k === 'gw' ? 4 : 6), 'pve_value')
  if (k === 'tag') check(/^\d{1,4}$/.test(v) && Number(v) >= 1 && Number(v) <= 4094, 'pve_value')
  if (k === 'rate') check(/^\d+(\.\d+)?$/.test(v), 'pve_value')
  if (k === 'queues' || k === 'mtu') check(/^\d+$/.test(v), 'pve_value')
  if (k === 'link_down' || k === 'firewall') check(/^[01]$/.test(v), 'pve_value')
}

function expand(item, cfg, schema, policy, rows) {
  const before = new Map(),
    after = new Map(),
    changes = []
  for (const { field, value } of rows) {
    const [key, child] = field.split('.')
    const type = optionType(schema, key)
    check(type && (type === 'properties') === !!child, 'pve_option')
    let from = normalize(cfg[key], type)
    let next = value
    if (child) {
      check(children(key, item.guest, policy).includes(child), 'pve_option')
      check(cfg[key] != null || (/^ipconfig\d+$/.test(key) && cfg['net' + key.slice(8)]), 'pve_option')
      const parts = split(after.has(key) ? after.get(key) : cfg[key])
      from = parts.get(child) ?? null
      check(value === null || !/[,=]/.test(value), 'pve_value')
      validateValue(child, value, 'string')
      if (value === null) parts.delete(child)
      else parts.set(child, value)
      next = join(parts)
    } else {
      validateValue(key, value, type)
      check(from === null || visible(from, type) !== null, 'pve_option')
    }
    if (from === value) continue
    // Both directions must be expressible, including removing a new option.
    check(item.path === 'dns' || schema.reset || (next !== null && cfg[key] != null), 'pve_reset')
    before.set(key, type === 'properties' ? (cfg[key] ?? null) : normalize(cfg[key], type))
    after.set(key, next)
    changes.push({ field: item.ref + ' · ' + field, before: from, after: value })
  }
  // The DNS endpoint replaces the full resolver configuration. Preserve
  // unedited values locally even when their disclosure is not authorized.
  if (item.path === 'dns' && changes.length) {
    for (const key of ['search', 'dns1', 'dns2', 'dns3']) {
      if (before.has(key)) continue
      before.set(key, cfg[key] ?? null)
      after.set(key, cfg[key] ?? null)
    }
    for (const settings of [before, after]) {
      check(text(settings.get('search')), 'pve_reset')
      check(!settings.get('dns2') || settings.get('dns1'), 'pve_value')
      check(!settings.get('dns3') || settings.get('dns2'), 'pve_value')
    }
  }
  return { before, after, changes }
}

function matches(cfg, fields, schema) {
  return [...fields].every(([key, v]) => {
    const type = optionType(schema, key)
    return normalize(cfg[key], type) === normalize(v, type)
  })
}
async function write(client, item, schema, cfg, edits) {
  const args = [],
    remove = []
  if (schema.digest) args.push('--digest ' + cfg.digest)
  for (const [k, v] of edits) {
    if (v === null) remove.push(k)
    else args.push('--' + k + ' ' + quote(v))
  }
  if (remove.length && item.path !== 'dns') args.push('--delete ' + quote(remove.join(',')))
  await execute(client, '/usr/bin/pvesh set ' + quote(item.api) + ' ' + args.join(' '), 'edit', {
    timeout: 120000,
  })
}

async function bridges(client, node, destinations) {
  if (!destinations.length) return []
  const list = await getPve(client, '/nodes/' + node + '/network')
  check(Array.isArray(list), 'config')
  return [...new Set(destinations)].map((name) => {
    const rows = list.filter(
      (b) => b.iface === name && ['bridge', 'OVSBridge'].includes(b.type) && flag(b.active),
    )
    check(rows.length === 1, 'pve_bridge')
    const b = rows[0]
    return [b.iface, b.type, b.bridge_ports, b.bridge_vlan_aware, b.cidr, b.gateway]
  })
}

export async function proxmoxPlan({ client, reading, current, body, authorize, evidence, reconnect }) {
  const { policy, versions } = evidence
  check(current.name === reading.node && validConfigProposal({ changes: body.changes }), 'changed')
  const grouped = Map.groupBy(body.changes, (row) => row.resource)
  const jobs = [],
    schemas = new Map(),
    guards = []
  const destinations = body.changes
    .filter((c) => c.field.endsWith('.bridge') && c.value)
    .map((c) => c.value)
  for (const [path, rows] of grouped) {
    authorize()
    const item = resolveResource(reading, path, policy.only)
    const state = identify(current, item)
    const key = item.path.replace(/\/\d+\//, '/')
    if (!schemas.has(key)) schemas.set(key, await options(client, item, policy))
    const schema = schemas.get(key)
    const cfg = await read(client, item, schema)
    const hash = version(cfg, state, schema)
    if (versions.has(path)) check(versions.get(path) === hash, 'stale')
    guards.push([path, hash])
    const diff = expand(item, cfg, schema, policy, rows)
    if (!diff.changes.length) continue
    const guestConfig = item.guest && item.type === 'config'
    if (guestConfig) {
      check(schema.digest, 'pve_schema')
      check(matches(await read(client, item, schema, true), diff.before, schema), 'pve_pending')
    }
    jobs.push({ item, state, schema, hash, guestConfig, ...diff })
  }
  check(jobs.length, 'unchanged')
  authorize()
  const networks = await bridges(client, reading.node, destinations)
  const view = {
    node: reading.node,
    scope: reading.scope,
    action: 'proxmox_config',
    stages: ['checks', 'execute', 'verify'],
    changes: jobs.flatMap((j) => j.changes),
  }
  const guard = stamp([networks, guards])
  async function live(job) {
    authorize()
    if (job.item.guest) check((await powerState(client, job.item.guest)) === job.state, 'stale')
    const cfg = await read(client, job.item, job.schema)
    return { cfg, hash: version(cfg, job.state, job.schema) }
  }
  async function verify(job, target) {
    const { item, schema } = job
    if (!job.guestConfig) return
    for (let i = 0; i < 3; i++) {
      if (i) await delay(350 * i)
      authorize()
      if (matches(await read(client, item, schema, true), target, schema)) return
    }
    throw new SshError('pve_pending')
  }
  async function run() {
    const reports = jobs.map(({ item }, i) => ({
      index: i + 1,
      layer: 'proxmox',
      ref: item.ref,
      op: 'update',
      state: 'skipped',
    }))
    const undo = []
    try {
      step('execute')
      for (const [i, job] of jobs.entries()) {
        const { item, schema, after } = job
        const record = reports[i]
        record.state = 'checking'
        progress(reports)
        const prior = await live(job)
        check(prior.hash === job.hash, 'stale')
        authorize()
        record.state = 'uncertain'
        progress(reports)
        let failure
        try {
          await write(client, item, schema, prior.cfg, after)
        } catch (e) {
          failure = e
        }
        const next = await live(job)
        if (next.hash === prior.hash) record.state = 'failed'
        else if (!failure && matches(next.cfg, after, schema)) {
          record.state = 'written'
          undo.push({ job, record, hash: next.hash })
        }
        if (failure) throw failure
        check(record.state === 'written', 'unverified')
        await verify(job, after)
        record.state = 'verified'
        progress(reports)
      }
      step('verify')
      for (const { job, hash } of undo) {
        check((await live(job)).hash === hash, 'stale')
        await verify(job, job.after)
      }
      if (networks.length) {
        check(stamp(await bridges(client, reading.node, destinations)) === stamp(networks), 'stale')
        await reconnect()
      }
      return { status: 'verified', reports }
    } catch (e) {
      for (const r of reports) if (r.state === 'checking') r.state = 'failed'
      step('rollback')
      for (const { job, record, hash } of undo.reverse()) {
        try {
          const current = await live(job)
          check(current.hash === hash, 'stale')
          authorize()
          await write(client, job.item, job.schema, current.cfg, job.before)
          check(matches((await live(job)).cfg, job.before, job.schema), 'unverified')
          await verify(job, job.before)
          record.state = 'restored'
        } catch {
          record.state = 'rollback_failed'
        }
        progress(reports)
      }
      const partial = reports.some((r) => ['uncertain', 'rollback_failed'].includes(r.state))
      const error = e instanceof SshError ? (e.detail ?? e.message) : 'unverified'
      return {
        status: partial ? 'partial' : 'failed',
        partial: partial ? error : undefined,
        error,
        reports,
        cleanup: !partial,
      }
    }
  }
  return { view, guard, run }
}
