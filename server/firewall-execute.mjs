import { SshError, requireValue as check } from './ssh-keys.mjs'
import { step, progress } from './activity.mjs'
import { execute, quote } from './ssh-session.mjs'
import { getPve } from './guests.mjs'
import { opnItem, pveRows, pveRow, search, split, stamp, uuid } from './firewall-read.mjs'

const pveProperties = [
  'type',
  'action',
  'macro',
  'iface',
  'source',
  'dest',
  'proto',
  'enable',
  'log',
  'sport',
  'dport',
  'comment',
  'icmp-type',
]
function clean(raw) {
  const copy = {}
  for (const [field, value] of Object.entries(raw)) {
    if (['pos', 'digest', 'ipversion'].includes(field) || value == null || value === '') continue
    copy[field] = typeof value === 'object' ? value : String(value)
  }
  return copy
}
const same = (a, b) => stamp(a) === stamp(b)
const contents = (rows) => rows.map(clean)
function move(list, from, to) {
  list.splice(to, 0, list.splice(from, 1)[0])
  return { moveto: to > from ? to + 1 : to }
}
function params(data) {
  const flags = [],
    unset = []
  for (const [field, value] of Object.entries(data)) {
    check(pveProperties.includes(field) || ['moveto', 'digest'].includes(field), 'firewall_value')
    if (value == null) unset.push(field)
    else {
      check(['string', 'number'].includes(typeof value) && !/[\0\r\n]/.test(value), 'firewall_value')
      flags.push('--' + field, quote(value))
    }
  }
  if (unset.length) flags.push('--delete', quote(unset.join(',')))
  return flags.join(' ')
}

// PVE creates at the head. Move a disabled new rule first and only then
// enable it. Each inverse is conditional on the entire observed rule list.
function proxmox(client, layer, scope, guard) {
  const path = scope.path + '/rules'
  let rows = scope.rules.map((r) => r.raw)
  const read = async () => pveRows(layer, await getPve(client, path)).map((r) => r.raw)
  async function send(verb, pos, data, current) {
    if (verb !== 'create') {
      const digest = current[pos]?.digest
      check(/^[0-9a-f]{40}$/.test(digest), 'stale')
      data = { ...data, digest }
    }
    const route = path + (verb === 'create' ? '' : '/' + pos)
    const cmd = '/usr/bin/pvesh ' + verb + ' ' + quote(route) + ' ' + params(data)
    guard()
    await execute(client, cmd, 'edit')
  }
  async function verify() {
    const next = await read()
    check(same(next, rows), 'stale')
    return next
  }
  async function write(entry, record, undo) {
    const { op, pos, to, patch } = entry
    async function change(verb, from, values, dest) {
      const old = await verify()
      const next = contents(old)
      const previous = next[from]
      let flags = values
      if (verb === 'create') next.unshift(clean(values))
      else if (verb === 'delete') next.splice(from, 1)
      else if (dest !== undefined) flags = move(next, from, dest)
      else next[from] = clean({ ...previous, ...values })
      if (same(contents(old), next)) return
      record.state = 'uncertain'
      await send(verb, from, flags, old)
      const actual = await read()
      check(same(contents(actual), next), 'unverified')
      rows = actual
      record.state = 'written'
      undo.push({
        record,
        restore: async () => {
          const live = await verify()
          if (verb === 'create') await send('delete', 0, {}, live)
          else if (verb === 'delete') {
            const disabled = { ...previous, enable: '0' }
            await send('create', 0, disabled, live)
            let list = await read()
            check(same(contents(list), [disabled, ...next]), 'unverified')
            if (from !== 0) {
              await send('set', 0, { moveto: from + 1 }, list)
              list = await read()
              const expected = contents(old)
              expected[from] = disabled
              check(same(contents(list), expected), 'unverified')
            }
            if (previous.enable === '1') await send('set', from, { enable: 1 }, list)
          } else if (dest !== undefined) await send('set', dest, move([...next], dest, from), live)
          else
            await send(
              'set',
              from,
              Object.fromEntries(Object.keys(values).map((k) => [k, previous[k] ?? null])),
              live,
            )
          const restored = await read()
          check(same(contents(restored), contents(old)), 'unverified')
          rows = restored
        },
      })
    }
    if (op === 'delete') await change('delete', pos, {})
    else if (op === 'create') {
      await change(
        'create',
        0,
        Object.fromEntries(Object.entries({ ...patch, enable: 0 }).filter(([, v]) => v !== null)),
      )
      if (to !== 0) await change('set', 0, {}, to)
      if (patch.enable) await change('set', to, { enable: 1 })
    } else {
      if (Object.keys(patch).length) await change('set', pos, patch)
      if (to !== pos) await change('set', pos, {}, to)
    }
    if (op !== 'delete') record.result = pveRow(layer, rows[to], entry.id).ref
  }
  return { write, verify, rows: () => rows }
}
const canon = (data) =>
  data.content === undefined ? data : { ...data, content: split(data.content).sort() }
