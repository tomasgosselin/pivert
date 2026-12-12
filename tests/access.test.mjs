import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { makeServer } from '../server/app.mjs'
import { hash, accounts, totp, serverConfig } from '../server/access.mjs'
import { openProjects } from '../server/projects.mjs'
import { example } from '../src/exploration.ts'
import { defaults } from '../src/compliance.ts'
import { sample } from '../src/timeline.ts'
test('Chaque secret HTTP configuré doit respecter son seuil dès le démarrage', () => {
  for (const [key, min] of [
    ['apiToken', 32],
    ['proxyToken', 32],
    ['metricsToken', 24],
  ]) {
    for (const bad of ['', 'a'.repeat(min - 1), ' '.repeat(min), 'à'.repeat(min)]) {
      assert.throws(() => makeServer({ [key]: bad }), /PIVERT_/)
    }
    assert.doesNotThrow(() => makeServer({ [key]: 'a'.repeat(min) }))
  }
})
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
      infra: {
        cluster: 'private-cluster',
        version: '9',
        updates: 3,
        pbs: true,
        snapshots: [{ kind: 'VM', vmid: 202, time: 42, verified: 'private-pbs' }],
        users: [{ name: 'private-member' }],
        acl: [{ scope: '/', role: 'Administrator', subject: 'private-member' }],
        routers: [{ name: 'private-router' }],
      },
      policy: { ...defaults, checkAdmins: true },
    })
  const a = add('A'),
    b = add('B')
  const password = 'PiVErt password test only'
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
  const { remaining } = (await get('session')).data
  assert.ok(remaining > 7 * 3600000 && remaining <= 8 * 3600000)
  assert.deepEqual(
    (await get('projects')).data.map((p) => p.id),
    [a.id],
  )
  assert.equal((await get('projects/' + b.id + '/1')).status, 404)
  const transferred = db.save({ ...b, meta: { client: 'A' } })
  const index = (await get('projects/index')).data
  assert.equal(index.length, 2)
  assert.ok(index.every((row) => !row.board && !row.infra))
  const summaries = (await get('projects/overview')).data
  assert.equal(summaries.length, 2)
  assert.doesNotMatch(JSON.stringify(summaries), /private-|snapshots|restores/)
  assert.ok(summaries.every((p) => p.board.report.guests.length && !p.board.lanes))
  const visible = (await get('projects/' + a.id + '/1')).data
  assert.doesNotMatch(JSON.stringify(visible), /private-/)
  assert.doesNotMatch(JSON.stringify((await get('projects')).data), /private-/)
  assert.equal(visible.infra.updates, 3)
  assert.equal(visible.policy.checkAdmins, false)
  assert.deepEqual((await get('projects/' + a.id)).data, [sample(visible)])
  assert.ok(sample(visible).issues < sample(a).issues)
  assert.equal(summaries.find((p) => p.id === a.id).issues, sample(visible).issues)
  assert.deepEqual(
    (await get('projects/' + a.id + '/overview')).data,
    summaries.find((p) => p.id === a.id),
  )
  assert.deepEqual(
    (await get('projects/' + b.id)).data.map((p) => p.rev),
    [transferred.rev],
  )
  assert.equal((await get('projects/' + b.id + '/1')).status, 404)
  assert.equal((await get('projects/' + b.id + '/2')).status, 200)
  db.save({ ...transferred, meta: { client: 'B' } })
  for (const route of ['projects', 'projects/index', 'projects/overview'])
    assert.deepEqual(
      (await get(route)).data.map((row) => row.id),
      [a.id],
    )
  assert.equal((await get('projects/' + b.id + '/2')).status, 404)
  assert.equal((await get('projects/' + b.id + '/overview')).status, 404)
  assert.equal((await get('notifications')).status, 403)
  assert.equal((await send('projects', 'POST', a, cookie)).status, 403)
  assert.equal((await send('projects/' + a.id + '/1', 'DELETE', undefined, cookie)).status, 403)
  const headers = { 'x-pivert-user': 'edit' }
  assert.equal((await send('projects', 'GET', undefined, '', headers)).status, 401)
  headers['x-pivert-proxy'] = proxyToken
  assert.equal((await send('projects', 'POST', b, '', headers)).status, 403)
  assert.equal((await send('projects', 'POST', { ...a, keep: 1 }, '', headers)).status, 403)
  const result = await send(
    'projects',
    'POST',
    {
      ...visible,
      infra: { version: 'changed', updates: 999 },
      name: 'Nouvelle carte',
    },
    '',
    headers,
  )
  assert.equal(result.status, 200)
  assert.equal(result.data.name, 'Nouvelle carte')
  assert.doesNotMatch(JSON.stringify(result.data), /private-/)
  assert.deepEqual(db.get(a.id).infra, a.infra)
  assert.equal(db.get(a.id).policy.checkAdmins, true)
  assert.equal((await send('projects', 'POST', visible, '', headers)).status, 409)
  assert.equal((await send('session/logout', 'POST', {}, cookie)).status, 200)
  assert.equal((await get('projects')).status, 401)
  assert.ok(db.events().length >= 4)
})
