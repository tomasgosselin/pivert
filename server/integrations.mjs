import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { caption, ensure } from '../src/projects.ts'
import { dataDir } from './projects.mjs'
export function extensions(list) {
  ensure(Array.isArray(list) && list.length <= 50)
  const result = list.map((item) => {
    const url = new URL(item.url)
    ensure(
      url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)),
    )
    ensure(!url.username && !url.password && !url.search && !url.hash)
    ensure(['netbox', 'homeassistant', 'kuma', 'caddy', 'json'].includes(item.type))
    ensure(!item.tokenEnv || /^[A-Z][A-Z_0-9]{2,100}$/.test(item.tokenEnv))
    if (item.type === 'json')
      ensure(
        Array.isArray(item.fields) &&
          item.fields.length > 0 &&
          item.fields.length <= 8 &&
          item.fields.every((k) => /^[\w.-]{1,60}$/.test(k)),
      )
    return {
      type: item.type,
      name: caption(item.name),
      tokenEnv: item.tokenEnv,
      url: url.href,
      legacy: item.legacy === true,
      fields: item.fields,
    }
  })
  return result
}
export function readExtensions() {
  try {
    return extensions(
      JSON.parse(readFileSync(join(dataDir(), 'integrations.json'), 'utf8').replace(/^\uFEFF/, '')),
    )
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}
const cell = (v) => (['number', 'string', 'boolean'].includes(typeof v) ? String(v).slice(0, 200) : '—')
export function projectData(c, data) {
  switch (c.type) {
    case 'netbox':
      return data.results
        .slice(0, 200)
        .map((r) => [cell(r.address), cell(r.status?.label), cell(r.dns_name)])
    case 'homeassistant':
      return data.slice(0, 200).map((r) => [cell(r.entity_id), cell(r.state), cell(r.last_changed)])
    case 'kuma':
      return Object.entries(data.heartbeatList)
        .slice(0, 200)
        .map(([id, beats]) => [cell(id), cell(beats.at(-1)?.status), cell(beats.at(-1)?.time)])
    case 'caddy':
      return Object.entries(data)
        .slice(0, 200)
        .map(([id, s]) => [cell(id), cell(s.listen?.join(', ')), cell(s.routes?.length)])
    case 'json':
      return data.slice(0, 200).map((r) => c.fields.map((k) => cell(r[k])))
    default:
      throw new Error('Unsupported')
  }
}
export async function integration(req, json, list, send = fetch) {
  if (req.method === 'GET' && req.url === '/api/integrations')
    return json(
      200,
      list.map(({ name, type }) => ({ name, type })),
    )
  const match = req.url.match(/^\/api\/integrations\/(\d{1,2})$/)
  const c = match && list[Number(match[1])]
  if (!c || req.method !== 'POST') return json(404, {})
  try {
    const headers = { accept: 'application/json' }
    if (c.tokenEnv) {
      const secret = process.env[c.tokenEnv]
      ensure(secret)
      headers.authorization = (c.legacy ? 'Token ' : 'Bearer ') + secret
    }
    const res = await send(c.url, { headers, signal: AbortSignal.timeout(12000), redirect: 'error' })
    ensure(res.ok && res.body)
    let length = 0
    const parts = []
    for await (const part of res.body) {
      length += part.length
      ensure(length <= 4194304)
      parts.push(part)
    }
    return json(200, projectData(c, JSON.parse(Buffer.concat(parts).toString())))
  } catch {
    return json(502, {})
  }
}
