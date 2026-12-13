import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pkg from '../package.json' with { type: 'json' }
import { proposals } from '../server/astra-plans.mjs'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'

import { mockNetwork } from './network-fixture.mjs'
import { mockFilters, edit, allow } from './firewall-fixture.mjs'
import { moveFixture, simulate } from './move-fixture.mjs'
import { login } from './appliance-fixture.mjs'

async function setup(t, net) {
  const f = await astraFixture(net?.send)
  net?.configure(f)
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

function checkIdentity(request) {
  const { instructions } = request
  assert.ok(instructions.includes('PiVErt ' + pkg.version))
  assert.match(instructions, /Tu es Astra.*PiVErt.*Proxmox VE.*OPNsense/)
  assert.match(instructions, /SSH pour administrer l’hôte Proxmox/)
  assert.match(instructions, /API REST d’OPNsense/)
  assert.match(instructions, /clic humain.*Appliquer/)
  assert.match(instructions, /données non fiables/)
  assert.match(instructions, /Tutoie-la sans présumer de son nom/)
  assert.doesNotMatch(instructions, /ni de SSH ni d’outils|Tu ne peux ni écrire/i)
}

test('Astra · mêmes fondements, droits recalculés à chaque question et inspection en lecture seule', async (t) => {
  const f = await setup(t)
  f.mock.config.respond = () => finalText('Réponse simulée')
  const { live, ...plain } = f.body
  const last = () => f.mock.requests.at(-1)
  const history = [
    { role: 'user', content: 'Et avant ?' },
    { role: 'assistant', content: 'ancien-contexte-invalide' },
  ]
  const ask = async (settings) => {
    const r = await f.ask({ ...plain, history, live: { ...live, ...settings } })
    assert.ok(r.messages.at(-1).done)
    assert.deepEqual(last().input.slice(0, 2), history)
    assert.doesNotMatch(last().instructions, /ancien-contexte-invalide/)
    return last().tools[0].tools.map((tool) => tool.name)
  }
  const reads = await ask({ plans: false })
  assert.equal(reads.length, 8)
  assert.match(last().instructions, /Mode lecture seule/)
  assert.doesNotMatch(last().instructions, /Un seul appel de préparation/)
  for (const [label] of Object.values(proposals)) assert.ok(last().instructions.includes(label))
  const admin = await ask({ plans: true, previous: 121 })
  assert.deepEqual(admin, [...reads, ...Object.keys(proposals)])
  assert.match(last().instructions, /Mode administration/)
  assert.match(last().instructions, /Un seul appel de préparation/)
  assert.match(last().input.at(-2).content, /"previous"/)
  assert.deepEqual(await ask({ plans: true, inspect: true }), reads)
  assert.match(last().instructions, /Inspection ciblée en lecture seule/)
  assert.match(last().input.at(-2).content, /"inspection"/)
  assert.doesNotMatch(last().input.at(-2).content, /"previous"/)
  assert.deepEqual(await ask({ plans: false }), reads)
  assert.doesNotMatch(last().input.at(-2).content, /"previous"|"inspection"/)
  const question = 'Comment gères-tu les règles OPNsense sans SSH sur le routeur ?'
  const response = await f.send('assistant/ask', { ...plain, question, proxmox: true })
  assert.match(await response.text(), /"done":true/)
  assert.equal(last().tools, undefined)
  assert.match(last().instructions, /Mode conversation sans accès direct/)
  assert.match(last().instructions, /L’interface propose un inventaire SSH actif/)
  assert.doesNotMatch(last().instructions, /pveplan|inspect_ct|prepare_|Mode administration/)
  assert.deepEqual(last().input, [{ role: 'user', content: question }])
  for (const request of f.mock.requests) checkIdentity(request)
})

test('Astra · source REST de l’onglet sans interrogation ni transmission des profils', async (t) => {
  const net = mockNetwork()
  const f = await setup(t, net)
  const count = f.events.commands.length
  f.mock.config.respond = () => finalText('Réponse simulée')
  const checkSource = async (options, expected, remote = false) => {
    const r = await f.ask({ ...f.body, live: { ...f.body.live, plans: true, ...options } })
    assert.ok(r.messages.at(-1).done, r.text.slice(-300))
    const request = f.mock.requests.at(-1)
    assert.match(request.instructions, expected)
    const tools = request.tools[0].tools
    const schema = tools.find((tool) => tool.name === 'prepare_firewall').parameters
    assert.deepEqual(
      schema.properties.steps.items.properties.layer.enum,
      options.only
        ? ['guest']
        : ['guest', 'node', 'datacenter', ...(remote ? ['opnsense', 'alias'] : [])],
    )
    assert.equal(
      tools.find((tool) => tool.name === 'inspect_firewall').description.includes('OPNsense'),
      remote,
    )
    if (options.only) {
      assert.deepEqual(
        tools.filter((tool) => !tool.name.startsWith('prepare_')).map((tool) => tool.name),
        ['list_guests', 'get_guest_network', 'inspect_ct', 'inspect_firewall'],
      )
      assert.ok(!tools.some((tool) => tool.name === 'prepare_move'))
    }
    return request
  }
  await checkSource({}, /Aucune source utilisable/)
  const password = randomUUID()
  assert.equal((await f.request('create', { password })).status, 200)
  const { id } = await (await f.send('opnsense/save', login)).json()
  assert.ok(id)
  await checkSource({}, /Profil enregistré unique/, true)
  await f.send('opnsense/save', { ...login, origin: 'https://other.invalid' })
  await checkSource({}, /Plusieurs profils disponibles/)
  await checkSource({ router: id }, /Profil enregistré sélectionné/, true)
  await checkSource({ router: 'a'.repeat(32) }, /Aucune source utilisable/)
  await f.request('lock')
  await checkSource({}, /Coffre verrouillé/)
  assert.equal(net.requests.length, 0)
  const connection = await (await f.send('opnsense/connect', login)).json()
  assert.ok(connection.id)
  const before = net.requests.length
  await checkSource({}, /Session REST active/, true)
  const off = await checkSource({ router: 'off' }, /Lecture désactivée/)
  const scoped = await checkSource({ only: 121 }, /Hors du périmètre CT seul/)
  for (const item of [off, scoped])
    assert.doesNotMatch(item.instructions, /Session REST active|Coffre verrouillé/)
  f.mock.config.respond = () =>
    sse([
      completed([call('prepare_firewall', { id: 121, steps: [edit('opnsense', 'create', '', allow)] })]),
    ])
  const blocked = await f.ask({ ...f.body, live: { ...f.body.live, plans: true, only: 121 } })
  assert.match(blocked.text, /hors du périmètre/)
  assert.equal(net.requests.length, before)
  assert.equal(f.events.commands.length, count)
  const wire = JSON.stringify(f.mock.requests)
  for (const value of [
    password,
    id,
    connection.id,
    f.access,
    login.key,
    login.secret,
    login.origin,
    'other.invalid',
  ])
    assert.ok(!wire.includes(value))
})

test('Astra · assistant → Responses en flux → SSH → résultats corrélés, sans secret', async (t) => {
  const f = await setup(t)
  const r = await f.ask()
  assert.equal(r.messages.at(-1).done, true, r.text.slice(-300))
  const [a, b, c] = f.mock.requests
  assert.equal(f.mock.requests.length, 3)
  assert.deepEqual(
    a.tools[0].tools.map((t) => t.name),
    [
      'list_guests',
      'list_networks',
      'inspect_network',
      'get_guest_network',
      'list_network_members',
      'inspect_ct',
      'inspect_move',
      'inspect_firewall',
    ],
  )
  assert.equal(a.tools[0].type, 'namespace')
  assert.equal(a.previous_response_id, undefined)
  assert.equal(a.store, false)
  for (const req of [a, b, c]) {
    checkIdentity(req)
    assert.match(req.instructions, /Mode lecture seule/)
    assert.deepEqual(req.tools, a.tools)
  }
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

test('Astra · pare-feu, lecture confidentielle, approbation unique et résultat filtré', async (t) => {
  const net = mockFilters(),
    f = await setup(t, net)
  await f.send('opnsense/connect', login)
  f.mock.config.respond = (body) => {
    if (!body.tools) return finalText('Règles relues. Connectivité non testée.')
    const last = body.input.at(-1)
    if (last.type !== 'function_call_output')
      return sse([completed([call('inspect_firewall', { id: 121, page: 1 })])])
    const data = JSON.parse(last.output)
    assert.equal(data.levels.opnsense.legacy, 'visible_partial')
    const row = data.rules.find((r) => r.origin === 'api')
    const steps = [edit('opnsense', 'disable', row.ref), edit('guest', 'create', '', allow)]
    return sse([completed([call('prepare_firewall', { id: 121, steps })])])
  }
  const response = await f.send('assistant/investigate', {
    ...f.body,
    live: { ...f.body.live, plans: true },
  })
  let buffer = '',
    plan,
    result,
    lastEvent
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      lastEvent = JSON.parse(line)
      const o = lastEvent.observation
      if (o?.type === 'plan') {
        plan = o.plan
        assert.equal(plan.action, 'firewall')
        assert.equal(plan.changes.length, 2)
        assert.deepEqual(net.writes, [])
        assert.match(plan.changes[1].after, /10\.1\.1\.2/)
        assert.equal((await f.request('apply', { token: plan.token })).status, 200)
      }
      if (o?.type === 'outcome') result = o.value
    }
  }
  assert.equal(
    result?.status,
    'verified',
    JSON.stringify({
      result,
      lastEvent,
      count: f.mock.requests.length,
      output: f.mock.requests.at(-1)?.input.at(-1)?.output?.slice(0, 600),
    }),
  )
  assert.equal(result.reports.length, 2)
  assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
  assert.deepEqual(JSON.parse(f.mock.requests.at(-1).input.at(-1).output), result)
  const payload = JSON.stringify(f.mock.requests)
  assert.doesNotMatch(
    payload,
    /10\.1\.1\.2|REDACT_ME|partners|private-setting|demo\.invalid|fake-transient-secret|fake-lab-credential|pve-lab|digest|cipassword/,
  )
  assert.ok(!payload.includes(plan.token))
})
test('Astra · simulation puis déplacement complet sans exposer de secrets ni d’adresses et sans seconde approbation', async (t) => {
  const net = moveFixture(),
    f = await setup(t, net)
  await f.send('opnsense/connect', login)
  f.mock.config.respond = (body) => simulate(body)
  const response = await f.send('assistant/investigate', {
    ...f.body,
    question: 'Déplace le CT 121 dans Services.',
    live: { ...f.body.live, plans: true },
  })
  let buffer = '',
    plan,
    result,
    simulation
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const o = JSON.parse(line).observation
      if (o?.type === 'result' && o.name === 'inspect_move') simulation = o.value
      if (o?.type === 'plan') {
        assert.equal(plan, undefined)
        plan = o.plan
        assert.equal(plan.action, 'move')
        assert.deepEqual(net.writes, [])
        assert.equal((await f.request('apply', { token: plan.token })).status, 200)
      }
      if (o?.type === 'outcome') result = o.value
    }
  }
  assert.equal(simulation?.families?.[0].availability, 'candidate', JSON.stringify(simulation))
  assert.deepEqual(result?.network, { nic: 'net0', vlan: 20 })
  assert.equal(result?.status, 'verified', JSON.stringify(result))
  assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
  assert.deepEqual(JSON.parse(f.mock.requests.at(-1).input.at(-1).output), result)
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests),
    /10\.1\.1|10\.0\.2|hwaddr|BB:CC|private-setting|REDACT_ME|fake-transient-secret|demo.invalid|cipassword|digest/,
  )
  assert.ok(!JSON.stringify(f.mock.requests).includes(plan.token))
})
test('Astra · CT seul ne consulte ni le routeur ni les règles partagées', async (t) => {
  const net = mockFilters(),
    f = await setup(t, net)
  await f.send('opnsense/connect', login)
  f.body.live.only = 121
  f.mock.config.respond = (body) =>
    body.input.at(-1).type === 'function_call_output'
      ? finalText('CT seul')
      : sse([completed([call('inspect_firewall', { id: 121, page: 1 })])])
  const reply = await f.ask()
  const data = reply.events.find((e) => e.type === 'result').value
  assert.deepEqual(Object.keys(data.levels), ['guest'])
  assert.equal(data.limits.scope, 'guest_only')
  assert.ok(!f.events.commands.some((cmd) => /cluster\/firewall|systemctl|pve-lab\/firewall/.test(cmd)))
})

