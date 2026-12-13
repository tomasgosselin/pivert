import { step } from './activity.mjs'
import { execute, quote, collect } from './ssh-session.mjs'
import { isImage } from './containers.mjs'
import { numberIn, hostName, bridgeName, cidr, ipv4, getPve, powerState, matches } from './guests.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

const volumePattern = /^[A-Za-z0-9][\w.-]*:(?:iso|vztmpl)\/[a-zA-Z0-9][\w.+-]{1,220}$/
const active = (value) => value === 1 || value === true || value === '1'
const long = { timeout: 900000 }

export async function options(client, node) {
  const base = '/nodes/' + node
  const stores = await getPve(client, base + '/storage')
  const networks = await getPve(client, base + '/network')
  check(Array.isArray(stores) && Array.isArray(networks), 'config')
  const bridges = networks
    .filter((n) => ['bridge', 'OVSBridge'].includes(n?.type) && bridgeName(n.iface))
    .map((n) => n.iface)
  const templateStores = [],
    media = [],
    targets = [],
    failed = []
  for (const entry of stores) {
    if (!matches(entry?.storage, /^[A-Za-z0-9][\w.-]{0,62}$/) || !active(entry.active)) continue
    const name = entry.storage
    const content = String(entry.content).split(',')
    if (content.includes('vztmpl')) templateStores.push(name)
    for (const kind of ['rootdir', 'images'])
      if (content.includes(kind)) targets.push({ kind, name, avail: entry.avail })
    for (const kind of ['vztmpl', 'iso']) {
      if (!content.includes(kind)) continue
      try {
        const items = await getPve(client, base + '/storage/' + name + '/content', ' --content ' + kind)
        for (const row of items)
          if (matches(row?.volid, volumePattern) && row.volid.startsWith(name + ':' + kind + '/'))
            media.push(row.volid)
      } catch {
        failed.push(name)
      }
    }
  }
  const next = Number(await getPve(client, '/cluster/nextid'))
  return {
    bridges,
    targets,
    media,
    failed,
    templateStores,
    next: numberIn(next, 100, 999999999) ? next : null,
  }
}

function checkApp(app) {
  check(isImage(app?.image) && matches(app.name, /^[a-z][a-z0-9-]{0,47}$/), 'image')
  check(numberIn(app.port, 1, 65535) && numberIn(app.internal, 1, 65535))
  check(['127.0.0.1', '0.0.0.0'].includes(app.bind) && typeof app.installDocker === 'boolean')
}

export function checkProvision(body) {
  const {
    action,
    kind,
    id,
    name,
    storage,
    media,
    cores,
    memory,
    disk,
    bridge,
    tag,
    ip,
    gw,
    app,
    start,
  } = body
  if (action === 'options') return
  check(body.confirmed === true && numberIn(id, 100, 999999999))
  if (app !== undefined) checkApp(app)
  if (action === 'install') {
    check(kind === 'CT' && app)
    return
  }
  check(action === 'create' && ['CT', 'VM'].includes(kind) && hostName(name))
  const vm = kind === 'VM'
  check(matches(media, volumePattern) && media.includes(vm ? ':iso/' : ':vztmpl/'), 'media')
  check(matches(storage, /^[A-Za-z0-9][\w.-]{0,62}$/) && bridgeName(bridge))
  check(numberIn(cores, 1, 256) && numberIn(memory, 128, 1048576) && numberIn(disk, 1, 16384))
  check(tag === null || numberIn(tag, 1, 4094))
  check(typeof start === 'boolean' && (!app || (!vm && start)))
  if (!vm) check((ip === 'dhcp' && gw === '') || (cidr(ip) && (gw === '' || ipv4(gw))), 'address')
}

