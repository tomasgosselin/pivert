import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensure, caption, isId } from '../src/projects.ts'
import { sample, diff } from '../src/timeline.ts'
import { snapshot } from '../src/assistant-data.ts'
import { dataDir, readBody } from './projects.mjs'
const tasks = {
  compare: 'Compare la capacité et les contraintes de ces infrastructures.',
  changes: 'Explique les changements observés depuis la révision précédente et les incertitudes.',
  optimize: 'Propose des optimisations de ressources mesurables. Indique les mesures manquantes.',
  documentation: 'Rédige une documentation technique structurée pour ces infrastructures.',
  network: 'Propose une architecture réseau adaptée aux segments et besoins observés.',
  compatibility: 'Examine les prérequis, contradictions et risques avant un déploiement.',
  migration: 'Propose un plan de migration progressif avec critères de validation et de retour arrière.',
}
export function models(list, privateMode = false) {
  ensure(Array.isArray(list) && list.length <= 12)
  return list.map((p) => {
    const url = new URL(p.url)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ensure(
      ['ollama', 'compatible'].includes(p.provider) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
    )
    ensure(url.protocol === 'https:' || (local && url.protocol === 'http:'))
    ensure(!privateMode || (local && p.provider === 'ollama' && !p.model.includes('cloud')))
    ensure(!p.keyEnv || /^[A-Z][A-Z_0-9]{2,100}$/.test(p.keyEnv))
    return {
      name: caption(p.name),
      model: caption(p.model),
      provider: p.provider,
      url: url.href,
      local,
      keyEnv: p.keyEnv,
    }
  })
}
export function readModels(privateMode) {
  try {
    return models(
      JSON.parse(readFileSync(join(dataDir(), 'models.json'), 'utf8').replace(/^\uFEFF/, '')),
      privateMode,
    )
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}
export function facts(db, ids) {
  ensure(Array.isArray(ids) && ids.length > 0 && ids.length <= 12 && ids.every(isId))
  return ids.map((id, index) => {
    const p = db.get(id)
    ensure(p)
    const { saved, rev, ...metrics } = sample(p)
    const old = rev > 1 ? db.get(id, rev - 1) : null
    const changes = old
      ? diff(old.board, p.board).map((c) => ({
          kind: c.kind,
          field: [
            'VLAN',
            'bridge',
            'trunk',
            'firewall',
            'maxcpu',
            'maxmem',
            'maxdisk',
            'status',
            'Instance',
            'Interface',
            'unprivileged',
          ].includes(c.field)
            ? c.field
            : 'other',
        }))
      : null
    return { ref: 'P' + (index + 1), rev, metrics, changes, topology: snapshot(p.board, false) }
  })
}
export async function infer(model, task, lang, data, send = fetch) {
  ensure(Object.hasOwn(tasks, task))
  const encoded = JSON.stringify(data)
  ensure(encoded.length <= 60000)
  const headers = { 'content-type': 'application/json' }
  if (model.keyEnv) {
    const token = process.env[model.keyEnv]
    ensure(token)
    headers.authorization = 'Bearer ' + token
  }
  const messages = [
    {
      role: 'system',
      content:
        'Tu analyses uniquement les observations JSON. Aucune commande, aucun outil. Signale les données inconnues. ' +
        tasks[task] +
        (lang === 'en' ? ' Answer in English.' : ' Réponds en français.'),
    },
    { role: 'user', content: encoded },
  ]
  const res = await send(model.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: model.model, stream: false, messages }),
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  })
  ensure(res.ok && res.body)
  let length = 0
  const chunks = []
  for await (const chunk of res.body) {
    length += chunk.length
    ensure(length <= 512000)
    chunks.push(chunk)
  }
  const reply = JSON.parse(Buffer.concat(chunks).toString())
  const text =
    model.provider === 'ollama' ? reply.message?.content : reply.choices?.[0]?.message?.content
  ensure(typeof text === 'string' && text.trim())
  return text.slice(0, 32000)
}
export async function advice(req, json, providers, store) {
  try {
    if (req.method === 'GET' && req.url === '/api/advice')
      return json(
        200,
        providers.map(({ name, model, local, url }) => ({
          name,
          model,
          local,
          origin: new URL(url).origin,
        })),
      )
    if (req.method !== 'POST') return json(404, {})
    const body = await readBody(req, 2048)
    const data = facts(store(), body.ids)
    if (req.url === '/api/advice/preview') return json(200, data)
    if (req.url !== '/api/advice/ask' || !Number.isInteger(body.model) || !providers[body.model])
      return json(404, {})
    ensure(body.confirm === true && data.every((p, i) => p.rev === body.revs[i]))
    return json(200, { text: await infer(providers[body.model], body.task, body.lang, data) })
  } catch {
    return json(422, {})
  }
}
