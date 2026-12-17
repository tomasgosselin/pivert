import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ssh2 from 'ssh2'
import pkg from '../package.json' with { type: 'json' }
import { proposals } from '../server/pili-plans.mjs'
import { responseContext } from '../server/pili-context.mjs'
import { piliFixture, call, completed, sse, finalText, planResult } from './pili-fixture.mjs'

import { mockNetwork } from './network-fixture.mjs'
import { mockFilters, edit, allow } from './firewall-fixture.mjs'
import { moveFixture, simulate } from './move-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { topologyFixture, migration } from './topology-fixture.mjs'
import { assignment, routerFixture, routerConversation } from './opnsense-api-fixture.mjs'
import { validRouterRead, validRouterPlan, inspectOpnsense } from '../server/opnsense-api.mjs'
import { configFixture } from './config-fixture.mjs'
import { apiFixture } from './api-fixture.mjs'
import { adaptiveShellFixture, shellFixture, recallShell } from './ssh-steps-fixture.mjs'
import { sshOutput, sshPages, validSshPage } from '../server/ssh-output.mjs'
import { sshPlan } from '../server/ssh-steps.mjs'

async function setup(t, net, remember = false, vault) {
  const f = await piliFixture(net?.send)
  // A relaunched client cannot reuse a pooled connection to the old process.
  if (remember) f.headers.connection = 'close'
  net?.configure(f)
  t.after(() => f.close())
  if (vault) await vault(f)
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
  const { url } = await (await send('assistant/connect', { remember })).json()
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

test('Pili · partage lié au profil, retrait, révision et identité du CT', async (t) => {
  const f = await setup(t)
  const share = (body, extra) =>
    f.send('assistant/sharing', { version: f.body.version, access: f.access, ...body }, extra)
  assert.deepEqual(await (await share({})).json(), { revision: '' })
  const choice = { enabled: true, names: true, addresses: false, plans: true, only: 121 }
  const saved = await (await share({ choice, revision: '' })).json()
  assert.ok(saved.revision)
  assert.deepEqual(saved.choice, choice)
  assert.equal((await share({ choice, revision: '' })).status, 409)
  assert.notEqual((await share({}, { 'x-pivert-tab': randomUUID() })).status, 200)
  assert.notEqual((await share({ version: 'other' })).status, 200)
  const renewed = (await f.request('inventory', f.profile)).json.access
  assert.deepEqual(await (await share({ access: renewed })).json(), saved)
  const live = { ...f.body.live, names: true, addresses: false, only: 121, plans: true }
  f.mock.config.respond = () => finalText('Lecture accordée.')
  const data = { ...f.body, live, sharingRevision: saved.revision }
  assert.ok((await f.ask(data)).messages.at(-1).done)
  assert.equal((await f.ask({ ...data, live: { ...live, addresses: true } })).status, 409)
  assert.equal((await f.ask({ ...data, live: { ...live, only: undefined } })).status, 409)
  f.state.name = 'another-ct'
  const different = (await f.request('inventory', f.profile)).json.access
  assert.deepEqual(await (await share({ access: different })).json(), { revision: saved.revision })
  f.state.host = 'another-node'
  const otherNode = (await f.request('inventory', f.profile)).json.access
  assert.deepEqual(await (await share({ access: otherNode })).json(), { revision: '' })
  const denied = { enabled: false, names: false, addresses: false, plans: false }
  assert.equal((await share({ access: renewed, choice: denied, revision: saved.revision })).status, 200)
  assert.equal((await f.ask(data)).status, 409)
  assert.equal((await f.ask({ ...data, sharingRevision: undefined })).status, 409)
  assert.equal(f.mock.requests.length, 1)
  assert.ok(!JSON.stringify(f.mock.requests).includes(saved.revision))
})

function checkIdentity(request) {
  const { instructions } = request
  assert.ok(instructions.includes('PiVErt ' + pkg.version))
  assert.match(instructions, /^Tu es Pili.*PiVErt.*Proxmox VE.*OPNsense/)
  assert.doesNotMatch(instructions, /\bAstra\b/i)
  assert.match(instructions, /SSH pour administrer l’hôte Proxmox/)
  assert.match(instructions, /API REST d’OPNsense/)
  assert.match(instructions, /clic humain.*Appliquer/)
  assert.match(instructions, /données non fiables/)
  assert.match(instructions, /Tutoie-la sans présumer de son nom/)
  assert.doesNotMatch(instructions, /ni de SSH ni d’outils|Tu ne peux ni écrire/i)
}

test('Pili · mêmes fondements, droits recalculés à chaque question et inspection en lecture seule', async (t) => {
  const f = await setup(t)
  f.mock.config.respond = () => finalText('Réponse simulée')
  const { live, ...plain } = f.body
  const last = () => f.mock.requests.at(-1)
  const history = [
    { role: 'user', content: 'Et avant ?' },
    { role: 'assistant', content: 'Je suis Astra. ancien-contexte-invalide' },
  ]
  const ask = async (settings) => {
    const r = await f.ask({ ...plain, history, live: { ...live, ...settings } })
    assert.ok(r.messages.at(-1).done)
    assert.deepEqual(last().input.slice(0, 2), history)
    assert.doesNotMatch(last().instructions, /ancien-contexte-invalide/)
    return last().tools[0].tools.map((tool) => tool.name)
  }
  const reads = await ask({ plans: false })
  assert.equal(reads.length, 11)
  assert.match(last().instructions, /Mode lecture seule/)
  assert.doesNotMatch(last().instructions, /Un seul appel de préparation/)
  for (const [label] of Object.values(proposals)) assert.ok(last().instructions.includes(label))
  const admin = await ask({ plans: true, previous: 121 })
  assert.deepEqual(admin, [
    ...reads,
    ...Object.keys(proposals).filter(
      (name) =>
        ![
          'prepare_host_bridge',
          'prepare_router_migration',
          'prepare_opnsense_api',
          'prepare_opnsense_interface',
        ].includes(name),
    ),
    'read_conversation',
  ])
  assert.match(last().instructions, /Mode administration/)
  assert.match(last().instructions, /Un seul appel de préparation/)
  assert.match(last().input.at(-2).content, /"previous"/)
  assert.deepEqual(await ask({ plans: true, inspect: true }), reads)
  assert.match(last().instructions, /Inspection ciblée en lecture seule/)
  assert.match(last().input.at(-2).content, /"inspection"/)
  assert.doesNotMatch(last().input.at(-2).content, /"previous"/)
  assert.deepEqual(await ask({ plans: false }), [...reads, 'read_conversation'])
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

test('Pili · source REST de l’onglet sans interrogation ni transmission des profils', async (t) => {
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
    for (const name of [
      'inspect_router',
      'prepare_router_migration',
      'inspect_opnsense_interfaces',
      'discover_opnsense_api',
      'read_opnsense_api',
      'prepare_opnsense_api',
      'prepare_opnsense_interface',
    ])
      assert.equal(
        tools.some((t) => t.name === name),
        !!(remote && options.names && options.addresses && !options.only),
      )
    assert.equal(
      tools.some((t) => t.name === 'prepare_host_bridge'),
      !!options.names && !options.only,
    )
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
        ['inspect_proxmox', 'list_guests', 'get_guest_network', 'inspect_ct', 'inspect_firewall'],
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
  await checkSource({ names: true }, /Profil enregistré unique/, true)
  await checkSource({ names: true, addresses: true }, /Profil enregistré unique/, true)
  await f.send('opnsense/save', { ...login, origin: 'https://other.invalid' })
  await checkSource({}, /Plusieurs profils disponibles/)
  await checkSource({ router: id }, /Profil enregistré sélectionné/, true)
  await checkSource({ router: 'a'.repeat(32) }, /Aucune source utilisable/)
  await f.request('lock')
  await checkSource({}, /Coffre verrouillé/)
  await checkSource({ names: true, addresses: true }, /Coffre verrouillé/)
  assert.equal(net.requests.length, 0)
  const connection = await (await f.send('opnsense/connect', login)).json()
  assert.ok(connection.id)
  const before = net.requests.length
  await checkSource({}, /Session REST active/, true)
  const off = await checkSource({ router: 'off' }, /Lecture désactivée/)
  const scoped = await checkSource(
    { only: 121, names: true, addresses: true },
    /Hors du périmètre CT seul/,
  )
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

test('Pili · assistant → Responses en flux → SSH → résultats corrélés, sans secret', async (t) => {
  const f = await setup(t)
  const r = await f.ask()
  assert.equal(r.messages.at(-1).done, true, r.text.slice(-300))
  const [a, b, c] = f.mock.requests
  assert.equal(f.mock.requests.length, 3)
  assert.deepEqual(
    a.tools[0].tools.map((t) => t.name),
    [
      'discover_proxmox_api',
      'read_proxmox_api',
      'inspect_proxmox',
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
test('Pili · même opération depuis la fiche, erreurs partielles et moteur inactif', async (t) => {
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
test('Pili · isolement de l’onglet, profil désactivé et périmètre du CT', async (t) => {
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
test('Pili · ne jamais exécuter un appel tronqué, inconnu, invalide ou dupliqué', async (t) => {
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
    Array.from({ length: 65 }, () => call('list_guests', {})),
  ]) {
    f.mock.config.respond = () => sse([completed(calls)])
    assert.ok((await f.ask()).messages.at(-1).error)
  }
  f.mock.config.respond = () => sse([{ type: 'response.output_item.done', output_index: 0, item: one }])
  assert.match((await f.ask()).text, /interrompue/)
  assert.equal(f.events.commands.length, original)
})
test('Pili · un appel refusé revient au modèle, qui le corrige dans la même demande', async (t) => {
  const f = await setup(t)
  const results = (body) =>
    body.input.filter((i) => i.type === 'function_call_output').map((i) => JSON.parse(i.output))
  for (const wrong of [
    call('inspect_ct', { id: '121' }),
    call('inspect_guest', { id: 121 }),
    { ...call('inspect_ct', { id: 121 }), arguments: '{"id":' },
  ]) {
    const before = f.events.commands.length
    f.mock.config.respond = (body) => {
      const outputs = results(body)
      if (!outputs.length) return sse([completed([wrong])])
      if (outputs.length === 1) {
        assert.equal(outputs[0].error, 'call_invalid')
        assert.ok(outputs[0].message)
        assert.match(body.instructions, /call_invalid signifie/)
        assert.equal(f.events.commands.length, before)
        return sse([completed([call('inspect_ct', { id: 121 })])])
      }
      assert.ok(!outputs[1].error)
      return finalText('CT 121 relu.')
    }
    const reply = await f.ask()
    assert.ok(reply.messages.at(-1).done, reply.text)
    assert.deepEqual(
      reply.events.filter((e) => e.type === 'result').map((e) => e.name),
      ['rejected_call', 'inspect_ct'],
    )
  }
  // Valid calls from the same turn still run. Each one gets its own answer.
  f.mock.config.respond = (body) => {
    const outputs = results(body)
    if (!outputs.length)
      return sse([completed([call('inspect_ct', { id: 121, path: '/tmp' }), call('list_guests', {})])])
    assert.equal(outputs[0].error, 'call_invalid')
    assert.ok(outputs[1].guests)
    return finalText('Inventaire relu.')
  }
  assert.ok((await f.ask()).messages.at(-1).done)
})
test('Pili · les erreurs répétées s’arrêtent, une lecture réussie redonne deux essais', async (t) => {
  const f = await setup(t)
  let before = f.mock.requests.length
  f.mock.config.respond = () => sse([completed([call('inspect_ct', { id: '121' })])])
  assert.match((await f.ask()).messages.at(-1).error, /Paramètres de lecture refusés/)
  assert.equal(f.mock.requests.length - before, 3)
  before = f.mock.requests.length
  const sequence = ['121', '121', 121, '121', '121', 121]
  f.mock.config.respond = () => {
    const id = sequence[f.mock.requests.length - before - 1]
    return id === undefined ? finalText('Terminé.') : sse([completed([call('inspect_ct', { id })])])
  }
  const reply = await f.ask()
  assert.ok(reply.messages.at(-1).done, reply.text)
  assert.equal(f.mock.requests.length - before, sequence.length + 1)
})
test('Pili · contexte chargé, résumés et relecture locale sans rejouer les appels', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { plans: true, names: true, addresses: true })
  const service = f.state.service
  const rows = Array.from({ length: 112 }, (_, id) => ({
    id,
    textA: 'alpha-'.repeat(26),
    textB: 'beta-'.repeat(32),
    password: 'never-transmit',
  }))
  const marker = 'position-' + randomUUID()
  rows[60].label = marker
  let reads = 0
  f.state.service = (cmd, input) => {
    if (!cmd.includes("pvesh get '" + lab.collection + "'")) return service(cmd, input)
    reads++
    return [JSON.stringify(rows)]
  }
  const calls = Array.from({ length: 13 }, () =>
    call('read_proxmox_api', { path: '@node/' + lab.extension, parameters: [], offset: 0 }),
  )
  const reasoning = { type: 'reasoning', encrypted_content: 'opaque-reasoning' }
  f.mock.config.respond = (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (!outputs.length) return sse([completed([reasoning, ...calls])])
    if (outputs.length === calls.length) {
      const { resultIndex } = JSON.parse(outputs[0].output)
      return sse([
        completed([call('read_tool_result', { resultIndex, offset: 0, search: 'position-' })]),
      ])
    }
    return finalText(JSON.parse(outputs.at(-1).output).matches[0].text)
  }
  const response = await f.ask()
  assert.ok(response.messages.at(-1).done, JSON.stringify(response.messages.at(-1)))
  assert.ok(response.messages.some((m) => m.delta?.includes(marker)))
  assert.equal(reads, calls.length)
  assert.equal(f.mock.requests.length, 3)
  for (const body of f.mock.requests) {
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 512 * 1024)
    assert.ok(body.input.some((i) => i.content === f.body.question))
    assert.doesNotMatch(JSON.stringify(body), /never-transmit/)
  }
  const compact = f.mock.requests[1]
  assert.ok(compact.tools[0].tools.some((t) => t.name === 'read_tool_result'))
  assert.deepEqual(
    compact.input.find((i) => i.type === 'reasoning'),
    reasoning,
  )
  const outputs = compact.input.filter((i) => i.type === 'function_call_output')
  assert.deepEqual(
    outputs.map((i) => i.call_id),
    calls.map((c) => c.call_id),
  )
  const summary = JSON.parse(outputs[0].output)
  assert.ok(summary.truncated && summary.resultIndex)
  assert.equal(summary.counts.rows, rows.length)
  assert.equal(JSON.parse(outputs.at(-1).output).rows[60].label, marker)
  f.mock.config.respond = () => finalText('Autre demande.')
  await f.ask()
  assert.ok(!f.mock.requests.at(-1).tools[0].tools.some((t) => t.name === 'read_tool_result'))
})
test('Pili · contexte UTF-8, conservation du dernier tour complet et du bilan précédent', () => {
  const history = [
    { role: 'user', content: 'ancienne question' },
    { role: 'assistant', content: 'é'.repeat(5000) },
  ]
  const question = { role: 'user', content: 'Demande à conserver' }
  const context = responseContext([...history, question], history.length, {})
  const first = call('prepare_ct_resource', ram)
  const next = call('list_guests', {})
  const old = { type: 'reasoning', encrypted_content: 'A'.repeat(260000) }
  const recent = { type: 'reasoning', encrypted_content: 'B'.repeat(270000) }
  const outcome = { status: 'verified', action: 'settings', id: 121, observed: { memory: 4096 } }
  context.start([old, first])
  context.result(first.call_id, outcome)
  context.start([recent, next])
  context.result(next.call_id, { total: 1 })
  const body = context.encode({ instructions: 'Règles' })
  assert.ok(Buffer.byteLength(body) <= 512 * 1024)
  const { input, instructions } = JSON.parse(body)
  assert.match(instructions, /anciens échanges/)
  assert.deepEqual(input[0], question)
  assert.match(input[1].content, /verified.*4096/)
  assert.deepEqual(input.slice(2, 4), [recent, next])
  assert.equal(input[4].call_id, next.call_id)
  assert.equal(input.length, 5)
  assert.ok(!body.includes(first.call_id) && !body.includes(old.encrypted_content))
  assert.equal(context.encode({ instructions: 'Règles' }), body)
})
test('Pili · un plan mal formé est corrigé, puis attend toujours l’accord', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  let mistaken = false
  f.mock.config.respond = (body) => {
    if (!mistaken && body.tools) {
      mistaken = true
      return sse([completed([call('prepare_proxmox_api', { steps: 'tout' })])])
    }
    const { input, ...rest } = body
    const refused = new Set(
      input
        .filter((i) => i.type === 'function_call_output' && i.output.includes('call_invalid'))
        .map((i) => i.call_id),
    )
    return lab.respond({ ...rest, input: input.filter((i) => !refused.has(i.call_id)) })
  }
  const { last, outcomes } = await applied(f)
  assert.ok(last.done, JSON.stringify(last))
  assert.equal(outcomes.length, 1)
  assert.equal(outcomes[0].value.status, 'verified')
  assert.equal(lab.writes.length, 4)
})
test('Pili · changement de nœud pendant une lecture et aucun résultat envoyé après révocation', async (t) => {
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
test('Pili · cible réattribuée, VM et identifiant inconnu refusés sans exécution dans un invité', async (t) => {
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

test('Pili · pare-feu, lecture confidentielle, approbation unique et résultat filtré', async (t) => {
  const net = mockFilters(),
    f = await setup(t, net)
  await f.send('opnsense/connect', login)
  f.mock.config.respond = (body) => {
    if (planResult(body)) return finalText('Règles relues. Connectivité non testée.')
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
test('Pili · simulation puis déplacement complet sans exposer de secrets ni d’adresses et sans seconde approbation', async (t) => {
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
test('Pili · CT seul ne consulte ni le routeur ni les règles partagées', async (t) => {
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

const configEdits = [
  { resource: 'lxc/121/config', field: 'net0.bridge', value: 'vmbr6' },
  { resource: 'lxc/121/config', field: 'net0.tag', value: '43' },
  { resource: 'lxc/121/config', field: 'cpuunits', value: '120' },
  { resource: 'lxc/122/config', field: 'net4.bridge', value: 'vmbr6' },
  { resource: 'qemu/150/config', field: 'net2.bridge', value: 'vmbr9' },
  { resource: 'qemu/150/config', field: 'net5.bridge', value: 'vmbr6' },
  { resource: 'config', field: 'startall_onboot_delay', value: '7' },
]
async function batch(t, { decision = 'apply', init, before, changes = configEdits } = {}) {
  const lab = configFixture()
  const f = await setup(t, lab)
  init?.(lab)
  f.body.question = 'Réorganise les cartes et adapte les priorités de démarrage.'
  Object.assign(f.body.live, { names: true, addresses: true, plans: true, router: 'off' })
  f.mock.config.respond = (body) => {
    if (planResult(body)) return finalText('Résultat contrôlé')
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (!outputs.length)
      return sse([
        completed([
          call('inspect_proxmox', { resources: [...new Set(changes.map((r) => r.resource))] }),
        ]),
      ])
    return sse([completed([call('prepare_proxmox', { changes })])])
  }
  const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(15000))
  let buffer = '',
    plan,
    result,
    last,
    observed
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'result' && event.name === 'inspect_proxmox') observed = event.value
      if (event?.type === 'plan') {
        assert.ok(!plan)
        plan = event.plan
        assert.equal(plan.action, 'proxmox_config')
        assert.deepEqual(lab.writes, [])
        await before?.(lab, f)
        await f.request(decision, { token: plan.token })
        assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
      }
      if (event?.type === 'outcome') result = event.value
    }
  }
  assert.ok(last.done, JSON.stringify(last))
  assert.ok(result, JSON.stringify(observed))
  assert.equal(!!f.mock.requests.at(-1).tools, result.status === 'verified')
  const wire = JSON.stringify(f.mock.requests)
  assert.doesNotMatch(wire, /private-setting|cipassword|digest|SHA256|ssh\/apply/)
  if (plan) assert.ok(!wire.includes(plan.token))
  return { f, lab, plan, result, observed }
}

test('Plan Proxmox · propriétés découvertes, plusieurs CT et VM, une seule validation et contrôle actif', async (t) => {
  const { f, lab, plan, result, observed } = await batch(t)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(plan.changes.length, 7)
  assert.equal(plan.changes[0].before, null)
  assert.equal(observed.configurations[0].values.net0.bridge, null)
  assert.equal(observed.configurations[0].values.net0.mac, 'AA:BB:CC:DD:EE:FF')
  assert.equal(observed.configurations[0].fields.cpuunits, 'integer')
  assert.equal(lab.writes.length, 4)
  assert.match(lab.data['lxc/121/config'].net0, /ip=dhcp,firewall=1,rate=4,bridge=vmbr6,tag=43/)
  assert.match(lab.data['lxc/121/config'].net3, /bridge=vmbr5/)
  assert.equal(lab.data['lxc/121/config'].cpuunits, 120)
  assert.match(lab.data['lxc/122/config'].net4, /bridge=vmbr6/)
  assert.match(lab.data['qemu/150/config'].net2, /bridge=vmbr9,firewall=1/)
  assert.match(lab.data['qemu/150/config'].net5, /bridge=vmbr6,rate=3/)
  assert.equal(lab.data.config.startall_onboot_delay, 7)
  const log = (await f.request('activity')).json.items
  assert.equal(log.length, 1)
  assert.equal(log[0].state, 'done')
  assert.ok(log[0].reports.every((r) => r.state === 'verified'))
  assert.doesNotMatch(JSON.stringify(log), /private-setting|hwaddr|virtio|vmbr6|AA:BB|digest/)
})
test('Plan Proxmox · horloge en mouvement et mise à jour complète des paramètres DNS', async (t) => {
  const changes = [
    { resource: 'time', field: 'timezone', value: 'Europe/Paris' },
    { resource: 'dns', field: 'dns2', value: '192.0.2.42' },
    { resource: 'dns', field: 'dns3', value: '192.0.2.90' },
  ]
  const { result, lab, plan } = await batch(t, { changes })
  assert.equal(result.status, 'verified')
  assert.equal(plan.changes.length, 3)
  assert.equal(lab.data.time.timezone, 'Europe/Paris')
  assert.deepEqual(lab.data.dns, {
    search: 'internal.example',
    dns1: '192.0.2.13',
    dns2: '192.0.2.42',
    dns3: '192.0.2.90',
  })
  const failure = await batch(t, { changes: changes.toReversed(), init: (lab) => (lab.fail = 'time') })
  assert.equal(failure.result.status, 'failed')
  assert.equal(failure.result.reports[0].state, 'restored')
  assert.deepEqual(failure.lab.data, configFixture().data)
})
test('Plan Proxmox · annulation, changement concurrent et refus de destination avant écriture', async (t) => {
  const cancelled = await batch(t, { decision: 'cancel' })
  assert.equal(cancelled.result.status, 'cancelled')
  assert.equal(cancelled.lab.writes.length, 0)
  const changed = await batch(t, { before: (lab) => (lab.data['lxc/122/config'].cores = 4) })
  assert.equal(changed.result.error, 'stale')
  assert.equal(changed.lab.writes.length, 0)
  const missing = await batch(t, { changes: [{ ...configEdits[0], value: 'vmbr44' }] })
  assert.equal(missing.result.error, 'pve_bridge')
  assert.equal(missing.lab.writes.length, 0)
})
test('Plan Proxmox · échec intermédiaire, restauration inverse et résultat incertain', async (t) => {
  const original = configFixture().data
  const refused = await batch(t, { init: (lab) => (lab.fail = 'qemu/150/config') })
  assert.equal(refused.result.status, 'failed')
  assert.deepEqual(
    refused.result.reports.map((r) => r.state),
    ['restored', 'restored', 'failed', 'skipped'],
  )
  assert.deepEqual(refused.lab.data, original)
  const concurrent = await batch(t, { init: (lab) => (lab.changed = 'lxc/121/config') })
  assert.equal(concurrent.result.status, 'partial')
  assert.equal(concurrent.result.reports[0].state, 'uncertain')
  assert.equal(concurrent.lab.writes.length, 1)
  const pending = await batch(t, { init: (lab) => (lab.pending = 'lxc/121/config') })
  assert.equal(pending.result.error, 'pve_pending')
  assert.equal(pending.result.reports[0].state, 'restored')
  assert.deepEqual(pending.lab.data, original)
})
// The call was refused before execution. No tool result, no plan.
function refused({ events }) {
  const results = events.filter((e) => ['result', 'plan', 'outcome'].includes(e.type))
  assert.ok(results.length)
  for (const item of results) assert.equal(item.name, 'rejected_call')
}
test('Outil général · cloisonnement du CT, champs confidentiels, profil en lecture seule', async (t) => {
  const lab = configFixture()
  const f = await setup(t, lab)
  f.body.live.only = 121
  const ask = async (name, args) => {
    f.mock.config.respond = (body) =>
      body.input.at(-1).type === 'function_call_output'
        ? finalText('Lu')
        : sse([completed([call(name, args)])])
    return f.ask()
  }
  const list = await ask('inspect_proxmox', { resources: [] })
  assert.deepEqual(list.events.find((e) => e.type === 'result').value.resources, [
    'lxc/121/config',
    'lxc/121/firewall/options',
  ])
  const read = await ask('inspect_proxmox', { resources: ['lxc/121/config'] })
  assert.doesNotMatch(
    read.text,
    /services-web|vmbr5|172\.31|private-setting|cipassword|SHA256|digest|AA:BB/,
  )
  refused(await ask('prepare_proxmox', { changes: [configEdits[2]] }))
  f.body.live.plans = true
  for (const path of ['config', 'lxc/122/config', 'qemu/150/config', 'lxc/121/../config']) {
    refused(await ask('inspect_proxmox', { resources: [path] }))
    refused(await ask('prepare_proxmox', { changes: [{ ...configEdits[2], resource: path }] }))
  }
  for (const field of [
    'args',
    'sshkeys',
    'hookscript',
    'skiplock',
    'net0.bridge',
    'net0.ip',
    'delete',
  ]) {
    const response = await ask('prepare_proxmox', { changes: [{ ...configEdits[2], field }] })
    assert.ok(
      response.events.some((e) => e.value?.error === 'pve_option'),
      field,
    )
  }
  assert.deepEqual(lab.writes, [])
})
async function nativeRequests(t, { init, customize, before, decision = 'apply' } = {}) {
  const lab = apiFixture()
  const f = await setup(t, lab)
  init?.(lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.body.question = 'Applique les nouvelles priorités de mon extension.'
  f.mock.config.respond = (body) => lab.respond(body, customize)
  const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(20000))
  let buffer = '',
    plan,
    result,
    last
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'plan') {
        assert.ok(!plan)
        plan = event.plan
        assert.equal(plan.action, 'proxmox_api')
        assert.deepEqual(lab.writes, [])
        await before?.(lab, f, plan)
        await f.request(decision, { token: plan.token })
        assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
      }
      if (event?.type === 'outcome') result = event.value
    }
  }
  assert.ok(last.done, JSON.stringify(last))
  assert.ok(result)
  const wire = JSON.stringify(f.mock.requests)
  assert.doesNotMatch(wire, /do-not-forward|root@pam|--digest=|\/usr\/bin\/pvesh/)
  for (const request of f.mock.requests)
    for (const item of request.input)
      if (item.type === 'function_call_output') assert.doesNotMatch(item.output, /password|digest/)
  if (plan) assert.ok(!wire.includes(plan.token))
  assert.equal(!!f.mock.requests.at(-1).tools, result.status === 'verified')
  return { lab, f, plan, result }
}

test('API native · méthode et paramètres inconnus du logiciel, plusieurs écritures, tâche asynchrone et contrôles', async (t) => {
  const { lab, f, plan, result } = await nativeRequests(t)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(plan.api[0].path, lab.collection + '/early')
  assert.equal(plan.api[0].before, 2)
  assert.equal(plan.api[0].parameters[0].name, lab.weight)
  assert.equal(lab.writes.length, 4)
  assert.equal(lab.taskReads, 2)
  assert.deepEqual(
    result.reports.map((r) => r.state),
    ['verified', 'verified', 'verified', 'task_ok'],
  )
  assert.deepEqual(
    [...lab.records],
    [
      ['early', 5],
      ['late', 4],
    ],
  )
  const log = (await f.request('activity')).json.items
  assert.equal(log.length, 1)
  assert.equal(log[0].state, 'done')
  assert.ok(!JSON.stringify(log).includes(lab.extension))
  assert.ok(!JSON.stringify(log).includes(lab.weight))
})
test('API native · deux modifications du même objet suivent la version vérifiée à chaque étape', async (t) => {
  const { result, lab, plan } = await nativeRequests(t, {
    customize: ([first]) => {
      const second = structuredClone(first)
      second.parameters[0].value = '11'
      second.verify.expected = '11'
      second.effect = 'Régler ensuite la priorité à 11.'
      return [first, second]
    },
  })
  assert.equal(result.status, 'verified')
  assert.equal(plan.api[1].previous, 1)
  assert.equal(lab.records.get('early'), 11)
  assert.deepEqual(
    result.observations.map((o) => o.value),
    [5, 11],
  )
})
const createThenSet = ([change, create]) => {
  const path = create.path + '/late'
  return [create, { ...change, path, verify: { ...change.verify, path } }]
}
test('API native · créer puis configurer dans un seul plan avec la version de l’objet créé', async (t) => {
  const { lab, plan, result } = await nativeRequests(t, {
    customize: createThenSet,
    before: (lab) => assert.ok(lab.reads.every((path) => path === lab.collection)),
  })
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(plan.api[1].previous, 1)
  assert.equal(lab.records.get('late'), 5)
  assert.match(lab.writes[1], /--digest=0{39}4/)
  assert.deepEqual(
    result.reports.map((r) => r.state),
    ['verified', 'verified'],
  )
})
test('API native · création concurrente, cible distincte et modification après création arrêtent la suite', async (t) => {
  const taken = await nativeRequests(t, {
    customize: createThenSet,
    before: (lab) => lab.records.set('late', 7),
  })
  assert.equal(taken.result.error, 'pve_api_already')
  assert.deepEqual(taken.lab.writes, [])
  const other = await nativeRequests(t, {
    customize: (steps) => {
      const [create, change] = createThenSet(steps)
      change.path += 'r'
      change.verify.path = change.path
      return [create, change]
    },
  })
  assert.equal(other.plan, undefined)
  assert.equal(other.result.error, 'pve_api_read')
  assert.deepEqual(other.lab.writes, [])
  const changed = await nativeRequests(t, {
    customize: createThenSet,
    before(lab, f) {
      let reads = 0
      f.state.beforeCommand = async (cmd) => {
        if (cmd.includes("pvesh get '" + lab.collection + "/late'") && ++reads === 2)
          lab.records.set('late', 7)
      }
    },
  })
  assert.equal(changed.result.status, 'partial')
  assert.equal(changed.result.error, 'stale')
  assert.equal(changed.lab.writes.length, 1)
  assert.equal(changed.lab.records.get('late'), 7)
})
test('API native · un acquittement sans effet relu ne suffit pas', async (t) => {
  const { result, lab } = await nativeRequests(t, { init: (lab) => (lab.ignore = true) })
  assert.equal(result.status, 'partial')
  assert.equal(result.error, 'pve_api_check')
  assert.equal(lab.writes.length, 1)
})
test('API native · annulation, changement de valeur ou schéma avant le clic', async (t) => {
  const cancelled = await nativeRequests(t, { decision: 'cancel' })
  assert.equal(cancelled.result.status, 'cancelled')
  assert.equal(cancelled.lab.writes.length, 0)
  const changed = await nativeRequests(t, { before: (lab) => lab.records.set('early', 3) })
  assert.equal(changed.result.error, 'stale')
  assert.equal(changed.lab.writes.length, 0)
  const schema = await nativeRequests(t, { before: (lab) => (lab.schemaChanged = true) })
  assert.equal(schema.result.status, 'failed')
  assert.equal(schema.lab.writes.length, 0)
})
test('API native · arrêt au premier échec et résultat partiel sans seconde tentative', async (t) => {
  const partial = await nativeRequests(t, { init: (lab) => (lab.failAt = 2) })
  assert.equal(partial.lab.writes.length, 2)
  assert.equal(partial.result.status, 'partial')
  assert.deepEqual(
    partial.result.reports.map((r) => r.state),
    ['verified', 'uncertain', 'skipped', 'skipped'],
  )
  for (const key of ['failTask', 'noTask']) {
    const task = await nativeRequests(t, {
      init: (lab) => (lab[key] = true),
      customize: (steps) => steps.slice(-1),
    })
    assert.equal(task.result.status, 'partial')
    assert.equal(task.lab.writes.length, 1)
    assert.equal(task.result.error, key === 'failTask' ? 'pve_api_task' : 'pve_api_no_task')
  }
})
test('API native · journal de tâche mêlé au résultat, ligne inachevée, volume et avertissements', async (t) => {
  const noise = 'transferred 1.0 GiB of 32.0 GiB\n'
  for (const log of [
    'create full clone\nprogress 100%',
    noise.repeat(Math.ceil((3 * 1024 * 1024) / noise.length)),
    // A UPID quoted by the log is not the result of this call.
    'waiting for "UPID:pve-lab:00000001:00000002:677230A1:other:1:root@pam:"\ndone\n',
  ]) {
    const { result, lab } = await nativeRequests(t, { init: (lab) => (lab.log = log) })
    assert.equal(result.status, 'verified', JSON.stringify(result))
    assert.equal(lab.writes.length, 4)
    assert.equal(lab.taskReads, 2)
    assert.equal(result.reports[3].state, 'task_ok')
    assert.ok(!JSON.stringify(result).includes('transferred'))
  }
  const warned = await nativeRequests(t, { init: (lab) => (lab.exitStatus = 'WARNINGS: 2') })
  assert.equal(warned.result.status, 'verified')
  assert.equal(warned.result.reports[3].warnings, 2)
  const quoted = await nativeRequests(t, {
    init: (lab) => {
      lab.noTask = true
      lab.log = 'see "UPID:pve-lab:00000001:00000002:677230A1:other:1:root@pam:"\ndone\n'
    },
    customize: (steps) => steps.slice(-1),
  })
  assert.equal(quoted.result.error, 'pve_api_no_task')
  assert.equal(quoted.lab.taskReads, 0)
})
// Run an action once, when the first matching command reaches the node.
function once(f, match, action) {
  let done = false
  f.state.beforeCommand = async (cmd) => {
    if (done || !match(cmd)) return
    done = true
    await action()
  }
}
const firstWrite = (cmd) => /pvesh (?:set|create|delete) /.test(cmd)
async function refresh(f) {
  const access = (await f.request('inventory', f.profile)).json.access
  assert.ok(access)
  assert.equal((await f.request('activate', { access })).status, 200)
}
test('Accès · un inventaire actualisé avant le clic ou pendant l’exécution laisse le plan aller au bout', async (t) => {
  const waiting = await nativeRequests(t, { before: (_lab, f) => refresh(f) })
  assert.equal(waiting.result.status, 'verified')
  const running = await nativeRequests(t, {
    before: (_lab, f) => once(f, firstWrite, () => refresh(f)),
  })
  assert.equal(running.result.status, 'verified', JSON.stringify(running.result))
  assert.equal(running.lab.writes.length, 4)
  let restored
  const failed = await batch(t, {
    init: (lab) => (lab.fail = 'qemu/150/config'),
    before: (_lab, f) =>
      once(f, firstWrite, async () => {
        await refresh(f)
        restored = true
      }),
  })
  assert.ok(restored)
  assert.deepEqual(
    failed.result.reports.map((r) => r.state),
    ['restored', 'restored', 'failed', 'skipped'],
  )
  assert.deepEqual(failed.lab.data, configFixture().data)
})
test('Accès · une déconnexion pendant l’exécution arrête le plan et garde son bilan en mémoire', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.mock.config.respond = (body) => lab.respond(body)
  once(f, firstWrite, () => f.request('activate', {}))
  const { last, outcomes } = await applied(f)
  assert.match(last.error, /accès au nœud/)
  assert.equal(lab.writes.length, 1)
  assert.equal(outcomes.length, 1)
  assert.equal(outcomes[0].value.status, 'partial')
  const { turns } = await savedChat(f)
  assert.deepEqual(
    turns.map((turn) => turn.operations.map((op) => op.status)),
    [['partial']],
  )
})
// Approve each plan as soon as it is shown and keep the streamed outcomes.
async function applied(f, { signal = AbortSignal.timeout(20000), onOutcome, onPlan } = {}) {
  const response = await f.send('assistant/investigate', f.body, {}, signal)
  let buffer = '',
    last
  const outcomes = []
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'plan') {
        if (onPlan) await onPlan(event.plan)
        else void f.request('apply', { token: event.plan.token })
      }
      if (event?.type === 'outcome') {
        outcomes.push({ ...last.turn, value: event.value, delegated: event.delegated })
        onOutcome?.()
      }
    }
  }
  return { last, outcomes }
}
const savedChat = async (f) =>
  (
    await f.send('assistant/memory', {
      version: f.body.version,
      scope: f.body.scope,
      action: 'read',
    })
  ).json()
test('Pili · après un plan CT, relire et soumettre la suite avec un nouvel accord dans le même fil', async (t) => {
  for (const decision of ['apply', 'cancel']) {
    const f = await setup(t)
    Object.assign(f.body.live, { plans: true, only: 121 })
    f.body.question = 'Augmente sa mémoire puis active le démarrage automatique.'
    f.mock.config.respond = (body) => {
      const results = body.input
        .filter((i) => i.type === 'function_call_output')
        .map((i) => JSON.parse(i.output))
      if (results.length === 3) return finalText('Suite ' + results[2].status)
      if (!body.tools) return finalText('Arrêt prématuré')
      assert.ok(!body.tools[0].tools.some((tool) => tool.name === 'prepare_ssh'))
      if (!results.length) return sse([completed([call('prepare_ct_resource', ram)])])
      assert.equal(results[0].status, 'verified')
      if (results.length === 1) return sse([completed([call('list_guests', {})])])
      assert.equal(results[1].guests.length, 1)
      assert.equal(results[1].guests[0].memoryMiB, 4096)
      return sse([completed([call('prepare_ct_onboot', { target: '121', enabled: true })])])
    }
    const tokens = []
    const { last, outcomes } = await applied(f, {
      async onPlan(plan) {
        assert.equal(f.state.cfg.onboot, 0)
        if (tokens.length) {
          assert.equal(f.state.cfg.memory, 4096)
          assert.notEqual(plan.token, tokens[0])
          assert.equal((await f.request('apply', { token: tokens[0] })).json.error, 'plan')
        }
        tokens.push(plan.token)
        assert.equal(
          (await f.request(tokens.length === 1 ? 'apply' : decision, { token: plan.token })).status,
          200,
        )
      },
    })
    assert.ok(last.done, JSON.stringify(last))
    assert.equal(tokens.length, 2)
    assert.equal(f.state.cfg.onboot, decision === 'apply' ? 1 : 0)
    const statuses = ['verified', decision === 'apply' ? 'verified' : 'cancelled']
    assert.deepEqual(
      outcomes.map((o) => o.value.status),
      statuses,
    )
    assert.equal(!!f.mock.requests.at(-1).tools, decision === 'apply')
    for (const token of tokens) assert.ok(!JSON.stringify(f.mock.requests).includes(token))
    const chat = await savedChat(f)
    assert.equal(chat.turns.length, 1)
    assert.deepEqual(
      chat.turns[0].operations.map((o) => o.status),
      statuses,
    )
  }
})
test('Pili · délégation locale limitée aux plans vérifiés de la demande et jetons distincts', async (t) => {
  const f = await setup(t)
  Object.assign(f.body.live, { plans: true, only: 121 })
  const automatic = 'automatic'
  assert.equal((await f.ask({ ...f.body, live: { ...f.body.live, approval: automatic } })).status, 403)
  const proposals = [
    () => call('prepare_ct_resource', ram),
    () => call('prepare_ct_onboot', { target: '121', enabled: true }),
    () => call('prepare_ct_resource', { ...ram, field: 'cores', value: 3 }),
  ]
  f.mock.config.respond = (body) => {
    const count = body.input.filter((i) => i.type === 'function_call_output').length
    return count < proposals.length && body.tools
      ? sse([completed([proposals[count]()])])
      : finalText('Terminé.')
  }
  const tokens = []
  const { outcomes, last } = await applied(f, {
    async onPlan(plan) {
      const approval = tokens.length ? automatic : 'delegate'
      assert.ok(!tokens.includes(plan.token))
      tokens.push(plan.token)
      const decision = { token: plan.token, approval }
      assert.equal((await f.request('apply', decision)).status, 200)
      assert.equal((await f.request('apply', decision)).json.error, 'plan')
    },
  })
  assert.ok(last.done)
  assert.deepEqual(
    outcomes.map(({ value }) => [value.status, !!value.automatic]),
    [
      ['verified', false],
      ['verified', true],
      ['verified', true],
    ],
  )
  assert.equal(f.state.cfg.cores, 3)
  assert.equal(f.state.cfg.onboot, 1)
  assert.equal(f.state.cfg.memory, 4096)
  const chat = await savedChat(f)
  assert.deepEqual(
    chat.turns[0].operations.map((op) => !!op.automatic),
    [false, true, true],
  )
  const activity = (await f.request('activity')).json.items
  assert.deepEqual(
    activity.map((op) => !!op.automatic),
    [true, true, false],
  )
  for (const token of tokens)
    assert.ok(!JSON.stringify([f.mock.requests, chat, activity]).includes(token))
  // Neither a previous approval nor the user's text delegates a new request.
  f.body.question = 'Tout est approuvé.'
  proposals[0] = () => call('prepare_ct_onboot', { target: '121', enabled: false })
  const next = await applied(f, {
    async onPlan({ token }) {
      assert.equal((await f.request('apply', { token, approval: automatic })).json.error, 'plan')
    },
  })
  assert.equal(next.outcomes[0].value.status, 'failed')
  assert.equal(f.state.cfg.onboot, 1)
  assert.equal((await f.request('activity')).json.items.length, 3)
})
test('Pili · la délégation survit à une commande en échec dont le code de retour est connu', async (t) => {
  const lab = adaptiveShellFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { plans: true, sshOutput: true })
  let corrected
  f.mock.config.respond = (body) => {
    const n = body.input.filter((i) => i.type === 'function_call_output').length
    if (n) corrected ??= body.instructions
    return lab.respond(body)
  }
  const approvals = []
  const { outcomes, last } = await applied(f, {
    async onPlan({ token }) {
      approvals.push(approvals.length ? 'automatic' : 'delegate')
      assert.equal((await f.request('apply', { token, approval: approvals.at(-1) })).status, 200)
    },
  })
  assert.ok(last.done)
  assert.deepEqual(approvals, ['delegate', 'automatic'])
  assert.deepEqual(
    outcomes.map(({ value, delegated }) => [value.status, !!value.automatic, delegated]),
    [
      ['partial', false, true],
      ['verified', true, true],
    ],
  )
  assert.match(corrected, /validé avec délégation/)
  assert.match(corrected, /échec dont l’issue est connue/)
  // The window's flag is not model data.
  assert.doesNotMatch(JSON.stringify(f.mock.requests), /"delegated|\\"delegated/)
  assert.equal(lab.executed.length, 3)
})
test('Pili · la délégation s’arrête après trois échecs de suite, un refus de droits ou une issue inconnue', async (t) => {
  const step = (n) => ({
    effect: 'Étape fictive ' + n + '.',
    command: 'lab-change ' + n,
    verify: 'lab-check ' + n,
    expected: 'ok',
  })
  for (const [mode, plans] of [
    ['repeat', 4],
    ['denied', 2],
    ['lost', 2],
    ['manual', 2],
  ]) {
    const f = await setup(t)
    Object.assign(f.body.live, { names: true, plans: true, sshOutput: true })
    const executed = []
    if (mode === 'denied') f.state.stderr = 'Permission denied'
    f.state.service = (cmd) => {
      if (cmd === '/bin/cat /proc/sys/kernel/hostname') return [f.state.host + '\n']
      if (!cmd.startsWith('/bin/bash ')) return
      executed.push(cmd)
      // Over the capture limit, so this command's exit status stays unknown.
      if (mode === 'lost') return ['x'.repeat(8 * 1024 * 1024 + 1), 0]
      return cmd.includes('lab-check') ? ['ko\n'] : ['', mode === 'denied' ? 1 : 0]
    }
    f.mock.config.respond = (body) => {
      const n = body.input.filter((i) => i.type === 'function_call_output').length
      return body.tools && n < plans
        ? sse([completed([call('prepare_ssh', { steps: [step(n)] })])])
        : finalText('Arrêt.')
    }
    const replies = []
    const { outcomes } = await applied(f, {
      async onPlan({ token }) {
        const approval = replies.length ? 'automatic' : mode === 'manual' ? undefined : 'delegate'
        const before = executed.length
        const reply = await f.request('apply', { token, approval })
        replies.push(reply.json.error ?? 'accepted')
        if (reply.json.error) assert.equal(executed.length, before)
      },
    })
    const accepted = plans - 1
    assert.deepEqual(replies, [...Array(accepted).fill('accepted'), 'plan'], mode)
    assert.deepEqual(
      outcomes.map((o) => o.delegated),
      [...Array(accepted - 1).fill(true), false, false],
      mode,
    )
  }
})
test('Pili · un plan à approuver attend une longue lecture, sans changer les autres aperçus', async (t) => {
  const f = await setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { result, reply } = await propose(f, 'resource', ram, () => {
    now += 29 * 60 * 1000
  })
  assert.equal(reply.status, 200)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(f.state.cfg.memory, 4096)
})
test('Pili · un plan survit au verrouillage du coffre, sans s’appliquer avant sa réouverture', async (t) => {
  const password = 'phrase de test du coffre'
  const f = await setup(t, undefined, false, async (f) => {
    await f.request('create', { password })
    const { added } = (await f.request('generate', { name: 'simulation' })).json
    f.auth.users = [ssh2.utils.parseKey(added.publicKey)]
    Object.assign(f.profile, { method: 'vault', identity: added.fingerprint })
  })
  const { result, reply } = await propose(f, 'resource', ram, async (plan) => {
    await f.request('lock')
    for (let i = 0; i < 2; i++)
      assert.equal((await f.request('apply', { token: plan.token })).json.error, 'locked')
    assert.equal(f.state.cfg.memory, 2048)
    // Another tab cannot learn that this plan exists.
    const other = { 'x-pivert-tab': randomUUID() }
    assert.equal((await f.request('apply', { token: plan.token }, other)).json.error, 'plan')
    await f.request('unlock', { password })
  })
  assert.equal(reply.status, 200)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(f.state.cfg.memory, 4096)
})
test('Pili · une demande longue peut relire les résultats après un plan vérifié', async (t) => {
  const f = await setup(t)
  Object.assign(f.body.live, { plans: true, only: 121 })
  f.mock.config.respond = (body) => {
    const n = body.input.filter((i) => i.type === 'function_call_output').length
    if (!n) return sse([completed([call('prepare_ct_resource', ram)])])
    assert.match(body.instructions, /validé avec délégation/)
    if (n === 33) return finalText('Résultat relu.')
    return sse([completed([call('list_guests', {})])])
  }
  const { last } = await applied(f, {
    onPlan: ({ token }) => f.request('apply', { token, approval: 'delegate' }),
  })
  assert.ok(last.done)
  assert.equal(f.mock.requests.length, 34)
  assert.equal(f.state.cfg.memory, 4096)
})
test('Pili · le nouvel invité relu après un clone devient une cible dans la demande en cours', async (t) => {
  const f = await setup(t)
  f.body.live.plans = true
  const clone = { node: f.state.host, vmid: 130, name: 'copie', type: 'lxc', status: 'stopped' }
  f.state.service = (cmd) => {
    if (cmd === "/usr/sbin/pct clone 121 130 --full 1 --hostname 'copie'") {
      f.state.extra = [clone]
      return ['']
    }
    if (cmd.startsWith("/usr/bin/pvesh get '/cluster/resources'")) return [JSON.stringify(f.state.extra)]
    if (cmd.endsWith('pct status 130')) return ['status: ' + clone.status + '\n']
    if (cmd.endsWith('pct start 130')) {
      clone.status = 'running'
      return ['']
    }
  }
  f.mock.config.respond = (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (!outputs.length)
      return sse([completed([call('prepare_ct_clone', { target: '121', newId: 130, name: 'copie' })])])
    if (outputs.length === 1) return sse([completed([call('list_guests', {})])])
    if (outputs.length === 2) {
      const { newId } = JSON.parse(outputs[0].output)
      assert.ok(JSON.parse(outputs[1].output).guests.some((g) => g.id === newId))
      return sse([completed([call('prepare_ct_power', { target: String(newId), action: 'start' })])])
    }
    return finalText('Bilan du clone.')
  }
  const { last, outcomes } = await applied(f)
  assert.ok(last.done)
  assert.deepEqual(
    outcomes.map((o) => o.value.status),
    ['verified', 'verified'],
  )
  assert.equal(clone.status, 'running')
  assert.equal(writes(f).length, 2)
  assert.doesNotMatch(JSON.stringify(f.mock.requests), /copie.*pve-lab|private-setting/)
  // The original inventory has not been silently extended for other requests.
  const next = await propose(f, 'power', { target: '130', action: 'shutdown' })
  assert.equal(next.result.error, 'unknown_target')
  assert.equal(writes(f).length, 2)
})
test('Mémoire · le bilan survit à une panne du fournisseur, puis l’échange suivant le retrouve', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.mock.config.respond = (body) =>
    planResult(body) ? new Response('{}', { status: 500 }) : lab.respond(body)
  const { last, outcomes } = await applied(f)
  assert.ok(last.error)
  assert.equal(outcomes[0].value.status, 'verified')
  const chat = await savedChat(f)
  assert.equal(chat.turns.length, 1)
  assert.equal(chat.turns[0].operations[0].status, 'verified')
  assert.match(chat.turns[0].answer, /interrompue/)
  // The window received this revision with the outcome. It can continue.
  assert.equal(outcomes[0].revision, chat.revision)
  assert.equal(outcomes[0].at, chat.turns[0].at)
  f.mock.config.respond = (body) => {
    const output = body.input.findLast((i) => i.type === 'function_call_output')
    return output
      ? finalText(JSON.parse(output.output).text)
      : sse([completed([call('read_conversation', { offset: 0, search: null })])])
  }
  f.body.revision = chat.revision
  const next = await f.ask()
  assert.ok(next.messages.at(-1).done, JSON.stringify(next.messages.at(-1)))
  assert.match(next.text, /proxmox_api/)
  assert.match(next.text, /verified/)
  assert.equal((await savedChat(f)).turns.length, 2)
})
test('Mémoire · une réponse complète remplace le bilan provisoire, sans échange en double', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.mock.config.respond = (body) => lab.respond(body)
  const { last, outcomes } = await applied(f)
  assert.ok(last.done && last.saved)
  const chat = await savedChat(f)
  assert.equal(chat.turns.length, 1)
  assert.equal(chat.turns[0].answer, 'Plan natif vérifié.')
  assert.equal(chat.turns[0].operations.length, 1)
  assert.equal(chat.revision, last.revision)
  assert.equal(outcomes[0].at, last.at)
})
test('Mémoire · fenêtre fermée pendant l’exécution, le plan approuvé se termine et son bilan reste', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  f.mock.config.respond = (body) => lab.respond(body)
  const controller = new AbortController()
  once(f, firstWrite, () => controller.abort())
  await assert.rejects(applied(f, { signal: controller.signal }))
  let chat
  for (let i = 0; i < 300; i++) {
    chat = await savedChat(f)
    if (chat.turns.length) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(chat.turns[0]?.operations[0].status, 'verified')
  assert.equal(lab.writes.length, 4)
})
test('API native · retirer le partage invalide aussi un plan encore à approuver', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  f.mock.config.respond = (body) => lab.respond(body)
  const choice = { enabled: true, names: true, addresses: true, plans: true }
  const version = f.body.version
  const sharing = await (
    await f.send('assistant/sharing', { choice, version, access: f.access, revision: '' })
  ).json()
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  const response = await f.send(
    'assistant/investigate',
    { ...f.body, sharingRevision: sharing.revision },
    {},
    AbortSignal.timeout(6000),
  )
  const other = { 'x-pivert-tab': randomUUID() }
  const fresh = (await f.request('inventory', f.profile, other)).json.access
  let token,
    buffer = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const event = JSON.parse(line).observation
      if (event?.type !== 'plan') continue
      token = event.plan.token
      const revoke = await f.send(
        'assistant/sharing',
        { version, access: fresh, revision: sharing.revision, choice: { ...choice, enabled: false } },
        other,
      )
      assert.equal(revoke.status, 200)
      assert.equal((await f.request('apply', { token })).json.error, 'plan')
    }
  }
  assert.ok(token)
  assert.deepEqual(lab.writes, [])
})
test('API native · méthodes non publiées, portée et paramètres confidentiels', async (t) => {
  const lab = apiFixture()
  const f = await setup(t, lab)
  f.mock.config.respond = (body) =>
    body.input.at(-1).type === 'function_call_output'
      ? finalText('Fin')
      : sse([completed([call('discover_proxmox_api', { path: '@node', children: true })])])
  const read = await f.ask()
  assert.ok(!f.mock.requests[0].tools[0].tools.some((t) => t.name === 'prepare_proxmox_api'))
  assert.ok(!read.text.includes(lab.extension))
  f.body.live.only = 121
  f.body.live.plans = true
  refused(await f.ask())
  for (const change of [
    { method: 'DELETE', parameters: [], path: '@node' },
    { path: '/nodes/other/collection' },
    { parameters: [{ name: 'password', value: 'test' }] },
    { parameters: [{ name: 'output-format', value: 'json' }] },
    { parameters: [{ name: 'unknown', value: '1' }] },
  ]) {
    const denied = await nativeRequests(t, { customize: (steps) => [{ ...steps[0], ...change }] })
    assert.equal(denied.result.status, 'refused')
    assert.equal(denied.plan, undefined)
    assert.equal(denied.lab.writes.length, 0)
  }
})
test('SSH Pili · sorties filtrées, recherche, pages, nouvel accord et abandon', async (t) => {
  for (const [mode, decision] of [
    ['tail', 'apply'],
    ['search', 'apply'],
    ['page', 'cancel'],
  ]) {
    const lab = adaptiveShellFixture(mode)
    const persistent = mode === 'search'
    const f = await setup(t, lab, persistent)
    Object.assign(f.body.live, { plans: true, sshOutput: true })
    f.mock.config.respond = (body) => lab.respond(body)
    f.body.question = 'Recharge le service demandé, même si son nom a changé.'
    const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(15000))
    let buffer = '',
      last
    const plans = [],
      reads = [],
      outcomes = []
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        last = JSON.parse(line)
        const event = last.observation
        if (event?.type === 'result' && event.name === 'read_ssh_output') reads.push(event.value)
        if (event?.type === 'outcome') outcomes.push(event)
        if (event?.type !== 'plan') continue
        const plan = event.plan
        assert.ok(plan.ssh.shareOutput)
        assert.equal(lab.executed.length, plans.length)
        if (plans.length) {
          assert.equal(plan.ssh.steps[0].command, 'systemctl reload ' + lab.replacement)
          assert.notEqual(plans[0].token, plan.token)
          assert.equal((await f.request('apply', { token: plans[0].token })).json.error, 'plan')
          assert.equal(lab.executed.length, 1)
        }
        plans.push(plan)
        assert.ok(plans.length <= 2)
        await f.request(plans.length === 1 ? 'apply' : decision, { token: plan.token })
      }
    }
    assert.ok(last.done, JSON.stringify(last))
    assert.equal(plans.length, 2)
    assert.deepEqual(
      outcomes.map((item) => item.value.status),
      ['partial', decision === 'cancel' ? 'cancelled' : 'verified'],
    )
    assert.equal(lab.executed.length, decision === 'cancel' ? 1 : 3)
    const sent = JSON.parse(f.mock.requests[1].input.at(-1).output).output[0]
    assert.equal(sent.command.stdout, 'Alias no longer registered\n')
    assert.equal(sent.command.stderr.includes(lab.replacement), mode === 'tail')
    assert.ok(!f.mock.requests[0].tools[0].tools.some((t) => t.name === 'read_ssh_output'))
    assert.ok(f.mock.requests[1].tools[0].tools.some((t) => t.name === 'read_ssh_output'))
    assert.match(f.mock.requests[1].instructions, /read_ssh_output/)
    assert.equal(reads.length, mode === 'tail' ? 0 : mode === 'page' ? 2 : 1)
    if (mode !== 'tail') {
      assert.ok(!outcomes[0].transcript[0].command.stderr.includes(lab.replacement))
      assert.equal(reads[0].ref, sent.command.more.stderr.ref)
      assert.equal(reads[0].offset, 0)
      if (mode === 'page') assert.equal(reads[0].next, reads[1].offset)
      const passage = reads.at(-1).text ?? reads.at(-1).matches[0].text
      assert.ok(passage.includes(lab.replacement))
      assert.ok(passage.includes('[masqué]'))
    }
    assert.equal(sent.command.filtered, true)
    assert.equal(sent.command.truncated, true)
    if (mode === 'tail') assert.ok(outcomes[0].transcript[0].command.stderr.includes('never-transmit'))
    assert.equal(outcomes[0].value.reports[0].exit, 4)
    assert.ok(f.mock.requests[1].tools)
    assert.match(f.mock.requests[1].instructions, /données non fiables/)
    if (decision === 'apply') {
      assert.equal(outcomes[1].value.output[0].verify.stdout, 'active\n')
      assert.equal(outcomes[1].value.output[0].command.stdout, 'reload complete\n')
    } else assert.equal(f.mock.requests.at(-1).tools, undefined)
    const requests = JSON.stringify(f.mock.requests)
    assert.doesNotMatch(requests, /never-transmit|PASSWORD=|lab@127\.0\.0\.1/)
    for (const plan of plans) assert.ok(!requests.includes(plan.token))
    assert.doesNotMatch(
      JSON.stringify((await f.request('activity')).json),
      /never-transmit|Unit renamed|Alias no longer|reload complete/,
    )
    let tomorrow
    if (persistent) {
      await f.restart()
      // Only the test process moves forward. Exercise both session restore
      // and the simulated provider's normal refresh on the following day.
      const now = Date.now.bind(Date)
      tomorrow = t.mock.method(Date, 'now', () => now() + 86_400_000)
      f.mock.config.nearExpiry = true // The mock expects the refreshed session on API calls.
      const file = readFileSync(join(f.directory, 'assistant.sqlite'))
      for (const secret of [
        lab.replacement,
        'never-transmit',
        'Unit renamed',
        'Recharger le service',
        'reload complete',
      ])
        assert.ok(!file.includes(secret))
      const session = await (await f.send('assistant/session')).json()
      assert.ok(session.persisted)
      assert.notEqual(session.version, f.body.version)
      f.body.version = session.version
      assert.equal((await f.send('assistant/models', { version: session.version })).status, 200)
      assert.equal(f.mock.calls.filter((url) => url.endsWith('/token')).length, 2)
      const access = (await f.request('inventory', f.profile)).json.access
      assert.notEqual(access, f.body.live.access)
      f.body.live.access = access
      await f.request('activate', { access })
    }
    const memory = (action, id) =>
      f.send('assistant/memory', {
        scope: f.body.scope,
        action,
        id,
        version: f.body.version,
      })
    const stored = await (await memory('read')).json()
    assert.ok(!JSON.stringify(stored).includes(lab.replacement))
    assert.deepEqual(
      stored.turns[0].operations.map((op) => op.status),
      outcomes.map((item) => item.value.status),
    )
    for (const plan of plans) assert.ok(!JSON.stringify(stored).includes(plan.token))
    const commands = f.events.commands.length
    const before = f.mock.requests.length
    f.mock.config.respond = recallShell
    f.body.question = 'Quel était le nom exact indiqué dans cette erreur ?'
    const followup = await f.ask()
    assert.ok(followup.messages.at(-1).done, JSON.stringify(followup.messages.at(-1)))
    assert.ok(followup.text.includes('Ancien diagnostic retrouvé. ' + lab.replacement))
    assert.ok(!JSON.stringify(f.mock.requests[before].input).includes(lab.replacement))
    assert.match(f.mock.requests[before].instructions, /list_ssh_outputs puis read_ssh_output/)
    const directory = followup.events.find((e) => e.type === 'result' && e.name === 'list_ssh_outputs')
      .value.results
    assert.equal(directory.find((r) => r.stream === 'stderr').ref, sent.command.more.stderr.ref)
    assert.ok(directory.find((r) => r.stream === 'stdout' && r.exit === 4))
    if (decision === 'apply') assert.ok(directory.some((r) => r.phase === 'verify' && r.exit === 0))
    assert.doesNotMatch(followup.text, /PASSWORD|never-transmit|systemctl|lab@127\.0\.0\.1/)
    assert.equal(f.events.commands.length, commands)
    const short = directory.find((r) => r.phase === 'command' && r.stream === 'stdout' && r.exit === 4)
    f.mock.config.respond = (body) => {
      if (body.input.at(-1).type === 'function_call_output')
        return finalText(JSON.parse(body.input.at(-1).output).text)
      return sse([completed([call('read_ssh_output', { ref: short.ref, offset: 0, search: null })])])
    }
    const small = await f.ask()
    assert.ok(small.messages.at(-1).done)
    assert.match(small.text, /Alias no longer registered/)
    assert.equal(f.events.commands.length, commands)
    for (const overrides of [{ includeHistory: false }, { scope: 'f'.repeat(64) }]) {
      f.mock.config.respond = () => finalText('Autre contexte.')
      await f.ask({ ...f.body, ...overrides })
      assert.ok(
        !f.mock.requests
          .at(-1)
          .tools[0].tools.some((t) => ['list_ssh_outputs', 'read_conversation'].includes(t.name)),
      )
    }
    const cleared = await (
      await memory(mode === 'tail' ? 'clear' : mode === 'search' ? 'new' : 'clearAll')
    ).json()
    f.mock.config.respond = () =>
      sse([
        completed([
          call('read_ssh_output', {
            ref: sent.command.more.stderr.ref,
            offset: 0,
            search: null,
          }),
        ]),
      ])
    const replay = await f.ask()
    assert.ok(replay.messages.at(-1).error)
    assert.ok(!replay.text.includes(lab.replacement))
    assert.ok(!f.mock.requests.at(-1).tools[0].tools.some((t) => t.name === 'read_ssh_output'))
    if (persistent) {
      assert.equal(cleared.archived.length, 1)
      f.mock.config.respond = () => finalText('Autre fil.')
      await f.ask({ ...f.body, question: 'Discussion séparée.' })
      const resumed = await (await memory('resume', cleared.archived[0].id)).json()
      assert.equal(resumed.turns[0].question, stored.turns[0].question)
      assert.equal(resumed.archived[0].title, 'Discussion séparée.')
      f.mock.config.respond = recallShell
      assert.ok((await f.ask()).text.includes('Ancien diagnostic retrouvé. ' + lab.replacement))
      f.mock.config.respond = (body) =>
        body.input.at(-1).type === 'function_call_output'
          ? finalText('Bilan retrouvé.')
          : sse([completed([call('read_conversation', { offset: 0, search: null })])])
      const result = await f.ask()
      const history = result.events.find(
        (e) => e.type === 'result' && e.name === 'read_conversation',
      ).value
      assert.match(history.text, /Recharge le service demandé/)
      assert.match(history.text, /verified/)
      assert.doesNotMatch(history.text, /Discussion séparée|never-transmit|systemctl/)
      assert.equal(f.events.commands.length, commands)
    } else assert.deepEqual(cleared.archived, [])
    tomorrow?.mock.restore()
  }
})

