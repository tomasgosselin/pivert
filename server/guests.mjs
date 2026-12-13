import { isIPv4 } from 'node:net'
import { execute, quote } from './ssh-session.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { addKey, keyRequest } from './guest-keys.mjs'

const power = ['start', 'reboot', 'shutdown']
const writes = [...power, 'authorize', 'settings', 'network', 'snapshot', 'clone']
export const numberIn = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
export const matches = (value, re) => typeof value === 'string' && re.test(value)
export const hostName = (s) => matches(s, /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/)
export const bridgeName = (s) => matches(s, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,14}$/)
const snapName = (s) => matches(s, /^[a-zA-Z][a-zA-Z0-9_-]{1,39}$/) && s !== 'current'
const enabled = (value) => value === true || value === 1 || value === '1'
const binary = (g) => (g.kind === 'CT' ? '/usr/sbin/pct' : '/usr/sbin/qm')
const pathFor = (node, g) => '/nodes/' + node + '/' + (g.kind === 'CT' ? 'lxc' : 'qemu') + '/' + g.id

export function checkGuestAction(body) {
  const { action } = body
  check(
    ['config', 'snapshots', 'status'].includes(action) ||
      (writes.includes(action) && body.confirmed === true),
  )
  if (action === 'authorize') return keyRequest(body)
  if (action === 'snapshot') check(snapName(body.name), 'snapName')
  if (action === 'clone') check(numberIn(body.newId, 100, 999999999) && hostName(body.name))
  if (action === 'settings' || action === 'network')
    check(matches(body.digest, /^[0-9a-f]{40}$/), 'stale')
}

export async function getPve(client, path, params = '') {
  const raw = await execute(
    client,
    '/usr/bin/pvesh get ' + quote(path) + params + ' --output-format json',
    'config',
  )
  try {
    return JSON.parse(raw.toString())
  } catch {
    throw new SshError('config')
  }
}

export async function powerState(client, guest) {
  const response = await execute(client, binary(guest) + ' status ' + guest.id, 'management')
  const state = /^status:\s*(running|stopped|paused|suspended)$/.exec(response.toString().trim())?.[1]
  check(state, 'management')
  return state
}

function netParts(value) {
  const parts = value.split(',')
  const get = (key) => parts.find((p) => p.startsWith(key + '='))?.slice(key.length + 1)
  return { parts, get }
}
function interfaces(cfg) {
  return Object.entries(cfg)
    .filter(([k, v]) => /^net\d{1,2}$/.test(k) && typeof v === 'string')
    .map(([nic, value]) => {
      const { get } = netParts(value)
      return {
        nic,
        bridge: get('bridge') ?? '',
        tag: get('tag') ?? '',
        firewall: enabled(get('firewall')),
        name: get('name'),
        ip: get('ip'),
        gw: get('gw'),
        trunks: get('trunks'),
      }
    })
}
function memorySize(cfg) {
  const field = String(cfg.memory ?? '')
    .split(',')
    .find((p) => /^(?:size=)?\d+$/.test(p))
  return field ? Number(field.replace(/^size=/, '')) : null
}
function summary(cfg, guest, state) {
  const vm = guest.kind === 'VM'
  // Don't send the raw config (cloud-init credentials, mount paths, hook scripts, etc.).
  return {
    digest: cfg.digest,
    state,
    cores: Number(cfg.cores) || null,
    sockets: vm ? Number(cfg.sockets) || 1 : 1,
    memory: memorySize(cfg),
    swap: vm ? undefined : Number(cfg.swap ?? 512),
    onboot: enabled(cfg.onboot),
    agent: vm ? /(?:^|,)(?:enabled=)?1(?:,|$)/.test(String(cfg.agent)) : undefined,
    ports: interfaces(cfg),
    disks: Object.keys(cfg)
      .filter((k) => /^(?:rootfs|(?:scsi|virtio|ide|sata|mp)\d+)$/.test(k))
      .map((slot) => ({
        slot,
        size: netParts(String(cfg[slot])).get('size'),
      })),
  }
}

function settings(body, guest, cfg) {
  const changes = []
  const s = body.changes
  check(s && typeof s === 'object' && !Array.isArray(s))
  for (const [key, value] of Object.entries(s)) {
    if (key === 'onboot') check(typeof value === 'boolean')
    else if (key === 'cores') check(numberIn(value, 1, 8192))
    else if (key === 'memory') {
      check(numberIn(value, 64, 16777216) && (!cfg.memory || memorySize(cfg) > 0))
      if (guest.kind === 'VM' && cfg.memory && !Number(cfg.memory)) {
        const parts = String(cfg.memory)
          .split(',')
          .map((p) => (/^(?:size=)?\d+$/.test(p) ? 'size=' + value : p))
        changes.push('--memory', quote(parts.join(',')))
        continue
      }
    } else if (key === 'swap' && guest.kind === 'CT') check(numberIn(value, 0, 16777216))
    else if (key === 'agent' && guest.kind === 'VM') {
      check(typeof value === 'boolean')
      const options = String(cfg.agent ?? '')
        .split(',')
        .filter((s) => s && !/^(?:enabled=)?[01]$/.test(s))
      changes.push('--agent', quote(['enabled=' + Number(value), ...options].join(',')))
      continue
    } else throw new SshError('invalid')
    changes.push('--' + key, String(Number(value)))
  }
  check(changes.length)
  return changes
}

