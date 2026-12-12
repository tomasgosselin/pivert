import test from 'node:test'
import assert from 'node:assert/strict'
import { isNewer, release } from '../server/updates.mjs'
test('La vérification ne propose que le paquet Windows d’une version stable', async () => {
  const check = (tag) =>
    release(async (url, options) => {
      assert.equal(url, 'https://api.github.com/repos/tomasgosselin/pivert/releases/latest')
      assert.equal(options.redirect, 'error')
      return Response.json({
        tag_name: tag,
        assets: [{ name: 'PiVErt-Windows-x64.exe', digest: 'sha256:' + 'a'.repeat(64) }],
      })
    })
  assert.equal((await check('v99.1.0')).desktop, true)
  assert.equal((await check('v99.1.0')).sha256, 'a'.repeat(64))
  assert.equal((await check('v0.1.0')).desktop, false)
  const update = await release(async () =>
    Response.json({
      tag_name: 'v99.1.0',
      assets: [
        { name: 'PiVErt-Windows-x64.exe', digest: 'sha256:' + 'a'.repeat(64) },
        { name: 'PiVErt-Windows-x64.msi', digest: 'sha256:' + 'b'.repeat(64) },
      ],
    }),
  )
  assert.equal(update.installer, true)
  assert.equal(update.sha256, 'b'.repeat(64))
  await assert.rejects(check('v4.0.0-rc.3'))
  await assert.rejects(check('../invalid'))
})
test('Mise à jour stable uniquement et comparaison numérique des versions', () => {
  assert.ok(isNewer('v2.10.0', '2.3.0'))
  assert.ok(isNewer('v2.3.0', '2.3.0-rc.1'))
  for (const tag of ['v2.3.0', '1.9.9', 'v3.0.0-beta.1', 'unknown'])
    assert.equal(isNewer(tag, '2.3.0'), false)
})
