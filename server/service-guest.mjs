import { execute, quote } from './ssh-session.mjs'
import { getPve, powerState } from './guests.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import { targetAddress } from './service-access.mjs'

const yes = (v) => v === true || v === 1 || v === '1'
const long = { timeout: 900000 }
const pve = (method, path, args) =>
  '/usr/bin/pvesh ' + method + ' ' + [path, ...args].map(quote).join(' ')
const base = (job) => '/nodes/' + job.node + '/lxc/' + job.plan.id
export const marker = (job) => 'PiVErt deployment ' + job.key
export async function identity(client, job) {
  const { id, name, bridge, tag, ip, gw } = job.plan
  const cfg = await getPve(client, base(job) + '/config')
  const values = Object.fromEntries(
    String(cfg?.net0)
      .split(',')
      .map((p) => p.split('=')),
  )
  check(
    cfg?.hostname === name &&
      cfg.description?.trim() === marker(job) &&
      yes(cfg.unprivileged) &&
      !yes(cfg.template) &&
      values.name === 'eth0' &&
      values.bridge === bridge &&
      String(tag ?? '') === (values.tag ?? '') &&
      values.ip === ip &&
      (values.gw ?? '') === gw &&
      yes(values.firewall) &&
      !values.trunks &&
      !Object.keys(cfg).some((k) => /^net\d+$/.test(k) && k !== 'net0'),
    'targetChanged',
  )
  check(Number.isSafeInteger(id), 'invalid')
}
export async function globalFilter(client) {
  const cfg = await getPve(client, '/cluster/firewall/options')
  return yes(cfg?.enable)
}
const optionMatch = (v) =>
  yes(v?.enable) && v.policy_in === 'DROP' && v.policy_out === 'ACCEPT' && yes(v.dhcp)
export async function protect(client, job) {
  const path = base(job) + '/firewall/options'
  const opts = await getPve(client, path)
  if (!optionMatch(opts)) {
    check(!job.protected && /^[a-f0-9]{40}$/.test(opts?.digest), 'guestFilter')
    await execute(
      client,
      pve('set', path, [
        '--digest',
        opts.digest,
        '--enable',
        1,
        '--policy_in',
        'DROP',
        '--policy_out',
        'ACCEPT',
        '--dhcp',
        1,
      ]),
      'guestFilter',
    )
    check(optionMatch(await getPve(client, path)), 'guestFilter')
  }
  job.protected = true
}
function expected(job) {
  return job.routes.map((route, i) => ({
    type: 'in',
    iface: 'net0',
    action: 'ACCEPT',
    enable: 1,
    source: route.source,
    proto: 'tcp',
    dport: String(job.plan.app.port),
    comment: 'PiVErt ' + job.key.slice(0, 10) + ' ' + (i + 1),
  }))
}
function checkRows(actual, specs) {
  check(Array.isArray(actual) && actual.length <= specs.length, 'guestFilter')
  const offset = specs.length - actual.length
  for (const [index, row] of actual.entries()) {
    const spec = specs[index + offset]
    check(
      (!row.errors || Object.keys(row.errors).length === 0) &&
        Number(row.pos) === index &&
        yes(row.enable) &&
        ['type', 'iface', 'action', 'proto', 'dport', 'comment'].every(
          (k) => String(row[k]) === spec[k],
        ) &&
        String(row.source).replace(/\/32$/, '') === spec.source &&
        !row.dest &&
        !row.sport &&
        !row.macro,
      'guestFilter',
    )
  }
}
// PVE inserts each new rule at the head. On retry the existing suffix
// must match exactly, including its per-deployment marker.
export async function guestRules(client, job, verifyOnly = false) {
  const path = base(job) + '/firewall'
  check(optionMatch(await getPve(client, path + '/options')), 'guestFilter')
  const specs = expected(job)
  let rows = await getPve(client, path + '/rules')
  checkRows(rows, specs)
  if (!verifyOnly) {
    for (let i = specs.length - rows.length - 1; i >= 0; i--) {
      const args = Object.entries(specs[i]).flatMap(([k, v]) => ['--' + k, v])
      await execute(client, pve('create', path + '/rules', args), 'guestFilter')
    }
    rows = await getPve(client, path + '/rules')
    checkRows(rows, specs)
  }
  check(rows.length === specs.length, 'guestFilter')
  job.pve = rows.length
}