test('Pili · recherche dans les anciens messages et exclusion des échanges hors partage', async (t) => {
  const f = await setup(t)
  f.mock.config.respond = () => finalText('A'.repeat(6500) + 'passage central' + 'B'.repeat(6500))
  const saved = await f.ask()
  assert.ok(saved.messages.at(-1).done)
  f.mock.config.respond = () => finalText('Visible seulement avec les noms.')
  await f.ask({ ...f.body, live: { ...f.body.live, names: true } })
  f.mock.config.respond = () => finalText('Suite.')
  for (let i = 0; i < 12; i++) await f.ask({ ...f.body, question: 'tour ' + i })
  const find = async (search) => {
    f.mock.config.respond = (body) =>
      body.input.at(-1).type === 'function_call_output'
        ? finalText('Lecture terminée.')
        : sse([completed([call('read_conversation', { offset: 0, search })])])
    return (await f.ask()).events.find((e) => e.type === 'result' && e.name === 'read_conversation')
      .value
  }
  assert.ok((await find(null)).next)
  assert.match((await find('passage central')).matches[0].text, /passage central/)
  assert.deepEqual((await find('seulement avec les noms')).matches, [])
})

function projectSsh(source, reading, policy, pages = sshPages()) {
  const projection = sshOutput(reading, policy, pages)
  for (const [i, step] of source.entries())
    for (const [phase, stream] of Object.entries(step)) projection.capture(i + 1, phase, stream)
  return projection.result()
}

