import test from 'node:test'
import assert from 'node:assert/strict'
import { facts, infer, models } from '../server/advice.mjs'
import { example } from '../src/exploration.ts'
test('Analyse multi-hôtes masquée, destination locale et refus des fournisseurs externes en mode privé', async () => {
  const p = { board: example(), rev: 1, meta: { client: 'private' } }
  const data = facts({ get: () => p }, [crypto.randomUUID(), crypto.randomUUID()])
  assert.equal(data[1].ref, 'P2')
  assert.doesNotMatch(JSON.stringify(data), /caddy|private|atelier|vmbr0|postgres/)
  const model = {
    name: 'Local',
    url: 'http://127.0.0.1:11434/api/chat',
    model: 'local',
    provider: 'ollama',
  }
  const [local] = models([model], true)
  assert.throws(() => models([{ ...model, url: 'https://public.invalid' }], true))
  assert.throws(() => models([{ ...model, model: 'other-cloud' }], true))
  const result = await infer(local, 'compare', 'fr', data, async (url, params) => {
    assert.equal(url, model.url)
    assert.equal(JSON.parse(params.body).stream, false)
    assert.equal(params.redirect, 'error')
    return Response.json({ message: { content: 'exemple' } })
  })
  assert.equal(result, 'exemple')
  await assert.rejects(infer(local, 'bad', 'fr', []))
})
