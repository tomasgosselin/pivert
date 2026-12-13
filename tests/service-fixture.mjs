import { randomUUID } from 'node:crypto'
import { makeServer } from '../server/app.mjs'
import { provisionFixture, plan, app } from './provision-fixture.mjs'
import { login } from './appliance-fixture.mjs'
const json = (data) => [JSON.stringify(data)]
const container = 'd'.repeat(64)
const selected = (value) => ({
  [value]: { value, selected: 1 },
  other: { value: 'unused', selected: 0 },
})
export async function serviceFixture() {
  const fw = {
    rules: new Map(),
    events: [],
    address: '10.0.2.21/24',
    vm: '10.0.1.13',
    ct: '10.0.1.12',
    cluster: true,
    opts: { digest: 'a'.repeat(40) },
    ingress: [],
    saved: [],
    start: 0,
    applied: 0,
  }
  const send = async (url, { body, headers }) => {
    const u = new URL(url)
    if (
      u.origin !== login.origin ||
      headers.Authorization !== 'Basic ' + Buffer.from(login.key + ':' + login.secret).toString('base64')
    )
      throw Error('HTTP 403')
    if (fw.offline) throw Error('unavailable')
    if (u.pathname === '/api/interfaces/overview/interfacesInfo') {
      if (fw.denied) throw Error('HTTP 403')
      return {
        rows: [
          { identifier: 'lan', enabled: true, addr4: '10.0.1.1/24', macaddr: 'aa:bb:00:00:01:0a' },
          {
            identifier: 'opt1',
            enabled: true,
            macaddr: 'aa:bb:00:00:01:0b',
            vlan_tag: 20,
            ipv4: [{ ipaddr: '10.0.2.1/24' }],
          },
          { identifier: 'opt2', enabled: true, addr4: '10.0.3.1/24' },
        ],
      }
    }
    const [action, id, value] = u.pathname.split('/').slice(4)
    if (body) fw.events.push(action)
    if (action === 'getRule') {
      if (!id)
        return {
          rule: {
            interface: {
              lan: { value: fw.label ?? 'Bureau' },
              opt1: { value: 'Web' },
              opt2: { value: 'VPN' },
            },
          },
        }
      const saved = fw.rules.get(id)
      if (!saved) return {}
      const rule = structuredClone(saved)
      for (const k of ['interface', 'action', 'direction', 'protocol', 'ipprotocol'])
        rule[k] = selected(rule[k])
      return { rule }
    }
    if (action === 'searchRule') {
      if (fw.duplicate)
        return { rows: [{ uuid: randomUUID(), description: u.searchParams.get('searchPhrase') }] }
      return {
        rows: [...fw.rules]
          .map(([uuid, r]) => ({ uuid, ...r }))
          .filter((row) => row.description.includes(u.searchParams.get('searchPhrase'))),
      }
    }
    if (action === 'addRule') {
      if (fw.rejectAt === fw.rules.size + 1) return { result: 'failed' }
      const uuid = randomUUID(),
        rule = JSON.parse(body).rule
      fw.saved.push(structuredClone(rule))
      fw.rules.set(uuid, rule)
      if (fw.lost) throw Error('timeout')
      return { uuid, result: 'saved' }
    }
    if (action === 'toggleRule' && fw.rules.has(id)) {
      const rule = fw.rules.get(id)
      rule.enabled = value
      if (fw.mutate) rule.destination_port = '8888'
      return { result: 'ok' }
    }
    if (action === 'apply') {
      fw.applied++
      return { status: fw.applyFailure ? 'error' : 'OK' }
    }
    if (action === 'delRule' && !fw.deleteFailure) {
      fw.rules.delete(id)
      return { result: 'deleted' }
    }
    throw Error('unhandled')
  }
  const f = await provisionFixture({
    app: (params) =>
      makeServer({ ...params, sshOptions: { ...params.sshOptions, firewallRequest: send } }),
  })
  const { state } = f
  state.service = (cmd, input) => {
    if (cmd.includes('/qemu/150/config'))
      return json({
        net0: 'virtio=AA:BB:00:00:01:0A,bridge=vmbr0,tag=10',
        net1: 'virtio=AA:BB:00:00:01:0B,bridge=vmbr0,trunks=20;30',
      })
    if (cmd.includes('ip -j -4 addr show'))
      return json([
        { ifname: 'eth0', addr_info: [{ local: fw.ct }] },
        { ifname: 'docker0', addr_info: [{ local: '172.17.0.1' }] },
      ])
    if (cmd.includes('network-get-interfaces'))
      return json([{ name: 'ens18', 'ip-addresses': [{ 'ip-address': fw.vm }] }])
    if (cmd.includes('/cluster/firewall/options')) return json({ enable: fw.cluster ? 1 : 0 })
    if (fw.noTemplate && cmd.includes('--content vztmpl')) return json([])
    if (cmd.includes('pveam available')) return ['system  debian-13-standard_13.1-1_amd64.tar.zst']
    if (cmd.includes('pveam download')) {
      fw.noTemplate = false
      fw.downloaded = true
      return ['']
    }
    if (fw.downloaded && cmd.includes('--content vztmpl'))
      return json([{ volid: 'local:vztmpl/debian-13-standard_13.1-1_amd64.tar.zst' }])
    if (cmd.includes('pct create 201')) {
      fw.events.push('ct')
      fw.marker = cmd.match(/PiVErt deployment [0-9a-f-]+/)?.[0]
      fw.net = cmd.match(/name=eth0,[^']+/)?.[0]
      fw.hostname = cmd.match(/'--hostname' '([^']+)'/)?.[1]
    }
    if (cmd.includes('/lxc/201/config'))
      return json({
        description: fw.marker + '\n',
        hostname: fw.hostname,
        net0: fw.net,
        unprivileged: 1,
      })
    if (cmd.includes('/lxc/201/firewall/options')) {
      if (cmd.includes('pvesh set')) {
        fw.events.push('isolate')
        if (fw.filterFails) return ['', 1]
        fw.opts = { enable: 1, policy_in: 'DROP', policy_out: 'ACCEPT', dhcp: 1 }
        return ['']
      }
      return json(fw.opts)
    }
    if (cmd.includes('/lxc/201/firewall/rules')) {
      if (cmd.includes('pvesh create')) {
        fw.events.push('grant')
        const row = Object.fromEntries(
          [...cmd.matchAll(/'--(\w+)' '([^']+)'/g)].map(([, k, v]) => [k, v]),
        )
        fw.ingress.unshift(row)
        return ['']
      }
      return json(fw.ingress.map((r, pos) => ({ ...r, pos })))
    }
    if (cmd.includes('ip -4 -o addr')) {
      if (fw.ipChanged && fw.container) fw.address = '10.0.2.22/24'
      return ['2: eth0 inet ' + fw.address + ' brd 10.0.2.255 scope global eth0\n']
    }
    if (input.includes('apt-get')) {
      fw.events.push('engine')
      return ['', fw.engineFails ? 1 : 0]
    }
    if (input.includes('PIVERT_NFT')) {
      fw.events.push('guard')
      fw.guard = input
      return ['', fw.guardFails ? 1 : 0]
    }
    if (cmd.includes("'pull'")) return ['', fw.pullFails ? 1 : 0]
    if (cmd.includes("'create'") && cmd.includes("'docker'")) {
      fw.events.push('docker-create')
      fw.container = 'created'
      fw.publish = cmd.match(/'--publish' '([^']+)'/)[1]
      return [container]
    }
    if (cmd.includes("'inspect'") && cmd.includes('pivert.job'))
      return [container + ' ' + fw.marker.split(' ').at(-1) + ' ' + fw.container]
    if (cmd.includes("'start'") && cmd.includes(container)) {
      fw.events.push('docker-start')
      fw.start++
      fw.container = 'running'
      return ['']
    }
    if (cmd.includes("'port'")) return [fw.publish.split(':').slice(0, 2).join(':')]
    if (cmd.includes('/dev/tcp/')) {
      fw.events.push('ready')
      return ['', fw.notReady ? 1 : 0]
    }
    if (cmd.includes("'stop'") && cmd.includes(container)) {
      fw.container = 'exited'
      return ['']
    }
    if (cmd.includes("'update'")) return ['']
  }
  const api = async (action, body = {}) => {
    const response = await fetch(f.base + '/api/opnsense/' + action, {
      method: 'POST',
      headers: f.headers,
      body: JSON.stringify(body),
    })
    return response.json()
  }
  const password = randomUUID()
  f.profile.opnsenseVmid = 150
  const { access } = (await f.request('inventory', f.profile)).json
  const service = async (action, params = {}, headers) =>
    (await f.request('service', { access, action, ...params }, headers)).json
  const setup = async () => {
    await f.request('create', { password })
    return (await api('save', login)).id
  }
  const review = (router, params = {}) =>
    service('review', {
      plan: { ...plan, app },
      router,
      sources: [{ guest: 121, source: fw.ct }, { source: '10.0.3.0/24' }, { source: 'zone' }],
      ...params,
    })
  const apply = ({ token }, params = {}) => service('apply', { confirmed: true, token, ...params })
  return { ...f, fw, service, api, review, setup, apply, password }
}
