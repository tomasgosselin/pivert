// Read-only operations shared by the CT panel and the local assistant.
// No arbitrary command, file, endpoint or user-supplied label reaches pct.
import { collect, execute, quote } from './ssh-session.mjs'
import { getPve, numberIn } from './guests.mjs'
import { networkCards } from './network-links.mjs'
import { listDocker, verifyTarget } from './containers.mjs'
import { SshError, requireValue as check } from './ssh-keys.mjs'

export const identifier = (v, max = 80) =>
  typeof v === 'string' &&
  v.length <= max &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.+-]*$/.test(v) &&
  !/(?:\d{1,3}\.){3}\d{1,3}|(?:secret|password|token|api[-_]?key|private[-_]?key)|(?:^|[_.-])(?:sk|ghp|gho|github_pat)[-_]|[a-z0-9]{32,}/i.test(
    v,
  )
    ? v
    : null
const integer = (v, max = Number.MAX_SAFE_INTEGER) => (numberIn(v, 0, max) ? v : null)
const states = ['running', 'stopped', 'paused', 'suspended', 'prelaunch', 'unknown']
function summary(g, names) {
  const m = g.metrics ?? {}
  return {
    id: g.id,
    kind: g.kind,
    ...(names ? { name: identifier(g.name) } : {}),
    state: states.includes(m.status) ? m.status : 'unknown',
    cores: integer(m.maxcpu),
    memoryMiB: integer(m.maxmem) === null ? null : Math.round(m.maxmem / 1048576),
    diskGiB: integer(m.maxdisk) === null ? null : Math.round(m.maxdisk / 1073741824),
  }
}
export function readError(error) {
  const code = error instanceof SshError ? (error.detail ?? error.message) : ''
  return [
    'denied',
    'timeout',
    'state',
    'changed',
    'locked',
    'pin',
    'auth',
    'missing',
    'limit',
    'connect',
    'pct',
    'command',
    'unsupported',
    'unverified',
  ].includes(code)
    ? code
    : 'unavailable'
}

export async function listGuests(client, reading, policy) {
  const current = await collect(client, reading.profile)
  check(current.name === reading.node, 'changed')
  const rows = current.guests.filter((g) => policy.only === undefined || g.id === policy.only)
  if (policy.only !== undefined)
    check(
      rows.length === 1 &&
        rows[0].name === reading.guests.get(policy.only)?.name &&
        rows[0].kind === 'CT',
      'changed',
    )
  const guests = rows.slice(0, 512).map((g) => summary(g, policy.names))
  return { at: Date.now(), total: rows.length, guests, truncated: guests.length < rows.length }
}

function network(cfg, policy) {
  function bridge(name) {
    if (!name) return null
    if (policy.names) return identifier(name, 15)
    if (!policy.bridges.has(name)) policy.bridges.set(name, 'B' + (policy.bridges.size + 1))
    return policy.bridges.get(name)
  }
  return networkCards(cfg, 'CT')
    .slice(0, 32)
    .map((p) => ({
      nic: p.nic,
      bridge: bridge(p.bridge),
      vlan: p.vlan,
      firewall: p.firewall,
      ipv4: p.ipv4,
      gatewayConfigured: !!p.gateways.length,
      ...(policy.addresses && { configured: p.configured, gateways: p.gateways, mac: p.mac }),
    }))
}

