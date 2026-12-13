import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ctFixture } from './ct-fixture.mjs'
import { operations } from '../server/activity.mjs'

async function setup(t) {
  const f = await ctFixture()
  t.after(() => f.close())
  const { access } = (await f.request('inventory', f.profile)).json
  const body = {
    access,
    kind: 'CT',
    id: 121,
    action: 'settings',
    digest: f.state.cfg.digest,
    changes: { memory: 3072 },
  }
  const review = async (input = body, family = 'guest') =>
    (await f.rawRequest('plan', { family, input })).json
  const history = async () => (await f.request('activity')).json.items
  const apply = async (plan, extra = {}, headers = {}) =>
    (await f.rawRequest('apply', { token: plan.token, ...extra }, headers)).json
  return { ...f, access, body, review, history, apply }
}

test('Plans · typed input, no legacy writes, cancel, expiry, tab binding, single consumption and integrity', async (t) => {
  const { body, review, rawRequest, apply, events, state, history } = await setup(t)
  for (const [family, action] of [
    ['ct', 'shutdown'],
    ['guest', 'settings'],
    ['provision', 'create'],
  ])
    assert.equal((await rawRequest(family, { ...body, action, confirmed: true })).json.error, 'plan')
  assert.equal((await review({ ...body, changes: { memory: '3072' } })).error, 'invalid')
  assert.equal((await review({ ...body, action: 'destroy' })).error, 'invalid')
  const cancelled = await review()
  assert.deepEqual(cancelled.changes, [{ field: 'memory', before: 2048, after: 3072 }])
  assert.equal((await rawRequest('cancel', { token: cancelled.token })).status, 200)
  assert.equal((await apply(cancelled)).error, 'plan')
  const expiring = await review()
  const real = Date.now
  try {
    Date.now = () => expiring.expires + 1
    assert.equal((await apply(expiring)).error, 'plan')
  } finally {
    Date.now = real
  }
  const plan = await review()
  assert.equal((await apply(plan, {}, { 'x-pivert-tab': randomUUID() })).error, 'plan')
  assert.equal(events.commands.filter((c) => c.includes(' set ')).length, 0)
  assert.equal((await history()).length, 0)
  const results = await Promise.all([apply(plan, { changes: { memory: 8192 } }), apply(plan)])
  assert.equal(results.filter((r) => r.error === 'plan').length, 1)
  assert.equal(events.commands.filter((c) => c.includes(' set ')).length, 1)
  assert.equal(state.cfg.memory, 3072)
  const [entry] = await history()
  assert.equal(entry.state, 'done')
  assert.deepEqual(
    entry.steps.map((s) => s.name),
    ['checks', 'execute', 'verify'],
  )
  assert.deepEqual(entry.changes, plan.changes)
})

test('Activity · stale digest is rejected, history survives reopening, no credentials or stderr retained', async (t) => {
  const { state, review, apply, history, events, directory, request, access } = await setup(t)
  const plan = await review()
  state.cfg.digest = 'b'.repeat(40)
  assert.equal((await apply(plan)).error, 'stale')
  assert.equal(
    events.commands.some((c) => c.includes(' set ')),
    false,
  )
  const failed = (await history())[0]
  assert.equal(failed.state, 'failed')
  assert.equal(failed.steps[0].name, 'checks')
  const project = (await request('ct', { access, id: 121, action: 'docker' })).json.projects[0].key
  const doc = (await request('ct', { access, id: 121, action: 'edit', file: 0, project })).json
  const edit = {
    action: 'save',
    file: 0,
    project,
    id: 121,
    access,
    version: doc.version,
    content: doc.content + '# do-not-copy-me',
  }
  const save = await review(edit, 'ct')
  state.invalid = true
  assert.equal((await apply(save)).error, 'composeInvalid')
  const secret = /private-setting|do-not-copy-me|services:\n|BEGIN .*PRIVATE/
  assert.doesNotMatch(JSON.stringify([save, await history()]), secret)
  const reopened = operations(directory)
  try {
    const { items } = reopened.history()
    assert.equal(items.length, 2)
    assert.equal(items[1].id, failed.id)
    assert.equal(items[0].error, 'composeInvalid')
  } finally {
    reopened.close()
  }
  assert.doesNotMatch((await readFile(join(directory, 'activity.sqlite'))).toString(), secret)
})

