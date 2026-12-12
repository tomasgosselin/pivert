import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import ssh2 from 'ssh2'
import { command } from '../server/inventory.mjs'
import { makeServer } from '../server/app.mjs'
import { accounts } from '../server/access.mjs'
import { agentPath, fingerprint } from '../server/ssh-keys.mjs'
import { openSshStore } from '../server/ssh-vault.mjs'
import { fixture } from './ssh-fixture.mjs'

const password = 'fictif-' + randomUUID()
async function setup(t, options) {
  const f = await fixture(options)
  t.after(() => f.close())
  return f
}
test('SSH · agent et coffre indisponibles en équipe, même pour un administrateur', async (t) => {
  const proxyToken = 'p'.repeat(32)
  const users = accounts({ users: [{ name: 'admin', role: 'admin', proxy: true }] })
  const f = await setup(t, { app: (options) => makeServer({ ...options, users, proxyToken }) })
  for (const name of ['agent', 'create', 'status', 'inventory']) {
    const result = await f.request(
      name,
      { password },
      { 'x-pivert-user': 'admin', 'x-pivert-proxy': proxyToken },
    )
    assert.equal(result.status, 403)
  }
  assert.equal(f.events.listings, 0)
  assert.equal((await readdir(f.directory)).includes('ssh.sqlite'), false)
})

test('SSH · validation avant accès à l’agent et contrôle des limites de la réponse', async (t) => {
  const { request, keys, auth, target, events } = await setup(t)
  const body = { ...target, identity: fingerprint(keys[0].getPublicSSH()), method: 'agent' }
  for (const invalid of [
    { host: '-option' },
    { port: 0 },
    { user: 'lab@pve' },
    { hostKey: 'unknown' },
    { identity: 'id' },
    { method: 'shell' },
    { opnsenseVmid: 2 },
  ]) {
    assert.equal((await request('inventory', { ...body, ...invalid })).status, 422)
  }
  assert.equal((await request('import', { input: 'x'.repeat(70000) })).status, 400)
  assert.equal(events.listings, 0)
  auth.users = [keys[0]]
  auth.output = 'x'.repeat(2 * 1024 * 1024 + 1)
  assert.equal((await request('inventory', body)).json.error, 'limit')
})

test('SSH · signatures RSA et ECDSA sur des clés à usage unique', async (t) => {
  const { request, auth, target } = await setup(t)
  for (const [type, bits] of [
    ['rsa', 2048],
    ['ecdsa', 256],
  ]) {
    const key = ssh2.utils.generateKeyPairSync(type, { bits })
    auth.users = [ssh2.utils.parseKey(key.public)]
    assert.equal(
      (await request('inventory', { ...target, method: 'once', input: key.private })).status,
      200,
    )
  }
})
test('SSH · ouverture locale explicite et agent limité à la clé choisie', async (t) => {
  const { request, keys, events, auth, target } = await setup(t)
  assert.equal(agentPath('win32', {}), '\\\\.\\pipe\\openssh-ssh-agent')
  assert.equal(agentPath('linux', { SSH_AUTH_SOCK: '/demo' }), '/demo')
  assert.equal((await request('status')).status, 200)
  for (const change of [
    { origin: 'https://example.net' },
    { origin: '' },
    { 'x-pivert-tab': '' },
    { 'x-pivert-ssh': '' },
    { 'x-pve-request': '' },
  ]) {
    assert.equal((await request('agent', {}, change)).status, 403)
  }
  assert.equal(events.listings, 0)
  const { agents } = (await request('agent')).json
  const identity = fingerprint(keys[1].getPublicSSH())
  assert.equal(agents.length, 2)
  assert.equal(agents[1].fingerprint, identity)
  assert.ok(!JSON.stringify(agents).includes('PRIVATE'))
  const body = {
    ...target,
    method: 'agent',
    identity,
    remember: true,
    command: 'ignored',
    agentForward: true,
  }
  auth.users = [keys[0]]
  assert.equal(
    (await request('inventory', { ...body, hostKey: agents[0].fingerprint })).json.error,
    'pin',
  )
  assert.deepEqual(events.offers, [])
  assert.equal((await request('inventory', body)).json.error, 'auth')
  assert.equal(events.offers.length, 1)
  assert.ok(events.offers.every((x) => x === identity))
  assert.equal((await request('status')).json.profiles.length, 0)
  auth.users.push(keys[1])
  const result = await request('inventory', body)
  assert.equal(result.status, 200, JSON.stringify(result.json))
  assert.equal(result.json.data.guests[0].name, 'ct-local')
  assert.deepEqual(result.json.profiles, [{ ...target, method: 'agent', identity }])
  assert.deepEqual(events.signed, [identity])
  assert.deepEqual(events.commands, [command])
  assert.equal(events.forwarded, 0)
  assert.equal(
    (await request('inventory', { ...body, hostKey: agents[0].fingerprint })).json.error,
    'pin',
  )
  keys.pop()
  assert.equal((await request('inventory', body)).json.error, 'missing')
  assert.equal((await request('forget', target)).json.profiles.length, 0)
})

