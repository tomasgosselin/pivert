import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { makeServer } from '../server/app.mjs'
import { openProjects } from '../server/projects.mjs'
import { fixture } from './ssh-fixture.mjs'

export async function appliance({ protector, idleMs } = {}) {
  const calls = []
  const state = { writes: [], duplicate: false, fault: false, changed: false }
  const uuid = randomUUID()
  async function firewallRequest(url, options) {
    const { method, body } = options
    calls.push({ url, method })
    if (state.offline) throw Error('unreachable')
    if (url.endsWith('/getRule')) {
      await state.waitForInterfaces?.()
      return {
        rule: {
          interface: {
            lan: { value: state.changed ? 'New LAN' : 'LAN' },
            opt1: { value: 'DMZ' },
            lo0: { value: 'Loopback' },
          },
        },
      }
    }
    if (url.endsWith('searchPhrase=PiVErt')) return { rows: state.writes.map((r) => ({ ...r, uuid })) }
    if (url.includes('/searchRule?'))
      return { rows: state.duplicate ? [{ description: 'PiVErt - Portail' }] : [] }
    if (url.endsWith('/addRule')) {
      state.writes.push(JSON.parse(body).rule)
      if (state.fault) throw new Error('dropped response')
      return { uuid, result: 'saved' }
    }
    if (url.endsWith('/getRule/' + uuid)) return { rule: state.writes.at(-1) }
    if (url.includes('/toggleRule/' + uuid + '/')) {
      state.writes.at(-1).enabled = url.slice(-1)
      return { result: 'ok' }
    }
    if (url.endsWith('/apply')) return { status: state.reloadError ? 'error' : 'OK' }
    throw Error('Unexpected request')
  }
  const f = await fixture({
    idleMs,
    app: (options) =>
      makeServer({
        ...options,
        projectStore: () => openProjects(join(options.sshOptions.directory, 'projects.sqlite')),
        sshOptions: { ...options.sshOptions, firewallRequest, protector },
        updateCheck: async () => ({ latest: 'v3.1.0', available: true, desktop: true, installer: true }),
      }),
  })
  async function api(action, body = {}, headers = {}) {
    const reply = await fetch(f.base + '/api/opnsense/' + action, {
      method: 'POST',
      headers: { ...f.headers, ...headers },
      body: JSON.stringify(body),
    })
    return { status: reply.status, ...(await reply.json()) }
  }
  return { ...f, api, calls, state, uuid }
}
export const login = {
  origin: 'https://demo.invalid:444',
  key: 'fake-lab-credential-123',
  secret: 'fake-transient-secret-123',
}
export const rule = {
  description: 'Portail',
  source: '10.0.1.0/24',
  destination: '10.0.2.20',
  port: 443,
  iface: 'lan',
  protocol: 'TCP',
  action: 'pass',
}
