import { createHash } from 'node:crypto'
import { fixture } from './ssh-fixture.mjs'
import { reportCommand } from '../src/host.ts'
import { command } from '../server/inventory.mjs'
import { fingerprint } from '../server/ssh-keys.mjs'

const sha = (value) => createHash('sha256').update(value).digest('hex')
export const container = 'c'.repeat(64)

export async function ctFixture(options) {
  const f = await fixture(options)
  f.auth.users = [f.keys[0]]
  const profile = {
    ...f.target,
    method: 'agent',
    identity: fingerprint(f.keys[0].getPublicSSH()),
    remember: true,
  }
  const state = {
    host: 'pve-lab',
    name: 'services-web',
    power: 'running',
    vm: 'running',
    qga: true,
    keys: [],
    cfg: {
      cores: 2,
      memory: 2048,
      onboot: 0,
      swap: 512,
      digest: 'a'.repeat(40),
      net0: 'name=eth0,bridge=vmbr0,ip=10.1.1.2/24,gw=10.1.1.1,hwaddr=AA:BB:CC:DD:EE:FF,ip6=auto,rate=10,tag=10',
      rootfs: 'local-lvm:vm-121-disk-0,size=32G',
      cipassword: 'private-setting',
    },
    snapshots: [],
    pty: [],
    input: '',
    closed: 0,
    file: 'services:\n  web:\n    image: nginx:alpine\n# private-setting\n',
    path: '/opt/web/compose.yaml',
    plugin: true,
    restricted: false,
    invalid: false,
    logs: 'Listening on port 80',
    error: 0,
  }
  const reply = (cmd, input) => {
    if (cmd === reportCommand && !state.restricted && state.detailed)
      return [JSON.stringify(state.detailed)]
    if (state.apiDown && cmd.startsWith('/usr/bin/pvesh ')) return ['', 1]
    if (cmd === command || cmd === reportCommand || state.restricted)
      return [
        JSON.stringify([
          { type: 'node', node: state.host },
          {
            type: 'lxc',
            node: state.host,
            vmid: 121,
            name: state.name,
            status: state.power,
            maxcpu: state.cfg.cores,
            maxmem: state.cfg.memory * 1048576,
            maxdisk: 32 * 2 ** 30,
          },
          { type: 'lxc', node: state.host, vmid: 122, name: 'archive', status: 'stopped' },
          { type: 'qemu', node: state.host, vmid: 150, name: 'vm-lab', status: state.vm },
          ...(state.extra ?? []),
          { type: 'lxc', node: state.host, vmid: 170, name: 'template', template: 1 },
        ]),
      ]
    if (state.service) {
      const out = state.service(cmd, input)
      if (out) return out
    }
    if (cmd === '/usr/sbin/pct status 121') return ['status: ' + state.power + '\n']
    if (cmd === '/usr/sbin/pct status 122') return ['status: stopped\n']
    if (cmd === '/usr/sbin/qm status 150') return ['status: ' + state.vm + '\n']
    if (cmd === '/usr/sbin/qm guest cmd 150 ping') return ['', state.qga ? 0 : 1]
    if (/^\/usr\/sbin\/qm (start|shutdown|reboot) 150$/.test(cmd)) {
      state.vm = cmd.includes('shutdown') ? 'stopped' : 'running'
      return ['']
    }
    if (
      cmd.startsWith('/usr/sbin/qm guest exec 150 ') ||
      (cmd.startsWith('/usr/sbin/pct exec 121 -- ') && input.startsWith('account='))
    ) {
      const vm = cmd.includes('qm guest')
      if (vm && !state.qga) return ['', 1]
      const outcome = state.keys.includes(input) ? 'already' : 'added'
      if (outcome === 'added') state.keys.push(input)
      return [vm ? JSON.stringify({ exited: 1, exitcode: 0, 'out-data': outcome }) : outcome]
    }
    if (cmd.startsWith('/usr/bin/pvesh get ') && cmd.includes('/config'))
      return [JSON.stringify(state.cfg)]
    if (cmd.startsWith('/usr/bin/pvesh get ') && cmd.includes('/snapshot'))
      return [JSON.stringify(state.snapshots)]
    if (cmd.includes(' snapshot ')) {
      state.snapshots.push({ name: cmd.split("'")[1] })
      return ['']
    }
    if (cmd.includes(' set ') && cmd.includes('--digest ' + state.cfg.digest)) {
      for (const [, key, value] of cmd.matchAll(
        /--(cores|swap|memory|onboot|net\d+|agent) '?([^' ]+)'?/g,
      )) {
        state.cfg[key] = /^\d+$/.test(value) ? Number(value) : value
      }
      state.cfg.digest = sha(JSON.stringify(state.cfg)).slice(0, 40)
      return ['']
    }
    if (state.custom) {
      const reply = state.custom(cmd, input)
      if (reply) return reply
    }
    if (/^\/usr\/sbin\/pct (start|shutdown|reboot) 121$/.test(cmd)) {
      state.power = cmd.includes('shutdown') ? 'stopped' : 'running'
      return ['']
    }
    if (!cmd.startsWith('/usr/sbin/pct exec 121 -- ')) return ['', 1]
    if (
      cmd.includes("'docker' 'stop'") ||
      cmd.includes("'docker' 'start'") ||
      cmd.includes("'docker' 'restart'")
    )
      state.containerState = cmd.includes("'stop'") ? 'exited' : 'running'
    if (cmd.includes("'compose'") && cmd.includes("'-p'")) {
      if (cmd.endsWith("'stop'")) state.composeStopped = true
      if (cmd.endsWith("'restart'") || cmd.endsWith("'up' '-d'")) state.composeStopped = false
    }
    if (cmd.includes("'docker' 'ps'"))
      return [
        [
          [
            container,
            'web-proxy-1',
            'nginx:alpine',
            state.composeStopped ? 'exited' : (state.containerState ?? 'running'),
            'Up 12 hours',
            '0.0.0.0:8080->80/tcp',
            'web',
            'proxy',
            '/opt/web',
            state.path,
          ],
          [
            'd'.repeat(64),
            'web-cache-1',
            'redis:7',
            state.composeStopped ? 'exited' : 'running',
            'Up 12 hours',
            '6379/tcp',
            'web',
            'cache',
            '/opt/web',
            state.path,
          ],
          [
            'e'.repeat(64),
            'db-backup',
            'alpine:3',
            'exited',
            'Exited (0) 3 hours ago',
            '',
            '',
            '',
            '',
            '',
          ],
        ]
          .map((row) => JSON.stringify(row))
          .join('\n'),
        state.error,
      ]
    if (cmd.includes("'docker' 'image' 'inspect'")) return ['sha256:' + sha('image')]
    if (cmd.includes("'docker' 'image' 'ls'"))
      return [
        [
          ['nginx', 'alpine', '51 MB'],
          ['redis', '7', '119 MB'],
          ['alpine', '3', '8 MB'],
          ['<none>', '<none>', '75 MB'],
        ]
          .map(([repo, tag, size]) =>
            JSON.stringify(['sha256:' + sha(repo), repo, tag, size, '2 weeks ago']),
          )
          .join('\n'),
      ]
    if (cmd.includes('compose version')) return [state.plugin ? '2.39.1\n' : '']
    if (cmd.includes("'docker' 'logs'")) return [state.logs]
    if (cmd.includes("'head' '-c'")) return [state.file]
    if (cmd.includes('mktemp')) {
      if (!cmd.includes("'" + sha(state.file) + "' '" + sha(input) + "'")) return ['', 42]
      if (state.invalid) return ['', 44]
      state.file = input
      return [state.path + '.bak-ABCD12']
    }
    if (cmd.includes("'config' '-q'") && state.invalid) return ['', 1]
    if (cmd.includes('readlink -f') || cmd.includes("'docker'")) return ['']
    return ['', 1]
  }
  f.auth.session = (session) => {
    session.on('pty', (accept, reject, info) => {
      if (state.restricted) return reject()
      state.pty.push(info)
      accept()
    })
    session.on('window-change', (_, __, info) => state.pty.push(info))
    const shell = (stream) => {
      stream.on('error', () => {})
      stream.write('PiVErt lab\r\n$ ')
      stream.on('data', (chunk) => {
        state.input += chunk.toString()
        stream.write(chunk)
      })
      stream.once('close', () => state.closed++)
    }
    session.on('shell', (allow) => shell(allow()))
    session.on('exec', (allow, _, { command: cmd }) => {
      f.events.commands.push(cmd)
      const stream = allow()
      if (cmd === '/usr/sbin/pct enter 121') return shell(stream)
      const chunks = []
      stream.on('data', (chunk) => chunks.push(chunk))
      stream.once('end', async () => {
        await state.beforeCommand?.(cmd)
        const [output, code = 0] = reply(cmd, Buffer.concat(chunks).toString())
        if (code) stream.stderr.write(state.stderr ?? 'private-setting')
        stream.write(output)
        if (code !== null) stream.exit(code)
        stream.end()
      })
    })
  }
  return { ...f, state, profile }
}
