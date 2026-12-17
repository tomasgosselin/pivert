import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import ssh2 from 'ssh2'
import { fingerprint } from '../server/ssh-keys.mjs'
import { windowsVault } from '../server/windows-vault.mjs'
import { appliance, login, rule } from './appliance-fixture.mjs'
import { fixture } from './ssh-fixture.mjs'

// Emulate an OS-bound key for the cross-platform tests. Only random handles
// reach the temporary database. The native Windows path is tested separately.
function account() {
  const keys = new Map()
  return {
    protect(key) {
      const handle = randomBytes(64)
      keys.set(handle.toString('hex'), Buffer.from(key))
      return handle
    },
    unprotect(handle) {
      return Buffer.from(keys.get(Buffer.from(handle).toString('hex')))
    },
  }
}

test('Reprise SSH · profil activé, même projet et révision, même nœud, nouvelle lecture', async (t) => {
  const f = await fixture()
  t.after(() => f.close())
  const { request, keys, auth, target, events } = f
  const profile = {
    ...target,
    method: 'agent',
    identity: fingerprint(keys[1].getPublicSSH()),
    remember: true,
  }
  const project = randomUUID() + ':2'
  auth.users = [keys[1]]
  const { access } = (await request('inventory', profile)).json
  await request('startup')
  assert.deepEqual((await request('resume')).json, {})
  await request('activate', { access, project })
  await f.restart()
  await request('startup')
  for (const body of [{}, { project: project.slice(0, -1) + '3' }, { project: randomUUID() + ':2' }])
    assert.deepEqual((await request('resume', body)).json, {})
  const other = { 'x-pivert-tab': randomUUID() }
  await request('startup', {}, other)
  assert.deepEqual((await request('resume', { project }, other)).json, {})
  assert.equal(events.commands.length, 1)
  auth.output = auth.output.replaceAll('lab-local', 'different-node')
  assert.equal((await request('resume', { project })).json.error, 'changed')
  auth.output = auth.output.replaceAll('different-node', 'lab-local').replace('ct-local', 'fresh-ct')
  const next = (await request('resume', { project })).json
  assert.ok(next.access && next.access !== access)
  assert.equal(next.data.guests[0].name, 'fresh-ct')
  assert.ok(events.signed.every((id) => id === profile.identity))
  await request('activate', { access: next.access, project })
  assert.equal((await request('disconnect', { access: next.access })).status, 200)
  assert.equal((await request('activate', { access: next.access })).json.error, 'changed')
  await f.restart()
  await request('startup')
  assert.deepEqual((await request('resume', { project })).json, {})
  assert.equal((await request('status')).json.profiles.length, 1)
})

test('Coffre commun · reprise SSH et OPNsense, profils multiples, révocation sans effacer les profils', async (t) => {
  const f = await appliance({ protector: account(), idleMs: 40 })
  t.after(() => f.close())
  const { request, auth, api, state, target } = f
  const password = randomUUID()
  await request('startup')
  await request('create', { password, persist: true })
  const { added } = (await request('generate', { name: 'simulation' })).json
  auth.users = [ssh2.utils.parseKey(added.publicKey)]
  const { access } = (
    await request('inventory', {
      ...target,
      method: 'vault',
      identity: added.fingerprint,
      remember: true,
    })
  ).json
  await request('activate', { access })
  await api('save', { ...login, origin: 'https://other.invalid' })
  const first = await api('connect', { ...login, remember: true })
  const plan = await api('preview', { ...rule, id: first.id })
  await delay(80)
  assert.equal((await api('profiles')).connection.id, first.id)
  assert.equal((await request('readiness', { access })).json.opnsense, 'session')
  await f.restart()
  assert.equal((await request('status')).json.expires, null)
  assert.equal((await request('startup')).json.expires, 'session')
  const other = { 'x-pivert-tab': randomUUID() }
  assert.equal((await request('startup', {}, other)).json.expires, null)
  assert.equal((await api('resume', {}, other)).id, undefined)
  const current = await api('resume')
  assert.equal(current.origin, login.origin)
  assert.ok(current.id && current.id !== first.id)
  assert.equal((await api('resume')).id, current.id)
  assert.equal((await api('profiles', {}, other)).connection, undefined)
  assert.equal((await api('create', { id: current.id, token: plan.token, confirm: true })).error, 'plan')
  assert.equal(state.writes.length, 0)
  const now = (await request('resume')).json
  assert.ok(now.access && now.access !== access)
  assert.equal((await request('activate', { access })).json.error, 'changed')
  const bytes = await readFile(join(f.directory, 'ssh.sqlite'))
  for (const value of [password, ...Object.values(login), first.id, access, plan.token]) {
    assert.ok(!bytes.includes(value))
    assert.ok(!JSON.stringify([now, current]).includes(value) || value === login.origin)
  }
  await api('disconnect', { id: current.id })
  await f.restart()
  await request('startup')
  assert.equal((await api('resume')).id, undefined)
  assert.equal((await api('profiles')).saved.length, 2)
  assert.equal((await request('readiness')).json.opnsense, 'missing')
  await request('lock')
  await f.restart()
  assert.equal((await request('startup')).json.expires, null)
  assert.equal((await request('resume')).json.error, 'locked')
  await request('unlock', { password, persist: true })
  await request('remove', { identity: added.fingerprint })
  await f.restart()
  await request('startup')
  assert.deepEqual((await request('resume')).json, {})
})