function inside(client, job, args, code, opts) {
  return execute(
    client,
    '/usr/sbin/pct exec ' + job.plan.id + ' -- ' + args.map(quote).join(' '),
    code,
    opts,
  )
}
export async function ensureRunning(client, job) {
  const state = await powerState(client, job.plan)
  if (state === 'stopped')
    await execute(client, '/usr/sbin/pct start ' + job.plan.id, 'power', { timeout: 180000 })
  check((await powerState(client, job.plan)) === 'running', 'power')
  job.started = true
}
export async function assigned(client, job, wait = false) {
  const cmd = 'ip -4 -o addr show dev eth0 scope global'
  const script = wait
    ? 'i=0; while [ "$i" -lt 60 ]; do addr=$(' +
      cmd +
      ' 2>/dev/null); if [ -n "$addr" ]; then printf "%s" "$addr"; exit 0; fi; i=$((i+1)); sleep 1; done; exit 1'
    : cmd
  const output = await inside(client, job, ['/bin/sh', '-c', script], 'destination', { timeout: 75000 })
  const list = [...output.toString().matchAll(/\binet\s+([0-9.]+\/\d{1,2})\s/g)]
  check(list.length === 1, 'destination')
  const value = list[0][1]
  const net = targetAddress(value)
  check(
    (job.plan.ip === 'dhcp' || job.plan.ip === value) && (!job.address || job.address === value),
    'ipChanged',
  )
  job.address = value
  job.ip = net.ip
  return net
}

const docker = (client, job, args, code = 'run', opts = long) =>
  inside(client, job, ['docker', '--host', 'unix:///var/run/docker.sock', ...args], code, opts)
export async function engine(client, job) {
  const script = [
    'set -eu',
    'test -f /etc/debian_version && test -d /run/systemd/system || exit 1',
    'export DEBIAN_FRONTEND=noninteractive',
    'set --',
    'command -v docker >/dev/null || set -- "$@" docker.io',
    'command -v nft >/dev/null || set -- "$@" nftables',
    'if [ "$#" -gt 0 ]; then',
    'apt-get -o Acquire::Retries=3 -o DPkg::Lock::Timeout=120 -qq update',
    'apt-get -o Acquire::Retries=3 -o DPkg::Lock::Timeout=120 -qq -y --install-recommends install "$@"',
    'command -v docker >/dev/null || apt-get -o Acquire::Retries=3 -qq -y install docker-cli',
    'fi',
    'systemctl enable --now docker.service',
  ].join('\n')
  await inside(client, job, ['/bin/sh', '-s'], 'engine', { input: script + '\n', timeout: 900000 })
  const version = await docker(client, job, ['info', '--format', '{{.ServerVersion}}'], 'engine')
  check(/^\d+\./.test(version.toString().trim()), 'engine')
}

