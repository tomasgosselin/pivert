import test from 'node:test'
import assert from 'node:assert/strict'
import { demoFleet } from '../src/demo-fleet.ts'
import { consolidate } from '../src/fleet.ts'
import { sample, diff, forecast } from '../src/timeline.ts'

test('Le parc fictif conserve 14 jours par hôte, deux clients et des liens inter-hôtes sans mélanger les sites', () => {
  const fleet = demoFleet()
  const stats = consolidate(fleet.map((rows) => rows.at(-1)))
  assert.equal(stats.hosts, 3)
  assert.equal(stats.networks.length, 3)
  for (const n of stats.networks) {
    assert.equal(n.hosts.length, 2)
    assert.ok(n.hosts.every((p) => p.meta.client === 'Studio Canopée'))
  }
  for (const rows of fleet) {
    assert.equal(rows.length, 14)
    assert.ok(forecast(rows.map(sample).reverse(), 'storage') > 0)
    assert.ok(diff(rows[12].board, rows[13].board).length > 0)
    assert.equal(rows[13].rev, 14)
  }
})
