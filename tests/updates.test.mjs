import test from 'node:test'
import assert from 'node:assert/strict'
import { isNewer } from '../server/updates.mjs'
test('Mise à jour stable uniquement et comparaison numérique des versions', () => {
  assert.ok(isNewer('v2.10.0', '2.3.0'))
  assert.ok(isNewer('v2.3.0', '2.3.0-rc.1'))
  for (const tag of ['v2.3.0', '1.9.9', 'v3.0.0-beta.1', 'unknown'])
    assert.equal(isNewer(tag, '2.3.0'), false)
})
