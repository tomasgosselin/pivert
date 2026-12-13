import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { app, plan, provisionFixture, iso, media } from './provision-fixture.mjs'

async function setup(t) {
  const f = await provisionFixture()
  t.after(() => f.close())
  const { access } = (await f.request('inventory', f.profile)).json
  const call = async (body, headers) => (await f.request('provision', { access, ...body }, headers)).json
  return { ...f, call }
}
test('Provision · select live media and storage, reject forged inputs and stale targets', async (t) => {
  const { call, events, state } = await setup(t)
  const data = await call({ action: 'options' })
  assert.deepEqual(data.media.sort(), [iso, media])
  assert.equal(data.targets.length, 2)
  assert.deepEqual(data.bridges, ['vmbr0'])
  assert.equal(data.next, 201)
  for (const bad of [
    { bridge: 'vmbr0;ls' },
    { tag: 4095 },
    { ip: 'fe80::/10' },
    { media: 'local:vztmpl/missing.tar' },
    { storage: 'offline' },
    { id: 121 },
    { disk: 80 },
    { confirmed: false },
    { app: { ...app, bind: 'bad' } },
    { app: { ...app, image: '--help' } },
    { name: 'a;id' },
  ])
    assert.ok((await call({ ...plan, ...bad })).error)
  assert.equal((await call(plan, { 'x-pivert-tab': randomUUID() })).error, 'changed')
  state.host = 'other-node'
  assert.equal((await call(plan)).error, 'changed')
  assert.ok(events.commands.every((s) => !s.includes(' create ')))
})
test('Provision · create unprivileged CT, start, install and verify Docker on loopback', async (t) => {
  const { call, events } = await setup(t)
  const done = await call({ ...plan, app })
  assert.deepEqual(done, {
    id: 201,
    created: true,
    started: true,
    app: { name: 'pivert-web', port: '127.0.0.1:8080:80' },
  })
  assert.match(
    events.commands.find((c) => c.includes('pct create')),
    /--unprivileged' '1'.*name=eth0,bridge=vmbr0,firewall=1,tag=20,ip=dhcp/,
  )
  assert.ok(
    events.commands.some((c) =>
      c.includes("pct exec 201 -- 'docker' '--host' 'unix:///var/run/docker.sock' 'run'"),
    ),
  )
  assert.equal((await call({ ...plan, app })).error, 'creation')
  assert.equal(events.commands.filter((c) => c.includes("'run'")).length, 1)
})
test('Provision · VM with ISO, keep partial CT creation on error and allow installs on existing CTs', async (t) => {
  const { call, state, events } = await setup(t)
  state.startFails = true
  assert.equal((await call({ ...plan, kind: 'VM', media: iso })).partial, 'power')
  assert.ok(events.commands.some((c) => c.includes('qm create 201') && c.includes(iso + ',media=cdrom')))
  assert.equal(
    (await call({ action: 'install', id: 150, kind: 'CT', confirmed: true, app })).error,
    'changed',
  )
  assert.equal(
    (await call({ action: 'install', id: 122, kind: 'CT', confirmed: true, app })).error,
    'state',
  )
  assert.equal(
    (await call({ action: 'install', id: 121, kind: 'CT', confirmed: true, app })).app.name,
    'pivert-web',
  )
  assert.ok(events.commands.every((c) => !c.includes(' destroy ')))
})
test('Provision · partial result after Docker failure avoids a second creation', async (t) => {
  const { call, state } = await setup(t)
  state.engineFails = true
  assert.deepEqual(await call({ ...plan, app }), {
    id: 201,
    created: true,
    started: true,
    partial: 'engine',
  })
})