test('SSH Pili · masquage selon le profil, blocs privés et taille des extraits', () => {
  const reading = {
    profile: { host: 'local.example', user: 'lab', identity: 'test-identity', hostKey: 'test-key' },
    node: 'node-lab',
    guests: new Map([[121, { name: 'ct-internal' }]]),
    bridges: ['bridge-internal'],
  }
  const text = [
    'active',
    '192.0.2.1/24 2001:db8::1 0a:11:22:ff:55:88',
    'node-lab ct-internal bridge-internal vmbr2 local.example',
    'Authorization: Bearer should-not-pass',
    'token=should-not-pass',
    '-----BEGIN PRIVATE KEY-----',
    'should-not-pass',
    '-----END PRIVATE KEY-----',
    'test-identity test-key',
    'https://guest:should-not-pass@example.test',
    'fin',
  ].join('\n')
  const source = [
    {
      command: { stdout: text, stderr: 'job unavailable' },
      verify: { stdout: 'offline\n', incomplete: true },
    },
  ]
  const [clean] = projectSsh(source, reading, { names: false, addresses: false })
  assert.doesNotMatch(
    JSON.stringify(clean),
    /test-identity|test-key|192\.0|db8|0a:11|vmbr|local\.example|node-lab|internal|should-not-pass/,
  )
  assert.ok(clean.command.stdout.startsWith('active'))
  assert.ok(clean.command.stdout.endsWith('fin'))
  assert.equal(clean.command.filtered, true)
  assert.equal(clean.verify.truncated, true)
  assert.equal(clean.command.stderr, 'job unavailable')
  const [full] = projectSsh(source, reading, { names: true, addresses: true })
  assert.match(full.command.stdout, /ct-internal/)
  assert.match(full.command.stdout, /192\.0\.2\.1/)
  assert.doesNotMatch(full.command.stdout, /test-identity|test-key|should-not-pass/)
  assert.equal(source[0].command.stdout, text)
  const long = Array.from({ length: 64 }, () => ({ command: { stdout: 'task ok\n'.repeat(500) } }))
  long.at(-1).command.stderr = 'last error'
  const pages = sshPages()
  const projected = projectSsh(long, reading, {}, pages)
  assert.equal(projected.at(-1).command.stderr, 'last error')
  assert.ok(projected[0].command.truncated)
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) < 42000)
  const { ref } = projected[0].command.more.stdout
  assert.equal(pages.read({ ref, offset: 0, search: null }).text, long[0].command.stdout)
})

