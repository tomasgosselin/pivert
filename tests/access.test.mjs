import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { makeServer } from '../server/app.mjs'
import { hash, accounts, totp, serverConfig } from '../server/access.mjs'
import { openProjects } from '../server/projects.mjs'
import { example } from '../src/exploration.ts'
test('TOTP six chiffres et refus du mode exposé sans comptes', () => {
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082')
  assert.throws(() => serverConfig({ PIVERT_LISTEN: '0.0.0.0' }))
  assert.throws(() => serverConfig({ PIVERT_ORIGIN: 'http://example.test' }))
})
test('Sessions sécurisées et isolation des clients, y compris anciennes versions et accès directs', async (t) => {
  const db = openProjects(':memory:')
  const add = (client) =>
    db.save({
      id: crypto.randomUUID(),
      board: example(),
      rev: 0,
      saved: 0,
      keep: 30,
      name: 'Atelier',
      meta: { client },
    })
  const a = add('A'),
    b = add('B')
  const password = 'Pivert password test only'
  const otp = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  const users = accounts({
    groups: { east: { clients: ['A'] } },
    users: [
      { name: 'read', role: 'reader', groups: ['east'], otp, hash: await hash(password) },
      { name: 'edit', role: 'editor', proxy: true, projects: [a.id] },
    ],
  })
  const publicOrigin = 'https://pivert.example.net'
  const proxyToken = 's'.repeat(32)
  const server = makeServer({ users, publicOrigin, proxyToken, projectStore: () => db })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  function send(path, method = 'GET', body, cookie = '', headers = {}) {
    return new Promise((ok, fail) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          path: '/api/' + path,
          method,
          headers: {
            'x-pve-request': 'local',
            cookie,
            host: 'pivert.example.net',
            origin: publicOrigin,
            'content-type': 'application/json',
            ...headers,
          },
        },
        (res) => {
          let text = ''
          res.on('data', (data) => (text += data))
          res.on('end', () =>
            ok({
              status: res.statusCode,
              data: JSON.parse(text),
              cookie: res.headers['set-cookie']?.[0],
            }),
          )
        },
      )
      req.on('error', fail)
      req.end(JSON.stringify(body))
    })
  }
  assert.equal((await send('projects')).status, 401)
  const data = { name: 'read', password }
  assert.equal((await send('session/login', 'POST', data)).status, 401)
  data.code = totp(otp, Math.floor(Date.now() / 30000))
  const { cookie } = await send('session/login', 'POST', data)
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/)
  assert.equal((await send('session/login', 'POST', data)).status, 401)
  const get = (path) => send(path, 'GET', undefined, cookie)
  assert.deepEqual(
    (await get('projects')).data.map((p) => p.id),
    [a.id],
  )
  assert.equal((await get('projects/' + b.id + '/1')).status, 404)
  const transferred = db.save({ ...b, meta: { client: 'A' } })
  assert.deepEqual(
    (await get('projects/' + b.id)).data.map((p) => p.rev),
    [transferred.rev],
  )
  assert.equal((await get('projects/' + b.id + '/1')).status, 404)
  assert.equal((await get('projects/' + b.id + '/2')).status, 200)
  assert.equal((await get('notifications')).status, 403)
  assert.equal((await send('projects', 'POST', a, cookie)).status, 403)
  assert.equal((await send('projects/' + a.id + '/1', 'DELETE', undefined, cookie)).status, 403)
  const headers = { 'x-pivert-user': 'edit' }
  assert.equal((await send('projects', 'GET', undefined, '', headers)).status, 401)
  headers['x-pivert-proxy'] = proxyToken
  assert.equal((await send('projects', 'POST', b, '', headers)).status, 403)
  assert.equal((await send('projects', 'POST', { ...a, keep: 1 }, '', headers)).status, 403)
  assert.equal((await send('projects', 'POST', a, '', headers)).status, 200)
  assert.equal((await send('session/logout', 'POST', {}, cookie)).status, 200)
  assert.equal((await get('projects')).status, 401)
  assert.ok(db.events().length >= 4)
})
