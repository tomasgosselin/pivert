import { providers, expireFlow } from './identity.mjs'
import { randomBytes, timingSafeEqual, scrypt, createHmac } from 'node:crypto'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, readBody } from './projects.mjs'
import { matchToken } from './tokens.mjs'
import { ensure, isId } from '../src/projects.ts'

const key = promisify(scrypt)
export async function hash(password, salt = randomBytes(16).toString('hex')) {
  ensure(
    typeof password === 'string' &&
      password.length >= 14 &&
      password.length <= 512 &&
      /^[a-f0-9]{32}$/.test(salt),
  )
  const digest = await key(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
  return salt + ':' + digest.toString('hex')
}
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function otpSecret() {
  return [...randomBytes(32)].map((b) => alphabet[b % 32]).join('')
}
export function totp(secret, tick) {
  ensure(/^[A-Z2-7]{32}$/.test(secret))
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  const bytes = Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2)))
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(tick))
  const digest = createHmac('sha1', bytes).update(buf).digest()
  const n = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff
  return String(n % 1000000).padStart(6, '0')
}
export const admin = { name: 'local', role: 'admin', clients: [], projects: [] }
export function allowed(user, p) {
  return (
    user.role === 'admin' ||
    (!!p && (user.projects.includes(p.id) || (!!p.meta?.client && user.clients.includes(p.meta.client))))
  )
}
export function accounts({ users, groups = {} }) {
  ensure(Array.isArray(users) && users.length > 0)
  const map = new Map()
  for (const u of users) {
    ensure(typeof u.name === 'string' && /^[a-zA-Z0-9_@.-]{1,100}$/.test(u.name) && !map.has(u.name))
    ensure(['admin', 'editor', 'reader'].includes(u.role))
    ensure([u.proxy === true, u.hash, u.ldap, u.oidc].filter(Boolean).length === 1)
    if (u.hash) ensure(typeof u.hash === 'string' && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(u.hash))
    if (u.ldap)
      ensure(
        typeof u.ldap === 'string' &&
          /^[a-zA-Z][\w.-]*=.+/.test(u.ldap) &&
          u.ldap.length < 1024 &&
          !/[\x00-\x1f]/.test(u.ldap),
      )
    if (u.oidc) {
      ensure(
        typeof u.oidc.issuer === 'string' &&
          typeof u.oidc.sub === 'string' &&
          u.oidc.sub.length > 0 &&
          u.oidc.sub.length <= 255,
      )
      ensure(
        ![...map.values()].some(
          (entry) => entry.oidc?.issuer === u.oidc.issuer && entry.oidc.sub === u.oidc.sub,
        ),
      )
    }
    if (u.otp) ensure(!u.proxy && !u.oidc && /^[A-Z2-7]{32}$/.test(u.otp))
    const scopes = [
      u,
      ...(u.groups ?? []).map((k) => {
        ensure(Object.hasOwn(groups, k))
        return groups[k]
      }),
    ]
    const projects = scopes.flatMap((g) => g.projects ?? [])
    const clients = scopes.flatMap((g) => g.clients ?? [])
    ensure(projects.every(isId) && clients.every((s) => typeof s === 'string' && s.trim()))
    map.set(u.name, {
      name: u.name,
      role: u.role,
      ldap: u.ldap,
      oidc: u.oidc,
      hash: u.hash,
      otp: u.otp,
      proxy: u.proxy === true,
      projects,
      clients,
    })
  }
  return map
}
export function serverConfig(env = process.env) {
  if (!env.PIVERT_ORIGIN) {
    ensure(!env.PIVERT_LISTEN)
    return {}
  }
  const url = new URL(env.PIVERT_ORIGIN)
  ensure(url.protocol === 'https:' && url.origin === env.PIVERT_ORIGIN)
  const users = accounts(
    JSON.parse(readFileSync(join(dataDir(), 'users.json'), 'utf8').replace(/^\uFEFF/, '')),
  )
  return {
    publicOrigin: url.origin,
    users,
    proxyToken: env.PIVERT_PROXY_TOKEN,
    ...providers(users, url.origin, env),
  }
}
export function auth({ users, proxyToken, publicOrigin, ldap, sso, localAI }, store) {
  ensure(!publicOrigin || users?.size)
  const sessions = new Map(),
    attempts = new Map(),
    lastTick = new Map()
  let active = 0
  const cookie = '__Host-pivert'
  const sessionId = (req) =>
    req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
  function log(user, action) {
    store().log({ id: 'system', kind: 'access', text: user + ' · ' + action, at: Date.now() })
  }
  function current(req) {
    if (!users) return admin
    if (matchToken('Bearer ' + (req.headers['x-pivert-proxy'] ?? ''), proxyToken, 'proxy')) {
      const u = users.get(req.headers['x-pivert-user'])
      if (u?.proxy) return u
    }
    const id = sessionId(req)
    const session = sessions.get(id)
    if (session?.end > Date.now()) return session.user
    sessions.delete(id)
    return null
  }
  function describe(user) {
    return {
      ...(sso ? { sso: true } : {}),
      server: !!users,
      localAI: !!localAI,
      user: user ? { name: user.name, role: user.role, proxy: user.proxy === true } : null,
    }
  }
  function establish(u, method) {
    const now = Date.now()
    for (const [k, s] of sessions) if (s.end <= now) sessions.delete(k)
    const token = randomBytes(32).toString('hex')
    log(u.name, method)
    sessions.set(token, { user: u, end: now + 8 * 3600000 })
    return cookie + '=' + token + '; Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Strict'
  }
  async function handle(req, res, json, user) {
    if (users && sso && req.method === 'GET' && req.url.startsWith('/api/session/oidc/callback?')) {
      let location = '/#sso-failed'
      const cookies = [expireFlow]
      try {
        const { issuer, sub } = await sso.finish(req)
        const account = [...users.values()].find((u) => u.oidc?.issuer === issuer && u.oidc.sub === sub)
        ensure(account)
        cookies.push(establish(account, 'login oidc'))
        location = '/#projects'
      } catch {
        log('oidc', 'refused')
      }
      res.writeHead(303, { 'Set-Cookie': cookies, Location: location })
      return res.end()
    }
    if (req.method === 'GET' && req.url === '/api/session') {
      const session = sessions.get(sessionId(req))
      const data = describe(user)
      if (session && session.user === user) data.remaining = Math.max(0, session.end - Date.now())
      return json(200, data)
    }
    if (!users || req.method !== 'POST' || req.headers.origin !== publicOrigin) return json(403, {})
    const set = (value, ttl) =>
      res.setHeader(
        'Set-Cookie',
        cookie + '=' + value + '; Path=/; Max-Age=' + ttl + '; HttpOnly; Secure; SameSite=Strict',
      )
    if (sso && req.url === '/api/session/oidc/start') {
      const flow = await sso.start()
      res.setHeader('Set-Cookie', flow.cookie)
      return json(200, { url: flow.url })
    }
    if (req.url === '/api/session/logout') {
      const id = sessionId(req)
      sessions.delete(id)
      set('', 0)
      if (user) log(user.name, 'logout')
      return json(200, {})
    }
    if (req.url !== '/api/session/login') return json(404, {})
    const body = await readBody(req, 4096)
    const u = users.get(body?.name)
    const id = u?.name ?? '~'
    const now = Date.now()
    const failures = (attempts.get(id) ?? []).filter((n) => n > now - 300000)
    if (active >= 2 || failures.length >= 6) return json(429, {})
    attempts.set(id, [...failures, now])
    active++
    try {
      const password =
        typeof body?.password === 'string' &&
        body.password.length >= (u?.ldap ? 1 : 14) &&
        body.password.length <= 512
          ? body.password
          : ''
      const digest = await hash(
        password.length >= 14 ? password : 'invalid password',
        u?.hash?.slice(0, 32) ?? '0'.repeat(32),
      )
      let ok = !!password && !!u?.hash && timingSafeEqual(Buffer.from(digest), Buffer.from(u.hash))
      if (u?.ldap && password && ldap) ok = await ldap(u.ldap, password)
      if (ok && u.otp) {
        const tick = Math.floor(now / 30000)
        const match = [tick, tick - 1, tick + 1].find((n) => totp(u.otp, n) === body.code)
        ok = !!match && match > (lastTick.get(id) ?? 0)
        if (ok) lastTick.set(id, match)
      }
      if (!ok) {
        log(id, 'refused')
        return json(401, {})
      }
      attempts.delete(id)
      res.setHeader('Set-Cookie', establish(u, u.ldap ? 'login ldap' : 'login'))
      return json(200, describe(u))
    } finally {
      active--
    }
  }
  return { handle, current, log }
}
