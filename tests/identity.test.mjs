import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { generateKeyPair, SignJWT, exportJWK } from 'jose'
import { accounts, auth } from '../server/access.mjs'
import { directory, providers, singleSignOn } from '../server/identity.mjs'

const issuer = 'https://id.example.invalid',
  origin = 'https://pivert.example.invalid'
const clientId = 'pivert',
  secret = 'test-only'
const user = { name: 'atelier', role: 'reader', oidc: { issuer, sub: '2323' }, clients: ['A'] }
const member = { name: 'membre', role: 'editor', ldap: 'uid=marie,ou=staff,dc=example,dc=invalid' }
function session(config) {
  const events = []
  const security = auth(
    { users: accounts({ users: [user, member] }), publicOrigin: origin, ...config },
    () => ({ log: (event) => events.push(event.text) }),
  )
  return {
    events,
    security,
    async request(url, method = 'GET', body = {}, cookie = '') {
      const req = Readable.from([Buffer.from(JSON.stringify(body))])
      Object.assign(req, {
        headers: { origin, 'content-type': 'application/json', cookie },
        url,
        method,
      })
      const result = { headers: {} }
      const res = {
        setHeader: (key, value) => (result.headers[key] = value),
        writeHead(status, headers) {
          Object.assign(result, { status, headers })
        },
        end() {},
      }
      await security.handle(
        req,
        res,
        (status, data) => Object.assign(result, { status, data }),
        security.current(req),
      )
      return result
    },
  }
}
test('LDAPS sur une identité fixe, certificat obligatoire et fermeture de la connexion', async () => {
  assert.throws(() => directory('ldap://ldap.example.invalid'))
  assert.throws(() => directory('ldaps://u:p@ldap.example.invalid'))
  assert.throws(() => accounts({ users: [{ ...member, proxy: true }] }))
  assert.throws(() => accounts({ users: [user, { ...user, name: 'doubled' }] }))
  assert.throws(() => providers(accounts({ users: [user] }), origin, {}))
  let closed = 0,
    binds = 0
  const ldap = directory('ldaps://ldap.example.invalid', (options) => {
    assert.equal(options.tlsOptions.rejectUnauthorized, true)
    return {
      async bind(dn, pw) {
        binds++
        assert.equal(dn, member.ldap)
        if (pw !== 'test-value') throw Error('refused')
      },
      async unbind() {
        closed++
      },
    }
  })
  const { request, events } = session({ ldap })
  const login = (password) => request('/api/session/login', 'POST', { name: member.name, password })
  assert.equal((await login('')).status, 401)
  assert.equal((await login('wrong')).status, 401)
  const result = await login('test-value')
  assert.equal(result.status, 200)
  assert.equal(
    (await request('/api/session', 'GET', {}, result.headers['Set-Cookie'])).data.user.name,
    'membre',
  )
  assert.equal(closed, 2)
  assert.equal(binds, closed)
  assert.doesNotMatch(events.join(','), /test-value|wrong|uid=/)
})

test('SSO signé de bout en bout avec fournisseur simulé, PKCE, nonce, état et session à usage unique', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'id-key', alg: 'RS256' }
  let nonce,
    now = Date.now(),
    subject = user.oidc.sub,
    exchanges = 0
  const sso = singleSignOn(
    { issuer, clientId, secret, origin },
    async (url, init) => {
      const path = new URL(url).pathname
      if (path === '/.well-known/openid-configuration')
        return Response.json({
          issuer,
          authorization_endpoint: issuer + '/authorize',
          token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/keys',
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
        })
      if (path === '/keys') return Response.json({ keys: [jwk] })
      assert.equal(path, '/token')
      exchanges++
      const params = new URLSearchParams(init.body)
      assert.ok(params.get('code_verifier').length > 40)
      assert.equal(params.get('redirect_uri'), origin + '/api/session/oidc/callback')
      const id_token = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'id-key' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .setSubject(subject)
        .setIssuer(issuer)
        .setAudience(clientId)
        .sign(privateKey)
      return Response.json({
        id_token,
        access_token: 'access-test-only',
        token_type: 'Bearer',
        expires_in: 300,
      })
    },
    () => now,
  )
  const { request, events } = session({ sso })
  const begin = async () => {
    const flow = await request('/api/session/oidc/start', 'POST')
    const params = new URL(flow.data.url).searchParams
    assert.equal(params.get('code_challenge_method'), 'S256')
    assert.equal(params.get('scope'), 'openid')
    nonce = params.get('nonce')
    assert.ok(nonce)
    const callback = '/api/session/oidc/callback?code=example&state=' + params.get('state')
    return (cookie = flow.headers['Set-Cookie']) => request(callback, 'GET', {}, cookie)
  }
  const login = await begin()
  assert.equal((await login('')).headers.Location, '/#sso-failed')
  assert.equal(exchanges, 0)
  const ok = await login()
  assert.equal(ok.headers.Location, '/#projects')
  assert.equal(
    (await request('/api/session', 'GET', {}, ok.headers['Set-Cookie'][1])).data.user.name,
    user.name,
  )
  assert.equal((await login()).headers.Location, '/#sso-failed')
  const mismatch = await begin()
  nonce = 'incorrect'
  assert.equal((await mismatch()).headers.Location, '/#sso-failed')
  const unknown = await begin()
  subject = 'other'
  assert.equal((await unknown()).headers.Location, '/#sso-failed')
  const stale = await begin()
  now += 300001
  assert.equal((await stale()).headers.Location, '/#sso-failed')
  assert.equal(exchanges, 3)
  assert.doesNotMatch(events.join(','), /access-test-only|2323|secret/)
})
