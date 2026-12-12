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
  assert.equal(sample({ board: a }).population, sample({ board: b }).population)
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
test('Migration v2, cache ancien et sélection de la tête courante par client ou UUID', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-'))
  const file = join(dir, 'old.sqlite')
  const old = new DatabaseSync(file)
  old.exec(
    'CREATE TABLE versions(id TEXT,rev INTEGER,saved INTEGER,data TEXT,point TEXT,PRIMARY KEY(id,rev)); PRAGMA user_version=2',
  )
  const id = crypto.randomUUID()
  for (const rev of [1, 2]) {
    const p = {
      id,
      rev,
      saved: rev,
      board: example(),
      name: 'test',
      keep: 30,
      meta: { client: rev === 1 ? 'A' : 'B' },
    }
    const { population, ...point } = sample(p)
    old
      .prepare('INSERT INTO versions VALUES(?,?,?,?,?)')
      .run(id, rev, rev, JSON.stringify(p), JSON.stringify({ ...point, issues: 999 }))
  }
  old.close()
  const db = openProjects(file)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true })
  })
  assert.deepEqual(db.all({ clients: ['A'] }), [])
  assert.deepEqual(db.list({ projects: [] }), [])
  assert.deepEqual(
    db.list({ projects: [id], clients: ['B'] }).map((row) => ({ ...row })),
    [{ id, rev: 2, name: 'test', saved: 2 }],
  )
  assert.equal(db.metrics()[0].issues, sample(db.get(id)).issues)
  assert.equal(db.revisions(id, () => true)[0].issues, sample(db.get(id)).issues)
  assert.ok(!db.revisions(id)[0].population)
  const next = db.save({ ...db.get(id), keep: 1, meta: { client: 'A' } })
  assert.equal(db.all({ clients: ['A'] })[0].rev, 3)
  assert.equal(db.remove(id, 2), null)
  assert.equal(db.get(id).rev, next.rev)
  db.remove(id, 3)
  assert.deepEqual(db.list(), [])
})
