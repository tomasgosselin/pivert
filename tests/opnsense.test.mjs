import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openSshStore } from '../server/ssh-vault.mjs'
import { appliance, login, rule } from './appliance-fixture.mjs'

test('OPNsense · accès personnel, destination HTTPS et validation avant connexion', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  for (const headers of [
    { 'x-pivert-tab': '' },
    { 'x-pivert-ssh': '' },
    { origin: 'https://demo.invalid' },
  ]) {
    assert.equal((await f.api('connect', login, headers)).status, 403)
  }
  for (const origin of [
    'http://example.test',
    'https://x:bad',
    'https://x/test',
    'https://user@host',
    'https://host#x',
    'https://127.0.0.1?x',
  ]) {
    assert.equal((await f.api('connect', { ...login, origin })).error, 'url')
  }
  assert.equal((await f.api('connect', { ...login, ca: 'private data' })).error, 'ca')
  assert.equal((await f.api('connect', { ...login, remember: true })).error, 'locked')
  assert.equal(f.calls.length, 0)
  const { interfaces, id } = await f.api('connect', login)
  assert.deepEqual(
    interfaces.map((i) => i.id),
    ['lan', 'opt1'],
  )
  assert.equal(
    (await f.api('preview', { id, ...rule }, { 'x-pivert-tab': randomUUID() })).error,
    'expired',
  )
  for (const [key, value] of [
    ['port', 0],
    ['port', 65536],
    ['destination', 'any'],
    ['source', '10.1.1.1/24'],
    ['source', '0.0.0.0/0'],
    ['iface', 'floating'],
    ['protocol', 'any'],
    ['action', 'unknown'],
  ]) {
    assert.equal((await f.api('preview', { id, ...rule, [key]: value })).status, 422)
  }
  assert.equal(f.calls.length, 1)
  await f.api('disconnect', { id })
  assert.equal((await f.api('preview', { id, ...rule })).error, 'expired')
})
test('OPNsense · création désactivée sur confirmation unique, doublons et absence de rechargement', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  const { id } = await f.api('connect', login)
  const preview = () => f.api('preview', { ...rule, id, enabled: '1', direction: 'out' })
  const create = (plan, extra = {}) =>
    f.api('create', { id, token: plan.token, confirm: true, ...extra })
  const first = await preview()
  assert.equal(first.rule.enabled, '0')
  assert.equal((await create(first, { confirm: false })).error, 'plan')
  assert.equal((await create(first)).error, 'plan')
  const second = await preview()
  f.state.duplicate = true
  assert.equal((await create(second)).error, 'conflict')
  assert.equal((await preview()).error, 'conflict')
  f.state.duplicate = false
  const third = await preview()
  f.state.changed = true
  assert.equal((await create(third)).error, 'interface')
  f.state.changed = false
  const plan = await preview()
  assert.equal(f.state.writes.length, 0)
  assert.equal((await create(plan, { port: 22, origin: 'https://other.invalid' })).uuid, f.uuid)
  assert.equal((await create(plan)).error, 'plan')
  assert.deepEqual(f.state.writes, [
    {
      enabled: '0',
      interface: 'lan',
      direction: 'in',
      action: 'pass',
      quick: '1',
      ipprotocol: 'inet',
      protocol: 'TCP',
      source_net: rule.source,
      destination_net: rule.destination,
      destination_port: '443',
      description: 'PiVErt - Portail',
    },
  ])
  assert.deepEqual(
    f.calls.filter((c) => c.method === 'POST'),
    [{ url: login.origin + '/api/firewall/filter/addRule', method: 'POST' }],
  )
  const dropped = await preview()
  f.state.fault = true
  assert.equal((await create(dropped)).error, 'uncertain')
  assert.equal((await create(dropped)).error, 'plan')
  assert.equal(f.state.writes.length, 2)
})
test('OPNsense · coffre persistant, destination liée et indépendance des clés SSH', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  const password = randomUUID()
  assert.equal((await f.request('create', { password })).status, 200)
  const result = await f.api('connect', { ...login, remember: true })
  const { saved } = await f.api('profiles')
  assert.equal(saved[0].origin, login.origin)
  assert.ok(!JSON.stringify([result, saved]).includes(login.secret))
  assert.deepEqual((await f.request('status')).json.keys, [])
  assert.equal((await f.api('profiles', {}, { 'x-pivert-tab': randomUUID() })).saved.length, 0)
  await f.request('lock')
  assert.equal((await f.api('connect', { id: saved[0].id })).error, 'locked')
  const data = await readFile(join(f.directory, 'ssh.sqlite'))
  for (const value of Object.values(login)) assert.ok(!data.includes(value))
  const other = openSshStore(f.directory)
  try {
    await other.open('test', password, false)
    assert.deepEqual(other.firewalls('test'), saved)
  } finally {
    other.close()
  }
  await f.request('unlock', { password })
  const reopened = await f.api('connect', {
    id: saved[0].id,
    origin: 'https://other.invalid',
    ca: 'invalid',
  })
  assert.equal(reopened.origin, login.origin)
  assert.ok(f.calls.every((c) => c.url.startsWith(login.origin + '/api/firewall/')))
  assert.equal((await f.api('forget', { id: saved[0].id })).status, 200)
  assert.deepEqual((await f.api('profiles')).saved, [])
})

