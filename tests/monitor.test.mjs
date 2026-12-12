import test from 'node:test'
import assert from 'node:assert/strict'
import { monitor, settings, payload, prometheus } from '../server/monitor.mjs'
import { matchToken } from '../server/tokens.mjs'
import { openProjects } from '../server/projects.mjs'
import { example } from '../src/exploration.ts'
import { defaults } from '../src/compliance.ts'
import { sample } from '../src/timeline.ts'
test('Un rapport périodique respecte ses destinataires et ne contient pas les données globales', async (t) => {
  const db = openProjects(':memory:')
  t.after(() => db.close())
  const p = db.save({
    id: crypto.randomUUID(),
    board: example(),
    rev: 0,
    saved: 0,
    keep: 3,
    name: 'Test',
    policy: { ...defaults, checkAdmins: true },
    infra: {
      cluster: 'global',
      users: [{ name: 'global' }],
      acl: [{ role: 'Administrator', scope: '/', subject: 'global' }],
    },
  })
  const sent = []
  const config = settings({
    reports: ['daily'],
    channels: [
      { type: 'email', ids: [p.id] },
      { type: 'email', ids: [] },
      { type: 'email', ids: [crypto.randomUUID()] },
    ],
  })
  const journal = monitor(
    () => db,
    config,
    async (_channel, text, project) => sent.push({ text, project }),
  )
  journal.digest()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 1)
  assert.doesNotMatch(JSON.stringify(sent), /global/)
  assert.ok(sent[0].text.includes(sample(sent[0].project).issues + ' point(s)'))
  assert.ok(sample(sent[0].project).issues < sample(p).issues)
})
test('Un échantillon incomplet ne clôt pas une alerte en cours', () => {
  const events = []
  const journal = monitor(() => ({ log: (event) => events.push(event) }))
  const p = { id: crypto.randomUUID(), name: 'Lab', board: example(), infra: { quorate: false } }
  p.board.report.storage = []
  p.board.report.metrics = { cpu: 0.96 }
  journal.update(p, null, p)
  p.infra.quorate = null
  for (const cpu of [undefined, 0.96, 0.2]) {
    p.board.report.metrics = { cpu }
    journal.update(p, null, p)
  }
  assert.deepEqual(
    events.map((e) => [e.kind, e.text]),
    [
      ['alert', 'Lab · quorum'],
      ['alert', 'Lab · cpu'],
      ['resolved', 'Lab · cpu'],
    ],
  )
})
test('Un périmètre de notification invalide doit bloquer la configuration', () => {
  const config = (fields) => settings({ channels: [{ type: 'email', ...fields }] })
  for (const ids of [null, '', false, 1, 'abc', ['invalide']]) assert.throws(() => config({ ids }))
  assert.throws(() => config({ id: crypto.randomUUID() }))
  for (const fields of [{}, { ids: [] }, { ids: [crypto.randomUUID()] }])
    assert.doesNotThrow(() => config(fields))
})
test('Franchissements, dédoublonnage, reprise, maintenance et récapitulatifs sans envoi réseau', async (t) => {
  const db = openProjects(':memory:')
  t.after(() => db.close())
  let now = 1000
  const sent = []
  const journal = monitor(
    () => db,
    settings({
      channels: [{ type: 'webhook' }],
      maintenance: [{ from: new Date(0).toISOString(), until: new Date(2000).toISOString() }],
      reports: ['daily'],
    }),
    async (c, msg) => sent.push(msg),
    () => now,
  )
  const p = db.save({
    id: crypto.randomUUID(),
    board: example(),
    rev: 0,
    saved: 0,
    keep: 30,
    name: 'Atelier',
  })
  p.board.report.storage = []
  p.board.report.metrics = { cpu: 0.93 }
  journal.update(p, null, p)
  assert.equal(sent.length, 0)
  now = 3000
  journal.update(p, null, p)
  journal.update(p, null, p)
  journal.update(p, null, null)
  journal.update(p, null, null)
  p.board.report.metrics.cpu = 0.2
  journal.update(p, null, p)
  journal.digest()
  journal.digest()
  await new Promise((ok) => setImmediate(ok))
  assert.equal(sent.length, 5)
  assert.equal(sent.filter((m) => m.includes('resolved')).length, 2)
  assert.equal(sent.filter((m) => m.includes('daily')).length, 1)
  assert.equal(db.events().length, 6)
  db.save(p)
  assert.match(prometheus(db.metrics(), []), /pivert_cpu_percent.* 20/)
  assert.ok(!matchToken('Bearer x', 'x', 'metrics'))
  assert.ok(matchToken('Bearer ' + 'a'.repeat(32), 'a'.repeat(32), 'metrics'))
  assert.throws(() => settings({ thresholds: { cpu: -1 } }))
  assert.deepEqual(payload({ type: 'discord' }, '@everyone').allowed_mentions.parse, [])
  assert.equal(payload({ type: 'teams' }, 'text').attachments[0].content.type, 'AdaptiveCard')
  assert.equal(payload({ type: 'webhook' }, 'text').source, 'Pivert')
})
import { forecast, chart } from '../src/timeline.ts'
test('Projection après 24 h et débits sans valeur négative après remise à zéro', () => {
  const rows = [3, 2, 1].map((n) => ({
    saved: n * 86400000,
    storage: 50 + 10 * n,
    trafficKnown: true,
    population: 'CT202,VM101',
    guests: 2,
    inbound: n * 1e9,
    outbound: 123 / n,
  }))
  assert.equal(forecast(rows, 'storage'), 2)
  assert.equal(forecast(rows.slice(1), 'storage'), null)
  assert.ok(chart(rows)[0].rx > 0)
  assert.equal(chart(rows)[0].tx, null)
  assert.equal(chart([rows[0], { ...rows[1], population: undefined }])[0].rx, null)
  assert.equal(chart([rows[0], { ...rows[1], population: 'CT202,VM103' }])[0].rx, null)
})