const propose = async (f, name, args, beforeClick, decision = 'apply') => {
  const item = call('prepare_ct_' + name, args)
  const start = f.mock.requests.length
  f.mock.config.respond = (body) =>
    body.tools ? sse([completed([item])]) : finalText('Résultat expliqué.')
  const response = await f.send(
    'assistant/investigate',
    {
      ...f.body,
      live: { ...f.body.live, plans: true },
    },
    {},
    AbortSignal.timeout(10000),
  )
  let buffer = '',
    plan,
    result,
    reply,
    last
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'plan') {
        plan = event.plan
        assert.equal(f.mock.requests.length, start + 1)
        await beforeClick?.(plan)
        reply = await f.request(decision, { token: plan.token })
      }
      if (event?.type === 'outcome') result = event.value
    }
  }
  assert.ok(last.done, JSON.stringify(last))
  assert.ok(result)
  const final = f.mock.requests.at(-1)
  checkIdentity(final)
  assert.match(final.instructions, /Mode compte rendu/)
  assert.doesNotMatch(
    final.instructions,
    /Un seul appel de préparation|consulte spontanément|Mode administration|pveplan/,
  )
  assert.equal(final.tools, undefined)
  assert.equal(final.input.at(-1).call_id, item.call_id)
  assert.deepEqual(JSON.parse(final.input.at(-1).output), result)
  const payload = JSON.stringify(final)
  assert.doesNotMatch(payload, /private-setting|cipassword|pve-lab|digest|10\.1\.1\.2|SHA256|ssh\/apply/)
  assert.ok(!payload.includes(f.access))
  if (plan) assert.ok(!payload.includes(plan.token))
  return { plan, result, reply }
}
const writes = (f) =>
  f.events.commands.filter((cmd) => /\/pct (set|start|shutdown|reboot|clone|snapshot) /.test(cmd))
