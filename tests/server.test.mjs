import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { command, normalize, readInventory, parseConfig, sshArgs } from '../server/inventory.mjs'
import { makeServer } from '../server/app.mjs'
import { parseReport } from '../src/exploration.ts'

const c = {
  host: 'pve.example.net',
  user: 'pveplan',
  port: 22,
  identityFile: resolve('key file'),
  knownHostsFile: resolve('known hosts'),
  opnsenseVmid: 100,
}
const raw = [
  { type: 'node', node: 'example', cpu: 0.1, mem: 1024, maxmem: 4096 },
  { type: 'qemu', node: 'example', vmid: 100, name: 'fw', status: 'running', tags: 'private' },
  { type: 'lxc', node: 'example', vmid: 105, name: 'test', status: 'stopped' },
  { type: 'storage', node: 'example', storage: 'storage' },
]
test('SSH et import JSON appliquent la même règle aux modèles', () => {
  for (const template of [true, 1, '1', '0', false, 0]) {
    const data = [...raw, { ...raw[1], vmid: 900, template }]
    assert.deepEqual(
      normalize(data, null).guests.map((g) => g.id),
      parseReport(JSON.stringify(data)).guests.map((g) => g.id),
    )
  }
})
test('Arguments fixes, sans mot de passe ni shell local', async () => {
  const args = sshArgs(c)
  for (const arg of [
    'StrictHostKeyChecking=yes',
    'BatchMode=yes',
    'IdentitiesOnly=yes',
    'PreferredAuthentications=publickey',
    'PasswordAuthentication=no',
    'ForwardAgent=no',
    'ClearAllForwardings=yes',
  ])
    assert.ok(args.includes(arg))
  assert.equal(args.at(-1), command)
  for (const input of [
    { port: -1 },
    { port: '22' },
    { host: '-oX' },
    { user: 'root ' },
    { host: 'a b' },
    { identityFile: '../key' },
    { knownHostsFile: resolve('%h') },
  ])
    assert.throws(() => parseConfig({ ...c, ...input }))
  const data = await readInventory(c, async (file, argv, opts) => {
    assert.match(file, /^ssh(.exe)?$/)
    assert.deepEqual(argv, args)
    assert.equal(opts.shell, false)
    return { stdout: JSON.stringify(raw) }
  })
  assert.equal(data.guests.length, 2)
  assert.equal(data.guests[0].firewall, true)
  assert.equal(data.guests[1].kind, 'CT')
  assert.equal(JSON.stringify(data).includes('private'), false)
  assert.throws(() => normalize([...raw, raw[0]], 100))
})
test('Serveur local, refus cross-origin, séparation des données et aucune exécution implicite', async (t) => {
  let config = null,
    calls = 0
  const server = makeServer({
    getConfig: () => config,
    inventory: async (cfg) => {
      assert.equal(cfg, c)
      calls++
      return normalize(raw, 100)
    },
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const headers = { 'x-pve-request': 'local', Origin: url }
  const post = { method: 'POST', headers }
  assert.equal((await fetch(url + '/api/inventory', post)).status, 409)
  config = c
  assert.equal((await fetch(url + '/host.local.json')).status, 404)
  assert.equal((await fetch(url + '/api/inventory')).status, 403)
  assert.equal(
    (
      await fetch(url + '/api/inventory', {
        method: 'POST',
        headers: { ...headers, Origin: 'https://example.net' },
      })
    ).status,
    403,
  )
  assert.equal((await fetch(url + '/api/inventory?cmd=restart', post)).status, 404)
  const status = await (await fetch(url + '/api/status', { headers })).json()
  assert.deepEqual(status, { configured: true, host: c.host, opnsenseVmid: 100 })
  assert.equal(calls, 0)
  assert.equal((await fetch(url + '/api/inventory', post)).status, 200)
  assert.equal(calls, 1)
})
