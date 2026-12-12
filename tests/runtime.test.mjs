import test from 'node:test'
import assert from 'node:assert/strict'
import { capabilities } from '../src/runtime.ts'

test('Le navigateur réserve SSH au serveur personnel et respecte le mode IA locale', () => {
  for (const [mode, ssh, chatGPT] of [
    [capabilities(true), false, false],
    [capabilities(false, true), false, false],
    [capabilities(false), true, true],
    [capabilities(false, false, true), true, false],
  ]) {
    assert.equal(mode.ssh, ssh)
    assert.equal(mode.chatGPT, chatGPT)
  }
})