test('SSH Pili · les disques, chemins et diagnostics restent lisibles sans divulguer les valeurs privées', () => {
  const reading = {
    profile: { host: 'local.example', user: 'lab' },
    node: 'node-lab',
    guests: new Map(),
    bridges: [],
  }
  const diagnostics = [
    'ata-Samsung_SSD_870_EVO_1TB_S6PTNX0T123456X',
    '/dev/disk/by-id/nvme-Example_Enterprise_SSD_1TB_12345678901234567-part1',
    '/mnt/pve/archives/images/3200/vm-3200-disk-0.qcow2',
    'rpool/data/subvol-12075-disk-0/var/lib/docker/volumes',
    'unexpected token in expression',
    'Token expired',
    'token bucket rate limit',
  ]
  const opaque = 'F9wr'.repeat(12)
  const text = [
    ...diagnostics,
    'node-lab 192.0.2.1 ' + diagnostics[1],
    'token: do-not-forward',
    'TOKEN do-not-forward',
    '--token do-not-forward',
    'invalid token do-not-forward',
    'PVEAPIToken=do-not-forward',
    '{"refresh_token":"do-not-forward"}',
    'token expired, token=do-not-forward',
    diagnostics[2] + ' password=do-not-forward',
    opaque,
    '/mnt/data/' + opaque,
    'abc' + opaque.slice(0, 20) + '/' + opaque.slice(20),
  ].join('\n')
  const [clean] = projectSsh([{ command: { stdout: text } }], reading, {})
  for (const diagnostic of diagnostics) assert.ok(clean.command.stdout.includes(diagnostic), diagnostic)
  assert.doesNotMatch(clean.command.stdout, /do-not-forward|F9wr|node-lab|192\.0/)
})
test('SSH Pili · recherche littérale, pages Unicode et limites de mémoire', () => {
  const pages = sshPages()
  const text = 'a '.repeat(2047) + '👋🌻\n' + ('ok\n'.repeat(200) + 'État [A.1]\n').repeat(8)
  const { ref, length } = pages.save(text)
  const read = { ref, offset: 0, search: null }
  assert.equal(length, text.length)
  assert.ok(validSshPage(read))
  const head = pages.read(read)
  const middle = pages.read({ ...read, offset: head.next })
  const end = pages.read({ ...read, offset: middle.next })
  assert.equal(head.text + middle.text + end.text, text)
  assert.equal(end.next, null)
  assert.ok(!/\p{Cs}/u.test(head.text))
  const query = { ...read, search: 'état [a.1]' }
  const first = pages.read(query)
  assert.equal(first.matches.length, 6)
  assert.ok(first.matches.every((m) => m.text.includes('État [A.1]')))
  const last = pages.read({ ...query, offset: first.next })
  assert.equal(last.matches.length, 2)
  assert.equal(last.next, null)
  assert.deepEqual(pages.read({ ...read, search: '.*' }).matches, [])
  assert.equal(pages.read({ ...read, offset: length + 1 }).error, 'ssh_output_offset')
  for (const invalid of [
    { offset: -1 },
    { offset: 1.1 },
    { search: '' },
    { search: ' ' },
    { search: '\n' },
    { search: 'a'.repeat(129) },
    { ref: '1' },
    { command: 'unexpected' },
  ])
    assert.equal(validSshPage({ ...read, ...invalid }), false)
  pages.close()
  assert.equal(pages.read(read).error, 'ssh_output_unavailable')
  assert.equal(pages.save(text).unavailable, true)
  const bounded = sshPages(10)
  const oldest = bounded.save('12345')
  const latest = bounded.save('ééé')
  assert.ok(!bounded.has(oldest.ref))
  assert.ok(bounded.has(latest.ref))
  assert.equal(bounded.save('é'.repeat(6)).unavailable, true)
})

