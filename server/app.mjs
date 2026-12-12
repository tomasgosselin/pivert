import { collector } from './pve.mjs'
import { openProjects, projectsAPI } from './projects.mjs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { localConfig, readInventory } from './inventory.mjs'
import { makeAssistant } from './assistant.mjs'

const mime = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
}
export function makeServer({
  profiles = [],
  connect,
  projectStore = openProjects,
  getConfig = localConfig,
  inventory = readInventory,
  assistant = makeAssistant(),
} = {}) {
  let db
  const store = () => (db ??= projectStore())
  const pve = collector(profiles, store, connect)
  let loading = false
  const server = createServer(async (req, res) => {
    const origin = 'http://127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    )
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    const callback = req.method === 'GET' && req.url.startsWith('/api/assistant/callback?')
    if (
      'http://' + req.headers.host !== origin ||
      (!callback && req.headers.origin && req.headers.origin !== origin)
    )
      return json(403, { error: 'Origine refusée.' })
    if (req.url.startsWith('/api/assistant/')) {
      try {
        return await assistant(req, res, origin, json)
      } catch {
        if (!res.headersSent) return json(500, { error: 'Assistant indisponible.' })
        return res.end()
      }
    }
    if (req.url.startsWith('/api/')) {
      if (req.headers['x-pve-request'] !== 'local') return json(403, { error: 'Requête refusée.' })
      if (req.url.startsWith('/api/connections')) {
        if (req.method !== 'GET' && req.headers.origin !== origin)
          return json(403, { error: 'Origine refusée.' })
        return pve.route(req, json)
      }
      if (/^\/api\/projects(?:\/|$)/.test(req.url)) {
        if (req.method !== 'GET' && req.headers.origin !== origin)
          return json(403, { error: 'Origine refusée.' })
        try {
          return await projectsAPI(req, json, (db ??= projectStore()))
        } catch {
          return json(500, { error: 'Base indisponible.' })
        }
      }
      const status = req.url === '/api/status' && req.method === 'GET'
      const sync = req.url === '/api/inventory' && req.method === 'POST' && req.headers.origin === origin
      if (!status && !sync) return json(404, { error: 'Action inconnue.' })
      let config
      try {
        config = await getConfig()
      } catch {
        return json(422, { error: 'Vérifie les champs et chemins de host.local.json.' })
      }
      if (status)
        return json(
          200,
          config
            ? { configured: true, host: config.host, opnsenseVmid: config.opnsenseVmid }
            : { configured: false },
        )
      if (!config) return json(409, { error: 'Aucun hôte configuré.' })
      if (loading) return json(409, { error: 'Lecture déjà en cours.' })
      loading = true
      try {
        return json(200, await inventory(config))
      } catch {
        return json(502, {
          error:
            'Lecture impossible. Vérifie la clé, l’empreinte, les permissions et la présence d’un seul nœud.',
        })
      } finally {
        loading = false
      }
    }
    const asset = req.url === '/' || req.url === '/?assistant' ? '/index.html' : req.url
    if (
      req.method !== 'GET' ||
      !/^\/(?:index\.html|pivert\.svg|assets\/[\w.-]+\.(?:css|js|woff2|svg))$/.test(asset)
    )
      return json(404, { error: 'Introuvable.' })
    try {
      const data = await readFile(new URL('../dist' + asset, import.meta.url))
      res.writeHead(200, { 'Content-Type': mime[asset.split('.').at(-1)] })
      res.end(data)
    } catch {
      json(404, { error: 'Interface absente. Lance la compilation du projet.' })
    }
  })
  server.once('listening', () => pve.start())
  server.once('close', () => pve.close())
  server.once('close', () => db?.close())
  return server
}
