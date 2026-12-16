import { mockNetwork } from './network-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { call, completed, sse, finalText, planResult } from './pili-fixture.mjs'

export const assignment = {
  device: 'vtnet2',
  description: 'Atelier',
  enabled: true,
  ipv4: '192.0.2.1/24',
}
export function routerFixture(base = mockNetwork()) {
  const lab = {
    ...base,
    writes: [],
    reads: [],
    rows: [{ identifier: 'lan', if: 'vtnet1', descr: 'LAN' }],
    subnets: [],
    async send(url, opts) {
      const path = url.split('/api/')[1]
      const body = opts.body && JSON.parse(opts.body)
      if (!path.startsWith('interfaces/assignment/') && !path.startsWith('kea/dhcpv4/'))
        return base.send(url, opts)
      if (opts.method === 'POST') lab.writes.push({ path, body })
      else lab.reads.push(path)
      if (lab.fail && path.endsWith(lab.fail.path)) throw Error('HTTP ' + lab.fail.status)
      if (path === 'kea/dhcpv4/search_subnet?current=1&rowCount=-1')
        return { rows: structuredClone(lab.subnets), total: lab.subnets.length }
      if (path === 'kea/dhcpv4/add_subnet') {
        if (!lab.noChange) lab.subnets.push({ uuid: 'fake-id', ...body.subnet4 })
        return { result: 'saved' }
      }
      const action = path.split('/').slice(2).join('/')
      if (action === 'pending') {
        if (lab.legacy) throw Error('HTTP 404')
        return { status: lab.pending ? 'pending' : 'ok' }
      }
      const devices = {
        vtnet1: { value: 'LAN' },
        vtnet2: { value: 'Port 2 (aa:bb:00:00:01:0c)' },
        vtnet3: { value: 'Port 3' },
      }
      if (action === 'get_item')
        return {
          interface: {
            if: devices,
            ...(!lab.legacy && { enable: '1', type4: {}, ipaddr: '' }),
            password: 'do-not-share',
            other: login.secret,
          },
        }
      if (action === 'search_item?current=1&rowCount=-1')
        return { total: lab.rows.length, rows: structuredClone(lab.rows) }
      if (action.startsWith('get_item/')) {
        const row = lab.rows.find((r) => r.identifier === action.split('/')[1])
        if (!row) return []
        devices[row.if].selected = 1
        return {
          interface: {
            ...row,
            if: devices,
            ...(lab.mismatch && !lab.pending && { ipaddr: '192.0.2.77/24' }),
          },
        }
      }
      if (action === 'set_item/lan') {
        lab.pending = true
        Object.assign(lab.rows[0], body.interface, { pending_action: 'update' })
        if (lab.concurrent) lab.rows.push({ identifier: 'opt8', if: 'vtnet3', pending_action: 'update' })
        return { result: 'saved' }
      }
      if (action === 'add_item') {
        const row = { ...body.interface, identifier: 'opt7' }
        if (!lab.legacy) {
          lab.pending = true
          row.pending_action = 'update'
        }
        lab.rows.push(row)
        if (lab.concurrent) lab.rows[0].pending_action = 'update'
        if (lab.lost) throw Error('Disconnected')
        return { result: 'saved', uuid: lab.legacy ? 'internal-uuid' : 'opt7' }
      }
      if (action === 'reconfigure') {
        lab.pending = false
        if (lab.notApplied) lab.rows[0].descr = 'LAN'
        for (const row of lab.rows) delete row.pending_action
        return { status: 'ok' }
      }
      throw Error('Unsupported mock path')
    },
  }
  return lab
}
export function routerConversation(steps) {
  return (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (planResult(body) || outputs.length >= steps.length)
      return finalText('Bilan OPNsense du laboratoire')
    return sse([completed([call(...steps[outputs.length])])])
  }
}