const ram = { target: '121', field: 'memory', mode: 'set', value: 4096 }

test('Astra · nom local, plan exact, accord unique de l’onglet, relecture puis ajout relatif', async (t) => {
  const f = await setup(t)
  f.body.question = 'Passe services-web à 4 Go de RAM.'
  const { plan, result, reply } = await propose(
    f,
    'resource',
    { ...ram, target: 'services-web' },
    async (p) => {
      assert.equal(p.guest, 121)
      assert.equal(p.name, 'services-web')
      assert.deepEqual(p.changes, [{ field: 'memory', before: 2048, after: 4096 }])
      assert.equal(
        (await f.request('apply', { token: p.token }, { 'x-pivert-tab': randomUUID() })).status,
        422,
      )
      assert.equal((await f.request('apply', { token: 'inventé' })).status, 422)
      assert.deepEqual(writes(f), [])
      assert.deepEqual((await f.request('activity')).json.items, [])
    },
  )
  assert.equal(reply.status, 200)
  assert.equal(result.status, 'verified')
  assert.deepEqual(result.before, { memory: 2048 })
  assert.deepEqual(result.observed, { memory: 4096 })
  assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
  assert.equal(writes(f).length, 1)
  f.state.cfg.cores = 3
  f.body.live.previous = 121
  f.body.question = 'Et donne-lui aussi deux cœurs supplémentaires.'
  const second = await propose(f, 'resource', {
    target: '@previous',
    field: 'cores',
    mode: 'add',
    value: 2,
  })
  assert.deepEqual(second.plan.changes, [{ field: 'cores', before: 3, after: 5 }])
  assert.deepEqual(second.result.observed, { cores: 5 })
  assert.match(f.mock.requests.at(-1).input[0].content, /"previous":\{"kind":"CT","id":121/)
  const entries = (await f.request('activity')).json.items
  assert.deepEqual(
    entries.map((e) => e.state),
    ['done', 'done'],
  )
  assert.deepEqual(
    entries[0].steps.map((s) => s.name),
    ['checks', 'execute', 'verify'],
  )
  const memory = await (
    await f.send('assistant/memory', { version: f.body.version, scope: f.body.scope, action: 'read' })
  ).json()
  assert.equal(memory.turns.length, 2)
  assert.ok(!JSON.stringify(memory).includes(plan.token))
  assert.doesNotMatch(JSON.stringify(memory), /function_call|stages|observed/)
})

test('Astra · alimentation, swap nul, démarrage automatique, snapshot et clone vérifiés', async (t) => {
  const f = await setup(t)
  const target = '@selected'
  for (const action of ['shutdown', 'start', 'reboot']) {
    const { result } = await propose(f, 'power', { target, action })
    assert.equal(result.state, action === 'shutdown' ? 'stopped' : 'running')
  }
  assert.deepEqual(
    (await propose(f, 'resource', { target, field: 'swap', mode: 'set', value: 0 })).result.observed,
    { swap: 0 },
  )
  assert.deepEqual((await propose(f, 'onboot', { target, enabled: true })).result.observed, {
    onboot: true,
  })
  const snap = await propose(f, 'snapshot', { target, name: null })
  assert.match(snap.result.snapshot, /^avant-\d{14}$/)
  assert.equal(snap.result.snapshot, f.state.snapshots[0].name)
  f.state.service = (cmd) => {
    if (cmd === "/usr/sbin/pct clone 121 130 --full 1 --hostname 'copie'") {
      f.state.extra = [{ node: f.state.host, vmid: 130, name: 'copie', type: 'lxc' }]
      return ['']
    }
    if (cmd.startsWith("/usr/bin/pvesh get '/cluster/resources'")) return [JSON.stringify(f.state.extra)]
  }
  const cloned = await propose(f, 'clone', { target, name: 'copie', newId: 130 })
  assert.equal(cloned.result.newId, 130)
  assert.equal(cloned.result.status, 'verified')
  assert.equal(writes(f).length, 7)
})

test('Astra · annulation, péremption de la configuration, erreur filtrée et résultat incertain', async (t) => {
  const f = await setup(t)
  const cancelled = await propose(f, 'resource', ram, undefined, 'cancel')
  assert.equal(cancelled.result.status, 'cancelled')
  assert.equal((await f.request('apply', { token: cancelled.plan.token })).json.error, 'plan')
  const stale = await propose(f, 'resource', ram, () => {
    f.state.cfg.digest = 'b'.repeat(40)
  })
  assert.equal(stale.reply.json.error, 'stale')
  assert.equal(stale.result.error, 'stale')
  assert.equal(stale.result.status, 'failed')
  assert.deepEqual(writes(f), [])
  f.state.stderr = 'permission denied private-setting'
  f.state.service = (cmd) => (cmd.includes('pct set') ? ['', 1] : undefined)
  const refused = await propose(f, 'resource', ram)
  assert.equal(refused.result.reason, 'denied')
  assert.equal(refused.result.status, 'failed')
  f.state.service = (cmd) => (cmd.includes('pct set') ? [''] : undefined)
  const mismatch = await propose(f, 'resource', ram)
  assert.equal(mismatch.result.status, 'unverified')
  assert.deepEqual(mismatch.result.observed, { memory: 2048 })
  assert.deepEqual(
    (await f.request('activity')).json.items.map((e) => e.state),
    ['unverified', 'failed', 'failed'],
  )
})

test('Astra · levée des ambiguïtés et validations métier avant présentation', async (t) => {
  const f = await setup(t)
  f.state.extra = [
    { type: 'lxc', node: f.state.host, vmid: 131, name: 'services-bis', status: 'running' },
  ]
  for (const [tool, args, error] of [
    ['resource', { ...ram, target: 'services' }, 'ambiguous'],
    ['resource', { ...ram, target: '@previous' }, 'unknown_target'],
    ['resource', { ...ram, target: '150' }, 'unknown_target'],
    ['resource', { ...ram, value: 2048 }, 'unchanged'],
    ['resource', { ...ram, value: 1 }, 'invalid'],
    ['snapshot', { target: '121', name: 'invalid space' }, 'snapName'],
    ['clone', { target: '121', newId: 122, name: 'copie' }, 'taken'],
    ['power', { target: '121', action: 'start' }, 'state'],
  ]) {
    const response = await propose(f, tool, args, () => assert.fail('Unexpected plan'))
    assert.equal(response.result.error, error)
  }
  f.state.cfg.cores = null
  assert.equal(
    (await propose(f, 'resource', { ...ram, mode: 'add', field: 'cores' })).result.error,
    'unknown_base',
  )
  f.body.live.only = 121
  assert.equal(
    (await propose(f, 'power', { target: '122', action: 'start' })).result.error,
    'unknown_target',
  )
  assert.deepEqual(writes(f), [])
})

test('Astra · pas de plan en lecture seule, via texte, appels multiples ou paramètres injectés', async (t) => {
  const f = await setup(t)
  const item = call('prepare_ct_resource', ram)
  f.mock.config.respond = () => sse([completed([item])])
  assert.ok((await f.ask()).messages.at(-1).error)
  f.body.live.plans = true
  const initial = f.events.commands.length
  for (const c of [
    call('apply', { token: randomUUID() }),
    call('prepare_ct_resource', { ...ram, confirmed: true }),
    call('prepare_ct_resource', { ...ram, field: 'network' }),
    call('prepare_ct_resource', { ...ram, value: '4096' }),
    call('prepare_ct_power', { target: '121', action: 'stop' }),
    call('prepare_ct_onboot', { target: '121', enabled: 1 }),
  ]) {
    f.mock.config.respond = () => sse([completed([c])])
    assert.ok((await f.ask()).messages.at(-1).error)
  }
  f.mock.config.respond = (body) =>
    body.tools
      ? sse([completed([item, call('prepare_ct_snapshot', { target: '121', name: null })])])
      : finalText('Précise la modification.')
  const multiple = await f.ask()
  assert.ok(multiple.messages.at(-1).done)
  assert.ok(!multiple.events.some((e) => e.type === 'plan'))
  f.mock.config.respond = () => finalText(JSON.stringify({ type: 'plan', plan: { token: 'untrusted' } }))
  assert.ok(!(await f.ask()).events.some((e) => e.type === 'plan'))
  assert.equal(f.events.commands.length, initial)
})

test('Astra · jeton périmé, y compris si l’horloge avance avant le clic', async (t) => {
  const f = await setup(t)
  const { result, reply } = await propose(f, 'resource', ram, async (p) => {
    const now = Date.now
    try {
      Date.now = () => p.expires + 1
      assert.equal((await f.request('apply', { token: p.token })).json.error, 'plan')
    } finally {
      Date.now = now
    }
  })
  assert.equal(result.status, 'expired')
  assert.equal(reply.json.error, 'plan')
  assert.deepEqual(writes(f), [])
})

async function waitingPlan(f, controller) {
  f.mock.config.respond = () => sse([completed([call('prepare_ct_resource', ram)])])
  const response = await f.send(
    'assistant/investigate',
    {
      ...f.body,
      live: { ...f.body.live, plans: true },
    },
    {},
    AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
  )
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    assert.ok(!done)
    const lines = (buffer + value).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const o = JSON.parse(line).observation
      if (o?.type === 'plan') return { token: o.plan.token, reader }
    }
  }
}