test('OPNsense · navigation pendant la connexion, verrouillage, hors ligne et accès temporaire', async (t) => {
  const f = await appliance({ protector: account() })
  t.after(() => f.close())
  const { request, api, state } = f
  const password = randomUUID()
  await request('create', { password })
  const { id } = await api('save', login)
  const start = Promise.withResolvers()
  const end = Promise.withResolvers()
  state.waitForInterfaces = () => {
    start.resolve()
    return end.promise
  }
  const pending = api('connect', { id })
  await start.promise
  await request('lock')
  end.resolve()
  assert.equal((await pending).error, 'changed')
  assert.equal((await api('profiles')).connection, undefined)
  await request('unlock', { password })
  const connected = await api('connect', { id })
  await f.restart()
  await request('startup')
  state.offline = true
  assert.equal((await api('resume')).error, 'remote')
  assert.equal((await api('profiles')).connection, undefined)
  state.offline = false
  assert.equal((await api('resume')).origin, login.origin)
  await api('save', { ...login, replace: id, secret: randomUUID() })
  assert.equal((await api('profiles')).connection, undefined)
  assert.equal((await api('resume')).id, undefined)
  const temporary = await api('connect', login)
  assert.ok(temporary.id && temporary.id !== connected.id)
  assert.equal((await api('profiles')).connection.id, temporary.id)
  await f.restart()
  await request('startup')
  assert.equal((await api('resume')).id, undefined)
})

test('Coffre · échec de protection, de réouverture et choix temporaire', async (t) => {
  const protector = account()
  const f = await appliance({ protector, idleMs: 60 })
  t.after(() => f.close())
  const { request } = f
  const password = randomUUID()
  await request('create', { password })
  await f.restart()
  protector.unprotect = () => {
    throw Error('different account')
  }
  const status = (await request('startup')).json
  assert.equal(status.protectionFailed, true)
  assert.equal(status.expires, null)
  protector.protect = () => {
    throw Error('unavailable')
  }
  const reply = (await request('unlock', { password })).json
  assert.equal(reply.protectionFailed, true)
  assert.equal(typeof reply.expires, 'number')
  await delay(100)
  assert.equal((await request('status')).json.expires, null)
  Object.assign(protector, account())
  assert.equal(typeof (await request('unlock', { password, persist: false })).json.expires, 'number')
  await f.restart()
  assert.equal((await request('startup')).json.expires, null)
})

