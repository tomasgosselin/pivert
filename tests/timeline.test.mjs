import test from 'node:test'
import assert from 'node:assert/strict'
import { diff, sample, audit } from '../src/timeline.ts'
import { example } from '../src/exploration.ts'
import { mergeReport } from '../src/projects.ts'
import { DatabaseSync } from 'node:sqlite'
import { openProjects } from '../server/projects.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('Comparaison par VMID et interface sans dépendre de l’ordre des invités', () => {
  const a = example(),
    b = structuredClone(a)
  b.report.guests.reverse()
  assert.deepEqual(diff(a, b), [])
  const g = b.report.guests.find((g) => g.id === 101)
  g.ports[0].tag = null
  g.ports[0].bridge = 'vmbr7'
  a.report.guests[1].metrics = { maxmem: 100 }
  g.metrics = { maxmem: 200 }
  b.report.guests.pop()
  b.report.guests.push({ ...g, id: 210 })
  const deltas = diff(a, b)
  assert.ok(deltas.some((d) => d.field === 'VLAN' && d.after === 'sans tag'))
  for (const field of ['maxmem', 'bridge']) assert.ok(deltas.some((d) => d.field === field))
  for (const kind of ['add', 'remove']) assert.ok(deltas.some((d) => d.kind === kind))
  g.ports = null
  assert.ok(!diff(a, b).some((d) => d.field === 'VLAN'))
  assert.equal(audit(a).length, 2)
  assert.throws(() => mergeReport({ board: a }, { name: 'wrong' }))
})
test('Migration SQLite du schéma v1 conserve les révisions existantes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-')),
    file = join(dir, 'old.sqlite')
  const old = new DatabaseSync(file)
  old.exec(
    'CREATE TABLE versions(id TEXT,rev INTEGER,saved INTEGER,data TEXT,PRIMARY KEY(id,rev)); PRAGMA user_version=1',
  )
  const p = { id: crypto.randomUUID(), board: example(), rev: 1, saved: 42, name: 'test', keep: 30 }
  old.prepare('INSERT INTO versions VALUES(?,?,?,?)').run(p.id, 1, 42, JSON.stringify(p))
  old.close()
  const db = openProjects(file)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true })
  })
  assert.deepEqual(db.revisions(p.id), [sample(p)])
  assert.equal(db.get(p.id).name, 'test')
})
