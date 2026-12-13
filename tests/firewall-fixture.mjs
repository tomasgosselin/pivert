import { randomUUID, createHash } from 'node:crypto'
import { login } from './appliance-fixture.mjs'
export const edit = (layer, op, ref = '', values = {}) => ({
  layer,
  op,
  ref,
  changes: Object.entries(values).map(([field, value]) => ({ field, value: String(value) })),
})
export const allow = {
  direction: 'in',
  interface: 'net0',
  source: '10.0.0.4',
  destination: '@net0',
  port: 5432,
  protocol: 'tcp',
  action: 'ACCEPT',
  enabled: 1,
}
export function mockFilters() {
  const rules = [
    {
      uuid: randomUUID(),
      interface: 'lan',
      enabled: '1',
      direction: 'in',
      action: 'pass',
      quick: '1',
      protocol: 'TCP',
      source_net: 'any',
      destination_net: 'servers',
      destination_port: '443',
      sequence: '10',
      prio_group: '2',
      description: 'REDACT_ME',
    },
  ]
  const aliases = [
    {
      uuid: randomUUID(),
      name: 'web',
      type: 'host',
      content: '10.1.1.2',
      enabled: '1',
      description: 'REDACT_ME',
    },
    { uuid: randomUUID(), name: 'servers', type: 'network', content: 'web', enabled: '1' },
  ]
  const writes = []
  const guest = [
    { type: 'group', action: 'clients', iface: 'net0', enable: 1 },
    { type: 'in', action: 'DROP', source: '+partners', enable: 1, comment: 'REDACT_ME' },
  ]
  const sets = { guest, node: [], datacenter: [] }
  const cfg = { rules, aliases, writes, guest, sets }
  const legacy = {
    legacy: '1',
    source_net: 'any',
    destination_net: '10.1.1.0/24',
    action: 'block',
    enabled: '1',
    interface: 'lan',
    direction: 'in',
    description: 'REDACT_ME',
  }
  const send = async (url, { method, body }) => {
    const [scope, verb, id] = new URL(url).pathname.split('/').slice(3)
    const alias = scope === 'alias'
    const list = alias ? aliases : rules
    const name = alias ? 'alias' : 'rule'
    const row = list.find((r) => r.uuid === id)
    if (cfg.denied === scope) throw Error('HTTP 403')
    if (cfg.snake && /[A-Z]/.test(verb)) throw Error('HTTP 404')
    if (['getRule', 'get_rule'].includes(verb) && !id)
      return {
        rule: {
          interface: { lan: { value: 'Local', selected: 0 }, opt1: { value: 'Services', selected: 0 } },
        },
      }
    if (verb.startsWith('search')) {
      const rows = alias
        ? list
        : [
            ...list.map((r) => ({ ...r, pf_rules: cfg.pfRules ?? '2', packets: cfg.packets ?? 9 })),
            legacy,
          ]
      return { rows, total: rows.length + (cfg.truncated ? 1 : 0) }
    }
    if (verb.startsWith('get')) return { [name]: row }
    if (method !== 'POST') throw Error('HTTP 404')
    writes.push(verb)
    if (cfg.reject === verb) return { result: 'failed' }
    if (cfg.drop === verb) throw Error('timeout')
    if (['apply', 'reconfigure'].includes(verb)) {
      if (cfg.reloadError) {
        cfg.reloadError = false
        return { status: 'error' }
      }
      return { status: 'ok' }
    }
    const data = JSON.parse(body)[name]
    if (verb.startsWith('add')) {
      const uuid = randomUUID()
      list.push({ uuid, ...data })
      return { result: 'saved', uuid }
    }
    if (!row) return { result: 'failed' }
    if (verb.startsWith('set')) {
      Object.assign(row, data)
      return { result: 'saved' }
    }
    if (verb.startsWith('del')) {
      list.splice(list.indexOf(row), 1)
      return { result: 'deleted' }
    }
    throw Error('HTTP 404')
  }
  function configure(f) {
    f.state.cfg.net0 += ',firewall=1'
    f.state.service = (cmd) => {
      const json = (v) => [JSON.stringify(v)]
      if (cmd.includes('/systemctl is-active ')) return ['active\n']
      if (cmd.includes('/qemu/150/config'))
        return json({
          name: 'vm-lab',
          digest: 'b'.repeat(40),
          net0: 'virtio=AA:BB:CC:DD:EE:FF,bridge=vmbr0,firewall=1',
          ipconfig0: 'ip=192.0.2.3/24',
        })
      if (cmd.includes('/interfaces')) return json([{ name: 'eth0', inet: '10.1.1.2/24' }])
      if (!cmd.includes('/firewall/')) return
      const [, verb, path] = /pvesh (\w+) '([^']+)'/.exec(cmd)
      const layer = path.startsWith('/cluster') ? 'datacenter' : /lxc|qemu/.test(path) ? 'guest' : 'node'
      const list = sets[layer]
      const digest = createHash('sha1').update(JSON.stringify(list)).digest('hex')
      if (verb === 'get') {
        if (cfg.missing === layer) return ['', 1]
        if (path.endsWith('/options'))
          return json({ enable: 1, policy_in: 'DROP', policy_out: 'ACCEPT' })
        if (path.endsWith('/rules')) return json(list.map((r, pos) => ({ ...r, pos, digest })))
        if (path.endsWith('/groups')) return json([{ group: 'clients' }])
        if (path.endsWith('/groups/clients'))
          return json([
            { pos: 0, type: 'in', action: 'ACCEPT', source: 'trusted', dport: 443, enable: 1, digest },
          ])
        if (path.endsWith('/aliases'))
          return json(layer === 'datacenter' ? [{ name: 'trusted', cidr: '10.1.1.0/24' }] : [])
        if (path.endsWith('/ipset')) return json(layer === 'guest' ? [{ name: 'partners' }] : [])
        if (path.endsWith('/ipset/partners')) return json([{ cidr: '10.1.1.2' }])
        return ['', 1]
      }
      const data = Object.fromEntries(
        [...cmd.matchAll(/--([\w-]+) '([^']*)'/g)].map(([, k, v]) => [k, v]),
      )
      writes.push(layer + '.' + verb)
      if (verb === 'create') {
        list.unshift(data)
        return ['']
      }
      if (data.digest !== digest) return ['', 1]
      delete data.digest
      const pos = Number(path.split('/').at(-1))
      if (verb === 'delete') list.splice(pos, 1)
      else if (data.moveto) {
        const [item] = list.splice(pos, 1)
        list.splice(data.moveto > pos ? data.moveto - 1 : data.moveto, 0, item)
      } else {
        for (const k of data.delete?.split(',') ?? []) delete list[pos][k]
        delete data.delete
        Object.assign(list[pos], data)
      }
      return ['']
    }
  }
  return { ...cfg, cfg, send, configure }
}
export async function connectFilters(f) {
  const access = (await f.request('inventory', f.profile)).json.access
  await f.request('activate', { access })
  const result = await fetch(f.base + '/api/opnsense/connect', {
    method: 'POST',
    headers: f.headers,
    body: JSON.stringify(login),
  })
  if (!result.ok) throw Error('OPNsense double unavailable')
  return access
}