test('SSH · coffre persistant, clé générée, portée par onglet et intégrité', async (t) => {
  const { request, directory, auth, target } = await setup(t)
  assert.equal((await request('create', { password: 'tiny' })).json.error, 'password')
  assert.equal((await request('create', { password })).status, 200)
  assert.equal((await request('create', { password })).json.error, 'changed')
  const name = 'private label ' + randomUUID()
  const { added } = (await request('generate', { name })).json
  assert.ok(added.publicKey.startsWith('ssh-ed25519 '))
  assert.equal(added.pem, undefined)
  auth.users = [ssh2.utils.parseKey(added.publicKey)]
  const config = { ...target, method: 'vault', identity: added.fingerprint }
  assert.equal(
    (await request('inventory', config, { 'x-pivert-tab': randomUUID() })).json.error,
    'locked',
  )
  const result = await request('inventory', config)
  assert.equal(result.status, 200, JSON.stringify(result.json))
  assert.deepEqual((await request('lock')).json.keys, [])
  assert.equal((await request('inventory', config)).json.error, 'locked')
  assert.equal((await request('unlock', { password: password + '!' })).json.error, 'unlock')
  const file = join(directory, 'ssh.sqlite')
  const encrypted = await readFile(file)
  for (const value of [password, name, added.fingerprint, added.publicKey, 'PRIVATE KEY'])
    assert.ok(!encrypted.includes(value))
  const reopened = openSshStore(directory, 40)
  try {
    assert.deepEqual(reopened.status('test').keys, [])
    await reopened.open('test', password, false)
    assert.equal(reopened.status('test').keys[0].name, name)
    await delay(65)
    assert.deepEqual(reopened.status('test').keys, [])
  } finally {
    reopened.close()
  }
  const db = new DatabaseSync(file)
  db.exec('UPDATE vault SET payload = randomblob(length(payload))')
  db.close()
  assert.equal((await request('unlock', { password })).json.error, 'unlock')
  assert.equal((await request('create', { password })).json.error, 'changed')
})

test('SSH · import chiffré, usage unique et oubli sans fuite dans les réponses et le stockage', async (t) => {
  const { request, directory, auth, target } = await setup(t)
  const passphrase = randomUUID()
  const pair = ssh2.utils.generateKeyPairSync('ed25519', { cipher: 'aes256-ctr', passphrase })
  const body = { input: pair.private, passphrase, name: 'test' }
  auth.users = [ssh2.utils.parseKey(pair.public)]
  assert.equal(
    (await request('inventory', { ...target, method: 'once', ...body, remember: true })).status,
    200,
  )
  assert.deepEqual((await request('status')).json.profiles, [])
  assert.equal((await request('import', body)).json.error, 'locked')
  assert.equal((await request('create', { password })).status, 200)
  assert.equal((await request('import', { ...body, input: pair.public })).json.error, 'key')
  assert.equal((await request('import', { ...body, passphrase: 'invalid' })).json.error, 'key')
  const result = await request('import', body)
  assert.equal(result.status, 200)
  const id = result.json.added.fingerprint
  await request('lock')
  assert.equal((await request('unlock', { password })).json.keys[0].fingerprint, id)
  const config = { ...target, identity: id, method: 'vault' }
  assert.equal((await request('inventory', config)).status, 200)
  auth.code = 1
  assert.equal((await request('inventory', config)).json.error, 'inventory')
  assert.deepEqual((await request('remove', { identity: id })).json.keys, [])
  assert.equal((await request('inventory', config)).json.error, 'missing')
  for (const secret of [passphrase, password, pair.private.split('\n')[2], 'PRIVATE KEY']) {
    assert.ok(!JSON.stringify(result.json).includes(secret))
    for (const file of await readdir(directory)) {
      if (file !== 'a.sock') assert.ok(!(await readFile(join(directory, file))).includes(secret))
    }
  }
})
