import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeProject } from '../src/projects.ts'
import { controls, normalizePolicy, defaults } from '../src/compliance.ts'
import { audit, sample } from '../src/timeline.ts'
import { example } from '../src/exploration.ts'

test('Seuils, rôles globaux, comptes désactivés et VLAN personnalisés sont historisés', () => {
  const board = example()
  const p = normalizeProject({
    board,
    rev: 0,
    keep: 20,
    id: crypto.randomUUID(),
    name: 'Demo',
    saved: 0,
    infra: {
      updates: 6,
      acl: [{ role: 'Administrator', scope: '/', subject: 'demo@local' }],
      users: [{ name: 'demo@local', enabled: false }],
    },
    policy: { ...defaults, allowedVlans: '10, 20', checkAdmins: true, maxUpdates: 5 },
  })
  const issues = controls(p)
  assert.equal(issues.filter((i) => i.name === 'demo@local').length, 2)
  assert.equal(issues.filter((i) => i.evidence.includes('30')).length, 1)
  assert.equal(issues.filter((i) => i.evidence.includes('6 ')).length, 1)
  assert.equal(sample(p).issues, audit(board).length + issues.length)
  assert.deepEqual(controls({ ...p, policy: defaults }), [])
  assert.equal(controls({ ...p, infra: undefined }).filter((i) => i.name === 'ACL').length, 1)
})
test('Les paramètres incohérents sont refusés à l’import', () => {
  for (const bad of [
    { allowedVlans: '1,4095' },
    { allowedVlans: '1,,2' },
    { allowedVlans: '0' },
    { maxUpdates: -2 },
    { maxUpdates: 0.1 },
  ])
    assert.throws(() => normalizePolicy({ ...defaults, ...bad }))
})
