import { login } from './appliance-fixture.mjs'

export function mockNetwork() {
  const net = {
    requests: [],
    rows: [
      {
        identifier: 'lan',
        description: 'Bureau',
        enabled: true,
        macaddr: 'aa:bb:00:00:01:0a',
        addr4: '10.1.1.254/24',
        ipv4: [{ ipaddr: '10.7.7.1/26' }],
        private: login.secret,
      },
      {
        identifier: 'opt1',
        description: 'Services',
        enabled: true,
        macaddr: 'aa:bb:00:00:01:0b',
        vlan_tag: 20,
        addr4: '10.0.2.254/24',
      },
      {
        identifier: 'opt2',
        description: 'Invites',
        enabled: true,
        macaddr: 'aa:bb:00:00:01:0b',
        vlan_tag: 30,
        addr4: '10.0.3.1/24',
      },
      { identifier: 'opt3', description: 'private-key', enabled: true, addr4: '10.0.4.1/24' },
    ],
    async send(url, { method, body }) {
      net.requests.push({ url, method, body })
      if (net.denied) throw Error('HTTP 403')
      if (url.includes('interfaces/overview/interfacesInfo?')) return { rows: net.rows }
      if (url.endsWith('getRule')) return { rule: { interface: { lan: { value: 'Bureau' } } } }
      throw Error('Unexpected request')
    },
    configure(f) {
      f.profile.opnsenseVmid = 150
      const { state } = f
      state.cfg.net1 = 'name=eth1,hwaddr=AA:BB:CC:DD:EE:01,bridge=vmbr0,ip=dhcp,tag=20,firewall=1'
      const json = (v) => [JSON.stringify(v)]
      state.service = (cmd) => {
        if (cmd.includes("/network'"))
          return json([
            { type: 'bridge', iface: 'vmbr0' },
            { type: 'OVSBridge', iface: 'vmbr9' },
            { type: 'eth', iface: 'eth0' },
            {
              type: 'vlan',
              iface: 'vmbr0.70',
              'vlan-raw-device': 'vmbr0',
              'vlan-id': 70,
              address: '192.0.2.88',
              netmask: '255.255.255.192',
            },
          ])
        if (cmd.includes('/qemu/150/config'))
          return json({
            name: 'vm-lab',
            digest: 'b'.repeat(40),
            net0: 'virtio=AA:BB:00:00:01:0A,bridge=vmbr0,tag=10',
            net1: 'virtio=AA:BB:00:00:01:0B,bridge=vmbr0,trunks=20;30',
            cipassword: login.secret,
          })
        if (cmd.includes('/lxc/122/config'))
          return net.partial
            ? ['', 1]
            : json({
                hostname: 'archive',
                digest: 'd'.repeat(40),
                net0: 'name=eth0,bridge=vmbr0,tag=10,ip=10.7.7.2/26',
              })
        if (cmd.includes('/lxc/121/interfaces'))
          return json([
            { name: 'eth1', inet: '10.0.2.23/24' },
            { name: 'eth0', inet: '10.1.1.2/24' },
          ])
        if (cmd.endsWith('ip -j addr show'))
          return json([
            { ifname: 'eth1', addr_info: [{ local: '10.0.2.23', prefixlen: 24 }] },
            {
              ifname: 'eth0',
              addr_info: [
                { local: '10.1.1.2', prefixlen: 24 },
                { local: '2001:db8:1::2', prefixlen: 64 },
              ],
            },
            { ifname: 'docker0', addr_info: [{ local: '172.17.0.1', prefixlen: 16 }] },
          ])
        if (cmd.endsWith('ip -j -4 route show default'))
          return json([{ dst: 'default', dev: 'eth1', gateway: '10.0.2.1' }])
        if (cmd.endsWith('ip -j -6 route show default')) return json([])
      }
    },
  }
  return net
}
