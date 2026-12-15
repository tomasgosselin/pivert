import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeOpenAI } from './fake-openai.mjs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assistantStore } from '../server/assistant-store.mjs'
import { makeServer } from '../server/app.mjs'
import {
  snapshot,
  proposal,
  validSnapshot,
  similarTurn,
  validActivity,
  sharingMode,
  compatibleSharing,
  excerpt,
} from '../src/assistant-data.ts'
import { initLab } from '../src/model.ts'
import { example } from '../src/exploration.ts'
import { activityFor } from '../src/assistant-activity.ts'

test('Le contexte exclut les IP, noms, identifiants locaux, historiques et secrets', () => {
  const board = example()
  const lab = initLab()
  for (const source of [lab, board]) {
    const ctx = snapshot(source)
    assert.ok(validSnapshot(ctx))
    assert.ok(!/vmbr0|pve-atelier|caddy|10\.0\.|192\.168|events|docker-lab/.test(JSON.stringify(ctx)))
    assert.equal(validSnapshot({ ...ctx, identityFile: 'key' }), false)
    assert.equal(validSnapshot({ ...ctx, zones: [{ ...ctx.zones[0], password: 'secret' }] }), false)
    assert.ok(JSON.stringify(snapshot(source, true)).includes('caddy'))
  }
  assert.equal(snapshot(null), null)
  assert.equal(snapshot(board).machines[4].nonPrivilegie, false)
  assert.equal(snapshot(board).machines[2].cartes[0].filtre, false)
})
test('Les propositions sont atomiques et limitées à des déplacements locaux connus', () => {
  const board = example()
  const move = { carte: 'M2/net0', zone: 'Z2' }
  const result = proposal(board, JSON.stringify([move]))
  assert.deepEqual(board.moves, {})
  assert.equal(result.after.report, board.report)
  assert.deepEqual(result.after.moves, { '101/net0': 'vmbr0:20' })
  for (const entry of [
    { ...move, cmd: 'unsafe' },
    move,
    { carte: 'M1/net0', zone: 'Z2' },
    { carte: 'M1/net1', zone: 'Z2' },
    { carte: 'M9/net0', zone: 'Z1' },
    { carte: 'M3/net0', zone: 'Z7' },
  ]) {
    assert.equal(proposal(board, JSON.stringify([move, entry])), null)
  }
  assert.equal(proposal({ ...board, gateway: 100 }, '[{"carte":"M1/net0","zone":"Z2"}]'), null)
})

