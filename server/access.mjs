import { randomBytes, timingSafeEqual, scrypt, createHmac } from 'node:crypto'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, readBody } from './projects.mjs'
import { matchToken } from './monitor.mjs'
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
    ensure(u.proxy === true || /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(u.hash))
    if (u.otp) ensure(!u.proxy && /^[A-Z2-7]{32}$/.test(u.otp))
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
  return { publicOrigin: url.origin, users, proxyToken: env.PIVERT_PROXY_TOKEN }
}
export function auth({ users, proxyToken, publicOrigin }, store) {
  ensure(!publicOrigin || users?.size)
  const sessions = new Map(),
    attempts = new Map(),
    lastTick = new Map()
  let active = 0
  const cookie = '__Host-pivert'
  function log(user, action) {
    store().log({ id: 'system', kind: 'access', text: user + ' · ' + action, at: Date.now() })
  }
  function current(req) {
    if (!users) return admin
    if (matchToken('Bearer ' + (req.headers['x-pivert-proxy'] ?? ''), proxyToken)) {
      const u = users.get(req.headers['x-pivert-user'])
      if (u?.proxy) return u
    }
    const id = req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const session = sessions.get(id)
    if (session?.end > Date.now()) return session.user
    sessions.delete(id)
    return null
  }
  function describe(user) {
    return {
      server: !!users,
      user: user ? { name: user.name, role: user.role, proxy: user.proxy === true } : null,
    }
  }
  async function handle(req, res, json, user) {
    if (req.method === 'GET' && req.url === '/api/session') return json(200, describe(user))
    if (!users || req.method !== 'POST' || req.headers.origin !== publicOrigin) return json(403, {})
    const set = (value, ttl) =>
      res.setHeader(
        'Set-Cookie',
        cookie + '=' + value + '; Path=/; Max-Age=' + ttl + '; HttpOnly; Secure; SameSite=Strict',
      )
    if (req.url === '/api/session/logout') {
      const id = req.headers.cookie
        ?.split(/;\s*/)
        .find((s) => s.startsWith(cookie + '='))
        ?.slice(cookie.length + 1)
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
        typeof body?.password === 'string' && body.password.length >= 14 && body.password.length <= 512
          ? body.password
          : ''
      const digest = await hash(password || 'invalid password', u?.hash?.slice(0, 32) ?? '0'.repeat(32))
      let ok = !!password && !!u && !u.proxy && timingSafeEqual(Buffer.from(digest), Buffer.from(u.hash))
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
      for (const [k, s] of sessions) if (s.end <= now) sessions.delete(k)
      const token = randomBytes(32).toString('hex')
      log(id, 'login')
      sessions.set(token, { user: u, end: now + 8 * 3600000 })
      set(token, 28800)
      return json(200, describe(u))
    } finally {
      active--
    }
  }
  return { handle, current, log }
}
