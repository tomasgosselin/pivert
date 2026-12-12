import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { advice, facts, infer, models } from '../server/advice.mjs'
import { example } from '../src/exploration.ts'
import { fetchJSON } from '../server/http-json.mjs'
test('Lecture JSON bornée sur plusieurs fragments même sans Content-Length', async () => {
  const body = () => ({ ok: true, body: Readable.from([Buffer.from('['), Buffer.from('42]')]) })
  const read = (send, maxBytes) =>
    fetchJSON(send, 'https://example.invalid', {}, { timeout: 1000, maxBytes })
  assert.deepEqual(await read(body, 4), [42])
  await assert.rejects(read(body, 3), /too large/)
  await assert.rejects(read(() => new Response('{}', { status: 500 }), 4))
})
test('Analyse multi-hôtes masquée, destination locale et refus des fournisseurs externes en mode privé', async () => {
  const p = { board: example(), rev: 1, meta: { client: 'private' } }
  const data = facts({ get: () => p }, [crypto.randomUUID(), crypto.randomUUID()])
  assert.equal(data[1].ref, 'P2')
  assert.ok(!Object.hasOwn(data[1].metrics, 'population'))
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

test('Un aperçu IA reste lié aux projets, aux faits et au fournisseur affichés', async () => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()]
  const providers = models(
    ['a', 'b'].map((name) => ({
      name,
      model: 'test',
      url: 'https://' + name + '.invalid/chat',
      provider: 'ollama',
    })),
  )
  const p = { board: example(), rev: 1 }
  const requests = []
  async function call(path, body) {
    const req = Readable.from([Buffer.from(JSON.stringify(body ?? {}))])
    Object.assign(req, {
      method: body ? 'POST' : 'GET',
      url: '/api/advice' + path,
      headers: { 'content-type': 'application/json' },
    })
    return advice(
      req,
      (status, data) => ({ status, data }),
      providers,
      () => ({ get: () => p }),
      async (url, opts) => {
        requests.push({ url, body: opts.body })
        return Response.json({ message: { content: 'ok' } })
      },
    )
  }
  const {
    data: [a, b],
  } = await call('')
  const scope = { ids, model: a.id }
  const { data } = await call('/preview', scope)
  const send = { ...scope, preview: data.preview, confirm: true, task: 'compare' }
  for (const change of [{ ids: [...ids].reverse() }, { model: b.id }, { confirm: false }])
    assert.equal((await call('/ask', { ...send, ...change })).status, 422)
  p.rev++
  assert.equal((await call('/ask', send)).status, 422)
  assert.equal(requests.length, 0)
  p.rev--
  providers.reverse()
  assert.equal((await call('/ask', send)).status, 200)
  assert.equal(requests[0].url, 'https://a.invalid/chat')
  assert.ok(ids.every((id) => !requests[0].body.includes(id)))
})
