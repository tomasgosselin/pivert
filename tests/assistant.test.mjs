import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeOpenAI } from './fake-openai.mjs'
import { makeServer } from '../server/app.mjs'
import { snapshot, proposal, validSnapshot } from '../src/assistant-data.ts'
import { initLab } from '../src/model.ts'
import { example } from '../src/exploration.ts'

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
