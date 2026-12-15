import { createHash, randomUUID } from 'node:crypto'
import { mockNetwork } from './network-fixture.mjs'

export const migration = {
  id: 150,
  wanBridge: 'vmbr0',
  lanBridge: 'vmbr1',
  wan: '192.0.2.251/24',
  lan: '10.1.1.1/24',
  gateway: '192.0.2.1',
  ctIds: [121, 122],
}

export function topologyFixture() {
  const network = mockNetwork()
  const vm = {
    name: 'vm-lab',
    digest: 'b'.repeat(40),
    net0: 'virtio=AA:BB:00:00:01:0A,bridge=vmbr2,firewall=1',
    net1: 'virtio=AA:BB:00:00:01:0B,bridge=vmbr1,rate=4',
    net2: 'virtio=AA:BB:00:00:01:0C,bridge=vmbr3',
  }
  const ct = {
    digest: 'a'.repeat(40),
    hostname: 'services-web',
    net0: 'name=eth0,bridge=vmbr2,ip=10.1.1.2/24,gw=10.1.1.1,hwaddr=AA:BB:CC:DD:EE:FF,rate=10',
  }
  const archive = {
    digest: 'd'.repeat(40),
    hostname: 'archive',
    net0: 'name=eth0,bridge=vmbr0,ip=dhcp,hwaddr=AA:BB:CC:DD:EE:FE',
  }
  const gateway = {
    name: 'WAN_GW',
    interface: 'wan',
    uuid: randomUUID(),
    ipprotocol: 'inet',
    gateway: '192.168.30.1',
    upstream: true,
  }
  const interfaces = {
    lan: { identifier: 'lan', if: 'vtnet0', ipaddr: '10.1.1.1/24' },
    wan: { identifier: 'wan', if: 'vtnet1', ipaddr: '192.168.30.2/24', gateway: 'WAN_GW' },
  }
  const bridges = [0, 1, 2, 3].map((i) => ({
    type: 'bridge',
    iface: 'vmbr' + i,
    active: 1,
    bridge_ports: i ? 'none' : 'eth0',
    ...(i ? {} : { cidr: '192.0.2.250/24' }),
  }))
  const writes = []
  const lab = {
    vm,
    ct,
    archive,
    interfaces,
    gateway,
    bridges,
    writes,
    reads: [],
    async send(url, { method, body }) {
      if (method === 'POST') writes.push([url, body])
      else lab.reads.push(url.split('/api/')[1])
      if (lab.fail && url.includes(lab.fail.path)) throw Error('HTTP ' + lab.fail.status)
      if (url.endsWith('core/firmware/info'))
        return { product: { product_version: lab.version ?? '26.7' }, plugin: 'private-setting' }
      if (url.includes('interfaces/overview')) {
        network.rows = Object.values(interfaces).map((r) => ({
          identifier: r.identifier,
          description: r.identifier,
          macaddr: r.identifier === 'lan' ? 'AA:BB:00:00:01:0A' : 'AA:BB:00:00:01:0B',
          addr4: r.ipaddr,
          enabled: true,
          device: r.if,
          config: {
            identifier: r.identifier,
            if: r.if,
            enable: '1',
            ipaddr: r.ipaddr.split('/')[0],
            subnet: r.ipaddr.split('/')[1],
            blockpriv: r.blockpriv,
            gateway: lab.noGateway ? undefined : r.gateway,
            description: 'private-setting',
            ...lab.overrides?.[r.identifier],
          },
        }))
        if (lab.orphan)
          network.rows.push({
            identifier: 'opt2',
            description: 'Port',
            enabled: true,
            macaddr: 'AA:BB:00:00:01:0D',
          })
        if (url.includes('interfaces_info?')) return { rows: network.rows, total: network.rows.length }
        return network.send(url, { method, body })
      }
      if (lab.legacy && url.endsWith('/pending')) throw Error('HTTP 404')
      if (url.endsWith('/pending')) return { status: lab.pending ? 'pending' : 'ok' }
      if (lab.legacy && url.includes('get_item/')) {
        const { identifier, if: device } = interfaces[url.split('/').pop()]
        return {
          interface: {
            identifier,
            descr: 'private-setting',
            if: { [device]: { selected: 1 } },
            lock: '0',
          },
        }
      }
      if (url.includes('get_item/'))
        return {
          interface: {
            enable: '1',
            type4: { staticv4: { selected: 1 } },
            ...interfaces[url.split('/').pop()],
          },
        }
      if (url.includes('/search_gateway'))
        return lab.noGateway ? { rows: [], total: 0 } : { rows: [gateway] }
      if (url.includes('/set_item/')) {
        lab.pending = url.split('/').pop()
        interfaces[lab.pending].ipaddr = JSON.parse(body).interface.ipaddr
        return { result: 'saved' }
      }
      if (url.includes('search_item'))
        return { rows: [{ identifier: lab.pending, pending_action: 'update' }] }
      if (url.endsWith('set_gateway/' + gateway.uuid)) {
        gateway.gateway = JSON.parse(body).gateway_item.gateway
        return { result: 'saved' }
      }
      if (url.endsWith('reconfigure')) {
        lab.pending = null
        return { status: 'ok' }
      }
      throw Error('unexpected API')
    },
    configure(f) {
      f.profile.opnsenseVmid = 150
      const json = (v) => [JSON.stringify(v)]
      f.state.service = (cmd) => {
        if (cmd === 'test ! -e /etc/network/interfaces.new') return ['', lab.staged ? 1 : 0]
        if (cmd.startsWith('/usr/bin/pvesh create ')) {
          writes.push(cmd)
          lab.staged = true
          bridges.push({ iface: 'vmbr5', type: 'bridge', autostart: 1 })
          return ['']
        }
        if (cmd.includes("/network'")) return json(bridges)
        if (cmd.includes('/lxc/121/config')) return json(ct)
        if (cmd.includes('/lxc/122/config')) return json(archive)
        if (cmd.includes('/qemu/150/config')) return json(vm)
        if (cmd.includes('/lxc/121/interfaces')) return json([{ name: 'eth0', inet: '10.1.1.2/24' }])
        if (cmd.endsWith('ip -j addr show'))
          return json([{ ifname: 'eth0', addr_info: [{ local: '10.1.1.2', prefixlen: 24 }] }])
        if (cmd.endsWith('ip -j -4 route show default'))
          return json([{ dst: 'default', dev: 'eth0', gateway: '10.1.1.1' }])
        if (cmd.endsWith('ip -j -6 route show default')) return json([])
        if (cmd.includes(' -- ping -4 ')) return ['', lab.lost ? 1 : 0]
        if (cmd.includes(' set ')) {
          writes.push(cmd)
          if (lab.failRestore && cmd.includes(' set 150 ') && cmd.includes('bridge=vmbr2'))
            return ['', 1]
          const target = cmd.includes(' set 150 ') ? vm : cmd.includes(' set 122 ') ? archive : ct
          if (!cmd.includes('--digest ' + target.digest)) return ['', 1]
          for (const [, name, spec] of cmd.matchAll(/--(net\d+) '([^']+)'/g)) target[name] = spec
          target.digest = createHash('sha1').update(JSON.stringify(target)).digest('hex')
          return ['']
        }
      }
    },
  }
  return lab
}
