import { ctFixture } from './ct-fixture.mjs'

export const media = 'local:vztmpl/debian-13-standard.tar.zst'
export const iso = 'local:iso/debian-13.iso'
export const plan = {
  id: 201,
  kind: 'CT',
  action: 'create',
  confirmed: true,
  media,
  storage: 'ssd',
  bridge: 'vmbr0',
  tag: 20,
  name: 'portal',
  ip: 'dhcp',
  gw: '',
  start: true,
  cores: 2,
  disk: 8,
  memory: 1024,
}
export const app = {
  name: 'web',
  image: 'nginx:stable-alpine',
  internal: 80,
  port: 8080,
  bind: '127.0.0.1',
  installDocker: true,
}
export async function provisionFixture(options) {
  const f = await ctFixture(options)
  const { state } = f
  const respond = (data) => [JSON.stringify(data)]
  state.extra = []
  state.custom = (cmd) => {
    if (cmd.includes("'/nodes/pve-lab/storage'"))
      return respond([
        { storage: 'local', content: 'iso,vztmpl', active: 1 },
        { storage: 'ssd', content: 'rootdir,images', active: 1, avail: 40 * 2 ** 30 },
        { storage: 'offline', content: 'rootdir', active: 0 },
      ])
    if (cmd.includes("'/nodes/pve-lab/network'"))
      return respond([
        { type: 'bridge', iface: 'vmbr0' },
        { type: 'eth', iface: 'enp1' },
      ])
    if (cmd.includes(' --content vztmpl')) return respond([{ volid: media }])
    if (cmd.includes(' --content iso')) return respond([{ volid: iso }])
    if (cmd.includes('/cluster/nextid')) return respond('201')
    if (cmd.includes(' create 201 ')) {
      if (state.extra.length) return ['', 1]
      state.extra.push({
        type: cmd.includes('qm create') ? 'qemu' : 'lxc',
        node: state.host,
        vmid: 201,
        name: 'portal',
        status: 'stopped',
      })
      return ['']
    }
    if (cmd.endsWith(' start 201')) {
      if (state.startFails) return ['', 1]
      state.extra[0].status = 'running'
      return ['']
    }
    if (cmd.endsWith(' status 201')) return ['status: ' + state.extra[0].status]
    if (cmd.includes('apt-get')) return ['', state.engineFails ? 1 : 0]
    if (cmd.includes("'info'")) return ['29.0.1']
    if (cmd.includes("'run'")) return ['b'.repeat(64), state.runFails ? 1 : 0]
    if (cmd.includes("'inspect'")) return ['running']
  }
  return f
}
