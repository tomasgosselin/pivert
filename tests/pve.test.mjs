import test from 'node:test'
import assert from 'node:assert/strict'
import { config, collector, collect, connection } from '../server/pve.mjs'
import { openProjects } from '../server/projects.mjs'
import { makeServer } from '../server/app.mjs'
const input = {
  id: crypto.randomUUID(),
  name: 'Atelier',
  node: 'pve',
  url: 'https://demo.invalid:8006',
  tokenEnv: 'PIVERT_TEST_TOKEN',
  meta: { site: 'BE' },
}
const profile = config(input)
const resources = [
  { type: 'node', node: 'other', mem: 15 },
  { type: 'node', node: 'pve', maxmem: 1000, mem: 500, status: 'online' },
  { type: 'lxc', node: 'pve', name: 'app', vmid: 123, cpu: 0.1, secret: 'hidden' },
  { type: 'qemu', node: 'pve', vmid: 124, name: 'gw' },
  { type: 'qemu', node: 'pve', vmid: 125, name: 'template', template: 1 },
  { type: 'storage', node: 'pve', storage: 'ssd', status: 'available', maxdisk: 50, disk: 30 },
]
async function fake(path) {
  if (path === '/cluster/resources') return resources
  if (path === '/nodes/pve/lxc/123/config?current=1')
    return {
      rootfs: 'ssd:secret',
      net0: 'name=eth0,bridge=vmbr0,tag=10,firewall=0',
      net1: 'bridge=vmbr1,trunks=15;20',
      unprivileged: 1,
      password: 'hidden',
    }
  if (path.endsWith('/firewall/options')) return { enable: 1 }
  throw new Error('redacted')
}
test('Profils HTTPS fixes, sans identifiant dans les URL, token absent refusé', () => {
  for (const bad of [
    { node: '../bad' },
    { everyMinutes: -1 },
    { url: 'http://demo.invalid' },
    { url: 'https://x@y' },
    { caFile: 'test' },
    { id: 'invalid' },
  ])
    assert.throws(() => config({ ...input, ...bad }))
  assert.throws(() => connection(profile))
})
test('PVE lecture ciblée, configurations partielles et filtrage des secrets', async () => {
  const { report, partial } = await collect(profile, fake)
  assert.equal(partial, 1)
  assert.equal(report.guests.length, 2)
  assert.equal(report.guests[0].ports[1].trunk, true)
  assert.equal(report.guests[1].ports, null)
  assert.equal(report.guests[0].ports[0].tag, 10)
  assert.equal(report.firewall.host, true)
  assert.doesNotMatch(JSON.stringify(report), /secret|hidden|other/)
})
test('Une clé absente d’une configuration lue vaut 0, une valeur illisible reste inconnue', async () => {
  const state = async (cfg) => {
    const read = (path) => (path.includes('/lxc/123/config') ? cfg : fake(path))
    const [ct] = (await collect(profile, read)).report.guests
    return [ct.unprivileged, ct.ports[0].firewall]
  }
  assert.deepEqual(await state({ net0: 'bridge=vmbr0' }), [false, false])
  assert.deepEqual(await state({ net0: 'bridge=vmbr0,firewall=1', unprivileged: 1 }), [true, true])
  assert.deepEqual(await state({ net0: 'bridge=vmbr0,firewall=maybe', unprivileged: 'maybe' }), [
    null,
    null,
  ])
})
test('Collectes non superposées, préservation de la cible et de la dernière mesure valide', async (t) => {
  const db = openProjects(':memory:')
  let fail = false
  const c = collector(
    [profile],
    () => db,
    () =>
      fail
        ? async () => {
            throw new Error()
          }
        : fake,
  )
  t.after(() => {
    c.close()
    db.close()
  })
  const first = c.sync(profile)
  assert.equal(await c.sync(profile), null)
  assert.equal((await first).rev, 1)
  const p = db.get(profile.id)
  p.board.moves['123/net0'] = ''
  db.save(p)
  assert.equal((await c.sync(profile)).rev, 3)
  assert.deepEqual(db.get(profile.id).board.moves, { '123/net0': '' })
  fail = true
  assert.equal((await c.sync(profile)).failed, true)
  assert.equal(db.get(profile.id).rev, 3)
  assert.equal(c.status()[0].failed, true)
})
test('Un profil ne réattribue pas automatiquement un projet à un client différent', async (t) => {
  const db = openProjects(':memory:')
  const p = config({ ...input, meta: { client: 'A' } })
  const c = collector(
    [p],
    () => db,
    () => fake,
  )
  t.after(() => {
    c.close()
    db.close()
  })
  assert.equal((await c.sync(p)).rev, 1)
  const changed = db.save({ ...db.get(p.id), meta: { client: 'B' } })
  assert.equal((await c.sync(p)).failed, true)
  assert.equal(c.status()[0].clientConflict, true)
  assert.deepEqual(db.get(p.id), changed)
  p.meta.client = 'B'
  assert.equal((await c.sync(p)).rev, 3)
  assert.equal(c.status()[0].clientConflict, false)
})
test('Connecteur HTTP autorise uniquement les profils du serveur', async (t) => {
  const server = makeServer({
    profiles: [profile],
    connect: () => fake,
    projectStore: () => openProjects(':memory:'),
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/connections'
  const headers = { 'x-pve-request': 'local', origin }
  const response = await (await fetch(url, { headers })).text()
  assert.doesNotMatch(response, /TOKEN|demo.invalid/)
  const post = { method: 'POST', headers }
  const metrics = url + '/' + profile.id + '/live'
  assert.equal((await fetch(metrics, { headers })).status, 404)
  assert.equal(
    (
      await fetch(metrics, {
        method: 'POST',
        headers: { ...headers, origin: 'https://example.invalid' },
      })
    ).status,
    403,
  )
  const live = await (await fetch(metrics, post)).json()
  assert.equal(live.metrics.mem, 500)
  assert.equal(live.storage[0].used, 30)
  assert.equal(live.guests.length, 2)
  assert.equal(live.guests[0].ports, null)
  assert.doesNotMatch(JSON.stringify(live), /secret|hidden|other/)
  assert.deepEqual(await (await fetch(origin + '/api/projects', { headers })).json(), [])
  assert.equal((await fetch(url + '/unknown/sync', post)).status, 404)
  assert.equal((await fetch(url + '/' + profile.id + '/sync', post)).status, 200)
})
