import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'

async function setup(t) {
  const f = await astraFixture()
  t.after(() => f.close())
  const access = (await f.request('inventory', f.profile)).json.access
  const activate = await f.request('activate', { access })
  assert.equal(activate.status, 200)
  let cookie = ''
  const send = async (path, body, extra = {}, signal) => {
    const response = await fetch(path instanceof URL ? path : f.base + '/api/' + path, {
      headers: { ...f.headers, cookie, ...extra },
      redirect: 'manual',
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      signal,
    })
    const next = response.headers.get('set-cookie')?.split(';')[0]
    if (next)
      cookie = cookie
        .split('; ')
        .filter((s) => s && !s.startsWith(next.split('=')[0] + '='))
        .concat(next)
        .join('; ')
    return response
  }
  await send('session')
  const { url } = await (await send('assistant/connect', {})).json()
  assert.equal((await send(f.mock.authorize(url))).status, 303)
  const { version } = await (await send('assistant/session')).json()
  assert.ok(version)
  await send('assistant/models', { version })
  const body = {
    context: null,
    model: 'test-model',
    history: [],
    question: 'Quels services ?',
    version,
    scope: '1'.repeat(64),
    live: { access, page: 'instances', names: false, selected: 121 },
  }
  const ask = async (data = body, headers = {}, signal) => {
    const response = await send('assistant/investigate', data, headers, signal)
    const text = await response.text()
    const messages = text
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    return {
      status: response.status,
      text,
      messages,
      events: messages.map((m) => m.observation).filter(Boolean),
    }
  }
  return { ...f, ask, body, send, access }
}