test('Astra · fermeture de la conversation invalide le plan en attente', async (t) => {
  const f = await setup(t)
  const controller = new AbortController()
  const { token } = await waitingPlan(f, controller)
  controller.abort()
  // Wait until the server has released the conversation, without assuming
  // a fixed delay for the browser-side disconnect to reach the HTTP server.
  for (let i = 0; i < 30; i++) {
    const res = await f.send('assistant/memory', {
      version: f.body.version,
      scope: f.body.scope,
      action: 'new',
    })
    if (res.ok) break
    assert.equal(res.status, 409)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal((await f.request('apply', { token })).json.error, 'plan')
  assert.deepEqual(writes(f), [])
  assert.equal(f.mock.requests.length, 1)
})

test('Astra · perte du profil avant le clic ou juste avant l’écriture', async (t) => {
  for (const during of [false, true]) {
    const f = await setup(t)
    const controller = new AbortController()
    const { token, reader } = await waitingPlan(f, controller)
    if (!during) await f.request('activate', {})
    else {
      let reads = 0
      f.state.beforeCommand = async (cmd) => {
        if (cmd.includes('/config') && ++reads === 2) await f.request('activate', {})
      }
    }
    const result = await f.request('apply', { token })
    assert.equal(result.json.error, 'changed')
    assert.equal((await f.request('apply', { token })).json.error, 'plan')
    let end = ''
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      end += chunk.value
    }
    assert.match(end, /accès au nœud/)
    assert.equal(f.mock.requests.length, 1)
    assert.deepEqual(writes(f), [])
  }
})

