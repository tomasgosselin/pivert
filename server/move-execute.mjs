import { setTimeout as delay } from 'node:timers/promises'
import { isIP } from 'node:net'
import { getPve, powerState } from './guests.mjs'
import { execute, quote } from './ssh-session.mjs'
import { networkCards } from './network-links.mjs'
import { guestConfig } from './network-read.mjs'
import { requireValue as check } from './ssh-keys.mjs'
import { stamp, contains } from './firewall-read.mjs'
import { host } from './move-address.mjs'
import { step } from './activity.mjs'

function fields(spec) {
  const values = {}
  if (spec === undefined) return values
  check(typeof spec === 'string' && !/[\r\n\0]/.test(spec), 'config')
  for (const entry of spec.split(',')) {
    const match = /^([\w-]+)=(.+)$/.exec(entry)
    check(match && !Object.hasOwn(values, match[1]) && match[1] !== '__proto__', 'config')
    values[match[1]] = match[2]
  }
  return values
}
export function patch(spec, values) {
  const next = { ...fields(spec), ...values }
  return Object.entries(next)
    .filter(([, v]) => v != null)
    .map(([k, v]) => k + '=' + v)
    .join(',')
}
const ports = (cfg) =>
  Object.fromEntries(
    Object.keys(cfg)
      .filter((k) => /^(?:net|ipconfig)\d+$/.test(k) && cfg[k] != null)
      .map((k) => [k, fields(cfg[k])]),
  )
const same = (a, b) => stamp(ports(a)) === stamp(ports(b))
export async function configuration(client, node, g, current = false) {
  const cfg = await getPve(
    client,
    node + (g.kind === 'VM' ? '/qemu/' : '/lxc/') + g.id + '/config',
    current ? ' --current 1' : '',
  )
  check(
    /^[0-9a-f]{40}$/.test(cfg?.digest) &&
      !Number(cfg.template) &&
      !cfg.lock &&
      (!(cfg.hostname || cfg.name) || (cfg.hostname || cfg.name) === g.name),
    'stale',
  )
  return cfg
}

