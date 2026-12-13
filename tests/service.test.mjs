import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { serviceFixture } from './service-fixture.mjs'
import { app, plan } from './provision-fixture.mjs'
import { resolveAccess } from '../server/service-access.mjs'

const prepare = async (t) => {
  const f = await serviceFixture()
  t.after(() => f.close())
  return f
}
test('Service · real SSH connection, DHCP, two routed origins, local zone, automatic ACLs and single reload', async (t) => {
  const { fw, review, apply, service, setup, events } = await prepare(t)
  const router = await setup()
  assert.deepEqual((await service('addresses', { id: 121 })).addresses, [{ ip: fw.ct, nic: 'eth0' }])
  assert.equal((await service('addresses', { id: 150 })).addresses[0].ip, fw.vm)
  const v = await review(router)
  assert.equal(v.phase, 'review', v.error)
  assert.ok(!JSON.stringify(v).includes('secret'))
  assert.deepEqual(
    v.routes.map((s) => s.iface),
    ['lan', 'opt2', null],
  )
  assert.deepEqual(fw.events, [])
  assert.equal((await service('apply', { token: v.token })).error, 'plan')
  assert.equal(
    (await service('apply', { token: v.token, confirmed: true }, { 'x-pivert-tab': randomUUID() }))
      .error,
    'changed',
  )
  const result = await apply(v, { plan: { ...plan, name: 'replaced' } })
  assert.equal(result.phase, 'done', JSON.stringify(result))
  assert.equal(result.ip, '10.0.2.21')
  assert.equal(result.pve, 3)
  assert.equal(result.rules.length, 2)
  assert.equal(result.ready, true)
  assert.equal(fw.hostname, 'portal')
  assert.equal(fw.publish, '10.0.2.21:8080:80')
  assert.deepEqual(
    fw.ingress.map((r) => r.source),
    ['10.0.1.12', '10.0.3.0/24', '10.0.2.0/24'],
  )
  assert.ok(
    fw.ingress.every(
      (r) =>
        r.iface === 'net0' &&
        r.action === 'ACCEPT' &&
        r.enable === '1' &&
        r.proto === 'tcp' &&
        r.dport === '8080',
    ),
  )
  assert.equal(fw.opts.policy_in, 'DROP')
  assert.match(fw.guard, /ip saddr 10\.0\.1\.12 ip daddr 10\.0\.2\.21 tcp dport 8080 accept/)
  assert.match(fw.guard, /tcp dport 8080 drop/)
  assert.match(fw.guard, /ExecStartPre=/)
  assert.equal(fw.applied, 1)
  assert.equal(
    fw.saved.every((r) => r.enabled === '0'),
    true,
  )
  assert.deepEqual(
    [...fw.rules.values()].map((r) => [
      r.interface,
      r.source_net,
      r.destination_net,
      r.destination_port,
      r.enabled,
    ]),
    [
      ['lan', '10.0.1.12', '10.0.2.21', '8080', '1'],
      ['opt2', '10.0.3.0/24', '10.0.2.21', '8080', '1'],
    ],
  )
  assert.deepEqual(fw.events, [
    'ct',
    'isolate',
    'grant',
    'grant',
    'grant',
    'engine',
    'guard',
    'docker-create',
    'addRule',
    'addRule',
    'toggleRule',
    'toggleRule',
    'apply',
    'docker-start',
    'ready',
  ])
  assert.equal((await apply(v)).error, 'plan')
  assert.equal((await service('status')).job.phase, 'done')
  assert.equal((await service('status', {}, { 'x-pivert-tab': randomUUID() })).error, 'changed')
  assert.ok(
    events.commands.every(
      (cmd) => !cmd.includes('fake-lab-credential') && !cmd.includes('fake-transient'),
    ),
  )
})

test('Service · map OPNsense to the selected Proxmox VM by MAC including trunk, validate zone before writes', async (t) => {
  const { service, setup, review, fw } = await prepare(t)
  const router = await setup()
  const { zones } = await service('networks', { router, gateway: 150 })
  assert.deepEqual(zones, [
    { name: 'Bureau', id: 'lan', bridge: 'vmbr0', tag: 10 },
    { name: 'Web', id: 'opt1', bridge: 'vmbr0', tag: 20 },
  ])
  assert.deepEqual((await service('networks', { router, gateway: 121 })).zones, [])
  const zone = { ...zones[1], gateway: 150 }
  assert.equal((await review(router, { zone: { ...zone, id: 'lan' } })).error, 'routeChanged')
  assert.equal(
    (await review(router, { zone, plan: { ...plan, app, ip: '10.0.4.20/24', gw: '10.0.4.1' } })).error,
    'zoneMismatch',
  )
  assert.equal((await review(router, { zone })).zone, 'Web')
  assert.deepEqual(fw.events, [])
})
test('Service · automatic template, same-subnet traffic, no router or global changes', async (t) => {
  const { fw, review, service, apply, events } = await prepare(t)
  fw.cluster = false
  fw.noTemplate = true
  const { templates, download } = await service('options')
  assert.ok(download && templates.includes(download))
  const v = await review(undefined, {
    plan: { ...plan, app, media: download, ip: fw.address, gw: '10.0.2.1' },
    sources: [{ source: '10.0.2.35' }],
  })
  assert.equal(v.cluster, false)
  const result = await apply(v)
  assert.equal(result.phase, 'done', JSON.stringify(result))
  assert.ok(fw.downloaded)
  assert.equal(result.guard, true)
  assert.equal(fw.applied, 0)
  assert.equal(result.rules.length, 0)
  assert.equal(result.pve, 1)
  assert.ok(!events.commands.some((s) => s.includes('pvesh set') && s.includes('/cluster')))
})