export function createCommand(b, marker) {
  const { id, kind, storage, media, name, cores, memory, disk, bridge, tag, ip, gw, app } = b
  const vm = kind === 'VM'
  const network = ['bridge=' + bridge, 'firewall=1', ...(tag === null ? [] : ['tag=' + tag])]
  const common = ['--cores', cores, '--memory', memory]
  const volume = storage + ':' + disk
  const args = vm
    ? [
        '--name',
        name,
        '--scsihw',
        'virtio-scsi-pci',
        '--scsi0',
        volume,
        '--ide2',
        media + ',media=cdrom',
        '--boot',
        'order=scsi0;ide2',
        '--net0',
        ['virtio', ...network].join(','),
        '--agent',
        '1',
      ]
    : [
        media,
        '--hostname',
        name,
        '--rootfs',
        volume,
        '--unprivileged',
        '1',
        '--net0',
        ['name=eth0', ...network, 'ip=' + ip, ...(gw ? ['gw=' + gw] : [])].join(','),
        ...(app ? ['--features', 'nesting=1,keyctl=1'] : []),
        ...(marker ? ['--description', marker, '--onboot', '1'] : []),
      ]
  return (
    (vm ? '/usr/sbin/qm' : '/usr/sbin/pct') +
    ' create ' +
    id +
    ' ' +
    [...args, ...common].map(quote).join(' ')
  )
}

// Always use the local Docker engine. Neither a registry password nor arbitrary
// commands, mounts, privileges or environment variables come from the browser.
async function install(client, id, app) {
  const name = 'pivert-' + app.name
  const command = '/usr/sbin/pct exec ' + id + ' -- '
  const run = (args, code, opts = long) =>
    execute(client, command + args.map(quote).join(' '), code, opts)
  if (app.installDocker) {
    await run(
      [
        '/bin/sh',
        '-c',
        [
          'set -eu',
          'if ! command -v docker >/dev/null; then',
          'test -f /etc/debian_version',
          'export DEBIAN_FRONTEND=noninteractive',
          'apt-get -o Acquire::Retries=3 -qq update',
          'apt-get -qq -y install docker.io',
          'fi',
        ].join('\n'),
      ],
      'engine',
    )
  }
  const docker = ['docker', '--host', 'unix:///var/run/docker.sock']
  await run([...docker, 'info', '--format', '{{.ServerVersion}}'], 'engine')
  const port = app.bind + ':' + app.port + ':' + app.internal
  const output = await run(
    [
      ...docker,
      'run',
      '--detach',
      '--name',
      name,
      '--restart',
      'unless-stopped',
      '--publish',
      port,
      app.image,
    ],
    'run',
  )
  const container = output.toString().trim()
  check(/^[0-9a-f]{64}$/.test(container), 'unverified')
  const status = await run(
    [...docker, 'inspect', '--format', '{{.State.Status}}', container],
    'unverified',
  )
  check(status.toString().trim() === 'running', 'run')
  return { name, port }
}

async function verify(client, reading, guest) {
  const current = await collect(client, reading.profile)
  check(
    current.name === reading.node &&
      current.guests.some((g) => g.id === guest.id && g.kind === guest.kind && g.name === guest.name),
    'changed',
  )
}

export async function provision(client, reading, body, checkAccess) {
  const { node, guests } = reading
  const { id, kind, name, action, start, app } = body
  if (action === 'options') return options(client, node)
  if (action === 'install') {
    const guest = guests.get(id)
    check(guest?.kind === 'CT', 'changed')
    await verify(client, reading, guest)
    check((await powerState(client, guest)) === 'running', 'state')
    checkAccess()
    step('install')
    return { id, app: await install(client, id, app) }
  }
  check(!guests.has(id), 'taken')
  const { bridges, targets, media } = await options(client, node)
  check(media.includes(body.media), 'media')
  check(bridges.includes(body.bridge), 'bridge')
  const target = targets.find(
    (t) => t.name === body.storage && t.kind === (kind === 'CT' ? 'rootdir' : 'images'),
  )
  check(target && (!Number.isFinite(target.avail) || target.avail >= body.disk * 2 ** 30), 'storage')
  checkAccess()
  step('create')
  await execute(client, createCommand(body), 'creation', long)
  // Never delete a partially created guest or replay an uncertain write.
  const result = { id, created: true, started: false }
  try {
    step('verify')
    await verify(client, reading, body)
    if (start) {
      step('start')
      checkAccess()
      await execute(
        client,
        (kind === 'CT' ? '/usr/sbin/pct' : '/usr/sbin/qm') + ' start ' + id,
        'power',
        { timeout: 180000 },
      )
      check((await powerState(client, body)) === 'running', 'power')
      result.started = true
    }
    if (app) {
      await verify(client, reading, { id, kind, name })
      checkAccess()
      step('install')
      result.app = await install(client, id, app)
    }
  } catch (e) {
    result.partial = e instanceof SshError ? e.message : 'unverified'
  }
  return result
}
