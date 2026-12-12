import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openProjects } from '../server/projects.mjs'
import { makeServer } from '../server/app.mjs'
import { example } from '../src/exploration.ts'
import { mergeReport, normalizeProject, importProject, projectFormat } from '../src/projects.ts'
const sample = () => ({
  id: crypto.randomUUID(),
  rev: 0,
  saved: 0,
  name: 'Atelier',
  keep: 2,
  auto: true,
  board: { ...example(), gateway: 100, moves: { '101/net0': 'vmbr0:20' } },
})
test('Import autonome, champs filtrés, identités indépendantes et refus des références cassées', () => {
  const project = sample()
  project.board.report.secret = 'private'
  const copy = importProject(JSON.stringify({ format: projectFormat, project }))
  assert.notEqual(copy.id, project.id)
  assert.equal(copy.auto, false)
  assert.equal(copy.board.origin, 'report')
  assert.equal(copy.board.report.sample, true)
  assert.equal(copy.board.report.secret, undefined)
  assert.deepEqual(copy.board.moves, project.board.moves)
  for (const bad of [
    { gateway: 104 },
    { lanes: [...project.board.lanes, project.board.lanes[0]] },
    { moves: { '999/net0': '' } },
    { moves: { '101/net0': 'ghost' } },
  ]) {
    assert.throws(() => normalizeProject({ ...project, board: { ...project.board, ...bad } }))
  }
  assert.throws(() => normalizeProject({ ...project, keep: 0 }))
})
test('Une interface non lue conserve sa cible sans simuler une observation', (t) => {
  const db = openProjects(':memory:')
  t.after(() => db.close())
  const first = db.save({ ...sample(), keep: 1 })
  const incomplete = structuredClone(first.board.report)
  incomplete.guests.find((g) => g.id === 101).ports = null
  let latest = first
  for (let i = 0; i < 2; i++) {
    db.save({ ...latest, board: mergeReport(latest, incomplete) })
    latest = db.get(first.id)
    assert.equal(latest.board.report.guests.find((g) => g.id === 101).ports, null)
    assert.deepEqual(latest.board.moves, {})
    assert.deepEqual(latest.board.pendingMoves, first.board.moves)
  }
  const restored = mergeReport(latest, first.board.report)
  assert.deepEqual(restored.moves, first.board.moves)
  assert.equal(restored.pendingMoves, undefined)
  const changed = structuredClone(first.board.report)
  changed.guests.find((g) => g.id === 101).name = 'remplacement'
  assert.deepEqual(mergeReport(latest, changed).moves, {})
  assert.throws(() =>
    normalizeProject({ ...first, board: { ...first.board, pendingMoves: first.board.moves } }),
  )
})
test('SQLite persiste, détecte les écritures concurrentes et limite chaque historique séparément', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pivert-'))
  const path = join(dir, 'test.sqlite')
  let db = openProjects(path)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true })
  })
  const p = db.save(sample())
  db.close()
  db = openProjects(path)
  assert.deepEqual(db.get(p.id), p)
  const q = db.save(sample())
  const two = db.save({ ...p, name: 'Renommé' })
  assert.equal(db.save(p), null)
  db.save(two)
  assert.equal(db.get(p.id, 1), null)
  assert.deepEqual(
    db.revisions(p.id).map((r) => r.rev),
    [3, 2],
  )
  assert.equal(db.all().length, 2)
  assert.equal(db.remove(p.id, 1), null)
  assert.ok(db.remove(p.id, 3))
  assert.deepEqual(db.all(), [q])
})
test('API projets protégée par les contrôles d’origine et la révision', async (t) => {
  const server = makeServer({ projectStore: () => openProjects(':memory:') })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/projects'
  const headers = { 'x-pve-request': 'local', 'content-type': 'application/json' }
  const p = sample(),
    post = { method: 'POST', headers, body: JSON.stringify(p) }
  assert.equal((await fetch(url, post)).status, 403)
  headers.origin = origin
  assert.equal((await fetch(url, { ...post, body: '{}' })).status, 422)
  assert.equal((await fetch(url, post)).status, 200)
  assert.equal((await fetch(url, post)).status, 409)
  assert.equal((await (await fetch(url + '/' + p.id + '/1', { headers })).json()).name, p.name)
  assert.equal((await fetch(url + '/' + p.id + '/1', { method: 'DELETE', headers })).status, 200)
  assert.deepEqual(await (await fetch(url, { headers })).json(), [])
})