test('OPNsense · enregistrement hors ligne, réouverture et rotation atomique à adresse fixe', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  const password = randomUUID()
  assert.equal((await f.api('save', login)).error, 'locked')
  await f.request('create', { password })
  f.state.offline = true
  const { id } = await f.api('save', login)
  assert.ok(id)
  assert.equal(f.calls.length, 0)
  assert.equal((await f.api('connect', { id })).error, 'remote')
  await f.request('lock')
  const locked = await f.api('profiles')
  assert.equal(locked.count, 1)
  assert.deepEqual(locked.saved, [])
  const other = openSshStore(f.directory)
  try {
    await other.open('test', password, false)
    assert.equal(other.firewall('test', id).secret, login.secret)
  } finally {
    other.close()
  }
  await f.request('unlock', { password })
  const change = { ...login, secret: randomUUID(), replace: id }
  assert.equal((await f.api('save', login)).error, 'duplicate')
  assert.equal((await f.api('save', { ...change, origin: 'https://other.invalid' })).error, 'changed')
  assert.equal((await f.api('save', { ...change, key: '' })).error, 'credentials')
  f.state.offline = false
  const old = await f.api('connect', { id })
  const next = await f.api('save', change)
  assert.ok(next.id && next.id !== id)
  assert.equal((await f.api('preview', { ...rule, id: old.id })).error, 'expired')
  assert.equal((await f.api('save', change)).error, 'changed')
  assert.equal((await f.api('connect', { id: next.id })).saved, true)
  assert.equal((await f.api('profiles')).count, 1)
  assert.ok(!JSON.stringify(next).includes(change.secret))
  assert.ok(!(await readFile(join(f.directory, 'ssh.sqlite'))).includes(change.secret))
})

test('OPNsense · only reviewed, unchanged PiVErt rules can trigger an explicit apply', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  const { id } = await f.api('connect', login)
  const prepared = await f.api('preview', { id, ...rule })
  const { uuid, description } = await f.api('create', { id, token: prepared.token, confirm: true })
  assert.deepEqual((await f.api('rules', { id })).rules, [{ uuid, description, enabled: false }])
  const review = () => f.api('reviewChange', { id, uuid, description })
  const apply = (token, reload = true) => f.api('applyChange', { id, token, reload, confirm: true })
  assert.equal((await apply((await review()).token, false)).error, 'plan')
  const first = await review()
  f.state.writes[0].destination_port = '8080'
  assert.equal((await apply(first.token)).error, 'ruleChanged')
  assert.ok(!f.calls.some((c) => c.url.includes('toggleRule')))
  const next = await review()
  assert.equal(next.fields.destination_port, '8080')
  assert.equal((await apply(next.token)).enabled, true)
  assert.equal((await apply(next.token)).error, 'plan')
  assert.equal(f.calls.filter((c) => c.url.endsWith('/apply')).length, 1)
  f.state.reloadError = true
  assert.equal((await apply((await review()).token)).error, 'apply')
  assert.equal(f.state.writes[0].enabled, '0')
})
