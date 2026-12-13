import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, mkdir, writeFile, symlink, unlink, stat } from 'node:fs/promises'
import { ctFixture } from './ct-fixture.mjs'
import { appendKey } from '../server/guest-keys.mjs'

async function setup(t) {
  const f = await ctFixture()
  t.after(() => f.close())
  const { access } = (await f.request('inventory', f.profile)).json
  const call = async (action, options = {}, headers) =>
    (await f.request('guest', { id: 121, kind: 'CT', access, action, ...options }, headers)).json
  const { agents } = (await f.request('agent')).json
  return { ...f, call, identity: agents[1] }
}
const vm = { id: 150, kind: 'VM' }
const confirmed = { confirmed: true }
test('Guests · live SSH reading and target checks cover CT & VM, not templates or other tabs', async (t) => {
  const { call, events, state } = await setup(t)
  for (const target of [{ id: 170 }, { ...vm, kind: 'CT' }, { id: '121' }, { access: '' }])
    assert.equal((await call('config', target)).error, 'changed')
  assert.equal((await call('config', {}, { 'x-pivert-tab': randomUUID() })).error, 'changed')
  for (const action of [
    'start',
    'reboot',
    'shutdown',
    'settings',
    'network',
    'clone',
    'snapshot',
    'authorize',
    'destroy',
  ])
    assert.equal((await call(action)).error, 'invalid')
  assert.equal(events.commands.length, 1)
  state.name = 'reused'
  assert.equal((await call('reboot', confirmed)).error, 'changed')
  state.restricted = true
  assert.equal((await call('shutdown', { ...vm, ...confirmed })).error, 'management')
  state.restricted = false
  assert.equal((await call('shutdown', { ...vm, ...confirmed })).state, 'stopped')
  assert.equal((await call('start', { ...vm, ...confirmed })).state, 'running')
  assert.equal((await call('reboot', { ...vm, ...confirmed })).state, 'running')
})

test('Guests · keep VM memory and guest agent options when changing resources', async (t) => {
  const { call, state } = await setup(t)
  state.cfg.memory = 'size=2048,max=8192'
  state.cfg.agent = 'type=virtio,enabled=1'
  const { digest, memory, agent } = await call('config', vm)
  assert.equal(memory, 2048)
  assert.equal(agent, true)
  const changed = await call('settings', {
    ...vm,
    ...confirmed,
    digest,
    changes: { memory: 4096, agent: false },
  })
  assert.equal(changed.memory, 4096)
  assert.equal(changed.agent, false)
  assert.equal(state.cfg.memory, 'size=4096,max=8192')
  assert.equal(state.cfg.agent, 'enabled=0,type=virtio')
})
test('Keys · agent identity, account validation, no private keys, duplicate, unavailable QGA', async (t) => {
  const { call, identity, state, events } = await setup(t)
  const data = { ...confirmed, publicKey: identity.publicKey + ' workstation', account: 'deploy' }
  for (const publicKey of [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    identity.publicKey + '\n' + identity.publicKey,
    'ssh-ed25519 YWJj',
    'no-pty ' + identity.publicKey,
    'ssh-rsa ' + identity.publicKey.split(' ')[1],
  ])
    assert.equal((await call('authorize', { ...data, publicKey })).error, 'publicKey')
  assert.equal((await call('authorize', { ...data, account: 'root;id' })).error, 'account')
  assert.equal(events.commands.length, 1)
  assert.equal((await call('authorize', { ...data, id: 122 })).error, 'state')
  assert.deepEqual(await call('authorize', data), {
    account: 'deploy',
    outcome: 'added',
    fingerprint: identity.fingerprint,
  })
  assert.match(events.commands.at(-1), /pct exec 121 .*su .+deploy/)
  assert.ok(!events.commands.at(-1).includes(identity.publicKey))
  assert.ok(!state.keys[0].includes('workstation'))
  assert.ok(state.keys[0].includes(identity.publicKey))
  assert.equal((await call('authorize', data)).outcome, 'already')
  state.qga = false
  assert.equal((await call('authorize', { ...data, ...vm })).error, 'qga')
  state.qga = true
  assert.equal((await call('authorize', { ...data, ...vm, account: 'root' })).outcome, 'added')
  assert.match(events.commands.at(-1), /qm guest exec 150 --pass-stdin 1 .*\/bin\/sh/)
  assert.equal(events.forwarded, 0)
})
const sh = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : '/bin/sh'
test(
  'Keys · real POSIX script in temporary home preserves restrictions, last line and permissions',
  { skip: !existsSync(sh) || process.platform === 'darwin' },
  async (t) => {
    const { directory, identity } = await setup(t)
    const dir = join(directory, '.ssh'),
      file = join(dir, 'authorized_keys')
    await mkdir(dir)
    const script = appendKey.replace(/^home=.*$/m, 'home=$(pwd -P)')
    assert.ok(script.includes('home=$(pwd -P)') && !script.includes('/etc/passwd'))
    const account = execFileSync(sh, ['-c', 'id -un'], { encoding: 'utf8' }).trim()
    const add = () =>
      spawnSync(sh, ['-s'], {
        cwd: directory,
        env: { ...process.env, account, key: identity.publicKey },
        input: script,
        encoding: 'utf8',
      })
    await writeFile(file, 'restrict ' + identity.publicKey + ' old')
    assert.equal(add().stdout, 'already')
    assert.equal(await readFile(file, 'utf8'), 'restrict ' + identity.publicKey + ' old')
    await writeFile(file, '# comment without newline')
    assert.equal(add().stdout, 'added')
    assert.equal(add().stdout, 'already')
    assert.equal(await readFile(file, 'utf8'), '# comment without newline\n' + identity.publicKey + '\n')
    if (process.platform === 'win32') return
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    await unlink(file)
    await symlink(join(directory, 'other'), file)
    assert.equal(add().status, 52)
  },
)
test('Guests · change only submitted settings, keep advanced NIC options, verify digest & snapshot', async (t) => {
  const { call, state, events } = await setup(t)
  const cfg = await call('config')
  assert.ok(!JSON.stringify(cfg).includes('private-setting'))
  assert.equal(cfg.ports[0].ip, '10.1.1.2/24')
  const req = { ...confirmed, digest: cfg.digest, changes: { cores: 3, onboot: true } }
  assert.equal((await call('settings', { ...req, changes: { args: 'bad' } })).error, 'invalid')
  const changed = await call('settings', req)
  assert.equal(changed.cores, 3)
  assert.equal(changed.memory, 2048)
  assert.equal((await call('settings', req)).error, 'stale')
  const fields = {
    ...confirmed,
    digest: changed.digest,
    bridge: 'vmbr1',
    tag: 20,
    nic: 'net0',
    firewall: true,
  }
  for (const bad of [{ bridge: 'vmbr1;' }, { tag: 4095 }, { nic: 'scsi0' }, { ip: '-bad' }])
    assert.equal((await call('network', { ...fields, ...bad })).error !== undefined, true)
  const next = await call('network', fields)
  assert.equal(next.ports[0].bridge, 'vmbr1')
  assert.match(state.cfg.net0, /ip=10.1.1.2\/24,gw=10.1.1.1,hwaddr=AA:BB:CC:DD:EE:FF,ip6=auto,rate=10/)
  assert.equal(
    (await call('network', { ...fields, digest: next.digest, nic: 'net1', create: true })).ports.length,
    2,
  )
  assert.equal(
    (await call('snapshot', { ...confirmed, name: 'before-update' })).snapshots[0].name,
    'before-update',
  )
  assert.equal(events.commands.filter((s) => s.includes(' set ')).length, 3)
})