const matches = (actual, expected) =>
  Object.entries(canon(expected)).every(([k, v]) => same(canon(actual)[k] ?? '', v))
function appliance(api, scope, guard) {
  const { call } = api
  const tracked = []
  let aliases = false,
    filters = false
  async function exists(alias, id) {
    const issues = {}
    const rows = await search(call, alias ? 'aliases' : 'rules', issues)
    check(!Object.keys(issues).length, 'unverified')
    return rows.some((r) => r.uuid === id)
  }
  async function submit(alias, op, id, data) {
    const prefix = alias ? 'alias/' : 'filter/'
    const method = op === 'create' ? 'add' : op === 'delete' ? 'del' : 'set'
    const path = prefix + method + (alias ? 'Item' : 'Rule') + (op === 'create' ? '' : '/' + id)
    const body = op === 'delete' ? {} : alias ? { alias: data } : { rule: data }
    guard()
    const reply = await call(path, body)
    check(reply?.result !== 'failed', 'rejected')
    check(
      op === 'delete' ? ['deleted', 'saved'].includes(reply?.result) : reply?.result === 'saved',
      'uncertain',
    )
    if (op !== 'create') return id
    check(uuid(reply.uuid), 'uncertain')
    return reply.uuid
  }
  async function write(entry, record, undo) {
    const { layer, op, before, patch } = entry
    const alias = layer === 'alias'
    const original = before?.raw
    if (before) {
      const prior = await opnItem(call, alias, before.id)
      check(same(prior, original), 'stale')
    }
    if (alias) aliases = true
    else filters = true
    record.state = 'uncertain'
    const id = await submit(alias, op, before?.id, patch)
    let after = op === 'delete' ? null : await opnItem(call, alias, id)
    if (after) check(matches(after, { ...original, ...patch }), 'unverified')
    else check(!(await exists(alias, id)), 'unverified')
    record.state = 'written'
    const verify = async () => {
      if (after) check(same(await opnItem(call, alias, id), after), 'stale')
      else check(!(await exists(alias, id)), 'stale')
    }
    tracked.push(verify)
    if (entry.stage) {
      // The disabled rule already has an inverse bound to its UUID. Change
      // its expected state only after the enable was re-read successfully.
      entry.activate = async () => {
        await verify()
        record.state = 'uncertain'
        await submit(false, 'update', id, { enabled: '1' })
        const live = await opnItem(call, false, id)
        check(matches(live, { ...after, enabled: '1' }), 'unverified')
        after = live
        record.state = 'written'
      }
    }
    if (after) record.result = opnRef(alias, scope.origin, id)
    undo.push({
      record,
      restore: async () => {
        await verify()
        if (!before) {
          await submit(alias, 'delete', id, {})
          check(!(await exists(alias, id)), 'unverified')
        } else if (!after) {
          // Recreated MVC objects have a new UUID. Never claim an identical restore.
          const { prio_group, ...data } = original
          const fresh = await submit(alias, 'create', null, data)
          check(matches(await opnItem(call, alias, fresh), data), 'unverified')
          record.state = 'recreated'
          record.result = opnRef(alias, scope.origin, fresh)
        } else {
          await submit(
            alias,
            'update',
            id,
            Object.fromEntries(Object.keys(patch).map((k) => [k, original[k] ?? ''])),
          )
          check(matches(await opnItem(call, alias, id), original), 'unverified')
        }
      },
    })
  }
  return {
    write,
    async verify() {
      for (const check of tracked) await check()
    },
    async reload() {
      for (const action of [
        ...(aliases ? ['alias/reconfigure'] : []),
        ...(filters ? ['filter/apply'] : []),
      ]) {
        guard()
        const result = await call(action, {})
        check(/^(ok|done|success)$/i.test(String(result?.status).trim()), 'apply')
      }
    },
  }
}
function opnRef(alias, origin, id) {
  return (alias ? 'A' : 'O') + stamp([origin, id]).slice(0, 12)
}

