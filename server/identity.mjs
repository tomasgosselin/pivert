import { Client } from 'ldapts'
import * as oidc from 'openid-client'
import { ensure } from '../src/projects.ts'

export function directory(address, create = (options) => new Client(options)) {
  const url = new URL(address)
  ensure(
    url.protocol === 'ldaps:' &&
      url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ['', '/'].includes(url.pathname),
  )
  const options = {
    url: url.href,
    connectTimeout: 4000,
    timeout: 6000,
    tlsOptions: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: url.hostname },
  }
  return async (dn, password) => {
    if (!dn || !password || password.length > 512 || password.includes('\0')) return false
    const client = create({ ...options })
    try {
      await client.bind(dn, password)
      return true
    } catch {
      return false
    } finally {
      await client.unbind().catch(() => {})
    }
  }
}

const redirect = '/api/session/oidc/callback'
const pendingCookie = '__Host-pivert-login'
export const expireFlow = pendingCookie + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'
export function singleSignOn({ issuer, clientId, secret, origin }, transport = fetch, now = Date.now) {
  const url = new URL(issuer)
  ensure(
    url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      clientId &&
      secret &&
      origin,
  )
  const pending = new Map()
  let config
  // The authority and the callback are both fixed by the administrator.
  async function discover() {
    if (config) return config
    const cfg = await oidc.discovery(
      url,
      clientId,
      { client_secret: secret, id_token_signed_response_alg: 'RS256' },
      oidc.ClientSecretBasic(secret),
      {
        [oidc.customFetch]: transport,
        timeout: 8,
      },
    )
    const meta = cfg.serverMetadata()
    ensure(meta.issuer === issuer)
    for (const endpoint of [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri]) {
      const u = new URL(endpoint)
      ensure(u.protocol === 'https:' && !u.username && !u.password && !u.hash)
    }
    oidc.enableNonRepudiationChecks(cfg)
    config = cfg
    return cfg
  }
  return {
    async start() {
      const cfg = await discover()
      const state = oidc.randomState(),
        nonce = oidc.randomNonce(),
        browser = oidc.randomState()
      const verifier = oidc.randomPKCECodeVerifier()
      const address = oidc.buildAuthorizationUrl(cfg, {
        redirect_uri: origin + redirect,
        scope: 'openid',
        response_type: 'code',
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      })
      for (const [id, value] of pending) if (value.expires <= now()) pending.delete(id)
      ensure(pending.size < 200)
      pending.set(browser, { state, nonce, verifier, expires: now() + 300000 })
      return {
        url: address.href,
        cookie: pendingCookie + '=' + browser + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=300',
      }
    },
    async finish(req) {
      ensure(req.method === 'GET' && req.url.startsWith(redirect + '?'))
      const callback = new URL(origin + req.url)
      const browser = req.headers.cookie
        ?.split(/;\s*/)
        .find((s) => s.startsWith(pendingCookie + '='))
        ?.slice(pendingCookie.length + 1)
      const saved = pending.get(browser)
      ensure(saved && saved.expires > now() && saved.state === callback.searchParams.get('state'))
      pending.delete(browser)
      const result = await oidc.authorizationCodeGrant(config, callback, {
        idTokenExpected: true,
        pkceCodeVerifier: saved.verifier,
        expectedNonce: saved.nonce,
        expectedState: saved.state,
      })
      const claims = result.claims()
      const audiences = [claims?.aud].flat()
      ensure(
        claims?.iss === issuer &&
          audiences.length === 1 &&
          audiences[0] === clientId &&
          (!claims.azp || claims.azp === clientId) &&
          typeof claims.sub === 'string' &&
          claims.sub.length,
      )
      return { issuer, sub: claims.sub }
    },
  }
}
export function providers(users, origin, env) {
  const entries = [...users.values()]
  const ldap = entries.some((u) => u.ldap) ? directory(env.PIVERT_LDAP_URL) : null
  const subjects = entries.filter((u) => u.oidc)
  const issuer = env.PIVERT_OIDC_ISSUER
  ensure(subjects.every((u) => u.oidc.issuer === issuer))
  const sso = subjects.length
    ? singleSignOn({
        issuer,
        clientId: env.PIVERT_OIDC_CLIENT_ID,
        secret: env.PIVERT_OIDC_SECRET,
        origin,
      })
    : null
  return { ldap, sso }
}
