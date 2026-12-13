import { randomUUID, createHash } from 'node:crypto'
import { mockNetwork } from './network-fixture.mjs'
import { mockFilters } from './firewall-fixture.mjs'
import { call, sse, completed, finalText } from './astra-fixture.mjs'
export const args = {
  id: 121,
  nic: null,
  network: 'Services',
  ipv4: null,
  gw4: null,
  ipv6: null,
  gw6: null,
  policy: 'preserve',
  keep: [],
}
export function simulate(body, params = args) {
  const outputs = body.input.filter((i) => i.type === 'function_call_output')
  if (!outputs.length) return sse([completed([call('list_networks', {})])])
  if (outputs.length === 1) return sse([completed([call('inspect_move', params)])])
  if (outputs.length === 2) return sse([completed([call('prepare_move', params)])])
  return finalText('Résultat du déplacement · ' + JSON.parse(outputs.at(-1).output).status)
}
export function moveFixture() {
  const net = mockNetwork(),
    filter = mockFilters(),
    writes = filter.writes
  const vm = {
    name: 'worker',
    digest: 'e'.repeat(40),
    agent: 1,
    net0: 'virtio=00:11:22:33:44:55,bridge=vmbr0,tag=10,rate=4,firewall=1',
  }
  const c = {
    ...filter,
    net,
    vm,
    pools: [{ pools: '10.0.2.100 - 10.0.2.200' }],
    reservations: [{ ip_address: '10.0.2.8', hw_address: '11:22:33:44:55:66' }],
  }
  filter.guest.push({
    type: 'in',
    iface: 'net0',
    enable: 1,
    action: 'ACCEPT',
    dest: '10.1.1.2',
    proto: 'tcp',
    dport: 5432,
  })
  filter.rules.push({
    ...filter.rules[0],
    uuid: randomUUID(),
    sequence: '20',
    source_net: '10.1.1.2',
    destination_net: '192.0.2.30',
    destination_port: '5432',
    ipprotocol: 'inet',
  })
  c.send = async (url, params) => {
    if (url.includes('interfaces/overview')) return net.send(url, params)
    if (/api\/(kea|dnsmasq)/.test(url)) {
      if (c.denied || params.method !== 'GET') throw Error('HTTP 403')
      const rows = url.includes('dhcpv4/searchSubnet')
        ? c.pools
        : url.includes('dhcpv4/searchReservation')
          ? c.reservations
          : []
      return { total: rows.length, rows }
    }
    if (url.includes('reconfigure') && c.concurrent) c.concurrent()
    return filter.send(url, params)
  }
  c.configure = (f) => {
    net.configure(f)
    const network = f.state.service
    filter.configure(f)
    const filters = f.state.service
    const { state } = f
    delete state.cfg.net1
    state.extra = [{ type: 'qemu', node: state.host, vmid: 151, name: 'worker', status: 'running' }]
    state.service = (cmd, input) => {
      const json = (v) => [JSON.stringify(v)]
      if (cmd.includes('/lxc/122/config'))
        return json({
          hostname: 'archive',
          digest: 'd'.repeat(40),
          net0: 'name=eth0,bridge=vmbr0,ip=10.0.2.3/24,gw=10.0.2.254,tag=20',
        })
      if (cmd.includes('/qemu/151/config'))
        return json(c.pending && cmd.includes('--current') ? c.pending : vm)
      if (cmd.includes('/qemu/151/agent/'))
        return json({ result: [{ 'hardware-address': '00:11:22:33:44:55', 'ip-addresses': [] }] })
      if (cmd.endsWith('qm status 151')) return ['status: running\n']
      if (cmd.includes('qm set 151')) {
        writes.push('vm')
        if (!cmd.includes('--digest ' + vm.digest)) return ['', 1]
        for (const [, key, value] of cmd.matchAll(/--(ipconfig0|net0) '([^']+)'/g)) vm[key] = value
        if (cmd.includes("--delete 'ipconfig0'")) delete vm.ipconfig0
        vm.digest = createHash('sha1').update(JSON.stringify(vm)).digest('hex')
        return ['']
      }
      if (cmd.includes('pct set 121')) {
        writes.push('ct')
        if (c.rejectPort) return ['', 1]
        return
      }
      if (cmd.includes(' -- ping ')) return ['', c.reply ? 0 : 1]
      const flds = Object.fromEntries(state.cfg.net0.split(',').map((p) => p.split('=')))
      const ip = c.mismatch ? '10.1.1.2/24' : flds.ip === 'dhcp' ? '10.0.2.150/24' : flds.ip
      if (cmd.includes('/lxc/121/interfaces') || cmd.endsWith('ip -j addr show'))
        return json([{ name: 'eth0', inet: ip, inet6: flds.ip6 === 'auto' ? null : flds.ip6 }])
      if (cmd.includes('route show default')) {
        const gateway = cmd.includes('-6') ? flds.gw6 : flds.gw
        return json(gateway ? [{ dst: 'default', dev: 'eth0', gateway }] : [])
      }
      return network(cmd, input) ?? filters(cmd, input)
    }
  }
  return c
}