function osRelease(text) {
  // Never source os-release or forward free-form fields such as PRETTY_NAME.
  const id = identifier(/^ID=["']?([a-z0-9._-]+)["']?$/m.exec(text)?.[1], 32)
  check(id, 'unsupported')
  return { id, version: /^VERSION_ID=["']?([0-9][0-9.]{0,20})["']?$/m.exec(text)?.[1] ?? null }
}
function services(text) {
  const [manager, ...lines] = text.split('\n')
  check(manager === 'systemd' || manager === 'openrc', 'unsupported')
  const items = []
  let omitted = 0
  for (const raw of lines) {
    const row = raw.trim()
    if (!row || (manager === 'openrc' && /^(Runlevel:|Dynamic Runlevel:)/.test(row))) continue
    const m =
      manager === 'systemd'
        ? /^(\S+)\.service\s+\S+\s+(active|inactive|failed|activating|deactivating|reloading|maintenance|refreshing)\s+([a-z-]+)(?:\s|$)/.exec(
            row,
          )
        : /^(\S+)\s+\[\s*(started|stopped|crashed|starting|stopping|inactive)\s*\]/.exec(row)
    const name = identifier(m?.[1]?.split('@')[0])
    if (!name || items.length >= 192) {
      omitted++
      continue
    }
    items.push({ name, state: m[2], ...(m[3] ? { sub: identifier(m[3], 28) } : {}) })
  }
  check(items.length || !omitted, 'unsupported')
  return { manager, items, omitted }
}
const serviceProbe = [
  'if command -v systemctl >/dev/null && test -d /run/systemd/system; then',
  'echo systemd; exec systemctl list-units --all --type=service --no-pager --no-legend --plain --full',
  'elif command -v rc-status >/dev/null; then echo openrc; exec rc-status --all',
  'else exit 44; fi',
].join('\n')
// Do not contact a socket-activated daemon if it is not already running.
const engineProbe = [
  'command -v docker >/dev/null || { echo no_cli; exit 0; }',
  'test -S /var/run/docker.sock || { echo no_socket; exit 0; }',
  'for f in /proc/[0-9]*/comm; do',
  'if read -r name < "$f" && test "$name" = dockerd; then echo running; exit 0; fi',
  'done; echo unconfirmed',
].join('\n')
function portList(raw) {
  const out = []
  for (const spec of raw.split(',').slice(0, 32)) {
    const m =
      /^(?:(?:[\da-f.:\[\]]+:)?(\d{1,5}(?:-\d{1,5})?)->)?(\d{1,5}(?:-\d{1,5})?)\/(tcp|udp|sctp)$/i.exec(
        spec.trim(),
      )
    if (!m) continue
    const port = (m[1] ? m[1] + '->' : '') + m[2] + '/' + m[3]
    if (!out.includes(port)) out.push(port)
  }
  return out
}
function dockerResult({ containers }) {
  const rows = containers.slice(0, 80).map((c) => {
    const ref = c.image.split('@')[0].split('/').pop()
    const [image, tag] = ref.split(':')
    const repo = identifier(image)
    return {
      name: identifier(c.name),
      image: repo && repo + (identifier(tag) ? ':' + tag : ''),
      state: ['created', 'restarting', 'running', 'removing', 'paused', 'exited', 'dead'].includes(
        c.state,
      )
        ? c.state
        : 'unknown',
      ports: portList(c.ports),
      project: identifier(c.project),
      service: identifier(c.service),
    }
  })
  return {
    engine: 'running',
    containers: rows,
    projects: [...new Set(rows.map((c) => c.project).filter(Boolean))],
    omitted: containers.length - rows.length,
  }
}

export async function inspectCt(client, reading, policy, id, guard, progress, onConfig) {
  const guest = reading.guests.get(id)
  check(guest?.kind === 'CT' && (policy.only === undefined || policy.only === id), 'changed')
  const state = await verifyTarget(client, reading, id)
  const data = {
    id,
    kind: 'CT',
    ...(policy.names ? { name: identifier(guest.name) } : {}),
    state,
    at: Date.now(),
    errors: {},
  }
  async function part(key, fn) {
    guard()
    progress(key)
    try {
      data[key] = await fn()
    } catch (error) {
      data.errors[key] = readError(error)
    }
    guard()
  }
  await part('config', async () => {
    const cfg = await getPve(client, '/nodes/' + reading.node + '/lxc/' + id + '/config', ' --current 1')
    check(
      typeof cfg?.digest === 'string' &&
        !Number(cfg.template) &&
        (!cfg.hostname || cfg.hostname === guest.name),
      'changed',
    )
    onConfig?.(cfg, state)
    return {
      cores: integer(Number(cfg.cores)),
      memoryMiB: integer(Number(cfg.memory)),
      swapMiB: integer(Number(cfg.swap)),
      rootSize: /(?:^|,)size=([0-9.]+[KMGT]?)(?:,|$)/.exec(cfg.rootfs)?.[1] ?? null,
      osType: identifier(cfg.ostype, 30),
      network: network(cfg, policy),
    }
  })
  if (data.errors.config === 'changed') throw new SshError('changed')
  if (state !== 'running') return data
  const run = (args, failure = 'pct', options = {}) => {
    guard()
    return execute(
      client,
      '/usr/sbin/pct exec ' +
        id +
        ' -- ' +
        [
          '/usr/bin/env',
          '-i',
          'PATH=/usr/sbin:/usr/bin:/sbin:/bin',
          'LC_ALL=C',
          'HOME=/nonexistent',
          'DOCKER_HOST=unix:///var/run/docker.sock',
          ...args,
        ]
          .map(quote)
          .join(' '),
      failure,
      { timeout: 10000, limit: 512 * 1024, codes: { 44: 'unsupported', 127: 'command' }, ...options },
    )
  }
  await part('os', async () =>
    osRelease((await run(['head', '-c', '8192', '/etc/os-release'])).toString()),
  )
  await part('services', async () => services((await run(['/bin/sh', '-c', serviceProbe])).toString()))
  await part('docker', async () => {
    const engine = (await run(['/bin/sh', '-c', engineProbe])).toString().trim()
    check(['no_cli', 'no_socket', 'unconfirmed', 'running'].includes(engine), 'unsupported')
    if (engine !== 'running') return { engine }
    return dockerResult(await listDocker(run))
  })
  return data
}
