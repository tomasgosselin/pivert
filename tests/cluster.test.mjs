import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectCluster, backupConfig } from '../server/pve.mjs'
import { coverage } from '../src/infra.ts'
import { example } from '../src/exploration.ts'
test('PBS isolé, secrets filtrés, état inconnu en cas d’échec et distinction VM et CT', async () => {
  const pbs = backupConfig({
    url: 'https://pbs.invalid:8007',
    tokenEnv: 'TEST_TOKEN',
    datastore: 'lab',
    age: 2,
  })
  assert.throws(() => backupConfig({ ...pbs, datastore: '../' }))
  const profile = { node: 'node', pbs, auditUsers: true }
  const fake = async (path) =>
    ({
      '/cluster/status': [
        { type: 'cluster', name: 'LAB', quorate: 1 },
        { type: 'node', name: 'node', online: 1 },
      ],
      '/cluster/backup': [{ schedule: 'mon 22:00', storage: 'pbs', enabled: 1 }],
      '/nodes/node/apt/update': [{}],
      '/access/users': [{ userid: 'admin', enable: 1, email: 'private' }],
    })[path] ?? null
  const now = Date.now()
  const infra = await inspectCluster(profile, fake, [], async () =>
    ['ct', 'vm'].map((type) => ({
      'backup-id': '101',
      'backup-type': type,
      'backup-time': Math.floor(now / 1000) - (type === 'ct' ? 86400 : 1),
      size: 50,
      comment: 'private',
    })),
  )
  assert.equal(infra.quorate, true)
  assert.equal(infra.updates, 1)
  assert.equal(infra.jobs[0].schedule, 'mon 22:00')
  assert.doesNotMatch(JSON.stringify(infra), /private/)
  const p = { infra, board: example() }
  assert.equal(coverage(p, now).filter((r) => !r.stale).length, 1)
  assert.equal(
    coverage(p, now + 172800000).every((r) => r.stale),
    true,
  )
  p.infra.snapshots = null
  assert.equal(coverage(p), null)
})