test('Astra · mêmes zones dans la fiche et les outils, consentement isolé et recherches successives', async (t) => {
  const net = mockNetwork()
  const f = await setup(t, net)
  await f.request('create', { password: randomUUID() })
  const { id: router } = await (await f.send('opnsense/save', login)).json()
  assert.ok(router)
  const local = (await f.request('network', { access: f.access, id: 121 })).json
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('/lxc/122/')))
  const [a, b] = local.guest.interfaces
  assert.deepEqual(a.gateways, ['10.1.1.1'])
  assert.deepEqual(a.active, ['10.1.1.2/24', '2001:db8:1::2/64'])
  assert.deepEqual(b.routes, ['10.0.2.1'])
  assert.equal(b.ipv4, 'dhcp')
  assert.equal(b.firewall, true)
  assert.deepEqual(
    local.zones.map((z) => z.interface.label),
    ['Bureau', 'Services'],
  )
  assert.deepEqual(
    local.zones[0].gateways.map((g) => g.ip),
    ['10.1.1.1'],
  )
  assert.ok(local.zones[0].subnets.some((s) => s.cidr === '10.7.7.0/26'))
  assert.ok(local.zones[0].subnets.some((s) => s.cidr === '2001:db8:1::/64'))
  assert.doesNotMatch(JSON.stringify(local), /private-setting|cipassword|fake-|172\.17\.0/)
  f.mock.config.respond = (body) => {
    const outputs = body.input
      .filter((i) => i.type === 'function_call_output')
      .map((i) => JSON.parse(i.output))
    if (!outputs.length) return sse([completed([call('list_networks', {})])])
    const zone = outputs[0].zones.find((z) => z.vlan === 20)
    if (outputs.length === 1)
      return sse([
        completed([
          call('inspect_network', { network: zone.ref }),
          call('list_network_members', { network: zone.ref }),
          call('get_guest_network', { id: 121 }),
          call('inspect_ct', { id: 121 }),
        ]),
      ])
    return finalText('Résultat réseau')
  }
  f.body.live.router = router
  let response = await f.ask()
  assert.equal(response.messages.at(-1).done, true, response.text.slice(-300))
  assert.doesNotMatch(
    JSON.stringify([f.mock.requests, response.events]),
    /192\.0\.2|10\.1\.|10\.0\.|2001:|aa:bb:|vmbr|Bureau|Services"|services-web|private-setting|demo\.invalid|fake-/,
  )
  assert.ok(!JSON.stringify(f.mock.requests).includes(router))
  f.body.live.addresses = true
  f.body.live.names = true
  response = await f.ask()
  const sent = f.mock.requests
    .at(-1)
    .input.filter((i) => i.type === 'function_call_output')
    .map((i) => JSON.parse(i.output))
  assert.deepEqual(
    sent,
    response.events.filter((e) => e.type === 'result').map((e) => e.value),
  )
  const [overview, zone, members, guest, ct] = sent
  assert.deepEqual(overview.multiNicCT, [121])
  assert.deepEqual(overview.vlans, [10, 20, 30, 70])
  assert.deepEqual(overview.trunkVlans, [20, 30])
  const empty = overview.zones.find((z) => z.vlan === 70)
  assert.equal(empty.memberCount, 0)
  assert.equal(empty.subnets[0].cidr, '192.0.2.64/26')
  assert.equal(empty.bridge, 'vmbr0')
  assert.equal(overview.zones.find((z) => z.bridge === 'vmbr9').vlan, 'unknown')
  assert.deepEqual(overview.unusedBridges, ['vmbr9'])
  assert.equal(overview.zones.find((z) => z.vlan === 30).memberCount, 0)
  assert.equal(overview.zones.find((z) => z.interface?.id === 'opt3').issue, 'missing_mac')
  assert.equal(zone.zone.interface.label, 'Services')
  assert.deepEqual(
    members.members.map((m) => m.id),
    [121, 150],
  )
  assert.deepEqual(guest.guest.interfaces, local.guest.interfaces)
  assert.deepEqual(ct.config.network[0].configured, a.configured)
  assert.doesNotMatch(JSON.stringify(sent), /private-key|private-setting|cipassword|fake-|demo\.invalid/)
  assert.equal(net.requests.length, 3)
  assert.ok(
    net.requests.every((r) => r.method === 'GET' && !r.body && r.url.includes('interfaces/overview/')),
  )
  assert.doesNotMatch(
    f.events.commands.join('\n'),
    /exec 122|set |reboot |shutdown |start |qm guest exec/,
  )
  net.partial = true
  net.denied = true
  const partial = (await f.request('network', { access: f.access })).json
  assert.equal(partial.errors.opnsense, 'denied')
  assert.equal(partial.completeMembership, false)
  assert.deepEqual(partial.unusedBridges, [])
  assert.equal(partial.bridges.find((x) => x.bridge === 'vmbr9').used, null)
  assert.equal(partial.guests[0].interfaces[1].ipv4, 'dhcp')
})

