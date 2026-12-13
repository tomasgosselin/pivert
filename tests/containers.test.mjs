import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ctFixture, container } from './ct-fixture.mjs'
import { saveScript } from '../server/containers.mjs'

async function setup(t) {
  const f = await ctFixture()
  t.after(() => f.close())
  const { json } = await f.request('inventory', f.profile)
  const { access } = json
  assert.ok(access)
  const ct = async (action, params = {}, headers) =>
    (await f.request('ct', { id: 121, access, action, ...params }, headers)).json
  return { ...f, ct, access }
}

test('CT · relevé actif, profil, onglet, cible actuelle et confirmation obligatoires', async (t) => {
  const { ct, state, events, request, profile, target } = await setup(t)
  assert.equal((await ct('reboot')).error, 'invalid')
  for (const id of [150, 170, 123, null, '121'])
    assert.equal((await ct('status', { id })).error, 'changed')
  assert.equal((await ct('status', {}, { 'x-pivert-tab': randomUUID() })).error, 'changed')
  assert.equal((await ct('status', { access: undefined })).error, 'changed')
  assert.equal((await request('ct', { action: 'status', id: 121 }, { 'x-pivert-ssh': '' })).status, 403)
  assert.equal(events.commands.length, 1)
  assert.equal((await ct('docker', { id: 122 })).error, 'state')
  state.name = 'other'
  assert.equal((await ct('shutdown', { confirmed: true })).error, 'changed')
  state.name = 'services-web'
  state.restricted = true
  assert.equal((await ct('reboot', { confirmed: true })).error, 'pct')
  state.restricted = false
  assert.deepEqual(await ct('shutdown', { confirmed: true }), { state: 'stopped' })
  assert.equal((await ct('reboot', { confirmed: true })).error, 'state')
  assert.deepEqual(await ct('start', { confirmed: true }), { state: 'running' })
  assert.deepEqual(await ct('reboot', { confirmed: true }), { state: 'running' })
  assert.equal(events.commands.filter((cmd) => cmd.includes('pct reboot')).length, 1)
  assert.equal((await request('forget', target)).status, 200)
  assert.equal((await ct('status')).error, 'changed')
  assert.equal((await request('inventory', { ...profile, remember: false })).json.access, undefined)
})

test('CT · arrêt concurrent, verrou par hôte et vérification de l’état final', async (t) => {
  const { ct, state, request, profile, events } = await setup(t)
  const otherTab = { 'x-pivert-tab': randomUUID() }
  const { access } = (await request('inventory', profile, otherTab)).json
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  state.beforeCommand = (cmd) => {
    if (cmd === '/usr/sbin/pct shutdown 121') {
      started.resolve()
      return finish.promise
    }
  }
  const shutdown = ct('shutdown', { confirmed: true })
  try {
    await started.promise
    assert.deepEqual(await ct('status', { id: 122 }), { state: 'stopped' })
    let another = 'stopped'
    state.service = (cmd) => {
      if (cmd === '/usr/sbin/pct status 122') return ['status: ' + another + '\n']
      if (cmd === '/usr/sbin/pct start 122') {
        another = 'running'
        return ['']
      }
    }
    assert.deepEqual(await ct('start', { id: 122, confirmed: true }), { state: 'running' })
    assert.equal((await request('status')).status, 200)
    assert.equal((await ct('reboot', { confirmed: true })).error, 'busy')
    assert.equal(
      (
        await request(
          'guest',
          { action: 'shutdown', kind: 'CT', access, id: 121, confirmed: true },
          otherTab,
        )
      ).status,
      409,
    )
    assert.equal(events.commands.filter((cmd) => cmd.includes('pct shutdown')).length, 1)
  } finally {
    finish.resolve()
  }
  assert.deepEqual(await shutdown, { state: 'stopped' })
  state.custom = (cmd) => (cmd.includes('pct start') ? [''] : undefined)
  assert.equal((await ct('start', { confirmed: true })).error, 'unverified')
  state.custom = (cmd) => (cmd.includes('pct start') ? ['', 1] : undefined)
  assert.equal((await ct('start', { confirmed: true })).error, 'power')
  state.custom = undefined
  assert.deepEqual(await ct('start', { confirmed: true }), { state: 'running' })
})

test('Docker · inventaire filtré, logs sur demande, images et commandes ciblées', async (t) => {
  const { ct, state, events } = await setup(t)
  const data = await ct('docker')
  assert.equal(data.containers.length, 3)
  assert.equal(data.images.length, 4)
  assert.equal(data.images.at(-1).pullable, false)
  assert.equal(data.projects.length, 1)
  assert.equal(data.projects[0].count, 2)
  assert.doesNotMatch(JSON.stringify(data), /private-setting|Listening/)
  assert.equal((await ct('logs', { container })).logs, state.logs)
  for (const action of ['container-start', 'container-stop', 'container-restart']) {
    assert.equal((await ct(action, { container })).error, 'invalid')
    assert.equal((await ct(action, { container: 'abc', confirmed: true })).error, 'changed')
    assert.deepEqual(await ct(action, { container, confirmed: true }), {})
    assert.ok(events.commands.at(-2).endsWith("'docker' '" + action.slice(10) + "' '" + container + "'"))
  }
  assert.equal((await ct('pull', { image: '--bad', confirmed: true })).error, 'image')
  assert.deepEqual(await ct('pull', { image: 'registry.lan:5000/web/site:v1', confirmed: true }), {})
  assert.ok(events.commands.at(-2).endsWith("'docker' 'pull' '--quiet' 'registry.lan:5000/web/site:v1'"))
  state.plugin = false
  assert.equal((await ct('docker')).compose, '')
  state.error = 1
  assert.deepEqual(await ct('docker'), { error: 'docker' })
  assert.equal(events.forwarded, 0)
})