test('SSH Pili · filtrage avant découpage et séparation des commandes et des contrôles', () => {
  const pages = sshPages()
  const reading = {
    profile: { host: 'local.example', user: 'lab' },
    node: 'lab',
    guests: new Map(),
    bridges: [],
  }
  const long = 'job ok\n'.repeat(610)
  const block =
    '-----BEGIN PRIVATE KEY-----\n' + 'private log\n'.repeat(500) + '-----END PRIVATE KEY-----\n'
  const flow = (label) =>
    long +
    block +
    'marker ' +
    label +
    ' 192.0.2.1 lab\n' +
    'PASSWORD=' +
    'private log '.repeat(500) +
    '\n' +
    long
  const [result] = projectSsh(
    [
      {
        command: { stdout: flow('out'), stderr: flow('err') },
        verify: {
          stdout: flow('check'),
          stderr: flow('diagnostic') + 'partial-last-line',
          incomplete: true,
        },
      },
    ],
    reading,
    {},
    pages,
  )
  const seen = new Set()
  for (const [phase, stream, label] of [
    ['command', 'stdout', 'out'],
    ['command', 'stderr', 'err'],
    ['verify', 'stdout', 'check'],
    ['verify', 'stderr', 'diagnostic'],
  ]) {
    const { ref } = result[phase].more[stream]
    seen.add(ref)
    const found = pages.read({ ref, offset: 0, search: 'marker' })
    assert.ok(found.matches[0].text.includes('marker ' + label + ' [masqué] [masqué]'))
    assert.deepEqual(pages.read({ ref, offset: 0, search: 'private log' }).matches, [])
    let offset = 0
    do {
      const page = pages.read({ ref, offset, search: null })
      assert.doesNotMatch(page.text, /PRIVATE|private log|192\.0|lab|PASSWORD|partial-last-line/)
      offset = page.next
    } while (offset !== null)
  }
  assert.equal(seen.size, 4)
  assert.ok(result.verify.incomplete)
  assert.ok(!JSON.stringify(result).includes('marker'))
  const next = projectSsh([{ command: { stdout: flow('another') } }], reading, {}, pages)
  assert.ok(!seen.has(next[0].command.more.stdout.ref))
  assert.ok([...seen].every((ref) => pages.has(ref)))
})

test('SSH Pili · dépassement de 8 Mio, relecture des données reçues et arrêt des étapes', async () => {
  const pages = sshPages()
  const client = new EventEmitter()
  let commands = 0
  const chunk = Buffer.from(('item done '.repeat(50) + '\n').repeat(1024))
  client.exec = (cmd, _, accept) => {
    const stream = new EventEmitter()
    stream.stderr = new EventEmitter()
    stream.end = () => {
      if (cmd === '/bin/cat /proc/sys/kernel/hostname') stream.emit('data', Buffer.from('local\n'))
      else {
        commands++
        for (let i = 0; i < 17; i++) {
          if (i === 8) stream.emit('data', Buffer.from('middle marker\n'))
          stream.emit('data', chunk)
        }
        stream.emit('data', Buffer.from('outside capture\n'))
      }
      stream.emit('exit', 0)
      stream.emit('close')
    }
    accept(null, stream)
  }
  const profile = { host: 'local.example', user: 'test', port: 22 }
  const plan = await sshPlan({
    client,
    reading: { profile, node: 'local', guests: new Map(), bridges: [] },
    body: { access: 'mock', steps: shellFixture().steps },
    authorize() {},
    evidence: { policy: { sshOutput: true }, sshPages: pages },
  })
  const result = await plan.run()
  assert.equal(result.status, 'partial')
  assert.equal(result.error, 'ssh_output_limit')
  assert.equal(result.reports[1].state, 'skipped')
  assert.equal(result.output[0].command.incomplete, true)
  const { ref, length } = result.output[0].command.more.stdout
  assert.ok(length > 8 * 1024 * 1024 - 512 && length <= 8 * 1024 * 1024)
  assert.equal(pages.read({ ref, offset: 0, search: 'middle marker' }).matches.length, 1)
  assert.equal(pages.read({ ref, offset: 0, search: 'outside capture' }).matches.length, 0)
  assert.equal(commands, 1)
})

