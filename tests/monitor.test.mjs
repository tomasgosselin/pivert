import test from 'node:test'
import assert from 'node:assert/strict'
import { monitor, settings, matchToken, payload, prometheus } from '../server/monitor.mjs'
import { openProjects } from '../server/projects.mjs'
import { example } from '../src/exploration.ts'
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
  assert.match(prometheus([p], []), /pivert_cpu_percent.* 20/)
  assert.ok(!matchToken('Bearer x', 'x'))
  assert.ok(matchToken('Bearer ' + 'a'.repeat(32), 'a'.repeat(32)))
  assert.throws(() => settings({ thresholds: { cpu: -1 } }))
  assert.deepEqual(payload({ type: 'discord' }, '@everyone').allowed_mentions.parse, [])
  assert.equal(payload({ type: 'teams' }, 'text').attachments[0].content.type, 'AdaptiveCard')
})
import { forecast, chart } from '../src/timeline.ts'
test('Projection après 24 h et débits sans valeur négative après remise à zéro', () => {
  const rows = [3, 2, 1].map((n) => ({
    saved: n * 86400000,
    storage: 50 + 10 * n,
    trafficKnown: true,
    guests: 2,
    inbound: n * 1e9,
    outbound: 123 / n,
  }))
  assert.equal(forecast(rows, 'storage'), 2)
  assert.equal(forecast(rows.slice(1), 'storage'), null)
  assert.ok(chart(rows)[0].rx > 0)
  assert.equal(chart(rows)[0].tx, null)
})
