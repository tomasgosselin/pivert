import { SignJWT, generateKeyPair, exportJWK } from 'jose'
import { makeAssistant } from '../server/assistant.mjs'
import { openAI } from '../server/openai.mjs'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

// All traffic stays inside the test. Even token verification uses local signing keys.
export async function fakeOpenAI() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'local-test' }
  let record
  const codes = new Map()
  const fixture = {
    config: {},
    requests: [],
    calls: [],
    get registration() {
      return record
    },
    authorize(url) {
      const params = new URL(url).searchParams
      const code = randomUUID()
      const redirect = new URL(params.get('redirect_uri'))
      const client = params.get('client_id')
      assert.equal(params.get('resource'), 'https://api.openai.com/v1')
      assert.equal(params.get('code_challenge_method'), 'S256')
      assert.ok(params.get('nonce'))
      assert.ok(params.get('state'))
      assert.ok(params.get('scope').includes('chatgpt.tokens.use.direct'))
      assert.ok(params.get('ext_agent_host_id').startsWith('urn:uuid:'))
      if (client === 'dynamic_agent_client') {
        assert.equal(params.get('agent_name_hint'), 'PiVErt')
        redirect.searchParams.set('client_id', 'oaiapp_fixture')
      } else {
        assert.equal(client, 'oaiapp_fixture')
        assert.equal(params.has('agent_name_hint'), false)
      }
      redirect.searchParams.set('code', code)
      redirect.searchParams.set('state', params.get('state'))
      codes.set(code, params)
      return redirect
    },
  }
  async function transport(url, opts) {
    const href = url.toString()
    fixture.calls.push(href)
    const config = fixture.config
    if (href === 'https://auth.openai.com/.well-known/jwks.json') return Response.json({ keys: [jwk] })
    if (href === 'https://auth.openai.com/api/accounts/oauth/token') {
      const form = opts.body
      assert.equal(form.get('client_id'), 'oaiapp_fixture')
      assert.equal(form.has('client_secret'), false)
      if (form.get('grant_type') === 'refresh_token') {
        assert.equal(form.get('refresh_token'), 'secret-refresh')
        if (config.expired) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({
          access_token: 'secret-fresh',
          refresh_token: 'secret-rotated',
          token_type: 'Bearer',
          expires_in: 3600,
        })
      }
      const params = codes.get(form.get('code'))
      assert.equal(params.get('redirect_uri'), form.get('redirect_uri'))
      assert.equal(
        params.get('code_challenge'),
        createHash('sha256').update(form.get('code_verifier')).digest('base64url'),
      )
      const id = await new SignJWT({
        nonce: params.get('nonce'),
        email: 'dev@example.test',
        email_verified: true,
        ...config.claims,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'local-test' })
        .setIssuedAt()
        .setIssuer('https://auth.openai.com')
        .setSubject(config.subject ?? 'fixture-user')
        .setAudience(config.audience ?? 'oaiapp_fixture')
        .setExpirationTime('5m')
        .sign(privateKey)
      return Response.json({
        id_token: config.invalid ? id + 'tamper' : id,
        access_token: 'secret-test',
        token_type: 'Bearer',
        refresh_token: 'secret-refresh',
        expires_in: config.nearExpiry ? 1 : 3600,
        scope: config.identityOnly ? 'openid profile email' : params.get('scope'),
      })
    }
    if (href === 'https://auth.openai.com/api/accounts/oauth/revoke') {
      assert.equal(opts.body.get('token'), config.nearExpiry ? 'secret-rotated' : 'secret-refresh')
      assert.equal(opts.body.get('token_type_hint'), 'refresh_token')
      assert.equal(opts.body.get('client_id'), 'oaiapp_fixture')
      return new Response('', { status: config.revokeFailure ? 400 : 200 })
    }
    assert.equal(
      opts.headers.Authorization,
      config.nearExpiry ? 'Bearer secret-fresh' : 'Bearer secret-test',
    )
    if (href === 'https://api.openai.com/v1/models')
      return Response.json({
        models: [
          { visibility: 'hidden', slug: 'hidden' },
          { visibility: 'list', slug: 'test-model', display_name: 'Modèle de test' },
          { visibility: 'list', slug: 'test-mini', display_name: 'Test mini' },
        ],
      })
    assert.equal(href, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(opts.body)
    // Half an emoji is valid in a JSON escape but cannot be encoded as UTF-8.
    if (body.input.some((i) => typeof i.content === 'string' && !i.content.isWellFormed()))
      return Response.json({ error: { message: 'sensitive-detail' } }, { status: 400 })
    fixture.requests.push(body)
    assert.equal(body.store, false)
    assert.equal(body.stream, true)
    assert.equal(body.model, 'test-model')
    if ((body.tools || body.input.some((i) => i.type === 'function_call_output')) && config.respond)
      return config.respond(body, opts.signal)
    assert.equal(body.tools, undefined)
    assert.ok(body.input.every((i) => i.role === 'user' || i.role === 'assistant'))
    if (config.chat) return config.chat(body, opts.signal)
    const chunks = [
      { type: 'response.output_text.delta', delta: '**Proposition**\n' },
      {
        type: 'response.output_text.delta',
        delta:
          'Déplace cette carte de M2 vers Z2 pour tester la séparation.\n' +
          '~~~pveplan\n[{"carte":"M2/net0","zone":"Z2"}]\n~~~'.replaceAll('~', String.fromCharCode(96)),
      },
    ]
    if (!config.incomplete)
      chunks.push(
        config.failure
          ? {
              type: 'response.failed',
              response: { error: { code: config.failure, message: 'sensitive-detail' } },
            }
          : { type: 'response.completed', response: { status: 'completed' } },
      )
    const bytes = Buffer.from(
      chunks.map((e) => 'event: ' + e.type + '\r\ndata: ' + JSON.stringify(e) + '\r\n\r\n').join(''),
    )
    return new Response(
      new ReadableStream({
        start(c) {
          for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.subarray(i, i + 7))
          c.close()
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  }
  fixture.handler = (storage) =>
    makeAssistant({
      storage,
      provider: openAI(transport),
      registration: {
        load: async () => record,
        save: async (value) => {
          record = value
        },
      },
    })
  fixture.assistant = fixture.handler()
  return fixture
}
