import { integration } from './integrations.mjs'
import { advice } from './advice.mjs'
import { operations } from './operations.mjs'
import { auth, allowed } from './access.mjs'
import { monitor, prometheus } from './monitor.mjs'
import { validateTokens, matchToken } from './tokens.mjs'
import { collector } from './pve.mjs'
import { openProjects, projectsAPI, sharedProject } from './projects.mjs'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { localConfig, readInventory } from './inventory.mjs'
import { sshConnector } from './ssh.mjs'
import { makeAssistant } from './assistant.mjs'
import { assistantStore } from './assistant-store.mjs'
import { release } from './updates.mjs'

const mime = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
}
// Locate a failure without echoing its message, which may quote private data.
export const frame = (error) =>
  /server[\\/][\w-]+\.mjs:\d+/.exec(error?.stack ?? '')?.[0].replace('\\', '/')
export function makeServer({
  apiToken,
  apiProjects = [],
  integrations = [],
  models = [],
  localAI = false,
  writes = false,
  users,
  publicOrigin,
  proxyToken,
  ldap,
  sso,
  alerts,
  metricsToken,
  profiles = [],
  connect,
  projectStore = openProjects,
  getConfig = localConfig,
  inventory = readInventory,
  sshToken,
  sshOptions,
  openChatGPT,
  updateCheck = release,
  assistant,
} = {}) {
  let db
  const store = () => (db ??= projectStore())
  validateTokens({ proxy: proxyToken, api: apiToken, metrics: metricsToken })
  const security = auth({ users, publicOrigin, proxyToken, ldap, sso, localAI }, store)
  const ops = operations(profiles, !!(writes && users && publicOrigin), (id, kind, text) =>
    store().log({ id, kind, text, at: Date.now() }),
  )
  const journal = monitor(store, alerts)
  const pve = collector(profiles, store, connect, journal.update)
  const ssh = !users && !publicOrigin && sshToken ? sshConnector(sshOptions) : null
  // Separate, process-lifetime browser access from the launch tab's SSH capability.
  const personal = ssh ? randomBytes(32).toString('base64url') : null
  // A reload can present the same random tab id along with the HttpOnly
  // process cookie. Neither value alone can bootstrap a private SSH session.
  const launchedTabs = new Set()
  assistant ??= makeAssistant({
    storage: personal && !localAI ? assistantStore(sshOptions?.directory) : undefined,
  })
  let loading = false
  const respond = async (req, res) => {
    const origin = publicOrigin ?? 'http://127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    )
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    // Typing localhost is a common way to reach the personal mode. Send that tab
    // to the single trusted origin instead of answering with a bare JSON refusal.
    if (
      !publicOrigin &&
      req.method === 'GET' &&
      req.headers.host === 'localhost:' + server.address().port &&
      ['/', '/?assistant'].includes(req.url)
    ) {
      res.writeHead(307, { Location: origin + req.url })
      return res.end()
    }
    const oidcCallback =
      !!sso && req.method === 'GET' && req.url.startsWith('/api/session/oidc/callback?')
    const callback =
      oidcCallback || (req.method === 'GET' && req.url.startsWith('/api/assistant/callback?'))
    if (
      req.headers.host !== new URL(origin).host ||
      (!callback && req.headers.origin && req.headers.origin !== origin)
    )
      return json(403, { error: 'Origine refusée.' })
    if (req.url === '/metrics' && req.method === 'GET') {
      if (!matchToken(req.headers.authorization, metricsToken, 'metrics'))
        return json(403, { error: 'Accès refusé.' })
      try {
        const data = prometheus(store().metrics(), pve.status())
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
        return res.end(data)
      } catch {
        return json(503, { error: 'Base indisponible.' })
      }
    }
    if (req.url.startsWith('/api/v1/')) {
      if (req.method !== 'GET' || !matchToken(req.headers.authorization, apiToken, 'api'))
        return json(403, {})
      const path = req.url.match(
        /^\/api\/v1\/projects(?:\/([\da-f-]{36})(?:\/(versions)(?:\/([1-9]\d{0,9}))?)?)?$/,
      )
      if (!path) return json(404, {})
      try {
        const [, id, list, rev] = path
        const db = store()
        if (!id) return json(200, db.list({ projects: apiProjects }))
        if (!apiProjects.includes(id)) return json(404, {})
        if (list && !rev)
          return json(
            200,
            db.revisions(id, (p) => p.id === id),
          )
        const project = db.get(id, rev ? Number(rev) : undefined)
        return project ? json(200, sharedProject(project)) : json(404, {})
      } catch {
        return json(503, {})
      }
    }
    if (personal && req.url.startsWith('/api/') && !callback) {
      if (server.address().address !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1')
        return json(403, {})
      const launcher = matchToken('Bearer ' + (req.headers['x-pivert-ssh'] ?? ''), sshToken, 'api')
      const cookie = 'pivert_local_' + server.address().port + '=' + personal
      const session = req.method === 'GET' && req.url === '/api/session'
      const sshOnly =
        req.url === '/api/inventory' ||
        (openChatGPT && req.url === '/api/assistant/connect') ||
        req.url === '/api/assistant/investigate' ||
        req.url === '/api/assistant/sharing' ||
        req.url.startsWith('/api/ssh/') ||
        req.url.startsWith('/api/opnsense/') ||
        req.url === '/api/updates'
      const tab = req.headers['x-pivert-tab']
      const local = req.headers['x-pve-request'] === 'local'
      const paired = req.headers.cookie?.split(/;\s*/).includes(cookie)
      if (launcher && session && local) {
        res.setHeader('Set-Cookie', cookie + '; Path=/api/; HttpOnly; SameSite=Strict')
        if (typeof tab === 'string' && /^[a-f0-9-]{36}$/.test(tab)) {
          if (launchedTabs.size >= 64 && !launchedTabs.has(tab))
            launchedTabs.delete(launchedTabs.values().next().value)
          launchedTabs.add(tab)
        }
      }
      const resumed = local && paired && launchedTabs.has(tab) && req.headers['x-pivert-resume'] === '1'
      if (!launcher && !resumed && (sshOnly || !paired)) {
        if (session && req.headers['x-pve-request'] === 'local')
          return json(200, { server: false, locked: true, user: null })
        return json(403, {})
      }
    }
    const user = security.current(req)
    if (req.url.startsWith('/api/session')) {
      if (!oidcCallback && req.headers['x-pve-request'] !== 'local') return json(403, {})
      try {
        return await security.handle(req, res, json, user)
      } catch {
        return json(400, {})
      }
    }
    if (req.url.startsWith('/api/') && !user) return json(401, {})
    if (req.url.startsWith('/api/assistant/')) {
      if (users || localAI) return json(403, {})
      try {
        const read =
          ssh && req.url === '/api/assistant/investigate'
            ? ssh.reader.bind(ssh, req.headers['x-pivert-tab'])
            : undefined
        const sharing = ssh && ssh.sharing.bind(ssh, req.headers['x-pivert-tab'])
        return await assistant(req, res, origin, json, personal ? openChatGPT : undefined, read, sharing)
      } catch {
        if (!res.headersSent) return json(500, { error: 'Assistant indisponible.' })
        return res.end()
      }
    }
    if (req.url.startsWith('/api/')) {
      if (req.headers['x-pve-request'] !== 'local') return json(403, { error: 'Requête refusée.' })
      if (user.role !== 'admin' && !req.url.startsWith('/api/projects')) return json(403, {})
      if (req.url.startsWith('/api/integrations')) {
        if (req.method !== 'GET' && req.headers.origin !== origin) return json(403, {})
        return integration(req, json, integrations)
      }
      if (req.url.startsWith('/api/advice')) {
        if (req.method !== 'GET' && req.headers.origin !== origin) return json(403, {})
        return advice(req, json, models, store)
      }
      if (req.url.startsWith('/api/operations')) {
        if (req.method !== 'GET' && req.headers.origin !== origin) return json(403, {})
        return ops.route(req, json, user.name)
      }
      if (req.url === '/api/notifications' && req.method === 'GET') {
        try {
          return json(200, journal.view())
        } catch {
          return json(503, { error: 'Base indisponible.' })
        }
      }
      if (req.url.startsWith('/api/connections')) {
        if (req.method !== 'GET' && req.headers.origin !== origin)
          return json(403, { error: 'Origine refusée.' })
        if (users && req.method === 'POST' && req.url.endsWith('/sync')) security.log(user.name, 'sync')
        return pve.route(req, json)
      }
      if (/^\/api\/projects(?:\/|$)/.test(req.url)) {
        if (req.method !== 'GET' && req.headers.origin !== origin)
          return json(403, { error: 'Origine refusée.' })
        try {
          return await projectsAPI(req, json, store(), {
            role: user.role,
            scope: { projects: user.projects, clients: user.clients },
            can: (p) => allowed(user, p),
            log: (action) => {
              if (users) security.log(user.name, action)
            },
          })
        } catch {
          return json(500, { error: 'Base indisponible.' })
        }
      }
      if (users) return json(403, {})
      if (req.url === '/api/updates') {
        if (!ssh || req.method !== 'POST' || req.headers.origin !== origin) return json(403, {})
        try {
          return json(200, await updateCheck())
        } catch {
          return json(502, { error: 'github' })
        }
      }
      if (req.url.startsWith('/api/ssh/') || req.url.startsWith('/api/opnsense/')) {
        if (!ssh || req.method !== 'POST' || req.headers.origin !== origin) return json(403, {})
        return ssh.route(req, json, res)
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
  }
  // A failure nobody anticipated costs one request, not the process and every
  // session, pending plan and unlocked vault it holds in memory.
  const server = createServer((req, res) =>
    respond(req, res).catch((error) => {
      const path = req.url.split('?')[0]
      console.error(
        ['PiVErt', 'erreur interne', req.method + ' ' + path, error?.name, frame(error)].join(' · '),
      )
      if (res.headersSent) return res.destroy()
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Erreur interne.' }))
    }),
  )
  server.canRestart = () => !ssh?.busy && !loading
  server.once('listening', () => journal.start())
  server.once('close', () => journal.close())
  server.once('listening', () => pve.start())
  server.once('close', () => pve.close())
  server.once('close', () => ssh?.close())
  server.once('close', () => assistant.close?.())
  server.once('close', () => db?.close())
  return server
}