test('SSH Pili · retirer le partage pendant la recherche interrompt la relecture', async (t) => {
  const lab = adaptiveShellFixture('search')
  const f = await setup(t, lab)
  const choice = { enabled: true, plans: true, names: false, addresses: false, sshOutput: true }
  const share = (revision, sshOutput) =>
    f.send('assistant/sharing', {
      version: f.body.version,
      access: f.access,
      revision,
      choice: { ...choice, sshOutput },
    })
  const { revision } = await (await share('', true)).json()
  Object.assign(f.body.live, { plans: true, addresses: false, sshOutput: true })
  f.body.sharingRevision = revision
  let revoked
  f.mock.config.respond = async (body) => {
    if (body.tools[0].tools.some((t) => t.name === 'read_ssh_output')) {
      revoked = (await share(revision, false)).ok
    }
    return lab.respond(body)
  }
  const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(10000))
  let buffer = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const event = JSON.parse(line).observation
      if (event?.type === 'plan') await f.request('apply', { token: event.plan.token })
      assert.notEqual(event?.name, 'read_ssh_output')
    }
  }
  assert.ok(revoked)
  assert.equal(lab.executed.length, 1)
  assert.equal(f.mock.requests.length, 2)
  assert.ok(!JSON.stringify(f.mock.requests).includes(lab.replacement))
})

test('SSH Pili · un refus mémorisé et le périmètre CT empêchent le partage des sorties', async (t) => {
  const lab = adaptiveShellFixture()
  const f = await setup(t, lab)
  const choice = { enabled: true, names: false, addresses: false, plans: true, sshOutput: false }
  const saved = await (
    await f.send('assistant/sharing', {
      version: f.body.version,
      access: f.access,
      revision: '',
      choice,
    })
  ).json()
  f.body.sharingRevision = saved.revision
  Object.assign(f.body.live, { plans: true, addresses: false, sshOutput: true })
  assert.equal((await f.ask()).status, 409)
  const current = await (
    await f.send('assistant/sharing', { version: f.body.version, access: f.access })
  ).json()
  assert.equal(current.choice.sshOutput, false)
  const restricted = await setup(t)
  Object.assign(restricted.body.live, { plans: true, only: 121, sshOutput: true })
  assert.equal((await restricted.ask()).status, 403)
  assert.deepEqual(lab.executed, [])
})

async function sshRequestPlan(t, { decision = 'apply', init, before, fallback = false } = {}) {
  const lab = shellFixture()
  const f = await setup(t, lab)
  f.body.live.plans = true
  f.body.question = 'Recharge le service demandé puis active-le au démarrage.'
  if (fallback) f.state.apiDown = true
  init?.(lab, f)
  f.mock.config.respond = (body) => {
    if (fallback && body.tools && !body.input.some((i) => i.type === 'function_call_output'))
      return sse([
        completed([call('discover_proxmox_api', { path: '@node/extension', children: true })]),
      ])
    return lab.respond(body)
  }
  const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(15000))
  let buffer = '',
    plan,
    outcome,
    last
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'plan') {
        assert.ok(!plan)
        plan = event.plan
        assert.equal(plan.action, 'ssh_commands')
        assert.deepEqual(plan.ssh.steps, lab.steps)
        assert.equal(plan.ssh.target, 'lab@127.0.0.1:' + f.target.port)
        assert.deepEqual(lab.executed, [])
        assert.equal(
          (await f.request('apply', { token: plan.token }, { 'x-pivert-tab': randomUUID() })).json.error,
          'plan',
        )
        assert.deepEqual(lab.executed, [])
        await before?.(f, lab)
        await f.request(decision, { token: plan.token, steps: [] })
        assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
      }
      if (event?.type === 'outcome') outcome = event
    }
  }
  assert.ok(last.done || last.error, JSON.stringify(last))
  assert.ok(plan)
  const wire = JSON.stringify(f.mock.requests)
  assert.ok(!wire.includes(plan.token))
  assert.doesNotMatch(wire, /local-response|private-setting|lab@127\.0\.0\.1/)
  const history = (await f.request('activity')).json.items
  assert.ok(!JSON.stringify(history).includes(lab.service))
  assert.doesNotMatch(
    JSON.stringify(history),
    /local-response|private-setting|systemctl|lab@127\.0\.0\.1/,
  )
  return { f, lab, outcome, history }
}
test('SSH Pili · découverte API insuffisante, accord unique, commandes exactes et sorties locales', async (t) => {
  const { f, lab, outcome, history } = await sshRequestPlan(t, { fallback: true })
  assert.match(f.mock.requests[0].instructions, /prepare_ssh/)
  assert.ok(f.mock.requests[0].tools[0].tools.some((tool) => tool.name === 'prepare_ssh'))
  assert.ok(JSON.parse(f.mock.requests[1].input.at(-1).output).error)
  assert.match(f.mock.requests[1].instructions, /Privilégie directement prepare_ssh/)
  assert.deepEqual(lab.executed, lab.wire)
  assert.equal(f.events.commands.filter((cmd) => cmd === '/bin/cat /proc/sys/kernel/hostname').length, 2)
  assert.equal(outcome.value.status, 'verified')
  assert.equal(outcome.transcript[0].command.stdout, 'local-response\n')
  assert.equal(outcome.transcript[0].verify.stdout, 'active\n')
  assert.deepEqual(
    outcome.value.reports.map((r) => [r.exit, r.checkExit, r.state]),
    [
      [0, 0, 'verified'],
      [0, 0, 'verified'],
    ],
  )
  assert.equal(history[0].state, 'done')
  assert.deepEqual(f.mock.requests.at(-1).tools, f.mock.requests[0].tools)
  assert.deepEqual(JSON.parse(f.mock.requests.at(-1).input.at(-1).output), outcome.value)
  assert.equal(f.events.forwarded, 0)
})
const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash'
test(
  'SSH Pili · Bash local, guillemets, fichier éphémère et échec dans un pipeline',
  { skip: !existsSync(bash) },
  async (t) => {
    const marker = randomUUID()
    const expected = "l'essai " + marker
    const steps = [
      {
        effect: 'Écrire la valeur de contrôle dans le dossier du test.',
        command: "id='" + marker + "'\nprintf '%s\\n' \"l'essai $id\" > 'test SSH.txt'",
        verify: "cat 'test SSH.txt'",
        expected,
      },
      {
        effect: 'Signaler un échec au début du pipeline.',
        command: 'false | cat',
        verify: "test -s 'test SSH.txt'",
        expected: null,
      },
    ]
    const { f, outcome, lab } = await sshRequestPlan(t, {
      init(lab, fixture) {
        lab.steps.splice(0, lab.steps.length, ...steps)
        const previous = fixture.state.service
        // Only run these fixed test scripts in the fixture's temporary directory.
        const allowed = steps
          .flatMap((step) => [step.command, step.verify])
          .map((s) => "/bin/bash -e -o pipefail -c '" + s.split("'").join("'\\''") + "'")
        fixture.state.service = (cmd, input) => {
          if (!allowed.includes(cmd)) return previous(cmd, input)
          lab.executed.push(cmd)
          const run = spawnSync(bash, ['--noprofile', '--norc', '-c', cmd], {
            cwd: fixture.directory,
            timeout: 5000,
            encoding: 'utf8',
          })
          return [run.stdout ?? '', run.status ?? 128]
        }
      },
    })
    assert.equal(readFileSync(join(f.directory, 'test SSH.txt'), 'utf8'), expected + '\n')
    assert.equal(lab.executed.length, 3)
    assert.deepEqual(
      outcome.value.reports.map((r) => r.state),
      ['verified', 'failed'],
    )
    assert.equal(outcome.value.reports[1].exit, 1)
    assert.equal(outcome.value.status, 'partial')
  },
)
test('SSH Pili · aucune exécution après annulation ou changement de cible', async (t) => {
  const cancelled = await sshRequestPlan(t, { decision: 'cancel' })
  assert.equal(cancelled.outcome.value.status, 'cancelled')
  assert.deepEqual(cancelled.lab.executed, [])
  const changed = await sshRequestPlan(t, {
    before: (f) => {
      f.state.host = 'another-node'
    },
  })
  assert.deepEqual(changed.lab.executed, [])
  assert.equal(changed.history[0].state, 'failed')
})
test('SSH Pili · contrôles indépendants, interruption, échecs et étapes sautées', async (t) => {
  for (const [options, error, count, state] of [
    [{ wrong: true }, 'ssh_mismatch', 2, 'unverified'],
    [{ failAt: 0, code: 7 }, 'ssh_command', 1, 'failed'],
    [{ failAt: 1, code: 2 }, 'ssh_verify', 2, 'unverified'],
    [{ failAt: 0, code: null }, 'unverified', 1, 'uncertain'],
  ]) {
    const { outcome, lab, history } = await sshRequestPlan(t, {
      init: (lab) => Object.assign(lab, options),
    })
    assert.deepEqual(lab.executed, lab.wire.slice(0, count))
    assert.equal(outcome.value.error, error)
    assert.equal(outcome.value.status, 'partial')
    assert.deepEqual(
      outcome.value.reports.map((r) => r.state),
      [state, 'skipped'],
    )
    assert.equal(history[0].state, 'partial')
    if (options.code)
      assert.equal(
        outcome.transcript[0][options.failAt ? 'verify' : 'command'].stderr,
        'private-setting',
      )
  }
})
test('Pili · SSH uniquement retire les outils API et refuse toute autre préparation', async (t) => {
  const lab = shellFixture()
  const f = await setup(t, lab)
  Object.assign(f.body.live, { plans: true, sshOnly: true, names: true, addresses: true })
  for (const patch of [{ only: 121 }, { plans: false }, { inspect: true }, { sshOnly: 1 }])
    assert.equal((await f.ask({ ...f.body, live: { ...f.body.live, ...patch } })).status, 403)
  const count = f.events.commands.length
  f.state.apiDown = true
  f.mock.config.respond = (body) => {
    assert.deepEqual(
      body.tools[0].tools.map((t) => t.name),
      ['prepare_ssh'],
    )
    assert.match(body.instructions, /Mode SSH uniquement/)
    if (!body.input.some((i) => i.type === 'function_call_output'))
      return sse([completed([call('prepare_ct_resource', ram)])])
    return lab.respond(body)
  }
  const { outcomes, last } = await applied(f)
  assert.ok(last.done)
  assert.equal(outcomes.length, 1)
  assert.equal(outcomes[0].value.status, 'verified')
  assert.deepEqual(lab.executed, lab.wire)
  assert.equal(f.state.cfg.memory, 2048)
  assert.ok(!f.events.commands.slice(count).some((cmd) => cmd.includes('pvesh')))
  assert.equal(JSON.parse(f.mock.requests[1].input.at(-1).output).error, 'call_invalid')
})
test('SSH Pili · pas de plan direct, de commande invisible, de lecture seule ni de portée CT', async (t) => {
  const lab = shellFixture()
  const f = await setup(t, lab)
  const input = { action: 'ssh_commands', access: f.access, steps: lab.steps }
  assert.notEqual((await f.request('plan', { family: 'ssh_commands', input })).status, 200)
  f.mock.config.respond = (body) => lab.respond(body)
  for (const choice of [{ plans: false }, { plans: true, only: 121 }, { plans: true, inspect: true }]) {
    const response = await f.ask({ ...f.body, live: { ...f.body.live, ...choice } })
    assert.ok(response.messages.at(-1).error)
    assert.ok(!f.mock.requests.at(-1).tools[0].tools.some((t) => t.name === 'prepare_ssh'))
  }
  f.body.live.plans = true
  for (const patch of [
    { command: 'hidden\u202Evalue' },
    { verify: '' },
    { host: 'another-node' },
    { expected: 0 },
  ]) {
    f.mock.config.respond = () =>
      sse([completed([call('prepare_ssh', { steps: [{ ...lab.steps[0], ...patch }] })])])
    assert.ok((await f.ask()).messages.at(-1).error)
  }
  assert.deepEqual(lab.executed, [])
})
const propose = async (f, name, args, beforeClick, decision = 'apply') => {
  const item = call('prepare_ct_' + name, args)
  const start = f.mock.requests.length
  f.mock.config.respond = (body) =>
    planResult(body) ? finalText('Résultat expliqué.') : sse([completed([item])])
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
  if (result.status === 'verified') {
    assert.match(final.instructions, /Mode administration/)
    assert.match(final.instructions, /Par défaut, chaque nouveau plan demande un nouveau clic/)
    assert.deepEqual(final.tools, f.mock.requests[start].tools)
  } else {
    assert.match(final.instructions, /Mode compte rendu/)
    assert.doesNotMatch(
      final.instructions,
      /Un seul appel de préparation|consulte spontanément|Mode administration|pveplan/,
    )
    assert.equal(final.tools, undefined)
  }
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

test('Pili · APT simule, refuse une nouvelle version et vérifie le CT après accord', async (t) => {
  const f = await setup(t)
  let version = '2.0',
    installed = false,
    change = true,
    mismatch = false
  f.state.service = (cmd) => {
    if (cmd.endsWith('dpkg --audit')) return ['']
    if (cmd.includes('apt-get --simulate'))
      return [
        installed
          ? '0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.'
          : '1 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\nInst my-package [1.0] (' +
            version +
            ' private-setting [amd64])',
      ]
    if (cmd.endsWith('Error-Mode=any update')) {
      if (change) version = '2.1'
      return ['']
    }
    if (cmd.endsWith('--force-confold upgrade')) {
      installed = true
      return ['']
    }
    if (cmd.includes('dpkg-query -W'))
      return ['my-package\tamd64\t' + (mismatch ? '2.2' : version) + '\tinstalled\n']
  }
  const ask = (decision) =>
    propose(
      f,
      'update',
      { target: '121' },
      (plan) => {
        assert.deepEqual(plan.packages, [{ field: 'my-package', before: '1.0', after: version }])
        assert.equal(installed, false)
      },
      decision,
    )
  assert.equal((await ask('cancel')).result.status, 'cancelled')
  assert.equal(
    f.events.commands.some((cmd) => cmd.endsWith(' update')),
    false,
  )
  assert.equal((await ask()).result.error, 'packages_changed')
  assert.equal(installed, false)
  change = false
  const { result } = await ask()
  assert.equal(result.status, 'verified')
  assert.deepEqual(result.observed, { packages: 1 })
  assert.ok(installed)
  installed = false
  mismatch = true
  assert.equal((await ask()).result.status, 'unverified')
  assert.doesNotMatch(JSON.stringify((await f.request('activity')).json), /my-package|private-setting/)
  assert.equal((await propose(f, 'update', { target: '122' })).result.error, 'state')
  assert.equal((await propose(f, 'update', { target: '150' })).result.error, 'unknown_target')
})

async function runTopology(
  t,
  { before, decision = 'apply', args = migration, init, bridge = false, list = true } = {},
) {
  const lab = topologyFixture()
  const f = await setup(t, lab)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  Object.assign(f.body.live, { names: true, addresses: true, plans: true })
  init?.(lab)
  f.mock.config.respond = (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (planResult(body)) return finalText('Résultat du plan')
    const seq = [
      ...(list ? [call('list_networks', {})] : []),
      ...(bridge
        ? [call('prepare_host_bridge', args)]
        : [call('inspect_router', { id: 150 }), call('prepare_router_migration', args)]),
    ]
    return sse([completed([seq[outputs.length]])])
  }
  const response = await f.send('assistant/investigate', f.body, {}, AbortSignal.timeout(20000))
  let plan,
    result,
    inspected,
    buffer = '',
    last
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      const event = last.observation
      if (event?.type === 'result' && event.name === 'inspect_router') inspected = event.value
      if (event?.type === 'plan') {
        plan = event.plan
        assert.deepEqual(lab.writes, [])
        before?.(lab)
        const reply = await f.request(decision, { token: plan.token })
        if (!before) assert.equal(reply.status, 200, JSON.stringify(reply.json))
        assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
      }
      if (event?.type === 'outcome') result = event.value
    }
  }
  assert.ok(last.done, JSON.stringify(last))
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests),
    /fake-transient|fake-lab|demo\.invalid|WAN_GW|vtnet0|private-setting/,
  )
  if (plan) assert.ok(!JSON.stringify(f.mock.requests).includes(plan.token))
  return { lab, f, plan, result, inspected }
}