test('Service · invalid audiences, stale addresses, changed ingress, offline API and explicit manual mapping', async (t) => {
  const { fw, review, setup, apply } = await prepare(t)
  const id = await setup()
  for (const source of ['10.0.1.1;id', '10.0.1.1/24', '::1', '0.0.0.0/0', '127.0.0.1', '230.20.2.5']) {
    assert.equal((await review(id, { sources: [{ source }] })).error, 'source')
  }
  assert.equal((await review(id, { sources: [] })).error, 'audience')
  assert.equal(
    (await review(id, { sources: [{ source: '10.0.1.0/24' }, { source: fw.ct }] })).error,
    'overlap',
  )
  assert.equal((await review(id, { plan: { ...plan, app: { ...app, port: 65536 } } })).error, 'invalid')
  assert.equal((await review(id, { plan: { ...plan, app, ip: fw.address } })).error, 'gateway')
  const v = await review(id)
  fw.ct = '10.0.1.34'
  assert.equal((await apply(v)).error, 'sourceChanged')
  const w = await review(id)
  fw.label = 'Renamed'
  assert.equal((await apply(w)).error, 'routeChanged')
  fw.offline = true
  assert.equal((await review(id)).error, 'remote')
  fw.offline = false
  fw.denied = true
  assert.equal((await review(id)).error, 'ingress')
  assert.equal((await review(id, { sources: [{ source: fw.ct, iface: 'lan' }] })).phase, 'review')
  assert.deepEqual(fw.events, [])
  const list = [
    { id: 'a', networks: ['10.0.0.0/16'] },
    { id: 'b', networks: ['10.0.1.0/24'] },
  ]
  assert.equal(resolveAccess([{ source: fw.ct }], 'dhcp', list)[0].iface, 'b')
  assert.throws(() => resolveAccess([{ source: fw.ct }], 'dhcp', [...list, list[1]]), /ingress/)
})

for (const [failure, error] of [
  ['filterFails', 'guestFilter'],
  ['guardFails', 'guard'],
  ['ipChanged', 'ipChanged'],
  ['applyFailure', 'apply'],
  ['duplicate', 'conflict'],
  ['lost', 'uncertain'],
  ['mutate', 'ruleChanged'],
]) {
  test('Service · no publication on ' + failure, async (t) => {
    const { fw, review, setup, apply } = await prepare(t)
    const v = await review(await setup())
    fw[failure] = true
    const result = await apply(v)
    assert.equal(result.phase, 'failed')
    assert.equal(result.error, error)
    assert.equal(fw.start, 0)
    if (failure === 'mutate') {
      assert.equal(result.cleanup, false)
      assert.equal(fw.rules.size, 1)
    } else assert.equal(fw.rules.size, 0)
  })
}
test('Service · rollback after partial OPNsense failure, retry on same CT with no duplicate grant or container', async (t) => {
  const { fw, review, setup, apply, service } = await prepare(t)
  const v = await review(await setup())
  fw.rejectAt = 2
  const failure = await apply(v)
  assert.equal(failure.error, 'rejected')
  assert.equal(failure.cleanup, true)
  assert.equal(fw.rules.size, 0)
  assert.equal(fw.start, 0)
  fw.rejectAt = 0
  assert.notEqual(failure.retryToken, v.token)
  assert.equal((await service('retry', { confirmed: true, token: v.token })).error, 'plan')
  const done = await service('retry', { confirmed: true, token: failure.retryToken })
  assert.equal((await service('retry', { confirmed: true, token: failure.retryToken })).error, 'plan')
  assert.equal(done.phase, 'done', JSON.stringify(done))
  assert.equal(fw.events.filter((x) => x === 'ct').length, 1)
  assert.equal(fw.events.filter((x) => x === 'docker-create').length, 1)
  assert.equal(fw.ingress.length, 3)
  assert.equal(fw.rules.size, 2)
})
test('Service · health check failure stops only the new container and withdraws permissions. Retry verifies CT identity', async (t) => {
  const { fw, review, setup, apply, service } = await prepare(t)
  const v = await review(await setup())
  fw.notReady = true
  const failure = await apply(v)
  assert.equal(failure.error, 'ready')
  assert.equal(fw.container, 'exited')
  assert.equal(fw.rules.size, 0)
  fw.marker = 'someone else'
  assert.equal(
    (await service('retry', { confirmed: true, token: failure.retryToken })).error,
    'targetChanged',
  )
  assert.equal(fw.start, 1)
})