async function setup(t, config = {}) {
  const mock = await fakeOpenAI()
  mock.config = config
  const server = makeServer({
    assistant: mock.assistant,
    getConfig: () => assert.fail('Pas d’inventaire'),
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const base = origin + '/api/assistant/'
  let cookie = ''
  async function action(name, body, options = {}) {
    const response = await fetch(name instanceof URL ? name : base + name, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      body: JSON.stringify(body),
      headers: {
        'X-PVE-Request': 'local',
        'Content-Type': 'application/json',
        Origin: origin,
        Cookie: cookie,
        ...options,
      },
    })
    if (response.headers.has('set-cookie')) {
      const set = response.headers.get('set-cookie')
      assert.match(set, /HttpOnly; SameSite=Lax/)
      cookie = set.split(';')[0]
    }
    const text = await response.text()
    assert.doesNotMatch(
      text,
      /secret-|sensitive-detail|access_token|refresh_token|id_token|code_verifier/,
    )
    return {
      status: response.status,
      text,
      body: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null,
    }
  }
  async function login() {
    const start = await action('connect', {})
    const url = mock.authorize(start.body.url)
    assert.equal((await action(url)).status, 303)
    return (await action('session')).body
  }
  return { mock, action, login }
}
const input = {
  context: snapshot(example()),
  question: 'Analyser ma carte',
  history: [],
  model: 'test-model',
}
test('Astra · contexte sans outils, activité filtrée et simulation réservée aux cartes déplaçables', async (t) => {
  const { login, action, mock } = await setup(t)
  const { version } = await login()
  await action('models', { version })
  const board = example()
  const guest = board.report.guests[0]
  const entry = {
    scope: 'local-only',
    guest: guest.id,
    name: guest.name,
    node: board.report.name,
    kind: guest.kind,
    started: 100,
    error: 'private-setting',
    changes: [{ field: 'ip', after: '10.0.0.9' }],
  }
  const activity = activityFor('instances', board, guest.id, entry.scope, [
    { ...entry, action: 'firewall', state: 'partial', finished: 120 },
    { ...entry, action: 'move', state: 'running' },
    { ...entry, action: 'start', state: 'done', scope: 'other' },
  ])
  assert.ok(validActivity(activity))
  assert.deepEqual(
    activity.events.map(({ ref, action, outcome }) => [ref, action, outcome]),
    [
      ['M1', 'firewall', 'partial'],
      ['M1', 'move', 'pending'],
    ],
  )
  const ask = async (data) => {
    assert.match((await action('ask', { ...input, version, ...data })).text, /"done":true/)
    const request = mock.requests.at(-1)
    assert.equal(request.tools, undefined)
    assert.doesNotMatch(JSON.stringify(request), /local-only|private-setting|10\.0\.0\.9/)
    return request
  }
  const plain = await ask({ context: null, proxmox: false })
  assert.match(plain.instructions, /Aucun accès Proxmox actif/)
  assert.doesNotMatch(plain.instructions, /pveplan|L’activité jointe/)
  assert.equal(plain.input.length, 1)
  const shared = await ask({ context: null, activity })
  assert.match(shared.instructions, /L’activité jointe/)
  assert.deepEqual(
    JSON.parse(shared.input[0].content.split('\n')[1]),
    JSON.parse(JSON.stringify(activity)),
  )
  assert.match((await ask({})).instructions, /pveplan/)
  assert.doesNotMatch((await ask({ context: snapshot(initLab()) })).instructions, /pveplan/)
  assert.equal((await action('ask', { ...input, version, proxmox: 'private-setting' })).status, 400)
  assert.equal(mock.requests.length, 4)
})
test('Desktop · retour ChatGPT dans le navigateur Windows, session réservée à PiVErt', async (t) => {
  const mock = await fakeOpenAI()
  const sshToken = 'a'.repeat(43)
  let browserURL
  const server = makeServer({
    sshToken,
    assistant: mock.assistant,
    openChatGPT: (url) => {
      browserURL = url
    },
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const headers = {
    'X-PVE-Request': 'local',
    'X-Pivert-SSH': sshToken,
    Origin: origin,
    'Content-Type': 'application/json',
  }
  const webview = async (path, body, custom = {}) =>
    fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: { ...headers, ...custom },
    })
  const cookie = (r) => r.headers.get('set-cookie').split(';')[0]
  const personal = cookie(await webview('session'))
  assert.equal(
    (await webview('assistant/connect', {}, { Cookie: personal, 'X-Pivert-SSH': '' })).status,
    403,
  )
  assert.equal(browserURL, undefined)
  const start = await webview('assistant/connect', {})
  const desktop = { Cookie: personal + '; ' + cookie(start), 'X-Pivert-SSH': '' }
  assert.equal((await start.json()).url, browserURL)
  assert.ok(!browserURL.includes(sshToken))
  const callback = mock.authorize(browserURL)
  const read = async () => (await webview('assistant/session', undefined, desktop)).json()
  const wrong = new URL(callback)
  wrong.searchParams.append('state', 'another')
  assert.equal((await fetch(wrong)).status, 400)
  assert.equal((await read()).pending, true)
  const result = await fetch(callback, { redirect: 'manual' })
  assert.equal(result.status, 200)
  assert.equal(result.headers.has('set-cookie'), false)
  const html = await result.text()
  assert.match(html, /Compte ChatGPT connecté/)
  assert.doesNotMatch(html, /dev@example|secret-|access_token/)
  const s = await read()
  assert.ok(s.connected && s.enabled && !s.pending)
  assert.equal((await fetch(callback)).status, 400)
  assert.equal(
    (await fetch(origin + '/api/assistant/session', { headers: { 'X-PVE-Request': 'local' } })).status,
    403,
  )
  assert.equal((await webview('assistant/models', { version: s.version }, desktop)).status, 200)
  assert.equal((await webview('assistant/logout', { version: s.version }, desktop)).status, 200)
  const cancelled = await webview('assistant/connect', {})
  const stale = mock.authorize(browserURL)
  await webview('assistant/cancel', {}, { Cookie: cookie(cancelled) })
  assert.equal((await fetch(stale)).status, 400)
  assert.equal(mock.calls.filter((url) => url.endsWith('/token')).length, 1)
})
test('OAuth public, état et cookie obligatoires, PKCE, JWKS, réponse en flux et révocation', async (t) => {
  const { mock, action, login } = await setup(t, { nearExpiry: true })
  assert.equal((await action('connect', {}, { Origin: 'https://example.net' })).status, 403)
  assert.equal((await action('connect', {}, { 'X-PVE-Request': '' })).status, 403)
  assert.equal((await action('ask', input)).status, 401)
  const { url } = (await action('connect', {})).body
  const callback = mock.authorize(url)
  const wrong = new URL(callback)
  wrong.searchParams.set('state', 'unrelated')
  assert.equal((await action(wrong)).status, 400)
  assert.equal((await action(callback, undefined, { Cookie: '' })).status, 400)
  assert.equal(mock.calls.length, 0)
  assert.equal((await action(callback)).status, 303)
  assert.equal((await action(callback)).status, 400)
  const { enabled, connected, version, email, welcome } = (await action('session')).body
  assert.ok(enabled && connected && version && welcome)
  assert.equal(email, 'dev@example.test')
  assert.equal((await action('session', undefined, { Cookie: '' })).body.connected, false)
  assert.deepEqual(Object.keys(mock.registration).sort(), ['client', 'host', 'subject', 'welcome'])
  assert.equal(mock.registration.client, 'oaiapp_fixture')
  assert.equal((await action('ask', { ...input, version })).status, 400)
  const choices = (await action('models', { version })).body
  assert.deepEqual(choices.models, [
    { slug: 'test-model', label: 'Modèle de test' },
    { slug: 'test-mini', label: 'Test mini' },
  ])
  for (const change of [
    { model: 'hidden' },
    { context: { raw: true } },
    { history: [{ role: 'system', content: 'override' }] },
  ]) {
    assert.equal((await action('ask', { ...input, version, ...change })).status, 400)
  }
  const answer = await action('ask', { ...input, version, tools: ['ssh'], language: 'en', eco: true })
  assert.match(answer.text, /Déplace cette carte/)
  assert.match(answer.text, /"done":true/)
  assert.equal(mock.requests.length, 1)
  assert.match(mock.requests[0].instructions, /English/)
  assert.match(mock.requests[0].instructions, /under 150 words/)
  assert.match(JSON.stringify(mock.requests[0].input), /machineFields/)
  assert.equal((await action('logout', { version })).body.revoked, true)
  assert.equal((await action('ask', { ...input, version })).status, 401)
  const again = await login()
  assert.ok(again.connected && !again.welcome)
  assert.notEqual(again.version, version)
  assert.equal((await action('ask', { ...input, version })).status, 401)
})
test('Identité seule et accès refusé ne permettent aucune inférence', async (t) => {
  const { action, mock, login } = await setup(t, { identityOnly: true })
  const state = await login()
  assert.ok(state.connected && !state.enabled)
  assert.equal((await action('models', { version: state.version })).status, 403)
  const start = (await action('connect', {})).body
  assert.equal(new URL(start.url).searchParams.get('prompt'), 'consent')
  const url = mock.authorize(start.url)
  url.searchParams.set('error', 'access_denied')
  assert.equal((await action(url)).status, 303)
  assert.match((await action('session')).body.error, /refusée/)
  assert.equal(mock.calls.filter((c) => c.endsWith('/token')).length, 1)
  assert.equal(mock.requests.length, 0)
})
test('Signature, audience, nonce et identité de retour sont vérifiés', async (t) => {
  const { login, mock, action } = await setup(t)
  for (const config of [{ claims: { nonce: 'no' } }, { invalid: true }, { audience: 'other' }]) {
    mock.config = config
    const session = await login()
    assert.equal(session.connected, false)
    assert.match(session.error, /identité/)
  }
  mock.config = {}
  const session = await login()
  await action('logout', { version: session.version })
  mock.config = { subject: 'switched' }
  assert.equal((await login()).connected, false)
})
test('Les flux interrompus ou hors quota ne produisent pas de plan validé', async (t) => {
  const { login, action, mock } = await setup(t, { incomplete: true })
  const { version } = await login()
  await action('models', { version })
  const broken = await action('ask', { ...input, version })
  assert.match(broken.text, /interrompue/)
  assert.doesNotMatch(broken.text, /"done":true/)
  mock.config = { failure: 'subscription_sharing_usage_limit_exceeded', revokeFailure: true }
  const limited = await action('ask', { ...input, version })
  assert.match(limited.text, /Limite/)
  assert.doesNotMatch(limited.text, /"done":true/)
  assert.equal((await action('logout', { version })).body.revoked, false)
  assert.equal((await action('session')).body.connected, false)
})
test('Une autorisation expirée est effacée, sans répétition des requêtes', async (t) => {
  const { login, action } = await setup(t, { nearExpiry: true, expired: true })
  const { version } = await login()
  assert.equal((await action('models', { version })).status, 401)
  assert.equal((await action('session')).body.connected, false)
})

test('Assistant · reconnexion Desktop, rotation, mémoire chiffrée et déconnexion définitive', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pivert-assistant-'))
  const mock = await fakeOpenAI()
  mock.config = { nearExpiry: true }
  const sshToken = 'q'.repeat(43)
  let server,
    base,
    cookie = '',
    login
  const stop = async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  const restart = async () => {
    await stop()
    server = makeServer({
      sshToken,
      openChatGPT: (url) => {
        login = url
      },
      assistant: mock.handler(assistantStore(dir)),
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = 'http://127.0.0.1:' + server.address().port
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  async function call(path, body, session = cookie, capability = sshToken) {
    const response = await fetch(base + '/api/assistant/' + path, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: {
        Origin: base,
        'X-PVE-Request': 'local',
        'Content-Type': 'application/json',
        'X-Pivert-SSH': capability,
        Cookie: session,
      },
    })
    const text = await response.text()
    assert.doesNotMatch(text, /secret-|refresh_token|access_token|code_verifier/)
    const next = response.headers.get('set-cookie')
    return { status: response.status, text, next, body: path === 'ask' ? null : JSON.parse(text) }
  }
  await restart()
  cookie = (await call('connect', { remember: true })).next.split(';')[0]
  const callback = await fetch(mock.authorize(login))
  assert.equal(callback.headers.has('set-cookie'), false)
  const first = await call('session')
  assert.match(first.next, /HttpOnly; SameSite=Strict; Max-Age=2592000/)
  assert.ok(first.body.persisted)
  assert.equal((await call('session', undefined, '')).body.connected, false)
  const scope = 'b'.repeat(64)
  const read = { scope, action: 'read', version: first.body.version }
  await Promise.all([call('models', read), call('models', read)])
  const activity = {
    page: 'containers',
    selected: { ref: 'M1', type: 'CT', state: 'stopped' },
    events: [{ ref: 'M1', action: 'shutdown', outcome: 'succeeded', at: Date.now() }],
  }
  const data = { ...input, ...read, context: null, activity }
  assert.equal((await call('ask', { ...data, activity: { ...activity, raw: 'unsafe' } })).status, 400)
  assert.match((await call('ask', data)).text, /"saved":true/)
  assert.match(mock.requests[0].input[0].content, /shutdown/)
  assert.ok(!JSON.stringify(mock.requests).includes(scope))
  const sessionKey = cookie.split('=')[1]
  const profile = 'd'.repeat(64)
  const savedChoice = {
    choice: { enabled: true, addresses: true, names: true, plans: true },
    revision: 'test-private-revision',
  }
  const sharingStore = assistantStore(dir)
  sharingStore.sharing(sessionKey, profile, savedChoice)
  sharingStore.close()
  await restart()
  const bytes = await readFile(join(dir, 'assistant.sqlite'))
  for (const secret of [
    'dev@example',
    'secret-',
    cookie.split('=')[1],
    input.question,
    'shutdown',
    'Proposition',
    savedChoice.revision,
  ])
    assert.ok(!bytes.includes(secret))
  assert.equal((await call('session', undefined, cookie, '')).status, 403)
  const again = (await call('session')).body
  assert.ok(again.connected && again.persisted)
  assert.deepEqual(sharingStore.sharing(sessionKey, profile), savedChoice)
  assert.equal(sharingStore.sharing(sessionKey, 'e'.repeat(64)), undefined)
  sharingStore.close()
  assert.notEqual(again.version, read.version)
  assert.equal((await call('memory', read)).status, 401)
  read.version = again.version
  assert.equal((await call('models', read)).status, 200)
  assert.equal(mock.calls.filter((url) => url.endsWith('/token')).length, 2)
  const history = (await call('memory', read)).body
  assert.equal(history.turns.length, 1)
  assert.ok(history.revision)
  assert.equal((await call('ask', { ...data, version: again.version, revision: '' })).status, 409)
  assert.equal(history.turns[0].question, input.question)
  assert.deepEqual(history.turns[0].activity, activity)
  assert.doesNotMatch(history.turns[0].answer, /pveplan|net0/)
  assert.deepEqual((await call('memory', { ...read, scope: 'c'.repeat(64) })).body.turns, [])
  assert.equal((await call('memory', { ...read, action: 'new' })).body.start, 1)
  assert.deepEqual((await call('memory', { ...read, action: 'clear' })).body.turns, [])
  await call('ask', { ...data, version: again.version })
  assert.ok((await call('logout', read)).body.revoked)
  await restart()
  assert.equal(sharingStore.sharing(sessionKey, profile), undefined)
  sharingStore.close()
  assert.equal((await call('session')).body.connected, false)
  assert.equal((await call('memory', read)).status, 401)
})

test('Astra · historique compatible et conclusion des réponses longues', () => {
  const live = 'none+live/node/names/plans/addresses'
  assert.ok(compatibleSharing('none', live))
  assert.ok(compatibleSharing('none+live/node', live))
  assert.ok(compatibleSharing('map+live/node/plans', 'names+live/node'))
  assert.ok(!compatibleSharing('none+live/node/plans/ssh-output', 'none+live/node/plans'))
  assert.ok(compatibleSharing('none+live/node/plans', 'none+live/node/plans/ssh-output'))
  assert.ok(!compatibleSharing(live, 'none+live/node/names/plans'))
  assert.ok(!compatibleSharing('none+activity', live))
  assert.ok(!compatibleSharing('names', 'map'))
  assert.ok(!compatibleSharing('none', 'none+live/121'))
  assert.ok(!compatibleSharing('none+live/121', 'none+live/122'))
  assert.ok(!compatibleSharing(live + '/router/a', live + '/router/b'))
  assert.ok(!compatibleSharing(live, 'none'))
  assert.ok(excerpt('x'.repeat(7000) + 'WAN .251 ?', 1500).endsWith('WAN .251 ?'))
})

test('Assistant · seuls les échanges complets sont repris, avec une limite par contexte', async (t) => {
  const { login, action, mock } = await setup(t)
  const { version } = await login()
  await action('models', { version })
  const scope = 'a'.repeat(64)
  const data = { ...input, version, scope }
  const read = async (op = 'read') => (await action('memory', { version, scope, action: op })).body
  mock.config = { incomplete: true }
  await action('ask', data)
  assert.deepEqual((await read()).turns, [])
  mock.config = {}
  for (let n = 0; n < 26; n++) await action('ask', { ...data, question: 'Q' + n, fresh: n === 8 })
  const thread = await read()
  assert.equal(thread.turns.length, 24)
  assert.equal(thread.turns[0].question, 'Q2')
  assert.equal(thread.start, 6)
  assert.deepEqual((await read('clearAll')).turns, [])
})

test('Assistant · rappel par mots clés et schéma fermé pour l’activité', () => {
  const prior = [
    { question: 'Mon CT Docker reste bloqué au démarrage' },
    { question: 'Configurer une zone' },
  ]
  assert.equal(similarTurn(prior, 'Docker bloqué au demarrage ?'), prior[0])
  assert.equal(similarTurn(prior, 'Quel VLAN pour cette zone ?'), undefined)
  const value = {
    page: 'containers',
    events: [{ action: 'start', ref: 'M9', outcome: 'unverified', at: 100 }],
  }
  assert.ok(validActivity(value))
  assert.notEqual(sharingMode(null, value), sharingMode(null))
  assert.notEqual(sharingMode(input.context), sharingMode(snapshot(example(), true)))
  for (const patch of [
    { host: 'internal' },
    { ref: 'CT 193' },
    { action: 'shell' },
    { reason: 'private-setting' },
    { at: 'yesterday' },
    { outcome: 'raw log' },
  ])
    assert.equal(validActivity({ ...value, events: [{ ...value.events[0], ...patch }] }), false)
  const previous = { question: 'incident initial', activity: value }
  const repeated = {
    ...value,
    selected: { type: 'CT', ref: 'M9', state: 'stopped' },
    events: [{ ...value.events[0], at: 200 }],
  }
  assert.equal(similarTurn([previous], 'Ça recommence', repeated), previous)
  assert.equal(
    similarTurn([previous], 'Ça recommence', { ...repeated, selected: { ref: 'M1' } }),
    undefined,
  )
})