test('Astra · assistant → Responses en flux → SSH → résultats corrélés, sans secret', async (t) => {
  const f = await setup(t)
  const r = await f.ask()
  assert.equal(r.messages.at(-1).done, true, r.text.slice(-300))
  const [a, b, c] = f.mock.requests
  assert.equal(f.mock.requests.length, 3)
  assert.deepEqual(
    a.tools[0].tools.map((t) => t.name),
    ['list_guests', 'inspect_ct'],
  )
  assert.equal(a.tools[0].type, 'namespace')
  assert.equal(a.previous_response_id, undefined)
  assert.equal(a.store, false)
  assert.match(a.instructions, /Astra/)
  assert.match(a.input[0].content, /"page":"instances".*"id":121/)
  assert.equal(b.input.at(-3).encrypted_content, 'opaque-reasoning')
  for (const req of [b, c]) {
    for (const item of req.input.filter((i) => i.type === 'function_call_output')) {
      assert.equal(
        req.input.filter((i) => i.type === 'function_call' && i.call_id === item.call_id).length,
        1,
      )
    }
  }
  const [list, ct, stopped] = c.input
    .filter((i) => i.type === 'function_call_output')
    .map((i) => JSON.parse(i.output))
  assert.deepEqual(
    list.guests.map((g) => g.id),
    [121, 122, 150],
  )
  assert.equal(ct.config.memoryMiB, 2048)
  assert.equal(ct.config.network[0].vlan, 10)
  assert.equal(ct.config.network[0].bridge, 'B1')
  assert.equal(ct.os.id, 'debian')
  assert.deepEqual(
    ct.services.items.map((s) => s.state),
    ['active', 'inactive'],
  )
  assert.deepEqual(ct.docker.projects, ['web'])
  assert.equal(ct.docker.containers[0].ports[0], '8080->80/tcp')
  assert.equal(ct.docker.containers[1].ports[0], '6379/tcp')
  assert.equal(stopped.state, 'stopped')
  assert.doesNotMatch(
    f.events.commands.join('\n'),
    /exec 122|logs|compose version|start |reboot |shutdown |enter |image ls/,
  )
  assert.match(r.text, /CT 121 · debian 12 · nginx:alpine/)
  assert.equal(r.events.filter((e) => e.type === 'result').length, 3)
  assert.doesNotMatch(
    JSON.stringify([f.mock.requests, r.events]),
    /services-web|pve-lab|private-setting|secret-|invalid.token|\/opt\/|10\.1\.1|0\.0\.0\.0|SHA256|cipassword|config_files/,
  )
  assert.ok(!JSON.stringify(f.mock.requests).includes(f.access))
  const memory = await (
    await f.send('assistant/memory', { version: f.body.version, scope: f.body.scope, action: 'read' })
  ).json()
  assert.equal(memory.turns.length, 1)
  assert.doesNotMatch(JSON.stringify(memory), /opaque-reasoning|function_call|postgresql|access/)
})
test('Astra · même opération depuis la fiche, erreurs partielles et moteur inactif', async (t) => {
  const f = await setup(t)
  f.state.services = ['', 1]
  f.state.stderr = 'permission denied private-setting'
  f.state.engine = 'unconfirmed'
  const r = await f.request('inspect-ct', { access: f.access, id: 121 })
  assert.equal(r.status, 200)
  assert.equal(r.json.name, 'services-web')
  assert.equal(r.json.errors.services, 'denied')
  assert.equal(r.json.os.version, '12')
  assert.equal(r.json.docker.engine, 'unconfirmed')
  assert.ok(!f.events.commands.some((c) => c.includes("'docker' 'ps'")))
  assert.doesNotMatch(JSON.stringify(r.json), /private-setting/)
  f.state.services = ['openrc\n  nginx [ started ]\n']
  f.mock.config.respond = () => finalText('lecture')
  f.body.live.inspect = true
  const turn = await f.ask()
  assert.match(turn.text, /openrc/)
  assert.match(f.mock.requests[0].input[0].content, /nginx/)
  assert.equal(f.mock.requests.length, 1)
})
test('Astra · isolement de l’onglet, profil désactivé et périmètre du CT', async (t) => {
  const f = await setup(t)
  const count = f.events.commands.length
  assert.equal((await f.ask(f.body, { 'x-pivert-ssh': '' })).status, 403)
  assert.notEqual((await f.ask(f.body, { 'x-pivert-tab': randomUUID() })).status, 200)
  assert.equal(f.mock.requests.length, 0)
  f.body.live.only = 121
  assert.equal((await f.ask({ ...f.body, activity: { page: 'instances', events: [] } })).status, 403)
  assert.equal(f.mock.requests.length, 0)
  f.mock.config.respond = () => sse([completed([call('inspect_ct', { id: 122 })])])
  assert.match((await f.ask()).text, /hors du périmètre/)
  await f.request('activate', {})
  assert.notEqual((await f.ask()).status, 200)
  assert.notEqual((await f.request('inspect-ct', { access: f.access, id: 121 })).status, 200)
  assert.equal(f.events.commands.length, count)
})
test('Astra · ne jamais exécuter un appel tronqué, inconnu, invalide ou dupliqué', async (t) => {
  const f = await setup(t)
  const original = f.events.commands.length
  const one = call('list_guests', {})
  for (const calls of [
    [call('exec', { command: 'unused' })],
    [call('inspect_ct', { id: '121' })],
    [call('inspect_ct', { id: 121, confirm: true })],
    [one, one],
    [{ ...one, namespace: 'other' }],
    [{ ...one, arguments: '{' }],
    [one, call('inspect_ct', { id: 121, path: '/tmp' })],
    Array.from({ length: 65 }, () => call('list_guests', {})),
  ]) {
    f.mock.config.respond = () => sse([completed(calls)])
    assert.ok((await f.ask()).messages.at(-1).error)
  }
  f.mock.config.respond = () => sse([{ type: 'response.output_item.done', output_index: 0, item: one }])
  assert.match((await f.ask()).text, /interrompue/)
  assert.equal(f.events.commands.length, original)
})
test('Astra · changement de nœud pendant une lecture et aucun résultat envoyé après révocation', async (t) => {
  const f = await setup(t)
  let reset = false
  f.state.beforeCommand = async (cmd) => {
    if (!reset && cmd.includes('/etc/os-release')) {
      reset = true
      await f.request('activate', {})
    }
  }
  const reply = await f.ask()
  assert.ok(reply.messages.at(-1).error)
  assert.equal(f.mock.requests.length, 2)
  assert.ok(!f.events.commands.some((c) => c.includes('systemctl')))
})
test('Astra · cible réattribuée, VM et identifiant inconnu refusés sans exécution dans un invité', async (t) => {
  const f = await setup(t)
  f.state.name = 'replacement'
  f.mock.config.respond = (body) =>
    body.input.some((i) => i.type === 'function_call_output')
      ? finalText('Indisponible')
      : sse([completed([121, 150, 149].map((id) => call('inspect_ct', { id })))])
  const r = await f.ask()
  assert.equal(r.events.filter((e) => e.type === 'result' && e.value.error === 'changed').length, 3)
  assert.ok(!f.events.commands.some((c) => c.includes('pct exec')))
})