function changePort(body, guest, cfg) {
  const { nic, bridge, tag, firewall, create } = body
  check(
    matches(nic, /^net(?:[0-9]|[1-9]\d)$/) &&
      bridgeName(bridge) &&
      typeof firewall === 'boolean' &&
      (tag === null || numberIn(tag, 1, 4094)),
  )
  check(create === true ? !Object.hasOwn(cfg, nic) : typeof cfg[nic] === 'string', 'stale')
  const vm = guest.kind === 'VM'
  const original = cfg[nic] ?? (vm ? 'virtio' : 'name=eth' + nic.slice(3) + ',ip=dhcp')
  check(!/[\r\n\0]/.test(original), 'config')
  const { parts } = netParts(original)
  // Change only the selected fields. MAC, model, limits, IPv6 and trunks survive.
  const next = parts.filter((s) => !/^(bridge|tag|firewall)=/.test(s))
  next.push('bridge=' + bridge, 'firewall=' + Number(firewall))
  if (tag !== null) next.push('tag=' + tag)
  if (!vm && body.ip !== undefined) {
    const { ip, gw } = body
    check(ip === 'dhcp' || ip === 'manual' || cidr(ip), 'address')
    check(gw === '' || (cidr(ip) && ipv4(gw)), 'address')
    for (let i = next.length - 1; i >= 0; i--) if (/^(ip|gw)=/.test(next[i])) next.splice(i, 1)
    next.push('ip=' + ip)
    if (gw) next.push('gw=' + gw)
  }
  return ['--' + nic, quote(next.join(','))]
}
export const ipv4 = (s) => typeof s === 'string' && isIPv4(s)
export const cidr = (s) => matches(s, /^[\d.]+\/(?:[1-9]|[12]\d|3[0-2])$/) && ipv4(s.split('/')[0])

export async function guestAction(client, node, guest, body, key) {
  const { action } = body
  const prefix = binary(guest) + ' '
  const state = await powerState(client, guest)
  if (action === 'status') return { state }
  if (power.includes(action)) {
    check(state === (action === 'start' ? 'stopped' : 'running'), 'state')
    await execute(client, prefix + action + ' ' + guest.id, 'power', { timeout: 180000 })
    const after = await powerState(client, guest)
    check(after === (action === 'shutdown' ? 'stopped' : 'running'), 'unverified')
    return { state: after }
  }
  if (action === 'authorize') {
    check(state === 'running', 'state')
    return addKey(client, guest, key)
  }
  const path = pathFor(node, guest)
  if (action === 'clone') {
    const nameOpt = guest.kind === 'VM' ? '--name' : '--hostname'
    await execute(
      client,
      prefix + 'clone ' + guest.id + ' ' + body.newId + ' --full 1 ' + nameOpt + ' ' + quote(body.name),
      'clone',
      { timeout: 900000 },
    )
    return { id: body.newId }
  }
  if (action === 'snapshot' || action === 'snapshots') {
    if (action === 'snapshot')
      await execute(client, prefix + 'snapshot ' + guest.id + ' ' + quote(body.name), 'snapshot', {
        timeout: 600000,
      })
    const list = await getPve(client, path + '/snapshot')
    check(Array.isArray(list), 'snapshot')
    const snapshots = list
      .filter((s) => s?.name && s.name !== 'current')
      .map(({ name, snaptime }) => ({ name, snaptime }))
    if (action === 'snapshot')
      check(
        snapshots.some((s) => s.name === body.name),
        'unverified',
      )
    return { snapshots }
  }
  const load = async () => {
    const cfg = await getPve(client, path + '/config')
    check(matches(cfg?.digest, /^[a-f0-9]{40}$/) && !enabled(cfg.template), 'config')
    return cfg
  }
  const cfg = await load()
  if (action === 'config') return summary(cfg, guest, state)
  check(body.digest === cfg.digest, 'stale')
  const args = action === 'settings' ? settings(body, guest, cfg) : changePort(body, guest, cfg)
  await execute(
    client,
    prefix + 'set ' + guest.id + ' --digest ' + cfg.digest + ' ' + args.join(' '),
    'edit',
    { timeout: 120000 },
  )
  let after
  try {
    after = summary(await load(), guest, state)
  } catch {
    throw new SshError('unverified')
  }
  if (action === 'settings')
    check(
      Object.keys(body.changes).every((k) => after[k] === body.changes[k]),
      'unverified',
    )
  else {
    const port = after.ports.find((p) => p.nic === body.nic)
    check(
      port &&
        port.bridge === body.bridge &&
        port.tag === String(body.tag ?? '') &&
        port.firewall === body.firewall &&
        (body.ip === undefined || (port.ip === body.ip && (port.gw ?? '') === body.gw)),
      'unverified',
    )
  }
  return after
}
