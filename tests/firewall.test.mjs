import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { piliFixture } from './pili-fixture.mjs'
import { mockFilters, edit, allow, connectFilters } from './firewall-fixture.mjs'
import { validFirewall } from '../server/firewall-plan.mjs'
import { fields, firewallView } from '../server/firewall-read.mjs'

async function setup(t) {
  const net = mockFilters(),
    f = await piliFixture(net.send)
  t.after(() => f.close())
  net.configure(f)
  const access = await connectFilters(f)
  const read = async (id = 121, router) => (await f.request('firewall', { access, id, router })).json
  const review = async (steps, data, id = 121) => {
    const version = (data ?? (await read(id))).version
    return (
      await f.request('plan', {
        family: 'firewall',
        input: { access, id, version, action: 'firewall', steps },
      })
    ).json
  }
  const apply = async (p) => {
    assert.ok(p.token, JSON.stringify(p))
    return (await f.request('apply', { token: p.token })).json
  }
  return { ...net, f, read, review, apply, access }
}
const opn = { ...allow, action: 'pass', interface: 'lan' }

test('Pare-feu · compteurs PF séparés des versions et de la preuve de connectivité', async (t) => {
  const c = await setup(t)
  const data = await c.read()
  const row = data.rules.find((r) => r.origin === 'api')
  assert.deepEqual(row.runtime, { pfRules: 2, packets: 9 })
  assert.equal(data.limits.runtime, 'partial')
  assert.equal(data.limits.connectivity, 'not_tested')
  assert.equal(data.rules.find((r) => r.origin === 'legacy').runtime, undefined)
  const plan = await c.review([edit('opnsense', 'disable', row.ref)], data)
  c.cfg.packets = 20
  const next = await c.read()
  assert.equal(next.version, data.version)
  assert.equal(next.rules.find((r) => r.origin === 'api').runtime.packets, 20)
  c.cfg.pfRules = 0
  assert.equal((await c.read()).limits.runtime, 'not_verified')
  assert.equal((await c.apply(plan)).status, 'verified')
})
test('Pare-feu · création sur VM, résolution locale du CT pair et refus si son adresse change', async (t) => {
  const c = await setup(t)
  const steps = [edit('guest', 'create', '', { ...allow, source: '@121/net0' })]
  const p = await c.review(steps, undefined, 150)
  assert.equal(p.kind, 'VM')
  assert.match(p.changes[0].after, /10\.1\.1\.2.*192\.0\.2\.3/)
  c.f.state.cfg.net0 = c.f.state.cfg.net0.replace('10.1.1.2/', '10.1.1.8/')
  assert.equal((await c.apply(p)).error, 'ambiguous_address')
  assert.deepEqual(c.writes, [])
  c.f.state.cfg.net0 = c.f.state.cfg.net0.replace('10.1.1.8/', '10.1.1.2/')
  const result = await c.apply(await c.review(steps, undefined, 150))
  assert.equal(result.status, 'verified')
  assert.equal(c.guest[0].source, '10.1.1.2')
  assert.equal(c.guest[0].dest, '192.0.2.3')
})
test('Pare-feu · API en snake_case, réutilisation et suppression conditionnelle d’un alias hôte', async (t) => {
  const c = await setup(t)
  c.cfg.snake = true
  const v = await c.read()
  const web = v.aliases.find((a) => a.name === 'web')
  const result = await c.apply(
    await c.review([edit('opnsense', 'create', '', { ...opn, destination: web.ref })], v),
  )
  assert.equal(result.status, 'verified')
  assert.equal(c.rules.at(-1).destination_net, 'web')
  assert.equal(c.aliases.length, 2)
  const created = await c.apply(
    await c.review([
      edit('alias', 'create', '', { name: 'guest_test', members: '192.0.2.2,192.0.2.3' }),
    ]),
  )
  const removed = await c.apply(await c.review([edit('alias', 'delete', created.reports[0].result)]))
  assert.equal(removed.status, 'verified')
  assert.deepEqual(c.writes, ['add_rule', 'apply', 'add_item', 'reconfigure', 'del_item', 'reconfigure'])
})
test('Pare-feu · refus de remplacer des membres quand la liste affichée est tronquée', async (t) => {
  const c = await setup(t)
  c.aliases[0].content = Array.from({ length: 65 }, (_, i) => '192.0.2.' + (i + 1)).join(',')
  const v = await c.read()
  const a = v.aliases.find((x) => x.name === 'web')
  assert.equal(a.members.length, 64)
  assert.equal(a.partial, true)
  assert.equal(a.editable, false)
  assert.equal(
    (await c.review([edit('alias', 'update', a.ref, { members: '@net0' })], v)).error,
    'firewall_readonly',
  )
  assert.deepEqual(c.writes, [])
})
test('Pare-feu · aucune position explicite si le modèle du filtre ne publie pas de séquence', async (t) => {
  const c = await setup(t)
  delete c.rules[0].sequence
  const data = await c.read()
  assert.equal(data.levels.opnsense.sequence, false)
  const ref = data.rules.find((r) => r.origin === 'api').ref
  assert.equal(
    (await c.review([edit('opnsense', 'move', ref, { position: 7 })], data)).error,
    'firewall_readonly',
  )
  const result = await c.apply(await c.review([edit('opnsense', 'disable', ref)], data))
  assert.equal(result.status, 'verified')
  assert.deepEqual(c.writes, ['setRule', 'apply'])
})
test('Pare-feu · annulation, changement de session OPNsense et transport sans voie directe', async (t) => {
  const c = await setup(t)
  const p = await c.review([edit('guest', 'create', '', allow)])
  await c.f.request('cancel', { token: p.token })
  assert.equal((await c.apply(p)).error, 'plan')
  const other = await c.review([edit('opnsense', 'create', '', opn)])
  // Same node, but the filters were read through another OPNsense session.
  await connectFilters(c.f)
  assert.equal((await c.apply(other)).error, 'stale')
  assert.deepEqual(c.writes, [])
})
test('Pare-feu · champs sélectionnés, alias cycliques, défauts et adresses retirées', () => {
  const selected = { tcp: { value: 'TCP', selected: '1' }, udp: { selected: '0' } }
  assert.deepEqual(
    fields({
      protocol: selected,
      content: { '10.1.1.2': { selected: 1 }, '10.1.1.3': { selected: 0 } },
    }),
    { protocol: 'tcp', content: '10.1.1.2' },
  )
  const opnsense = {
    interfaces: ['lan'],
    rules: [],
    aliases: ['a', 'b'].map((name, i) => ({
      kind: 'api',
      ref: 'A' + i,
      raw: { name, type: 'host', enabled: '1', content: i ? 'a' : 'b,10.1.1.2' },
    })),
  }
  const snapshot = {
    id: 121,
    kind: 'CT',
    layers: { guest: { options: {}, sets: [], aliases: [], rules: [] }, opnsense },
    groups: [],
    cards: [],
    issues: {},
  }
  const v = firewallView(snapshot, { addresses: false, names: true, sensitive: (v) => v === 'a' })
  assert.equal(v.levels.guest.enabled, false)
  assert.equal(v.levels.guest.in, 'DROP')
  assert.equal(v.levels.guest.out, 'ACCEPT')
  assert.equal(v.aliases[0].partial, true)
  assert.equal(v.aliases[0].name, 'A0')
  assert.doesNotMatch(JSON.stringify(v), /10\.1\.1\.2/)
})
test('Pare-feu · pas de rechargement implicite si une écriture du lot OPNsense reste incertaine', async (t) => {
  const c = await setup(t)
  const p = await c.review([
    edit('alias', 'create', '', { name: 'host_test', members: '@net0' }),
    edit('opnsense', 'create', '', opn),
  ])
  c.cfg.drop = 'addRule'
  const result = await c.apply(p)
  assert.equal(result.status, 'partial')
  assert.deepEqual(c.writes, ['addItem', 'addRule', 'delItem'])
  assert.deepEqual(
    result.reports.map((r) => r.state),
    ['reload_unverified', 'uncertain'],
  )
})