test('Locks · during a clone, protect source and destination across tabs, allow VM and inventory', async (t) => {
  const { state, review, apply, access, profile, request, history, events } = await setup(t)
  const clone = await review({
    access,
    kind: 'CT',
    id: 121,
    action: 'clone',
    newId: 215,
    name: 'clone-test',
  })
  const done = Promise.withResolvers(),
    entered = Promise.withResolvers()
  state.beforeCommand = (cmd) => {
    if (cmd.includes(' clone ')) {
      entered.resolve()
      return done.promise
    }
  }
  state.custom = (cmd) => {
    if (cmd.includes(' clone ')) {
      state.extra = [{ node: state.host, type: 'lxc', vmid: 215, name: 'clone-test', status: 'stopped' }]
      return ['']
    }
    if (cmd.includes("'/cluster/resources'")) return [JSON.stringify(state.extra)]
  }
  const task = apply(clone)
  try {
    await entered.promise
    const headers = { 'x-pivert-tab': randomUUID() }
    const other = (await request('inventory', profile, headers)).json.access
    assert.equal((await history())[0].state, 'running')
    assert.equal(
      (await request('ct', { action: 'shutdown', id: 121, access: other, confirmed: true }, headers))
        .status,
      409,
    )
    assert.equal(
      (await review({ access, kind: 'CT', id: 122, action: 'clone', newId: 215, name: 'other' })).error,
      'busy',
    )
    assert.equal(
      (await request('guest', { id: 150, kind: 'VM', access, confirmed: true, action: 'shutdown' })).json
        .state,
      'stopped',
    )
  } finally {
    done.resolve()
  }
  assert.equal((await task).id, 215)
  assert.equal((await history()).filter((e) => e.state === 'done').length, 2)
  assert.equal(events.commands.filter((c) => c.includes(' clone ')).length, 1)
  assert.equal(
    (await request('ct', { action: 'shutdown', id: 121, access, confirmed: true })).json.state,
    'stopped',
  )
})

test('Inventory · active profile only, live fields filtered, cookie and launch tab required together', async (t) => {
  const { state, request, base, headers, profile, access } = await setup(t)
  assert.deepEqual((await request('resume')).json, {})
  await request('activate', { access })
  const response = await fetch(base + '/api/session', { headers })
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const resume = { 'x-pivert-ssh': '', 'x-pivert-resume': '1', cookie }
  assert.equal((await request('resume', {}, { ...resume, cookie: '' })).status, 403)
  assert.equal((await request('resume', {}, { ...resume, 'x-pivert-tab': randomUUID() })).status, 403)
  state.detailed = {
    format: 'pve-manager-inventory-v1',
    name: state.host,
    guests: [
      { name: state.name, id: 121, kind: 'CT', ports: [{ nic: 'net0', bridge: 'vmbr0', tag: 20 }] },
    ],
    live: {
      bridges: ['vmbr0', 'vmbr42', 'bad bridge'],
      ports: {
        121: {
          net0: {
            addresses: ['10.0.0.5', 'secret'],
            configured: '10.0.0.6/24',
            gateway: '10.0.0.1',
            token: 'secret',
          },
        },
      },
    },
  }
  const result = (await request('resume', {}, resume)).json
  assert.ok(result.access && result.access !== access)
  assert.deepEqual(result.data.live.bridges, ['vmbr0', 'vmbr42'])
  assert.deepEqual(result.data.live.ports[121].net0, {
    addresses: ['10.0.0.5'],
    configured: '10.0.0.6/24',
    gateway: '10.0.0.1',
  })
  assert.doesNotMatch(JSON.stringify(result), /secret/)
  await request('forget', profile)
  assert.deepEqual((await request('resume', {}, resume)).json, {})
})

test('Activity · distinguish denied writes, loss of SSH acknowledgement and interruption without logging stderr', async (t) => {
  const { state, access, review, history, apply, directory } = await setup(t)
  const power = { access, id: 121, action: 'shutdown' }
  state.stderr = 'permission denied do-not-copy'
  state.custom = (cmd) => (cmd.includes('pct shutdown') ? ['', 1] : undefined)
  assert.equal((await apply(await review(power, 'ct'))).error, 'power')
  const [failed] = await history()
  assert.equal(failed.state, 'failed')
  assert.equal(failed.detail, 'denied')
  assert.doesNotMatch(JSON.stringify(failed), /do-not-copy|permission denied/)
  state.custom = (cmd) => (cmd.includes('pct shutdown') ? ['', null] : undefined)
  assert.equal((await apply(await review(power, 'ct'))).error, 'unverified')
  assert.equal((await history())[0].state, 'unverified')
  const gate = Promise.withResolvers(),
    started = Promise.withResolvers()
  state.custom = undefined
  state.beforeCommand = (cmd) => {
    if (cmd.includes('pct shutdown')) {
      started.resolve()
      return gate.promise
    }
  }
  const task = apply(await review(power, 'ct'))
  await started.promise
  const reopened = operations(directory)
  try {
    assert.equal((await history())[0].state, 'running')
    const [unknown] = reopened.history().items
    assert.equal(unknown.error, 'interrupted')
    assert.equal(unknown.state, 'unverified')
    assert.equal(unknown.steps.at(-1).state, 'unverified')
  } finally {
    reopened.close()
    gate.resolve()
  }
  assert.equal((await task).state, 'stopped')
  assert.equal((await history())[0].state, 'done')
})