test('Coffre · PIN, verrouillage après inactivité, nouvel onglet et redémarrage', async (t) => {
  const f = await appliance({ protector: account(), idleMs: 300 })
  t.after(() => f.close())
  const { request } = f
  const password = randomUUID()
  const pin = '493827'
  await request('startup')
  assert.equal((await request('pin', { pin })).json.error, 'locked')
  const created = (await request('create', { password, persist: true })).json
  assert.equal(created.pin, false)
  const { added } = (await request('generate', { name: 'simulation' })).json
  for (const value of ['12345', '1234567890123', '12a456', 493827, undefined])
    assert.equal((await request('pin', { pin: value })).json.error, 'pin_format')
  // Choosing a PIN ends the automatic reopening with the OS account.
  assert.equal(created.expires, 'session')
  const defined = (await request('pin', { pin })).json
  assert.equal(defined.pin, true)
  assert.equal(typeof defined.expires, 'number')
  assert.equal(defined.keys.length, 1)
  await delay(400)
  assert.equal((await request('status')).json.expires, null)
  const opened = (await request('unlock', { pin })).json
  assert.equal(typeof opened.expires, 'number')
  assert.equal(opened.keys[0].fingerprint, added.fingerprint)
  await request('lock')
  await f.restart()
  const started = (await request('startup')).json
  assert.equal(started.expires, null)
  assert.equal(started.pin, true)
  const other = { 'x-pivert-tab': randomUUID() }
  assert.equal((await request('unlock', { pin }, other)).json.keys[0].fingerprint, added.fingerprint)
  assert.equal((await request('status')).json.expires, null)
  const bytes = await readFile(join(f.directory, 'ssh.sqlite'))
  for (const value of [pin, password]) assert.ok(!bytes.includes(value))
  // The option on the form brings the automatic reopening back.
  assert.equal((await request('unlock', { pin, persist: true })).json.expires, 'session')
  assert.equal((await request('pin', { pin: null })).json.pin, false)
  await request('lock')
  assert.equal((await request('unlock', { pin })).json.error, 'pin_blocked')
  assert.equal((await request('unlock', { password })).json.keys.length, 1)
})

test('Coffre · cinq erreurs de PIN, redémarrages compris, puis retour à la phrase', async (t) => {
  const protector = account()
  const f = await appliance({ protector })
  t.after(() => f.close())
  const { request } = f
  const password = randomUUID()
  const pin = '493827'
  await request('create', { password })
  await request('pin', { pin })
  await request('lock')
  const wrong = () => request('unlock', { pin: '000000' }).then(({ json }) => json.error)
  for (let i = 0; i < 4; i++) assert.equal(await wrong(), 'pin_wrong')
  // A correct PIN clears the count.
  assert.ok((await request('unlock', { pin })).json.expires)
  await request('lock')
  // An unavailable OS protection says nothing about the PIN.
  const { unprotect } = protector
  protector.unprotect = () => {
    throw Error('different account')
  }
  for (let i = 0; i < 6; i++) assert.equal((await request('unlock', { pin })).json.error, 'protection')
  protector.unprotect = unprotect
  for (let i = 0; i < 4; i++) {
    assert.equal(await wrong(), 'pin_wrong')
    await f.restart()
  }
  assert.equal(await wrong(), 'pin_blocked')
  assert.equal((await request('status')).json.pin, false)
  assert.equal((await request('unlock', { pin })).json.error, 'pin_blocked')
  assert.ok((await request('unlock', { password, persist: false })).json.expires)
  assert.equal((await request('pin', { pin: '112233' })).json.pin, true)
})

test('Coffre · pas de PIN sans protection du compte', async (t) => {
  const f = await appliance()
  t.after(() => f.close())
  const password = randomUUID()
  assert.equal((await f.request('create', { password })).json.pin, undefined)
  assert.equal((await f.request('pin', { pin: '493827' })).json.error, 'protection')
  await f.request('lock')
  assert.equal((await f.request('unlock', { pin: '493827' })).json.error, 'pin_blocked')
})

test('Windows · protection réelle d’une clé de coffre jetable', { skip: !windowsVault }, async (t) => {
  const f = await appliance({ protector: windowsVault })
  t.after(() => f.close())
  const password = randomUUID()
  assert.equal((await f.request('create', { password, persist: true })).json.expires, 'session')
  await f.api('connect', { ...login, remember: true })
  await f.restart()
  assert.equal((await f.request('startup')).json.expires, 'session')
  assert.equal((await f.api('resume')).origin, login.origin)
  assert.equal((await f.request('pin', { pin: '493827' })).json.pin, true)
  await f.restart()
  assert.equal((await f.request('startup')).json.expires, null)
  assert.equal((await f.request('unlock', { pin: '000000' })).json.error, 'pin_wrong')
  assert.equal(typeof (await f.request('unlock', { pin: '493827' })).json.expires, 'number')
  await f.request('lock')
  await f.restart()
  assert.equal((await f.request('startup')).json.expires, null)
})