// A new CT is the entire scope of this policy. The port is filtered before
// Docker DNAT, even if the Proxmox datacenter firewall is globally off. A
// failing ExecStartPre also prevents Docker restarting without this filter.
export function guardScript(job) {
  const table = 'pivert_' + job.key.replaceAll('-', '').slice(0, 12)
  const port = job.plan.app.port
  const rules = [
    'add table inet ' + table,
    'delete table inet ' + table,
    'table inet ' + table + ' {',
    ' chain access {',
    '  type filter hook prerouting priority -150; policy accept;',
    ...job.routes.map(
      ({ source }) =>
        '  iifname "eth0" ip saddr ' + source + ' ip daddr ' + job.ip + ' tcp dport ' + port + ' accept',
    ),
    '  iifname "eth0" tcp dport ' + port + ' drop',
    ' }',
    '}',
  ]
  return (
    [
      'set -eu',
      'umask 077',
      'test -x /usr/sbin/nft',
      'mkdir -p /etc/systemd/system/docker.service.d',
      'conf=/etc/' + table + '.nft',
      'drop=/etc/systemd/system/docker.service.d/' + table + '.conf',
      'cat > "$conf.tmp" <<\'PIVERT_NFT\'',
      ...rules,
      'PIVERT_NFT',
      '/usr/sbin/nft -c -f "$conf.tmp"',
      '/usr/sbin/nft -f "$conf.tmp"',
      'mv "$conf.tmp" "$conf"',
      'printf \'[Service]\nExecStartPre=/usr/sbin/nft -f %s\n\' "$conf" > "$drop.tmp"',
      'mv "$drop.tmp" "$drop"',
      'systemctl daemon-reload',
      'systemctl show docker.service -p ExecStartPre | grep -Fq "$conf"',
      '/usr/sbin/nft list chain inet ' + table + ' access >/dev/null',
    ].join('\n') + '\n'
  )
}
export async function guard(client, job) {
  await inside(client, job, ['/bin/sh', '-s'], 'guard', { input: guardScript(job), timeout: 90000 })
  job.guard = true
}
function expectedPort(job) {
  return job.ip + ':' + job.plan.app.port + ':' + job.plan.app.internal
}
async function inspect(client, job) {
  const output = await docker(
    client,
    job,
    [
      'inspect',
      '--format',
      '{{.Id}} {{index .Config.Labels "pivert.job"}} {{.State.Status}}',
      job.container ?? 'pivert-' + job.plan.app.name,
    ],
    'containerChanged',
  )
  const [id, key, status] = output.toString().trim().split(' ')
  check(
    /^[0-9a-f]{64}$/.test(id) && key === job.key && (!job.container || job.container === id),
    'containerChanged',
  )
  job.container = id
  return status
}
export async function prepareContainer(client, job) {
  if (job.container || job.createUncertain) {
    const status = await inspect(client, job)
    check(['created', 'exited'].includes(status), 'containerChanged')
    return
  }
  const { app } = job.plan
  await docker(client, job, ['pull', app.image], 'pull')
  job.createUncertain = true
  const output = await docker(client, job, [
    'create',
    '--name',
    'pivert-' + app.name,
    '--label',
    'pivert.job=' + job.key,
    '--publish',
    expectedPort(job),
    app.image,
  ])
  const id = output.toString().trim()
  check(/^[0-9a-f]{64}$/.test(id), 'containerChanged')
  job.container = id
  job.createUncertain = false
  check((await inspect(client, job)) === 'created', 'containerChanged')
}
export async function publish(client, job) {
  job.exposed = true
  await docker(client, job, ['start', job.container])
  check((await inspect(client, job)) === 'running', 'run')
  const port = await docker(client, job, ['port', job.container, job.plan.app.internal + '/tcp'])
  check(port.toString().trim() === job.ip + ':' + job.plan.app.port, 'binding')
  // Test this exact new service from inside its own CT. No network discovery.
  const script =
    'for i in {1..60}; do if timeout 2 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null; then exit 0; fi; sleep 1; done; exit 1'
  await inside(client, job, ['/bin/bash', '-c', script, 'pivert', job.ip, job.plan.app.port], 'ready', {
    timeout: 190000,
  })
  check((await inspect(client, job)) === 'running', 'run')
  await docker(client, job, ['update', '--restart', 'unless-stopped', job.container])
  job.ready = true
}
export async function stopPublished(client, job) {
  if (!job.exposed) return
  await identity(client, job)
  if ((await inspect(client, job)) === 'running') {
    await docker(client, job, ['stop', job.container])
  }
  check(['exited', 'created'].includes(await inspect(client, job)), 'containerChanged')
  job.exposed = false
  job.ready = false
}