// The NIC is a participant in the same undo stack as both filters. Only
// approved slots can be written. Never restore an entire guest configuration.
export function networkWriter(client, node, g, cfg, edits, card, zone, families, guard, hasFilters) {
  const vm = g.kind === 'VM',
    running = g.state === 'running'
  const next = { ...cfg, ...edits }
  const keys = Object.keys(edits)
  const result = { connectivity: 'not_tested', live: running ? 'unobserved' : 'stopped' }
  const routeTargets = new Set(families.flatMap((f) => (f.gateway ? [f.gateway] : [])))
  if (vm) result.followUp = 'move_vm'
  else if (families.some((f) => f.mode === 'manual')) result.followUp = 'move_manual'
  const read = async (active = false) => {
    guard()
    const live = await configuration(client, node, g, active)
    check((await powerState(client, g)) === g.state, 'stale')
    return live
  }
  // A hotplug can persist the new VLAN before a second IP update fails.
  // Never claim an unknown value, other port or changed option as our own.
  function intermediate(live) {
    if (!same({ ...live, ...edits }, next)) return false
    return keys.every((k) => {
      const a = fields(cfg[k]),
        b = fields(next[k]),
        seen = fields(live[k])
      return Object.keys({ ...a, ...b, ...seen }).every((f) => seen[f] === a[f] || seen[f] === b[f])
    })
  }
  const save = async (live, target) => {
    const flags = keys.map((k) => {
      check(/^(net|ipconfig)\d{1,3}$/.test(k), 'config')
      return target[k] == null ? '--delete ' + quote(k) : '--' + k + ' ' + quote(target[k])
    })
    guard()
    await execute(
      client,
      (vm ? '/usr/sbin/qm' : '/usr/sbin/pct') +
        ' set ' +
        g.id +
        ' --digest ' +
        live.digest +
        ' ' +
        flags.join(' '),
      'edit',
      { timeout: 120000 },
    )
  }
  let written
  async function verify() {
    const live = await read()
    check(live.digest === written.digest && same(live, next), 'stale')
    const actual = await read(true)
    const port = networkCards(actual, g.kind).find((c) => c.nic === card.nic)
    if (port) {
      const { nic, vlan, bridge, mac, configured, gateways } = port
      result.network = { ...result.network, nic, vlan, bridge, mac, configured, gateways }
    }
    if (!same(actual, next)) {
      check(vm && running && !hasFilters && intermediate(actual), 'unverified')
      result.live = 'pending'
      result.followUp = 'move_pending'
    }
  }
  async function inspectLive(rollback = false) {
    if (!running) return
    const observed = await guestConfig(client, node, { ...g, status: g.state }, guard, undefined, true)
    const port = observed.cards?.find((c) => c.nic === card.nic)
    if (!port?.active || port.addressIssue) return 'unobserved'
    const active = port.active.map(host)
    if (rollback) {
      const expected = card.configured.map(host).filter((ip) => card.active?.map(host).includes(ip))
      check(
        expected.every((ip) => active.includes(ip)),
        'unverified',
      )
      for (const gateway of card.routes ?? [])
        check(port.routes?.map(host).includes(host(gateway)), 'unverified')
      return 'restored'
    }
    result.network = { ...result.network, active: port.active, routes: port.routes }
    let confirmed = false,
      missing = false
    for (const f of families) {
      if (f.ip) {
        const live = port.active.find((v) => host(v) === host(f.ip))
        if (!live || (live.includes('/') && live.split('/')[1] !== f.ip.split('/')[1])) return 'mismatch'
        if (!live.includes('/')) missing = true
        if (host(f.oldIP) && host(f.oldIP) !== host(f.ip) && active.includes(host(f.oldIP)))
          return 'mismatch'
        confirmed = true
      }
      if (f.mode === 'dhcp') {
        if (
          !active.some((ip) => isIP(ip) === f.family && zone.subnets.some((s) => contains(s.cidr, ip)))
        )
          missing = true
        else {
          confirmed = true
          for (const gateway of port.routes ?? [])
            if (
              port.routeStatus?.['ipv' + f.family] === 'observed' &&
              isIP(gateway) === f.family &&
              zone.subnets.some((s) => contains(s.cidr, gateway))
            )
              routeTargets.add(host(gateway))
        }
      }
      if (
        !vm &&
        f.mode === 'static' &&
        !f.gateway &&
        f.oldGW &&
        port.routes?.map(host).includes(host(f.oldGW))
      )
        return 'mismatch'
      if (f.gateway && !vm) {
        const status = port.routeStatus?.['ipv' + f.family]
        if (
          ['absent', 'observed', 'on_link'].includes(status) &&
          !port.routes?.map(host).includes(host(f.gateway))
        )
          return 'mismatch'
        if (status !== 'observed') missing = true
      }
    }
    return missing || !confirmed ? 'unobserved' : 'observed'
  }
  async function probe() {
    if (!running || result.live === 'pending') return
    for (let i = 0; i < 3; i++) {
      if (i) await delay(i * 500)
      result.live = await inspectLive()
      if (
        vm ||
        (result.live !== 'mismatch' &&
          !families.some((f) => f.mode === 'dhcp' && result.live === 'unobserved'))
      )
        break
    }
    if (!vm) {
      check(result.live !== 'mismatch', 'move_mismatch')
      if (result.live !== 'observed') result.followUp ??= 'move_unobserved'
    }
    const gateways = [...routeTargets].slice(0, 2)
    if (vm || !gateways.length || !/^\w[\w.-]{0,14}$/.test(card.device)) return
    const tests = []
    for (const ip of gateways) {
      guard()
      try {
        await execute(
          client,
          '/usr/sbin/pct exec ' +
            g.id +
            ' -- ping -' +
            isIP(ip) +
            ' -n -c 1 -W 2 -I ' +
            quote(card.device) +
            ' ' +
            quote(ip),
          'pct',
          { timeout: 6000, limit: 8192 },
        )
        tests.push(true)
      } catch {
        tests.push(false)
      }
    }
    result.connectivity = tests.every(Boolean) ? 'reply' : tests.some(Boolean) ? 'mixed' : 'inconclusive'
  }
  async function write(record, undo) {
    const live = await read()
    check(live.digest === cfg.digest && same(live, cfg) && same(await read(true), cfg), 'stale')
    record.state = 'uncertain'
    let failure
    try {
      await save(live, next)
    } catch (error) {
      // A refused compare-and-set may have raced a writer choosing the
      // very same VLAN. Never compensate the other writer's change.
      if (['stale', 'denied'].includes(error.detail)) {
        record.state = 'failed'
        throw error
      }
      failure = error
    }
    // A non-zero exit can follow a partial hotplug. Reconcile once, never retry.
    written = await read()
    if (same(written, cfg)) {
      record.state = 'failed'
      if (failure) throw failure
    }
    check(!same(written, cfg) && intermediate(written), 'unverified')
    record.state = 'written'
    undo.push({
      record,
      restore: async () => {
        const now = await read()
        check(now.digest === written.digest && same(now, written), 'stale')
        const active = await read(true)
        check(intermediate(active), 'stale')
        await save(now, cfg)
        check(same(await read(), cfg) && same(await read(true), cfg), 'unverified')
        result.live = (await inspectLive(true)) ?? 'stopped'
        if (running && result.live === 'unobserved' && card.active?.length)
          record.state = 'config_restored'
        result.connectivity = 'not_tested'
        delete result.followUp
      },
    })
    if (failure) throw failure
    check(same(written, next), 'unverified')
    step('move_check')
    await verify()
    await probe()
  }
  return { write, verify, result }
}