test('Pare-feu · couches, dépendances, héritage, IPSet, VM et sources partielles', async (t) => {
  const c = await setup(t)
  const v = await c.read()
  assert.equal(v.levels.guest.in, 'DROP')
  assert.equal(v.levels.node.service, 'active')
  assert.equal(v.levels.opnsense.legacy, 'visible_partial')
  assert.equal(v.limits.connectivity, 'not_tested')
  const legacy = v.rules.find((r) => r.origin === 'legacy')
  assert.ok(!legacy.editable)
  assert.deepEqual(legacy.match.destination, ['net0'])
  const web = v.aliases.find((a) => a.name === 'web')
  assert.deepEqual(web.reusableFor, ['net0'])
  assert.equal(web.references.length, 2)
  assert.deepEqual(v.rules.find((r) => r.origin === 'api').match.destination, ['net0'])
  assert.deepEqual(v.rules.find((r) => r.layer === 'group').match.source, ['net0'])
  assert.deepEqual(v.rules[1].match.source, ['net0'])
  assert.equal((await c.review([edit('alias', 'delete', web.ref)], v)).error, 'alias_in_use')
  assert.equal((await c.review([edit('opnsense', 'enable', legacy.ref)], v)).error, 'firewall_readonly')
  c.cfg.missing = 'node'
  c.cfg.denied = 'filter'
  const vm = await c.read(150)
  assert.equal(vm.kind, 'VM')
  assert.equal(vm.limits['opnsense.rules'], 'denied')
  assert.equal(vm.levels.node.count, null)
  assert.equal(vm.levels.guest.count, 2)
  assert.deepEqual(vm.cards[0].addresses, ['192.0.2.3'])
  assert.deepEqual(c.writes, [])
})
test('Pare-feu · un plan sur trois niveaux, règle insérée désactivée et relue, jeton lié et consommé', async (t) => {
  const c = await setup(t)
  const p = await c.review([
    edit('alias', 'create', '', { name: 'ct_web', members: '@net0' }),
    edit('opnsense', 'create', '', { ...opn, destination: 'ct_web', position: 3 }),
    edit('guest', 'create', '', { ...allow, position: 2 }),
    edit('node', 'create', '', { ...allow, interface: 'vmbr0' }),
    edit('datacenter', 'create', '', { ...allow, interface: 'vmbr0' }),
  ])
  assert.equal(p.changes?.length, 5, JSON.stringify(p))
  assert.deepEqual(c.writes, [])
  assert.equal(
    (await c.f.request('apply', { token: p.token }, { 'x-pivert-tab': randomUUID() })).json.error,
    'plan',
  )
  const result = await c.apply(p)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(c.guest[2].dport, '5432')
  assert.equal(c.guest[2].enable, '1')
  assert.equal(c.aliases.at(-1).content, '10.1.1.2')
  assert.equal(c.rules.at(-1).destination_net, 'ct_web')
  assert.deepEqual(c.writes.slice(-2), ['reconfigure', 'apply'])
  assert.equal((await c.apply(p)).error, 'plan')
  const live = await c.read()
  for (const r of result.reports)
    assert.ok([...live.rules, ...live.aliases].some((item) => item.ref === r.result))
  const activity = (await c.f.request('activity', {})).json.items[0]
  assert.equal(activity.state, 'done')
  assert.equal(activity.reports.length, 5)
  assert.doesNotMatch(JSON.stringify(activity), /10\.1\.1\.2|REDACT_ME|ct_web|demo.invalid/)
})
test('Pare-feu · édition et suppression de règles tierces, déplacement, activation et désactivation', async (t) => {
  const c = await setup(t)
  for (const [op, values] of [
    ['disable', {}],
    ['enable', {}],
    ['update', { destination: '192.0.2.6' }],
    ['move', { position: 0 }],
    ['delete', {}],
  ]) {
    const data = await c.read()
    const g = data.rules.find((r) => r.layer === 'guest' && r.action === 'DROP')
    const o = data.rules.find((r) => r.origin === 'api')
    const p = await c.review(
      [
        edit('guest', op, g.ref, values),
        edit('opnsense', op, o.ref, op === 'move' ? { position: 6 } : values),
      ],
      data,
    )
    const result = await c.apply(p)
    assert.equal(result.status, 'verified', JSON.stringify(result))
    if (op === 'move') {
      assert.equal(c.guest[0].dest, '192.0.2.6')
      assert.equal(c.rules[0].sequence, '6')
    }
  }
  assert.equal(c.rules.length, 0)
  assert.equal(c.guest.length, 1)
})
test('Pare-feu · changement externe, troncature API et refus avant écriture', async (t) => {
  const c = await setup(t)
  const v = await c.read()
  const p = await c.review([edit('guest', 'disable', v.rules[1].ref)], v)
  c.rules[0].destination_port = '8443'
  assert.equal((await c.apply(p)).error, 'stale')
  assert.equal((await c.review([edit('guest', 'disable', v.rules[1].ref)], v)).error, 'stale')
  c.cfg.truncated = true
  const partial = await c.read()
  assert.equal(partial.limits['opnsense.rules'], 'partial')
  assert.equal(
    (await c.review([edit('opnsense', 'create', '', opn)], partial)).error,
    'firewall_unavailable',
  )
  assert.deepEqual(c.writes, [])
})
test('Pare-feu · échec du rechargement, compensation inverse vérifiée et journal', async (t) => {
  const c = await setup(t)
  const v = await c.read()
  const a = v.aliases.find((a) => a.name === 'web')
  const p = await c.review(
    [
      edit('guest', 'create', '', { ...allow, position: 1 }),
      edit('alias', 'update', a.ref, { members: '10.0.2.1' }),
      edit('opnsense', 'disable', v.rules.find((r) => r.origin === 'api').ref),
    ],
    v,
  )
  assert.ok(p.changes[1].field.includes('↔'))
  c.cfg.reloadError = true
  const result = await c.apply(p)
  assert.equal(result.status, 'failed', JSON.stringify(result))
  assert.ok(result.reports.every((r) => r.state === 'restored'))
  assert.equal(c.aliases[0].content, '10.1.1.2')
  assert.equal(c.guest.length, 2)
  assert.equal(c.rules[0].enabled, '1')
  const item = (await c.f.request('activity', {})).json.items[0]
  assert.ok(item.steps.some((s) => s.name === 'rollback'))
  assert.equal(item.state, 'failed')
})
test('Pare-feu · réponse perdue, écriture incertaine sans répétition, autres étapes compensées', async (t) => {
  const c = await setup(t)
  const p = await c.review([
    edit('guest', 'create', '', allow),
    edit('opnsense', 'create', '', opn),
    edit('node', 'create', '', { ...allow, interface: 'vmbr0' }),
  ])
  c.cfg.drop = 'addRule'
  const result = await c.apply(p)
  assert.equal(result.status, 'partial')
  assert.deepEqual(
    result.reports.map((r) => r.state),
    ['restored', 'uncertain', 'skipped'],
  )
  assert.equal(c.writes.filter((w) => w === 'addRule').length, 1)
  assert.equal((await c.f.request('activity', {})).json.items[0].state, 'partial')
})
test('Pare-feu · schémas clos, aucune commande, erreurs et données libres filtrées', () => {
  const entry = edit('guest', 'create', '', allow)
  for (const step of [
    { ...entry, confirmed: true },
    { ...entry, layer: 'shell' },
    edit('guest', 'create', '', { interface: 'net0;id' }),
    edit('guest', 'create', '', { command: 'uname' }),
  ])
    assert.equal(validFirewall({ id: 121, steps: [step] }), false)
  const data = firewallView(
    {
      id: 121,
      kind: 'CT',
      layers: {
        guest: {
          sets: [],
          aliases: [],
          rules: [
            {
              raw: {
                source: '10.1.1.2',
                comment: 'hidden',
                dest: 'secret-key',
                action: 'ACCEPT',
                type: 'in',
                iface: 'sensitive',
                enable: 1,
              },
            },
          ],
        },
      },
      cards: [],
      groups: [],
      issues: {},
    },
    { names: false, addresses: false },
    1,
  )
  assert.doesNotMatch(JSON.stringify(data), /10\.1\.1\.2|hidden|secret-key|sensitive/)
})
