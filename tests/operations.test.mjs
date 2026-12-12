import test from 'node:test'
import assert from 'node:assert/strict'
import { policy, operations, plan, inspectMedia } from '../server/operations.mjs'
import { parseCompose } from '../src/compose.ts'
const profile = {
  node: 'host',
  name: 'Lab',
  id: crypto.randomUUID(),
  ops: policy(
    {
      tokenEnv: 'WRITER',
      allow: [
        'start',
        'reboot',
        'shutdown',
        'snapshot',
        'rollback',
        'clone',
        'migrate',
        'createVM',
        'createCT',
        'catalog',
      ],
      targets: ['dest'],
      stores: ['ssd'],
      images: ['local:iso/test.iso', 'local:vztmpl/template.tar.zst'],
      catalog: { nginx: 9000 },
    },
    'READER',
  ),
}
const resource = [
  { type: 'node', node: 'host', status: 'online', mem: 0, maxmem: 8 * 2 ** 30, maxcpu: 8 },
  { type: 'node', node: 'dest', status: 'online', mem: 0, maxmem: 8 * 2 ** 30, maxcpu: 8 },
  {
    type: 'storage',
    node: 'host',
    storage: 'ssd',
    status: 'available',
    maxdisk: 100 * 2 ** 30,
    disk: 0,
  },
  ...[
    [101, 'stopped'],
    [102, 'running'],
    [9000, 'stopped'],
  ].map(([vmid, status]) => ({
    type: 'lxc',
    node: 'host',
    vmid,
    status,
    name: 'app',
    maxmem: 2 ** 30,
    maxcpu: 2,
    template: vmid === 9000 ? 1 : 0,
  })),
]
const fake = async (path) =>
  path === '/cluster/resources'
    ? resource
    : path.endsWith('/storage')
      ? [{ storage: 'ssd', enabled: 1, active: 1, avail: 64 * 2 ** 30, content: 'images,rootdir' }]
      : path.includes('content?content=')
        ? profile.ops.images.map((volid) => ({ volid, size: 1024, private: 'omit' }))
        : path.endsWith('/snapshot')
          ? [{ name: 'backup' }]
          : { digest: 'abc' }
test('Actions fermées, contraintes et chemins contrôlés par le serveur', async () => {
  for (const [action, vmid] of [
    ['start', 101],
    ['shutdown', 102],
    ['reboot', 102],
    ['clone', 101],
    ['migrate', 101],
    ['catalog', 9000],
    ['snapshot', 101],
    ['rollback', 101],
    ['createVM', 0],
    ['createCT', 0],
  ]) {
    const cmd = await plan(
      profile,
      {
        action,
        vmid,
        newid: 150,
        name: 'web01',
        app: 'nginx',
        target: 'dest',
        snapshot: action === 'snapshot' ? 'new' : 'backup',
        store: 'ssd',
        image: profile.ops.images[Number(action === 'createCT')],
        disk: 16,
        cores: 2,
        memory: 1024,
      },
      fake,
    )
    assert.match(cmd.path, /^\/nodes\/host\/(lxc|qemu)/)
    if (action === 'createCT') assert.equal(cmd.params.unprivileged, 1)
  }
  for (const bad of [
    { action: 'delete' },
    { action: 'start', vmid: 102 },
    { action: 'clone', newid: 102, name: 'x' },
    { action: 'migrate', target: '../x' },
    { action: 'rollback', snapshot: 'missing' },
  ])
    await assert.rejects(plan(profile, { vmid: 101, ...bad }, fake))
})
test('Double activation, validation nominative, délai, usage unique et changement de configuration', async () => {
  let time = 0,
    digest = 'abc',
    calls = 0
  const mock = async (path) => (path.includes('/config') ? { digest } : fake(path))
  const writer = () => async (path, params) => {
    if (params) {
      calls++
      return 'UPID:host:fake'
    }
    return { status: 'stopped', exitstatus: 'OK' }
  }
  const create = (enabled) =>
    operations(
      [profile],
      enabled,
      () => {},
      () => mock,
      writer,
      () => time,
    )
  const data = { id: profile.id, action: 'start', vmid: 101 }
  const disabled = create(false),
    o = create(true)
  await assert.rejects(disabled.execute('a', await disabled.preview('a', data)))
  const expired = await o.preview('a', data)
  time += 120001
  await assert.rejects(o.execute('a', expired))
  const bad = await o.preview('a', data)
  await assert.rejects(o.execute('a', { ...bad, confirm: 'ok' }))
  await assert.rejects(o.execute('a', bad))
  const old = await o.preview('a', data)
  digest = 'changed'
  await assert.rejects(o.execute('a', old))
  assert.equal(calls, 0)
  const valid = await o.preview('a', data)
  await assert.rejects(o.execute('b', valid))
  const result = await o.execute('a', valid)
  await assert.rejects(o.execute('a', valid))
  assert.equal(calls, 1)
  assert.equal((await o.status('a', result.task)).outcome, 'success')
})
test('Bibliothèque de modèles, images, capacité et interfaces de migration sont vérifiées avant préparation', async () => {
  const media = await inspectMedia(profile, fake)
  assert.deepEqual(media.templates, [{ id: 9000, name: 'nginx', present: true, kind: 'lxc' }])
  assert.equal(media.images[0].present, true)
  assert.doesNotMatch(JSON.stringify(media), /omit/)
  const noImages = async (path) => (path.includes('/content?') ? [] : fake(path))
  assert.equal((await inspectMedia(profile, noImages)).images[0].present, false)
  const create = {
    action: 'createVM',
    newid: 120,
    name: 'web01',
    cores: 2,
    memory: 4096,
    store: 'ssd',
    image: profile.ops.images[0],
    disk: 16,
  }
  await assert.rejects(plan(profile, create, noImages))
  await assert.rejects(plan(profile, { ...create, cores: 16 }, fake))
  await assert.rejects(plan(profile, { ...create, memory: 16384 }, fake))
  await assert.rejects(plan(profile, { ...create, disk: 80 }, fake))
  const migration = { action: 'migrate', vmid: 101, target: 'dest' }
  const mock = (bridge) => async (path) =>
    path.endsWith('/network')
      ? [{ iface: bridge, active: 1 }]
      : path.includes('/config')
        ? { digest: 'abc', net0: 'name=eth0,bridge=vmbr0,tag=10' }
        : fake(path)
  await assert.rejects(plan(profile, migration, mock('vmbr1')))
  assert.deepEqual((await plan(profile, migration, mock('vmbr0'))).bridges, ['vmbr0'])
})
test('Compose reste local et extrait seulement les champs prévus', () => {
  const rows = parseCompose(
    'services:\n  web:\n    image: nginx\n    environment: [PASSWORD=hidden]\n    depends_on: [db]\n  db:\n    image: postgres',
  )
  assert.deepEqual(rows[0], { name: 'web', image: 'nginx', depends: ['db'] })
  assert.throws(() => parseCompose('services: []'))
})