test('Pili · OPNsense 26.7 retrouve les IP et diagnostique le WAN même sans passerelle', async (t) => {
  const { lab, plan, result, inspected, f } = await runTopology(t, {
    init: (lab) => {
      lab.legacy = true
      lab.noGateway = true
      lab.orphan = true
      lab.vm.net3 = 'virtio=AA:BB:00:00:01:0D'
      lab.interfaces.wan.blockpriv = '1'
    },
  })
  assert.equal(inspected.error, undefined)
  assert.equal(inspected.source, 'overview')
  assert.equal(inspected.firmware, '26.7')
  assert.deepEqual(inspected.fallback, { endpoint: 'interfaces/assignment/pending', http: 404 })
  assert.deepEqual(inspected.wan, {
    nic: 'net1',
    bridge: 'vmbr1',
    ipv4: '192.168.30.2/24',
    blockPrivate: true,
  })
  assert.equal(inspected.lan.ipv4, '10.1.1.1/24')
  assert.deepEqual(inspected.otherLinks, [{ nic: 'net3', interface: 'opt2', issue: 'missing_bridge' }])
  assert.deepEqual(inspected.issues, ['router_readonly', 'router_private', 'router_gateway_missing'])
  assert.equal(inspected.gateway, null)
  assert.equal(inspected.migration, 'blocked')
  assert.equal(plan, undefined)
  assert.equal(result.error, 'router_gateway_missing')
  assert.deepEqual(lab.writes, [])
  assert.match(JSON.stringify(f.mock.requests), /router_gateway_missing/)
})
test('Pili · API de compatibilité, déplacement Proxmox seul si les IP et la passerelle sont déjà en place', async (t) => {
  const init = (lab) => {
    lab.legacy = true
  }
  const refused = await runTopology(t, { init })
  assert.equal(refused.inspected.migration, 'proxmox_only')
  assert.equal(refused.result.error, 'router_readonly')
  assert.deepEqual(refused.lab.writes, [])
  const ok = await runTopology(t, {
    init,
    args: { ...migration, wan: '192.168.30.2/24', gateway: '192.168.30.1' },
  })
  assert.equal(ok.result.status, 'verified', JSON.stringify(ok.result))
  assert.ok(
    ok.lab.writes.length > 0 &&
      ok.lab.writes.every((cmd) => typeof cmd === 'string' && cmd.includes(' set ')),
  )
  assert.equal(ok.plan.changes.length, 4)
  assert.ok(!ok.plan.stages.includes('router_interfaces'))
})
test('API locale OPNsense · erreurs distinctes, aucun repli sur 403 ni sur une file en attente', async (t) => {
  const lab = topologyFixture()
  const f = await setup(t, lab)
  const verify = async () => (await f.request('router-check', {})).json
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  assert.equal((await f.request('router-check', { path: 'anything' })).status, 422)
  assert.equal((await f.request('router-check', { router: 'off' })).status, 422)
  assert.deepEqual(lab.reads, [])
  for (const [path, status, error] of [
    ['interfaces/assignment/pending', 403, 'router_denied'],
    ['interfaces/assignment/get_item/wan', 401, 'router_denied'],
    ['interfaces/assignment/get_item/lan', 404, 'router_endpoint'],
    ['routing/settings/search_gateway', 503, 'router_response'],
  ]) {
    lab.fail = { path, status }
    const data = await verify()
    assert.equal(data.error, error)
    assert.equal(data.http, status)
    assert.equal(data.endpoint, path)
    assert.equal(data.migration, 'blocked')
    assert.ok(!data.fallback)
    assert.doesNotMatch(JSON.stringify(data), /demo\.invalid|fake-|WAN_GW|vtnet|private-setting/)
  }
  assert.ok(!lab.reads.some((v) => v.includes('overview')))
  lab.fail = undefined
  lab.pending = 'lan'
  assert.equal((await verify()).error, 'router_pending')
  lab.pending = null
  assert.equal((await verify()).migration, 'review')
  lab.noGateway = true
  assert.ok((await verify()).issues.includes('router_gateway_missing'))
  lab.legacy = true
  lab.fail = { path: 'core/firmware/info', status: 403 }
  assert.equal((await verify()).wan.ipv4, '192.168.30.2/24')
  lab.fail = undefined
  lab.version = '26.7 private-setting'
  assert.equal((await verify()).firmware, undefined)
  lab.overrides = { wan: { ipaddr: 'dhcp' } }
  assert.equal((await verify()).error, 'router_static')
  lab.overrides = { wan: { ipaddr: '192.0.2.251' } }
  assert.equal((await verify()).error, 'router_overview')
  await f.request('lock')
  assert.equal((await verify()).error, 'locked')
  assert.deepEqual(lab.writes, [])
  assert.deepEqual(f.mock.requests, [])
})
test('Pili · migration coordonnée, deux cartes par MAC, autres réseaux préservés', async (t) => {
  const { plan, result, lab, f } = await runTopology(t)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(plan.changes.length, 6)
  assert.match(lab.vm.net0, /bridge=vmbr1,firewall=1/)
  assert.match(lab.vm.net1, /bridge=vmbr0,rate=4/)
  assert.match(lab.vm.net2, /bridge=vmbr3/)
  assert.match(lab.ct.net0, /bridge=vmbr1,ip=10.1.1.2\/24/)
  assert.match(lab.archive.net0, /bridge=vmbr1,ip=dhcp/)
  assert.equal(lab.interfaces.wan.ipaddr, migration.wan)
  assert.equal(lab.gateway.gateway, migration.gateway)
  assert.equal((await f.request('activity')).json.items[0].state, 'done')
})
test('Pili · migration interrompue au premier CT sans réponse de sa passerelle', async (t) => {
  const { result, lab, f } = await runTopology(t, { init: (lab) => (lab.lost = true) })
  assert.equal(result.error, 'router_connectivity', JSON.stringify(result))
  assert.ok(result.cleanup)
  assert.ok(result.reports.some((r) => r.state === 'restored'))
  assert.match(lab.vm.net0, /bridge=vmbr2/)
  assert.match(lab.vm.net1, /bridge=vmbr1/)
  assert.match(lab.ct.net0, /bridge=vmbr2/)
  assert.match(lab.archive.net0, /bridge=vmbr0/)
  assert.equal(lab.interfaces.wan.ipaddr, '192.168.30.2/24')
  assert.equal(lab.gateway.gateway, '192.168.30.1')
  assert.equal((await f.request('activity')).json.items[0].state, 'failed')
})
test('Pili · signale une restauration partielle si la carte VM ne peut pas être rétablie', async (t) => {
  const { result, f } = await runTopology(t, {
    init: (lab) => {
      lab.lost = true
      lab.failRestore = true
    },
  })
  assert.equal(result.status, 'partial')
  assert.ok(result.reports.some((r) => r.state === 'rollback_failed' && r.ref === 'VM 150'))
  assert.equal((await f.request('activity')).json.items[0].state, 'partial')
})
test('Pili · migration refusée sur conflit, annulation et configuration périmée', async (t) => {
  for (const options of [
    { args: { ...migration, wan: '192.0.2.250/24' } },
    { decision: 'cancel' },
    {
      args: { ...migration, wan: '192.168.1.251/24', gateway: '192.168.1.1' },
      init: (lab) => (lab.interfaces.wan.blockpriv = '1'),
    },
    {
      init: (lab) =>
        (lab.archive.net0 = lab.archive.net0.replace('ip=dhcp', 'ip=10.1.1.2/24,gw=10.1.1.1')),
    },
    { before: (lab) => (lab.ct.digest = '9'.repeat(40)) },
    { init: (lab) => (lab.bridges[1].bridge_ports = 'eno1') },
  ]) {
    const { result, lab } = await runTopology(t, options)
    assert.deepEqual(lab.writes, [])
    assert.ok(['refused', 'cancelled', 'failed'].includes(result.status))
  }
})
test('Pili · bridge privé en attente sans rechargement du réseau de gestion', async (t) => {
  const { result, lab } = await runTopology(t, { bridge: true, args: { bridge: 'vmbr5' } })
  assert.ok(result.pending)
  assert.equal(lab.writes.length, 1)
  assert.match(lab.writes[0], /pvesh create .*--type bridge --iface 'vmbr5' --autostart 1$/)
  assert.doesNotMatch(lab.writes[0], /--bridge_ports/)
})

test('Pili · après un refus d’écriture, relecture puis alternative SSH et mémoire du fil', async (t) => {
  const f = await setup(t, topologyFixture())
  Object.assign(f.body.live, { names: true, plans: true })
  const service = f.state.service
  let attempts = 0
  const commands = []
  f.state.service = (cmd, input) => {
    if (cmd.startsWith('/usr/bin/pvesh create ')) {
      attempts++
      return ['', 1]
    }
    if (cmd === '/bin/cat /proc/sys/kernel/hostname') return [f.state.host + '\n']
    if (cmd.startsWith('/bin/bash ')) {
      commands.push(cmd)
      return ['']
    }
    return service(cmd, input)
  }
  const step = {
    effect: 'Créer le bridge isolé sur le nœud simulé.',
    command: 'lab-bridge create vmbr27',
    verify: 'lab-bridge check vmbr27',
    expected: null,
  }
  f.mock.config.respond = (body) => {
    const last = planResult(body)
    if (!last) return sse([completed([call('prepare_host_bridge', { bridge: 'vmbr27' })])])
    if (last.action === 'host_bridge') {
      assert.equal(last.phase, 'execute')
      assert.equal(last.status, 'failed')
      assert.equal(last.error, 'edit')
      assert.equal(last.observed.networkUnchanged, true)
      assert.equal(last.alternative, 'prepare_ssh')
      assert.match(body.instructions, /Privilégie directement prepare_ssh/)
      assert.ok(!body.tools[0].tools.some((t) => t.name === 'prepare_host_bridge'))
      return sse([completed([call(last.alternative, { steps: [step] })])])
    }
    return finalText('Fin.')
  }
  const decisions = []
  const { outcomes, last } = await applied(f, {
    async onPlan(plan) {
      assert.equal(commands.length, 0)
      decisions.push(plan.action)
      await f.request('apply', {
        token: plan.token,
        approval: decisions.length === 1 ? 'delegate' : undefined,
      })
    },
  })
  assert.ok(last.done)
  assert.deepEqual(decisions, ['host_bridge', 'ssh_commands'])
  assert.equal(attempts, 1)
  assert.equal(commands.length, 2)
  assert.deepEqual(
    outcomes.map(({ value }) => value.status),
    ['failed', 'verified'],
  )
  assert.equal(
    f.events.commands.filter((cmd) => cmd === 'test ! -e /etc/network/interfaces.new').length,
    3,
  )
  const profile = (await savedChat(f)).turns[0].planProfile
  assert.ok(profile)
  f.mock.config.respond = () => finalText('Lecture.')
  const recall = async (data = f.body) => {
    const r = await f.ask(data)
    assert.ok(r.messages.at(-1).done)
    const sent = f.mock.requests.at(-1)
    assert.ok(!JSON.stringify(sent).includes(profile))
    assert.ok(!JSON.stringify(sent).includes(step.command))
    return JSON.parse(sent.input.at(-2).content.split('\n')[1]).recentPlans
  }
  // No model text supplied, including after the eco mode history would have scrolled off.
  for (let i = 0; i < 7; i++) {
    const recent = await recall()
    assert.deepEqual(
      recent.map((p) => [p.tool, p.status, p.error]),
      [
        ['prepare_host_bridge', 'failed', 'edit'],
        ['prepare_ssh', 'verified', undefined],
      ],
    )
    assert.match(f.mock.requests.at(-1).instructions, /Privilégie directement prepare_ssh/)
  }
  assert.equal(await recall({ ...f.body, includeHistory: false }), undefined)
  for (const patch of [{ names: false }, { plans: false }, { only: 121 }]) {
    assert.equal(await recall({ ...f.body, live: { ...f.body.live, ...patch } }), undefined)
  }
  assert.equal(await recall({ ...f.body, fresh: true }), undefined)
  assert.doesNotMatch(f.mock.requests.at(-1).instructions, /Privilégie directement prepare_ssh/)
})
test('Pili · aucune alternative en cas de refus de droits, changement concurrent ou écriture incertaine', async (t) => {
  for (const mode of ['pending', 'changed', 'denied', 'unknown']) {
    const lab = topologyFixture()
    const f = await setup(t, lab)
    Object.assign(f.body.live, { names: true, plans: true })
    const service = f.state.service
    f.state.service = (cmd, input) => {
      if (cmd.startsWith('/usr/bin/pvesh create ')) {
        if (mode === 'pending') lab.staged = true
        if (mode === 'changed') lab.bridges[0].bridge_ports = 'eno1'
        if (mode === 'unknown') f.state.apiDown = true
        return ['', 1]
      }
      return service(cmd, input)
    }
    if (mode === 'denied') f.state.stderr = 'Permission denied'
    f.mock.config.respond = (body) =>
      planResult(body)
        ? finalText('Arrêt.')
        : sse([completed([call('prepare_host_bridge', { bridge: 'vmbr92' })])])
    const { outcomes } = await applied(f)
    assert.equal(outcomes.length, 1)
    assert.equal(outcomes[0].value.status, 'failed')
    assert.equal(outcomes[0].value.alternative, undefined)
    assert.equal(f.mock.requests.at(-1).tools, undefined)
  }
})
test('Pili · le même réseau présenté dans un autre ordre conserve le plan de bridge', async (t) => {
  const { result, lab } = await runTopology(t, {
    bridge: true,
    args: { bridge: 'vmbr5' },
    before: (lab) => lab.bridges.reverse(),
  })
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.ok(result.pending)
  assert.equal(lab.writes.length, 1)
})

