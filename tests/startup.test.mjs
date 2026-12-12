import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('..', import.meta.url)
// Resolve with the outcome instead of throwing, so each case can read stderr.
function start(t, files = {}, env = {}, args = ['server/index.mjs']) {
  const dir = mkdtempSync(join(tmpdir(), 'pivert-start-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PIVERT_')))
  return new Promise((ok) =>
    execFile(
      process.execPath,
      args,
      {
        cwd: root,
        timeout: 15000,
        env: { ...clean, PIVERT_DATA_DIR: dir, PVE_MANAGER_PORT: '0', ...env },
      },
      (error, stdout, stderr) =>
        ok({ code: error ? error.code : 0, killed: !!error?.killed, stdout, stderr }),
    ),
  )
}
const team = { PIVERT_ORIGIN: 'https://pivert.example.net' }
test('Un réglage refusé nomme son fichier et sa règle sans citer le contenu', async (t) => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  for (const [files, env, expected] of [
    [
      { 'connections.json': '[{"id":"lab"}]' },
      {},
      /^PiVErt · connections\.json · .+ · server\/pve\.mjs:\d+$/,
    ],
    [
      { 'notifications.json': '{"reports":["hourly"]}' },
      {},
      /notifications\.json · .+ · valeur refusée/,
    ],
    [{ 'models.json': '[' }, {}, /models\.json · .+ · JSON illisible/],
    [
      { 'users.json': '{"users":[{"name":"a","role":"admin","otp":"' + secret + '",}]}' },
      team,
      /users\.json, .+ · JSON illisible · invalid JSON.* · server\/access\.mjs:\d+$/,
    ],
    [{}, team, /users\.json, .+ · fichier absent · missing file · node scripts\/account\.mjs/],
    [{}, { PIVERT_API_TOKEN: 'short' }, /PIVERT_API_TOKEN: 32 printable/],
  ]) {
    const { code, stderr } = await start(t, files, env)
    assert.equal(code, 1, stderr)
    assert.match(stderr.trim(), expected)
    assert.equal(stderr.trim().split('\n').length, 1, stderr)
    assert.equal(stderr.includes(secret.slice(-8)), false)
  }
})
test('Un port occupé est annoncé en une ligne', async (t) => {
  const busy = createServer()
  await new Promise((ok) => busy.listen(0, '127.0.0.1', ok))
  t.after(() => busy.close())
  const port = busy.address().port
  const { code, stderr } = await start(t, {}, { PVE_MANAGER_PORT: String(port) })
  assert.equal(code, 1)
  assert.equal(stderr.trim(), 'PiVErt · port ' + port + ' occupé · already in use · PVE_MANAGER_PORT')
})
test('Un signal d’arrêt ferme le serveur sans attendre d’être tué', async (t) => {
  // A real SIGTERM cannot be delivered to a child on Windows. The handler is the same.
  const script = "await import('./server/index.mjs'); setTimeout(() => process.emit('SIGTERM'), 600)"
  const { code, killed, stdout } = await start(t, {}, {}, ['--input-type=module', '-e', script])
  assert.match(stdout, /http:\/\/127\.0\.0\.1:\d+\/#explore/)
  assert.equal(killed, false)
  assert.equal(code, 0)
})