// Report each step, including an indeterminate last request. Do not retry
// writes on transport errors. Compensation uses freshly checked preconditions.
export async function executeFirewall(client, { snapshot: s, api }, program, guard, network) {
  if (network) program = [{ layer: 'network', op: 'move', ref: network.nic }, ...program]
  const adapters = new Map(),
    undo = []
  const reports = program.map(({ layer, op, ref }, i) => ({
    index: i + 1,
    layer,
    op,
    ref,
    state: 'skipped',
  }))
  let remote, active
  try {
    if (network) {
      progress(reports)
      for (const [i, entry] of program.entries()) {
        if (entry.op !== 'create' || entry.layer !== 'opnsense') continue
        step('move_stage')
        active = reports[i]
        active.state = 'checking'
        progress(reports)
        remote ??= appliance(api, s.layers.opnsense, guard)
        entry.stage = true
        entry.patch = { ...entry.patch, enabled: '0' }
        await remote.write(entry, active, undo)
        progress(reports)
      }
    } else step('execute')
    for (const [i, entry] of program.entries()) {
      active = reports[i]
      active.state = 'checking'
      guard()
      const layer = entry.layer
      if (network) {
        progress(reports)
        step(layer === 'network' ? 'move_nic' : 'move_filters')
      }
      if (layer === 'network') await network.write(active, undo)
      else if (entry.activate) await entry.activate()
      else if (['opnsense', 'alias'].includes(layer)) {
        remote ??= appliance(api, s.layers.opnsense, guard)
        await remote.write(entry, active, undo)
      } else {
        if (!adapters.has(layer)) adapters.set(layer, proxmox(client, layer, s.layers[layer], guard))
        await adapters.get(layer).write({ ...entry, id: s.id }, active, undo)
      }
      if (network) progress(reports)
    }
    active = undefined
    if (remote) {
      step('reload')
      await remote.verify()
      await remote.reload()
    }
    step('verify')
    await network?.verify()
    for (const adapter of adapters.values()) await adapter.verify()
    await remote?.verify()
    for (const [i, report] of reports.entries()) {
      const { to, layer } = program[i]
      if (adapters.has(layer) && report.op !== 'delete') {
        let final = to
        for (const next of program.slice(i + 1).filter((p) => p.layer === layer)) {
          if (next.op !== 'create' && next.pos < final) final--
          if (next.op !== 'delete' && next.to <= final) final++
        }
        report.result = pveRow(layer, adapters.get(layer).rows()[final], s.id).ref
      }
      report.state = 'verified'
    }
    const partial = network?.result.followUp
    return {
      status: partial ? 'partial' : 'verified',
      reports,
      connectivity: 'not_tested',
      ...network?.result,
      ...(partial && { partial, error: partial }),
    }
  } catch (error) {
    const code = error instanceof SshError ? (error.detail ?? error.message) : 'unverified'
    if (active && (active.state === 'checking' || ['denied', 'rejected', 'unsupported'].includes(code)))
      active.state = 'failed'
    if (undo.length) {
      step('rollback')
      for (const { record, restore } of undo.reverse()) {
        try {
          await restore()
          if (!['uncertain', 'recreated', 'rollback_failed', 'config_restored'].includes(record.state))
            record.state = 'restored'
        } catch (reason) {
          record.reason = reason instanceof SshError ? reason.message : 'unverified'
          record.state = 'rollback_failed'
        }
        if (network) progress(reports)
      }
      const reverted = reports.filter(
        (r) => ['alias', 'opnsense'].includes(r.layer) && ['restored', 'recreated'].includes(r.state),
      )
      if (reverted.length) {
        try {
          // Applying the filter also publishes unrelated pending writes. In
          // particular, never reload a failed batch with an unknown last write.
          check(
            !reports.some(
              (r) =>
                ['alias', 'opnsense'].includes(r.layer) &&
                ['uncertain', 'rollback_failed'].includes(r.state),
            ),
            'unverified',
          )
          await remote.reload()
        } catch {
          for (const r of reverted) r.state = 'reload_unverified'
        }
      }
    }
    const partial = reports.some((r) => !['skipped', 'failed', 'restored'].includes(r.state))
    return {
      status: partial ? 'partial' : 'failed',
      reports,
      error: code,
      partial: partial ? code : undefined,
      cleanup: !partial,
      connectivity: 'not_tested',
      ...(network && { live: network.result.live }),
    }
  }
}