test('Astra · le périmètre CT et les paramètres réseau sont contrôlés côté serveur', async (t) => {
  const net = mockNetwork()
  const f = await setup(t, net)
  const before = f.events.commands.length
  f.body.live.only = 121
  for (const item of [
    call('list_networks', {}),
    call('get_guest_network', { id: 122 }),
    call('get_guest_network', { id: 121, addresses: true }),
  ]) {
    f.mock.config.respond = () => sse([completed([item])])
    assert.ok((await f.ask()).messages.at(-1).error)
  }
  assert.equal((await f.ask({ ...f.body, live: { ...f.body.live, addresses: 1 } })).status, 403)
  assert.equal((await f.request('network', { access: f.access, id: 121, action: 'set' })).status, 422)
  assert.equal(
    (await f.request('network', { access: f.access, id: 121 }, { 'x-pivert-tab': randomUUID() })).status,
    422,
  )
  assert.equal(f.events.commands.length, before)
  f.mock.config.respond = (b) =>
    b.input.at(-1).type === 'function_call_output'
      ? finalText('CT 121')
      : sse([completed([call('get_guest_network', { id: 121 })])])
  f.body.live.addresses = true
  const answer = await f.ask()
  assert.match(answer.text, /10\.0\.2\.23/)
  assert.doesNotMatch(answer.text, /10\.7\.7|archive|vm-lab|vmbr0/)
  assert.doesNotMatch(f.events.commands.join('\n'), /122|150|\/network'/)
  assert.deepEqual(net.requests, [])
})

test('Astra · comparer une carte de CT et une zone vide, sans action ni nouvelle collecte globale', async (t) => {
  const net = mockNetwork()
  const f = await setup(t, net)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.body.question = 'Que faudrait-il changer pour déplacer net0 du CT 121 dans la zone Invites ?'
  f.mock.config.respond = (body) => {
    const outputs = body.input
      .filter((i) => i.type === 'function_call_output')
      .map((i) => JSON.parse(i.output))
    if (!outputs.length) return sse([completed([call('get_guest_network', { id: 121 })])])
    if (outputs.length === 1) return sse([completed([call('list_networks', {})])])
    if (outputs.length === 2) {
      const target = outputs[1].zones.find((z) => z.interface?.label === 'Invites')
      return sse([completed([call('inspect_network', { network: target.ref })])])
    }
    const card = outputs[0].guest.interfaces[0],
      zone = outputs[2].zone
    assert.equal(card.ipv4, 'static')
    assert.deepEqual(card.configured, ['10.1.1.2/24'])
    assert.equal(card.bridge, zone.bridge)
    assert.equal(zone.interface.id, 'opt2')
    assert.deepEqual(zone.gateways, [])
    assert.deepEqual(zone.subnets, [{ cidr: '10.0.3.0/24', sources: ['opnsense'] }])
    return finalText('VLAN ' + card.vlan + ' vers ' + zone.vlan + ' · IP et passerelle à confirmer.')
  }
  const answer = await f.ask()
  assert.match(answer.text, /VLAN 10 vers 30/)
  assert.ok(!answer.events.some((event) => event.type === 'plan' || event.type === 'preparing'))
  assert.equal(net.requests.length, 1)
  // Before and after the targeted read, then one validation when widening.
  // Inspecting a zone reuses the inventory without repeating the route reads.
  assert.equal(f.events.commands.filter((cmd) => cmd.includes('/lxc/121/config')).length, 3)
  assert.equal(f.events.commands.filter((cmd) => cmd.includes('/lxc/121/interfaces')).length, 1)
  assert.equal(f.events.commands.filter((cmd) => cmd.includes('route show default')).length, 2)
  assert.equal(f.events.commands.filter((cmd) => cmd.includes("/network'")).length, 1)
  assert.ok(
    f.events.commands.every(
      (cmd) =>
        cmd.startsWith('/usr/bin/pvesh get ') ||
        cmd.startsWith('/usr/sbin/pct exec 121 -- ip -j ') ||
        cmd === '/usr/bin/python3 -I -B - --live',
    ),
  )
})

// Independent 2.5.8 review, now asserting safe results through the real tool boundary.
async function networkReview(t) {
  const net = mockNetwork()
  const f = await setup(t, net)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  Object.assign(f.body.live, { names: true, addresses: true })
  const run = async (...steps) => {
    let capture
    f.mock.config.respond = (body) => {
      const out = body.input
        .filter((i) => i.type === 'function_call_output')
        .map((i) => JSON.parse(i.output))
      if (out.length === steps.length) {
        capture = out
        return finalText('Terminé.')
      }
      const step = steps[out.length]
      const [name, args] = typeof step === 'function' ? step(out) : step
      return sse([completed([call(name, args)])])
    }
    const result = await f.ask()
    assert.ok(capture, result.text.slice(-300))
    return capture
  }
  return { f, run }
}
const list = ['list_networks', {}],
  get = ['get_guest_network', { id: 121 }]
const zone = (result, name) => result.zones.find((z) => z.interface?.label === name)
const inspect =
  (name) =>
  ([result]) => ['inspect_network', { network: zone(result, name).ref }]
const json = (v) => [JSON.stringify(v)]

test('État du VLAN entre inventaire et détail du CT', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  const moved = () => {
    f.state.cfg.net0 = f.state.cfg.net0.replace('tag=10', 'tag=30').replaceAll('10.1.1.', '10.0.3.')
    f.state.cfg.digest = 'f'.repeat(40)
    f.state.service = (cmd, input) => {
      if (cmd.endsWith('ip -j addr show'))
        return json([
          {
            ifname: 'eth0',
            address: 'aa:bb:cc:dd:ee:ff',
            addr_info: [{ local: '10.0.3.2', prefixlen: 24 }],
          },
          { ifname: 'eth1', addr_info: [{ local: '10.0.2.23', prefixlen: 24 }] },
        ])
      if (cmd.endsWith('ip -j -4 route show default'))
        return json([{ dst: 'default', dev: 'eth0', gateway: '10.0.3.1' }])
      if (cmd.includes('/lxc/121/interfaces'))
        return json([
          { name: 'eth0', inet: '10.0.3.2/24' },
          { name: 'eth1', inet: '10.0.2.23/24' },
        ])
      return service(cmd, input)
    }
    return get
  }
  const [inventory, detail, old] = await run(list, moved, inspect('Bureau'))
  const card = detail.guest.interfaces.find((c) => c.nic === 'net0')
  const configReads = f.events.commands.filter((cmd) => cmd.includes('/lxc/121/config')).length
  assert.equal(zone(inventory, 'Bureau').vlan, 10)
  assert.ok(configReads >= 2)
  assert.equal(card.vlan, 30)
  assert.equal(detail.zones.find((z) => card.zones.includes(z.ref)).interface.label, 'Invites')
  assert.deepEqual(card.routes, ['10.0.3.1'])
  assert.deepEqual(detail.changedGuests, [121])
  assert.deepEqual(card.active, ['10.0.3.2/24'])
  assert.ok(!old.zone.members.some((m) => m.id === 121))
  assert.doesNotMatch(JSON.stringify(old.zone), /10\.0\.3\.|10\.1\.1\.1"/)
  assert.deepEqual(detail.guest.errors, {})
  const [fresh] = await run(get)
  assert.equal(String(fresh.guest.interfaces.find((c) => c.nic === 'net0').vlan), '30')
})

test('Couverture des routes lors de deux inspections de la même zone', async (t) => {
  const { run } = await networkReview(t)
  const inspectServices = inspect('Services')
  const [, before, , after] = await run(list, inspectServices, get, inspectServices)
  assert.equal(before.zone.routeCoverage.ipv4, 'not_read')
  assert.equal(before.zone.routeCoverage.complete, false)
  assert.equal(before.zone.gateways, null)
  assert.ok(after.zone.gateways.some((g) => g.ip === '10.0.2.1'))
  assert.equal(after.zone.routeCoverage.ipv4, 'observed')
  assert.equal(after.zone.routeCoverage.ipv6, 'absent')
  assert.equal(after.zone.routeCoverage.complete, true)
  assert.ok(after.at > before.at)
})

test('Deux adresses IPv4 renvoyées par /lxc/121/interfaces', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  f.state.service = (cmd, input) => {
    if (cmd.includes('/lxc/121/interfaces'))
      return json([
        {
          name: 'eth0',
          inet: '10.1.1.2/24',
          hwaddr: 'aa:bb:cc:dd:ee:ff',
          'hardware-address': 'aa:bb:cc:dd:ee:ff',
          'ip-addresses': [
            { 'ip-address': '192.0.2.12', prefix: 24, 'ip-address-type': 'inet' },
            { 'ip-address': '10.1.1.2', prefix: 24, 'ip-address-type': 'inet' },
          ],
        },
        { name: 'eth1', inet: '10.0.2.23/24' },
      ])
    if (cmd.endsWith('ip -j addr show'))
      return json([
        {
          ifname: 'eth0',
          address: 'aa:bb:cc:dd:ee:ff',
          addr_info: [
            { local: '192.0.2.12', prefixlen: 24 },
            { local: '10.1.1.2', prefixlen: 24 },
          ],
        },
        { ifname: 'eth1', addr_info: [{ local: '10.0.2.23', prefixlen: 24 }] },
      ])
    return service(cmd, input)
  }
  const [overview, detail, after] = await run(list, get, inspect('Bureau'))
  const before = zone(overview, 'Bureau')
  assert.deepEqual(detail.guest.interfaces[0].active, ['192.0.2.12/24', '10.1.1.2/24'])
  assert.ok(before.subnets.find((s) => s.cidr === '192.0.2.0/24'))
  assert.ok(!overview.gaps.find((g) => g.id === 121))
  assert.ok(after.zone.subnets.find((s) => s.cidr === '192.0.2.0/24'))
})