test('Compose · projet redécouvert, fichiers ordonnés, écriture séparée du déploiement', async (t) => {
  const { ct, state, events } = await setup(t)
  state.path += ',/opt/web/production.yaml'
  const project = (await ct('docker')).projects[0].key
  const ref = { project, file: 1 }
  const doc = await ct('edit', ref)
  assert.equal(doc.content, state.file)
  assert.match(events.commands.at(-1), /production.yaml'$/)
  const update = { ...ref, version: doc.version, content: doc.content.replace('alpine', 'stable') }
  assert.equal((await ct('save', update)).error, 'invalid')
  assert.equal(
    (await ct('save', { ...update, content: 'x'.repeat(262145), confirmed: true })).error,
    'fileSize',
  )
  assert.equal((await ct('edit', { ...ref, file: 2 })).error, 'invalid')
  state.invalid = true
  assert.equal((await ct('validate', update)).error, 'composeInvalid')
  assert.equal((await ct('save', { ...update, confirmed: true })).error, 'composeInvalid')
  state.invalid = false
  assert.deepEqual(await ct('validate', update), {})
  assert.ok(events.commands.at(-1).includes("'-f' '/opt/web/compose.yaml' '-f' '-' 'config' '-q'"))
  assert.equal(state.file, doc.content)
  assert.ok((await ct('save', { ...update, confirmed: true })).backup)
  assert.equal(state.file, update.content)
  assert.equal((await ct('save', { ...update, confirmed: true })).error, 'conflict')
  assert.equal(
    events.commands.some((cmd) => cmd.includes(" 'up'") || cmd.includes('private-setting')),
    false,
  )
  for (const op of ['pull', 'restart', 'stop', 'up']) {
    assert.deepEqual(await ct('compose-' + op, { project, confirmed: true }), {})
    assert.ok(
      events.commands
        .at(-2)
        .includes(
          "'-p' 'web' '-f' '/opt/web/compose.yaml' '-f' '/opt/web/production.yaml' '" + op + "'",
        ),
    )
  }
  state.path = '/opt/web/../other.yaml'
  assert.equal((await ct('edit', ref)).error, 'project')
  assert.deepEqual((await ct('docker')).projects[0].files, [])
})

test(
  'Terminal · PTY SSH, saisie isolée, redimensionnement et fermeture',
  { timeout: 10000 },
  async (t) => {
    const { access, base, headers, state, request, events } = await setup(t)
    const open = (id, change = {}) =>
      fetch(base + '/api/ssh/terminal/open', {
        method: 'POST',
        headers,
        body: JSON.stringify({ access, id, confirmed: true, cols: 90, rows: 24, ...change }),
      })
    assert.equal((await open(150)).status, 422)
    assert.equal((await open(121, { confirmed: false })).status, 422)
    for (const id of [121, null]) {
      const res = await open(id)
      assert.equal(res.status, 200)
      const reader = res.body.getReader()
      try {
        assert.match(Buffer.from((await reader.read()).value).toString(), /PiVErt lab/)
        const token = res.headers.get('x-pivert-terminal')
        assert.ok(token)
        const input = { token, data: 'héllo\r', cols: 96, rows: 32 }
        assert.equal(
          (await request('terminal/input', input, { 'x-pivert-tab': randomUUID() })).status,
          422,
        )
        assert.equal((await request('terminal/input', input)).status, 200)
        assert.equal(Buffer.from((await reader.read()).value).toString(), input.data)
        assert.equal(state.pty.at(-1).cols, 96)
      } finally {
        await reader.cancel()
      }
      for (let i = 0; i < 50 && state.closed < (id === null ? 2 : 1); i++)
        await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(state.closed, 2)
    assert.equal(events.commands.filter((cmd) => cmd.includes('pct enter')).length, 1)
    assert.equal(events.forwarded, 0)
  },
)

// Exercise the exact guest-side replacement script in a temporary directory.
const sh = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\sh.exe' : '/bin/sh'
test(
  'Compose · validation, sauvegarde et conflit sur un fichier temporaire',
  { skip: !existsSync(sh) },
  async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'pivert-compose-'))
    t.after(() => rm(cwd, { recursive: true, force: true }))
    const local = join(cwd, 'compose.yaml')
    const dir = execFileSync(sh, ['-c', 'pwd -P'], { cwd, encoding: 'utf8' }).trim()
    const file = dir + '/compose.yaml'
    const hash = (s) => createHash('sha256').update(s).digest('hex')
    const before = 'services: {}\n'
    const after = "services:\n  server:\n    image: 'nginx:stable'\n# caractères spéciaux $HOME\n"
    await writeFile(local, before)
    const run = (valid, input = after) =>
      spawnSync(
        sh,
        ['-c', saveScript, 'pivert', file, hash(before), hash(after), dir, valid ? 'true' : 'false'],
        { cwd, input, encoding: 'utf8' },
      )
    assert.equal(run(false).status, 44)
    assert.equal(run(true, 'truncated').status, 43)
    assert.equal(await readFile(local, 'utf8'), before)
    assert.deepEqual(await readdir(cwd), ['compose.yaml'])
    const result = run(true)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(await readFile(local, 'utf8'), after)
    assert.equal(await readFile(join(cwd, result.stdout.split('/').at(-1)), 'utf8'), before)
    assert.equal(run(true).status, 42)
    assert.equal((await readdir(cwd)).length, 2)
  },
)
