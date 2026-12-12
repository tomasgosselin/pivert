import test from 'node:test'
import assert from 'node:assert/strict'
import { matchProjects, consolidate } from '../src/fleet.ts'
import { example, parseReport } from '../src/exploration.ts'
import { normalizeProject } from '../src/projects.ts'
const make = (client, name, saved = 1) => {
  const board = example()
  board.report.name = name
  board.report.storage.forEach((s) => (s.shared = true))
  board.report.metrics = { maxmem: 100, mem: 60 }
  return normalizeProject({
    name,
    board,
    saved,
    rev: 1,
    id: crypto.randomUUID(),
    auto: false,
    keep: 30,
    meta: { client, cluster: 'web', site: 'Bruxelles', secret: 'hidden' },
  })
}
test('Filtrage par client et VMID, mêmes VMID sur plusieurs hôtes, copies et stockages partagés', () => {
  const a = make('A', 'pve1'),
    b = make('A', 'pve2'),
    c = make('B', 'pve1')
  assert.equal(a.meta.secret, undefined)
  const list = [a, b, c, make('A', 'pve1', 2)]
  assert.equal(matchProjects(list, 'bruxelles 101', 'B')[0].matches[0].name, 'caddy')
  assert.equal(matchProjects(list, 'postgres', '').length, 4)
  const stats = consolidate(list)
  assert.equal(stats.hosts, 3)
  assert.equal(stats.ram, 120)
  assert.equal(stats.ct + stats.vm, 21)
  assert.equal(stats.free, 2 * consolidate([a]).free)
  assert.equal(stats.networks[0].hosts.length, 2)
})
test('Import pvesh conserve les métriques disponibles et distingue zéro et inconnu', () => {
  const r = parseReport(
    JSON.stringify([
      { type: 'node', node: 'pve', mem: 0, maxmem: 1000, secret: 42 },
      { type: 'lxc', node: 'pve', vmid: 123, name: 'ct', cpu: 0, maxmem: 888 },
    ]),
  )
  assert.deepEqual(r.metrics, { mem: 0, maxmem: 1000 })
  assert.deepEqual(r.guests[0].metrics, { cpu: 0, maxmem: 888 })
})