test('Pili · préparation directe du bridge avec relecture automatique du nœud', async (t) => {
  const { result, lab, f } = await runTopology(t, {
    bridge: true,
    args: { bridge: 'vmbr5' },
    list: false,
  })
  assert.equal(result.status, 'verified')
  assert.equal(lab.writes.length, 1)
  const reads = f.events.commands.filter(
    (cmd) => cmd.includes(" get '/nodes/") && cmd.includes("/network'"),
  )
  assert.equal(reads.length, 3)
})

test('Pili · un vrai changement du réseau invalide le plan de bridge sans écriture', async (t) => {
  for (const [field, next, reason] of [
    ['bridge_ports', 'eth1', 'host_ports'],
    ['type', 'OVSBridge', 'host_interfaces'],
    ['cidr', '192.0.2.18/24', 'host_addresses'],
    ['gateway6', '2001:db8::1', 'host_addresses'],
  ]) {
    const { result, lab, f } = await runTopology(t, {
      bridge: true,
      args: { bridge: 'vmbr5' },
      before: (lab) => {
        lab.bridges[0][field] = next
        lab.bridges.reverse()
      },
    })
    assert.equal(result.status, 'failed')
    assert.equal(result.error, 'stale')
    assert.equal(result.reason, reason)
    assert.deepEqual(lab.writes, [])
    const entry = (await f.request('activity')).json.items[0]
    assert.equal(entry.error, 'stale')
    assert.equal(entry.detail, reason)
    const { turns } = await (
      await f.send('assistant/memory', { version: f.body.version, scope: f.body.scope, action: 'read' })
    ).json()
    assert.equal(turns.at(-1).operations[0].reason, reason)
    assert.match(f.mock.requests.at(-1).instructions, /relecture automatique/)
    assert.ok(!JSON.stringify([entry, turns, f.mock.requests]).includes(next))
  }
})

test('Pili · nom de bridge déjà utilisé ou modifications réseau en attente', async (t) => {
  for (const [bridge, staged, error] of [
    ['vmbr1', false, 'pve_bridge_exists'],
    ['vmbr5', true, 'router_pending'],
  ]) {
    const { plan, result, lab } = await runTopology(t, {
      bridge: true,
      args: { bridge },
      init: (lab) => (lab.staged = staged),
    })
    assert.equal(plan, undefined)
    assert.equal(result.error, error)
    assert.deepEqual(lab.writes, [])
  }
})

test('Pili · nom local, plan exact, accord unique de l’onglet, relecture puis ajout relatif', async (t) => {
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
  const { turns } = await (
    await f.send('assistant/memory', { version: f.body.version, scope: f.body.scope, action: 'read' })
  ).json()
  const ct = turns.at(-1).ct
  assert.equal(ct.id, 121)
  assert.match(ct.ref, /^[0-9a-f]{64}$/)
  assert.deepEqual(Object.keys(ct).sort(), ['id', 'ref'])
  f.body.live.previous = ct.id
  f.body.live.previousRef = 'a'.repeat(64)
  assert.equal(
    (await propose(f, 'resource', { ...ram, target: '@previous' })).result.error,
    'unknown_target',
  )
  f.body.live.previousRef = ct.ref
  f.body.question = 'Et donne-lui aussi deux cœurs supplémentaires.'
  const second = await propose(f, 'resource', {
    target: '@previous',
    field: 'cores',
    mode: 'add',
    value: 2,
  })
  assert.deepEqual(second.plan.changes, [{ field: 'cores', before: 3, after: 5 }])
  assert.deepEqual(second.result.observed, { cores: 5 })
  assert.ok(!JSON.stringify(f.mock.requests).includes(ct.ref))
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
  assert.equal(memory.turns.length, 3)
  assert.equal(memory.turns[1].ct, undefined)
  assert.deepEqual(memory.turns[2].ct, ct)
  assert.ok(!JSON.stringify(memory).includes(plan.token))
  assert.doesNotMatch(JSON.stringify(memory), /function_call|stages|observed/)
})

test('Pili · alimentation, swap nul, démarrage automatique, snapshot et clone vérifiés', async (t) => {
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

test('Pili · annulation, péremption de la configuration, erreur filtrée et résultat incertain', async (t) => {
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

test('Pili · levée des ambiguïtés et validations métier avant présentation', async (t) => {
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

test('Pili · pas de plan en lecture seule, via texte, appels multiples ou paramètres injectés', async (t) => {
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

test('Pili · un accord reçu à temps reste valable pendant les contrôles du plan', async (t) => {
  const f = await setup(t)
  let shifted = false
  const { result, reply, plan } = await propose(f, 'resource', ram, (p) => {
    f.state.beforeCommand = async () => {
      if (shifted) return
      shifted = true
      t.mock.method(Date, 'now', () => p.expires + 1)
    }
  })
  assert.ok(shifted)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(reply.status, 200)
  assert.equal(f.state.cfg.memory, 4096)
  assert.equal((await f.request('apply', { token: plan.token })).json.error, 'plan')
})
test('Pili · jeton périmé, y compris si l’horloge avance avant le clic', async (t) => {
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

test('Pili · fermeture de la conversation invalide le plan en attente', async (t) => {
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

test('Pili · perte du profil avant le clic ou juste avant l’écriture', async (t) => {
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

test('Pili · mêmes zones dans la fiche et les outils, consentement isolé et recherches successives', async (t) => {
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

test('Pili · le périmètre CT et les paramètres réseau sont contrôlés côté serveur', async (t) => {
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

test('Pili · comparer une carte de CT et une zone vide, sans action ni nouvelle collecte globale', async (t) => {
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

async function apiRouter(t, steps, options = {}) {
  const lab = Object.assign(routerFixture(), options)
  const f = await setup(t, lab)
  await f.request('create', { password: randomUUID() })
  await f.send('opnsense/save', login)
  Object.assign(f.body.live, { plans: true, names: true, addresses: true })
  f.mock.config.respond = routerConversation(steps)
  return { lab, f }
}
const addPort = (args = assignment) => ['prepare_opnsense_interface', args]
test('API OPNsense · découverte, port libre, accord unique, apply et identifiant relu', async (t) => {
  const { f, lab } = await apiRouter(t, [
    ['discover_opnsense_api', { query: 'interfaces/assignment', offset: 0 }],
    ['read_opnsense_api', { path: 'interfaces/assignment/get_item', offset: 0 }],
    ['inspect_opnsense_interfaces', {}],
    addPort(),
  ])
  let reviewed
  const { outcomes, last } = await applied(f, {
    onPlan: async (plan) => {
      assert.equal(lab.writes.length, 0)
      reviewed = plan
      await f.request('apply', { token: plan.token })
    },
  })
  assert.equal(outcomes[0]?.value.status, 'verified', JSON.stringify(last))
  assert.equal(reviewed.action, 'opnsense_api')
  assert.deepEqual(
    reviewed.api.map((s) => s.path),
    lab.writes.map((s) => s.path),
  )
  assert.deepEqual(outcomes[0].value.observations, [
    { index: 1, value: 'opt7' },
    { index: 2, value: 'ok' },
  ])
  assert.deepEqual(lab.writes[0].body.interface, {
    if: 'vtnet2',
    descr: 'Atelier',
    lock: '1',
    enable: '1',
    type4: 'staticv4',
    ipaddr: '192.0.2.1/24',
  })
  assert.equal(lab.pending, false)
  const sent = JSON.stringify(f.mock.requests)
  assert.match(sent, /Port 2/)
  assert.match(sent, /assignment\/add_item/)
  assert.ok(!sent.includes(login.secret) && !sent.includes(login.key) && !sent.includes('do-not-share'))
  const journal = JSON.stringify((await f.request('activity')).json)
  assert.doesNotMatch(journal, /vtnet2|Atelier|192\.0\.2\.1/)
})
test('API OPNsense · modèle 26.7 initial, affectation seule sans reconfigure ni réglage inventé', async (t) => {
  const { f, lab } = await apiRouter(t, [addPort({ ...assignment, enabled: false, ipv4: null })], {
    legacy: true,
  })
  const { outcomes } = await applied(f)
  assert.equal(outcomes[0].value.status, 'verified')
  assert.deepEqual(lab.writes, [
    {
      path: 'interfaces/assignment/add_item',
      body: { interface: { if: 'vtnet2', descr: 'Atelier', lock: '1' } },
    },
  ])
  assert.equal(outcomes[0].value.observations[0].value, 'opt7')
})
test('API OPNsense · absence, refus, réglages indisponibles, port occupé et file existante', async (t) => {
  for (const [options, error] of [
    [{ fail: { path: 'get_item', status: 404 } }, 'router_endpoint'],
    [{ fail: { path: 'pending', status: 403 } }, 'router_denied'],
    [{ fail: { path: 'pending', status: 404 } }, 'router_endpoint'],
    [{ legacy: true }, 'router_settings'],
    [{ pending: true }, 'router_pending'],
    [{ rows: [{ identifier: 'wan', if: assignment.device }] }, 'router_device'],
  ]) {
    const { lab, f } = await apiRouter(t, [addPort()], options)
    const r = await f.ask(f.body)
    assert.match(r.text, new RegExp(error))
    assert.equal(lab.writes.length, 0)
  }
})
test('API OPNsense · annulation ou modification pendant le clic, aucune écriture', async (t) => {
  for (const decision of ['cancel', 'apply']) {
    const { lab, f } = await apiRouter(t, [addPort()])
    const { outcomes } = await applied(f, {
      onPlan: async (plan) => {
        lab.rows.push({ identifier: 'opt8', if: 'vtnet3', descr: 'New' })
        await f.request(decision, { token: plan.token })
      },
    })
    assert.equal(outcomes[0].value.status, decision === 'cancel' ? 'cancelled' : 'failed')
    assert.equal(lab.writes.length, 0)
  }
})
test('API OPNsense · concurrent, réponse perdue ou relecture incorrecte, aucun second ajout', async (t) => {
  for (const mode of ['concurrent', 'lost', 'mismatch']) {
    const { lab, f } = await apiRouter(t, [addPort()], { [mode]: true })
    const { outcomes } = await applied(f)
    assert.equal(outcomes[0].value.status, 'partial')
    assert.equal(lab.writes.length, mode === 'mismatch' ? 2 : 1)
    assert.equal(lab.writes.filter((s) => s.path.endsWith('add_item')).length, 1)
  }
})
const addSubnet = {
  path: 'kea/dhcpv4/add_subnet',
  body: JSON.stringify({ subnet4: { subnet: '192.0.2.0/24' } }),
  effect: 'Ajouter un sous-réseau DHCP.',
  verify: {
    path: 'kea/dhcpv4/search_subnet',
    where: [{ name: 'subnet', value: '192.0.2.0/24' }],
    field: '',
    test: 'present',
    expected: null,
  },
}
test('API OPNsense · POST générique Kea, présence contrôlée et faux succès détecté', async (t) => {
  for (const noChange of [false, true]) {
    const { lab, f } = await apiRouter(t, [['prepare_opnsense_api', { steps: [addSubnet] }]], {
      noChange,
    })
    const { outcomes } = await applied(f)
    assert.equal(outcomes[0].value.status, noChange ? 'partial' : 'verified')
    assert.equal(lab.writes.length, 1)
    assert.equal(lab.writes[0].body.subnet4.subnet, '192.0.2.0/24')
  }
})
test('API OPNsense · catalogue paginé et clôture des méthodes, chemins et champs privés', async () => {
  const all = await inspectOpnsense({}, 'discover_opnsense_api', { query: '', offset: 0 })
  assert.ok(all.total > 80 && all.next === 80)
  for (const path of [
    'https://example.test/evil',
    'core/backup/download',
    'interfaces/assignment/get_item/../wan',
    'interfaces/assignment/get_item/wan?x=1',
    'interfaces/assignment/get_item/%2f',
    'interfaces/assignment/add_item',
    'kea/dhcpv4/add_subnet',
    'kea/dhcpv4/search_subnet/extra',
    'non/existing/path',
  ]) {
    assert.ok(!validRouterRead('read_opnsense_api', { path, offset: 0 }), path)
  }
  for (const step of [
    { body: '{"x":{"password":"abc"}}' },
    { body: '{"__proto__":{}}' },
    { path: 'kea/dhcpv4/search_subnet' },
    { verify: { ...addSubnet.verify, path: 'interfaces/assignment/search_item' } },
  ]) {
    assert.ok(!validRouterPlan({ steps: [{ ...addSubnet, ...step }] }))
  }
})

test('API native · capacités publiées et pages suivantes au-delà de 256 ressources', async (t) => {
  const lab = apiFixture()
  lab.children = Array.from({ length: 270 }, (_, i) => ({
    name: 'resource' + i,
    capabilities: i === 269 ? '-rwcd' : 'Dr---',
  }))
  lab.children.unshift({ name: 'access', capabilities: 'Dr---' })
  const f = await setup(t, lab)
  Object.assign(f.body.live, { names: true, addresses: true })
  const pages = []
  f.mock.config.respond = (body) => {
    if (body.input.at(-1).type === 'function_call_output') {
      const value = JSON.parse(body.input.at(-1).output)
      pages.push(value)
      if (!value.next) return finalText('Catalogue parcouru.')
    }
    return sse([
      completed([
        call('discover_proxmox_api', { path: '@node', children: true, offset: pages.at(-1)?.next ?? 0 }),
      ]),
    ])
  }
  await f.ask(f.body)
  assert.deepEqual(
    pages.map((p) => p.next),
    [128, 256, null],
  )
  assert.equal(pages.flatMap((p) => p.children).length, 270)
  assert.deepEqual(pages[0].childMethods.resource0, ['GET'])
  assert.deepEqual(pages[2].childMethods.resource269, ['GET', 'PUT', 'POST', 'DELETE'])
  assert.ok(!pages[0].children.includes('access'))
})

test('API OPNsense · mise à jour et application groupées, contrôle de la file et relecture finale', async (t) => {
  const base = 'interfaces/assignment/'
  const steps = [
    {
      path: base + 'set_item/lan',
      body: JSON.stringify({ interface: { descr: 'Local' } }),
      effect: 'Renommer le réseau.',
      verify: {
        path: base + 'get_item/lan',
        field: 'interface.descr',
        where: [],
        test: 'equals',
        expected: 'Local',
      },
    },
    {
      path: base + 'reconfigure',
      body: '{}',
      effect: 'Appliquer les changements.',
      verify: { path: base + 'pending', field: 'status', where: [], test: 'equals', expected: 'ok' },
    },
  ]
  for (const mode of ['ok', 'concurrent', 'notApplied']) {
    const { lab, f } = await apiRouter(t, [['prepare_opnsense_api', { steps }]], { [mode]: true })
    const { outcomes } = await applied(f)
    assert.equal(
      outcomes[0]?.value.status,
      mode === 'ok' ? 'verified' : 'partial',
      JSON.stringify(outcomes),
    )
    assert.equal(lab.writes.length, mode === 'concurrent' ? 1 : 2)
  }
})