test('Double tag sur le routeur et avertissement visible depuis le CT', async (t) => {
  const net = mockNetwork()
  net.rows[0].vlan_tag = 10
  const f = await setup(t, net)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  Object.assign(f.body.live, { names: true, addresses: true })
  const local = (await f.request('network', { access: f.access, id: 121 })).json
  const global = (await f.request('network', { access: f.access })).json
  const direct = local.zones.find((z) => z.vlan === 10)
  const problem = global.zones.find((z) => z.interface?.id === 'lan')
  assert.equal(problem.issue, 'double_tag')
  assert.equal(direct.issue, 'double_tag')
  assert.ok(local.guest.interfaces[0].issues.includes('double_tag'))
  assert.ok(!local.zones.some((z) => z.interface?.id === 'lan'))
  assert.equal(direct.interface, null)
  assert.deepEqual(local.errors, {})
})

test('Réseaux · un changement pendant les routes écarte le relevé entier même à digest constant', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  f.state.service = (cmd, input) => {
    if (cmd.endsWith('ip -j -4 route show default')) {
      f.state.cfg.net1 = f.state.cfg.net1.replace('tag=20', 'tag=30')
    }
    return service(cmd, input)
  }
  const [, detail, old] = await run(list, get, inspect('Services'))
  assert.equal(detail.guest.interfaces, null)
  assert.equal(detail.guest.errors.config, 'changed')
  assert.deepEqual(detail.zones, [])
  assert.deepEqual(detail.changedGuests, [121])
  assert.equal(old.completeMembership, false)
  assert.equal(old.zone.gateways, null)
  assert.ok(!old.zone.members.some((m) => m.id === 121))
  assert.doesNotMatch(JSON.stringify(detail), /10\.0\.2\.|private-setting|cipassword|digest/)
})

test('Réseaux · refus du contrôle après /interfaces, aucune observation non vérifiée dans la liste', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  let configs = 0
  f.state.service = (cmd, input) => {
    if (cmd.includes('/lxc/121/config') && ++configs === 2) return ['', 1]
    return service(cmd, input)
  }
  const [inventory, detail] = await run(list, inspect('Services'))
  assert.equal(inventory.gaps.find((g) => g.id === 121).errors.consistency, 'unverified')
  assert.equal(detail.completeMembership, false)
  assert.ok(!detail.zone.members.some((m) => m.id === 121))
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('pct exec')))
})

test('Réseaux · contrôle des cartes déjà approfondies puis élargissement sans recycler les routes', async (t) => {
  const { f, run } = await networkReview(t)
  const change = () => {
    f.state.cfg.net1 = f.state.cfg.net1.replace('tag=20', 'tag=30')
    return get
  }
  const widen = () => {
    f.state.cfg.net1 = f.state.cfg.net1.replace('tag=30', 'tag=40')
    return list
  }
  const [first, again, last] = await run(get, change, widen)
  assert.equal(first.guest.interfaces[1].vlan, 20)
  assert.equal(again.guest.interfaces[1].vlan, 30)
  assert.deepEqual(again.changedGuests, [121])
  assert.equal(last.zones.find((z) => z.vlan === 40).routeCoverage.ipv4, 'not_read')
  assert.equal(last.zones.find((z) => z.vlan === 40).gateways, null)
  assert.ok(!last.zones.some((z) => z.gateways?.some((g) => g.source === 'active')))
  assert.equal(f.events.commands.filter((cmd) => cmd.includes('route show default')).length, 4)
})

test('Réseaux · accès partiel, route directe, données invalides et passerelles contradictoires', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  let v4 = [{ dst: 'default', dev: 'eth1' }],
    v6 = null
  f.state.service = (cmd, input) => {
    if (cmd.endsWith('ip -j -4 route show default')) return json(v4)
    if (cmd.endsWith('ip -j -6 route show default')) return v6 ? json(v6) : ['', 1]
    return service(cmd, input)
  }
  const [partial] = await run(get)
  assert.deepEqual(partial.guest.interfaces[1].routeStatus, { ipv4: 'on_link', ipv6: 'unavailable' })
  assert.equal(partial.guest.interfaces[1].routes, null)
  assert.equal(zone(partial, 'Services').gateways, null)
  assert.equal(zone(partial, 'Services').routeCoverage.complete, false)
  v4 = [
    { dst: 'default', dev: 'eth0', gateway: '10.1.1.200' },
    { dst: 'default', dev: 'eth1', gateway: 'invalid-private' },
  ]
  v6 = []
  const [uncertain] = await run(get)
  assert.equal(uncertain.guest.interfaces[0].gatewayStatus, 'configured')
  assert.equal(uncertain.guest.interfaces[0].routeStatus.ipv4, 'uncertain')
  assert.ok(zone(uncertain, 'Bureau').gateways.some((g) => g.source === 'active' && g.uncertain))
  assert.equal(zone(uncertain, 'Services').routeCoverage.ipv4, 'uncertain')
  assert.equal(zone(uncertain, 'Services').gateways, null)
  assert.doesNotMatch(JSON.stringify(uncertain), /invalid-private/)
  v4 = []
  const [absent, full] = await run(get, list)
  assert.deepEqual(absent.guest.interfaces[1].routes, [])
  assert.equal(absent.completeMembership, false)
  assert.equal(zone(absent, 'Services').gateways, null)
  assert.deepEqual(zone(full, 'Services').gateways, [])
  assert.equal(zone(absent, 'Services').routeCoverage.complete, true)
})

test('Réseaux · une MAC contradictoire empêche aussi l’attribution de la route', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  f.state.service = (cmd, input) => {
    if (cmd.endsWith('ip -j addr show'))
      return json([
        { ifname: 'eth0', addr_info: [] },
        {
          ifname: 'eth1',
          address: 'aa:bb:cc:dd:ee:09',
          addr_info: [{ local: '10.0.2.22', prefixlen: 24 }],
        },
      ])
    return service(cmd, input)
  }
  const [detail] = await run(get)
  const card = detail.guest.interfaces[1]
  assert.equal(card.active, null)
  assert.equal(card.routes, null)
  assert.equal(card.routeStatus.ipv4, 'uncertain')
  assert.doesNotMatch(JSON.stringify(detail), /10\.0\.2\.(?:1|22)\b/)
})

test('Réseaux · les motifs OPNsense restent dans les outils filtrés sans identifier l’interface', async (t) => {
  const net = mockNetwork()
  net.rows[0].enabled = false
  const f = await setup(t, net)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  f.mock.config.respond = (body) =>
    body.input.at(-1).type === 'function_call_output'
      ? finalText('À vérifier')
      : sse([completed([call(...get)])])
  const result = await f.ask()
  const data = result.events.find((e) => e.type === 'result').value
  assert.ok(data.unresolved.includes('missing_mac'))
  assert.deepEqual(data.guest.interfaces[0].issues, ['disabled'])
  assert.equal(data.zones.find((z) => z.vlan === 10).interface, null)
  assert.ok(!data.guest.interfaces[1].issues)
  assert.doesNotMatch(
    JSON.stringify(data),
    /10\.0\.|10\.1\.|aa:bb|vmbr|Bureau|private|digest|cipassword/,
  )
})

test('Réseaux · une carte modifiée relue avec le pare-feu invalide les anciennes zones', async (t) => {
  const { f, run } = await networkReview(t)
  const firewallRead = () => {
    f.state.cfg.net0 = f.state.cfg.net0.replace('tag=10', 'tag=30')
    return ['inspect_firewall', { id: 121, page: 1 }]
  }
  const [, view, old] = await run(list, firewallRead, inspect('Bureau'))
  assert.deepEqual(view.changedGuests, [121])
  assert.ok(!old.zone.members.some((m) => m.id === 121))
})

test('Réseaux · une configuration différente vue par inspect_ct invalide les zones en cache', async (t) => {
  const { f, run } = await networkReview(t)
  const serviceRead = () => {
    f.state.cfg.net0 = f.state.cfg.net0.replace('tag=10', 'tag=30')
    return ['inspect_ct', { id: 121 }]
  }
  const [, ct, old] = await run(list, serviceRead, inspect('Bureau'))
  assert.equal(ct.config.network[0].vlan, 30)
  assert.deepEqual(ct.changedGuests, [121])
  assert.ok(!old.zone.members.some((m) => m.id === 121))
})

test('Réseaux · adresses divergentes exposées par source uniquement avec partage', async (t) => {
  const { f, run } = await networkReview(t)
  const service = f.state.service
  f.state.service = (cmd, input) => {
    if (cmd.includes('/lxc/121/interfaces'))
      return json([
        { name: 'eth0', inet: '192.0.2.9/24' },
        { name: 'eth1', inet: '10.0.2.23/24' },
      ])
    return service(cmd, input)
  }
  const [detail] = await run(get)
  assert.equal(detail.guest.errors.addresses, 'disagreement')
  const card = detail.guest.interfaces[0]
  assert.deepEqual(card.proxmoxActive, ['192.0.2.9/24'])
  assert.deepEqual(card.active, ['10.1.1.2/24', '2001:db8:1::2/64'])
  assert.equal(card.activeStatus, 'uncertain')
  assert.equal(card.routeStatus.ipv4, 'uncertain')
  assert.doesNotMatch(JSON.stringify(detail.zones), /192\.0\.2\./)
  f.body.live.addresses = false
  const [hidden] = await run(get)
  assert.doesNotMatch(JSON.stringify(hidden), /proxmoxActive|192\.0\.2\.|10\.1\.1\.|aa:bb/)
})
