import { step } from './activity.mjs'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { options, createCommand, checkProvision } from './provision.mjs'
import { execute, quote, collect } from './ssh-session.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'
import {
  block,
  targetAddress,
  guestAddresses,
  networks,
  discoverZones,
  validateGuests,
  resolveAccess,
  firewallSpecs,
  installRules,
  cleanupRules,
} from './service-access.mjs'
import {
  identity,
  marker,
  globalFilter,
  protect,
  ensureRunning,
  assigned,
  guestRules,
  engine,
  guard,
  prepareContainer,
  publish,
  stopPublished,
} from './service-guest.mjs'

const supported = /^(?:debian-\d+|ubuntu-\d+\.\d+)-standard[\w.+-]*\.tar\.(?:zst|gz|xz)$/
const template = (vol) => supported.test(vol.split('/')[1])
const appliance = async (client) => {
  try {
    const list = await execute(client, '/usr/bin/pveam available --section system', 'media')
    return list
      .toString()
      .split('\n')
      .map((l) => l.trim().split(/\s+/).at(-1))
      .filter((v) => supported.test(v) && /^debian-(?:1[2-9]|[2-9]\d)-standard.*_amd64\.tar\./.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]
  } catch {
    return undefined
  }
}

async function provisionMedia(client, selected, download, live) {
  if (live.media.includes(selected)) return
  check(download && live.templateStores.includes(selected.split(':')[0]), 'media')
  const [store, filename] = selected.split(':vztmpl/')
  check(supported.test(filename) && filename === (await appliance(client)), 'media')
  await execute(client, '/usr/bin/pveam download ' + quote(store) + ' ' + quote(filename), 'media', {
    timeout: 900000,
  })
}
export async function serviceOptions(client, live) {
  const installed = live.media.filter(template).sort((a, b) => {
    const left = a.split('/')[1],
      right = b.split('/')[1]
    return (
      Number(right.startsWith('debian-')) - Number(left.startsWith('debian-')) ||
      right.localeCompare(left, 'en', { numeric: true })
    )
  })
  if (installed.length || !live.templateStores.length) return { ...live, templates: installed }
  const file = await appliance(client)
  const storage = live.templateStores.includes('local') ? 'local' : live.templateStores[0]
  const download = file ? storage + ':vztmpl/' + file : undefined
  return { ...live, templates: download ? [download] : [], download }
}

function cleanPlan(input) {
  check(input?.app && typeof input.app === 'object' && typeof input.media === 'string')
  const { name, id, storage, media, bridge, tag, ip, gw, cores, memory, disk } = input
  const { name: service, image, port, internal } = input.app
  const plan = {
    name,
    id,
    kind: 'CT',
    action: 'create',
    storage,
    media,
    bridge,
    tag,
    ip,
    gw,
    cores,
    memory,
    disk,
    start: true,
    app: { name: service, image, port, internal, installDocker: true, bind: '0.0.0.0' },
  }
  checkProvision({ ...plan, confirmed: true })
  check(template(media), 'media')
  if (ip !== 'dhcp') {
    const subnet = targetAddress(ip)
    if (gw) {
      const gateway = block(gw)
      check(
        gateway.first > subnet.first && gateway.last < subnet.last && gateway.ip !== subnet.ip,
        'address',
      )
    }
  }
  return plan
}
function validateResources(live, plan) {
  check(live.bridges.includes(plan.bridge), 'bridge')
  const pool = live.targets.find((s) => s.kind === 'rootdir' && s.name === plan.storage)
  check(pool && (!Number.isFinite(pool.avail) || pool.avail >= plan.disk * 2 ** 30), 'storage')
}
function cleanSources(sources) {
  check(Array.isArray(sources) && sources.length > 0 && sources.length <= 32, 'audience')
  return sources.map((row) => {
    check(row && typeof row === 'object')
    const { source, guest, iface } = row
    check(guest === undefined || Number.isSafeInteger(guest), 'sourceGuest')
    check(iface === undefined || typeof iface === 'string', 'ingress')
    return { source, guest, iface }
  })
}
async function validateZone(client, reading, current, fw, plan, zone, destination) {
  if (!zone) return
  const zones = await discoverZones(client, reading, current, zone.gateway, fw.interfaces)
  check(
    zones.some(
      (z) => z.id === zone.id && z.name === zone.name && z.bridge === plan.bridge && z.tag === plan.tag,
    ),
    'routeChanged',
  )
  const ranges = networks(fw.interfaces).find((v) => v.id === zone.id)?.networks ?? []
  if (destination !== 'dhcp' && ranges.length) {
    check(ranges.includes(targetAddress(destination).network), 'zoneMismatch')
  }
}

const presentation = (job) => ({
  token: job.key,
  retryToken: job.retryToken,
  plan: job.plan,
  phase: job.phase,
  stage: job.stage,
  finished: job.finished,
  expires: job.expires,
  router: job.router,
  zone: job.zone?.name,
  download: job.download,
  cluster: job.cluster,
  routes: job.routes,
  error: job.error,
  failedAt: job.failedAt,
  canRetry: job.canRetry,
  created: job.created,
  started: job.started,
  ip: job.ip,
  address: job.address,
  guard: job.guard,
  pve: job.pve,
  ready: job.ready,
  cleanup: job.cleanup,
  stopFailed: job.stopFailed,
  rules: job.owned.map((item) => ({ uuid: item.uuid, description: item.spec.description })),
})
function advance(job, stage) {
  step(stage)
  if (job.stage && !job.finished.includes(job.stage)) job.finished.push(job.stage)
  job.stage = stage
}

async function run(job, ctx) {
  const { client, reading, router, authorize } = ctx
  const plan = job.plan
  let routerClient
  job.retryToken = undefined
  job.phase = 'running'
  job.finished = []
  job.error = job.stage = job.failedAt = job.canRetry = undefined
  try {
    advance(job, 'checks')
    const current = await collect(client, reading.profile)
    check(current.name === job.node, 'changed')
    if (job.routerId) {
      routerClient = await router(job.routerId)
      check(routerClient.origin === job.router, 'router')
      await validateZone(client, reading, current, routerClient, plan, job.zone, plan.ip)
    }
    const links = networks(routerClient?.interfaces ?? [])
    const initial = resolveAccess(job.sources, plan.ip, links)
    check(isDeepStrictEqual(initial, job.initial), 'routeChanged')
    await validateGuests(client, reading, current, job.sources)
    check((await globalFilter(client)) === job.cluster, 'filterChanged')
    authorize(job.routerId)
    if (job.owned.length || job.pendingReload) {
      check(routerClient && (await cleanupRules(routerClient.call, job)), 'cleanup')
      job.cleanup = true
    }
    if (job.stopFailed) {
      await stopPublished(client, job)
      job.stopFailed = false
    }
    if (!job.created) {
      check(!current.guests.some((g) => g.id === plan.id), 'taken')
      const live = await options(client, reading.node)
      validateResources(live, plan)
      if (job.download) advance(job, 'template')
      await provisionMedia(client, plan.media, job.download, live)
      if (job.download) check((await options(client, reading.node)).media.includes(plan.media), 'media')
      advance(job, 'create')
      authorize(job.routerId)
      await execute(client, createCommand(plan, marker(job)), 'creation', { timeout: 900000 })
      job.created = true
    }
    await identity(client, job)
    advance(job, 'isolate')
    authorize(job.routerId)
    await protect(client, job)
    await ensureRunning(client, job)
    advance(job, 'network')
    await assigned(client, job, true)
    await validateZone(client, reading, current, routerClient, plan, job.zone, job.address)
    job.routes = resolveAccess(job.sources, job.address, links)
    advance(job, 'pve')
    await identity(client, job)
    await guestRules(client, job)
    advance(job, 'engine')
    await engine(client, job)
    advance(job, 'guard')
    await identity(client, job)
    await guard(client, job)
    advance(job, 'image')
    await prepareContainer(client, job)
    // Installation and image pulls can take minutes. Re-resolve every source
    // and the selected firewall before committing any changes to the router.
    const before = await collect(client, reading.profile)
    check(before.name === job.node, 'changed')
    await validateGuests(client, reading, before, job.sources)
    await identity(client, job)
    await assigned(client, job)
    await guestRules(client, job, true)
    const routed = job.routes.some((r) => r.iface)
    if (routed) {
      advance(job, 'router')
      authorize(job.routerId)
      routerClient = await router(job.routerId)
      await validateZone(client, reading, before, routerClient, plan, job.zone, job.address)
      check(
        routerClient.origin === job.router &&
          isDeepStrictEqual(
            resolveAccess(job.sources, job.address, networks(routerClient.interfaces)),
            job.routes,
          ),
        'routeChanged',
      )
      const specs = firewallSpecs(job, job.routes, job.ip, routerClient.interfaces)
      await installRules(routerClient.call, job, specs, () => authorize(job.routerId))
    }
    advance(job, 'publish')
    authorize(job.routerId)
    await identity(client, job)
    await assigned(client, job)
    await guestRules(client, job, true)
    await publish(client, job)
    await assigned(client, job)
    advance(job, 'done')
    job.phase = 'done'
    job.canRetry = false
  } catch (e) {
    job.failedAt = job.stage
    job.error = e instanceof SshError ? e.message : 'unverified'
    step('rollback')
    job.stage = 'rollback'
    if (job.exposed) {
      try {
        await stopPublished(client, job)
      } catch {
        job.stopFailed = true
      }
    }
    if (job.owned.length || job.pendingReload) {
      job.cleanup = routerClient ? await cleanupRules(routerClient.call, job) : false
    }
    // The existing CT carries a unique deployment marker. Do not retry an
    // ambiguous create, overwrite someone else's changes or erase guest data.
    job.canRetry =
      !!job.created &&
      ![
        'targetChanged',
        'ipChanged',
        'sourceChanged',
        'routeChanged',
        'containerChanged',
        'changed',
        'guestFilter',
        'filterChanged',
        'routed',
        'overlap',
        'zoneMismatch',
      ].includes(job.error)
    // Preserve the deployment marker but bind each retry to its own failed attempt.
    if (job.canRetry) job.retryToken = randomUUID()
    job.phase = 'failed'
    job.stage = job.failedAt
  }
  return presentation(job)
}

// The browser can only commit the server-side plan it just reviewed. Jobs
// contain no vault credentials or SSH signer and belong to this launch tab.
export function deployments() {
  const jobs = new Map()
  const sameHost = (job, reading) =>
    job &&
    job.node === reading.node &&
    ['host', 'port', 'hostKey', 'user', 'method', 'identity'].every(
      (k) => job.profile[k] === reading.profile[k],
    )
  function status(reading) {
    const job = jobs.get(reading.tab)
    return sameHost(job, reading) ? presentation(job) : null
  }
  return {
    status,
    clear() {
      jobs.clear()
    },
    async handle(ctx, body) {
      const { reading, client, current, router } = ctx
      const { tab, node } = reading
      const previous = jobs.get(tab)
      if (body.action === 'options') return serviceOptions(client, await options(client, node))
      if (body.action === 'networks') {
        const fw = await router(body.router)
        const zones = await discoverZones(client, reading, current, body.gateway, fw.interfaces)
        return { interfaces: networks(fw.interfaces), zones }
      }
      if (body.action === 'addresses') {
        const guest = reading.guests.get(body.id)
        check(
          guest &&
            current.guests.some(
              (g) => g.id === guest.id && g.name === guest.name && g.kind === guest.kind,
            ),
          'changed',
        )
        return { addresses: await guestAddresses(client, guest) }
      }
      if (body.action === 'review') {
        const plan = cleanPlan(body.plan)
        check(!current.guests.some((g) => g.id === plan.id), 'taken')
        const live = await options(client, node)
        validateResources(live, plan)
        const download = !live.media.includes(plan.media)
        if (download) check((await serviceOptions(client, live)).download === plan.media, 'media')
        const sources = cleanSources(body.sources)
        await validateGuests(client, reading, current, sources)
        const zone = body.zone
          ? { id: body.zone.id, gateway: body.zone.gateway, name: body.zone.name }
          : undefined
        const selected =
          zone || sources.some((s) => s.source !== 'zone' && s.iface !== 'direct')
            ? body.router
            : undefined
        if (selected !== undefined)
          check(typeof selected === 'string' && /^[a-f0-9]{32}$/.test(selected), 'router')
        const fw = selected ? await router(selected) : undefined
        if (zone) {
          check(fw && Number.isSafeInteger(zone.gateway), 'router')
          await validateZone(client, reading, current, fw, plan, zone, plan.ip)
        }
        if (
          sources.some((r) => r.source !== 'zone' && r.iface !== 'direct') &&
          !fw &&
          plan.ip === 'dhcp'
        )
          throw new SshError('router')
        const routes = resolveAccess(sources, plan.ip, networks(fw?.interfaces ?? []))
        if (routes.some((r) => r.iface) && plan.ip !== 'dhcp') check(plan.gw, 'gateway')
        const job = {
          key: randomUUID(),
          phase: 'review',
          expires: Date.now() + 10 * 60000,
          profile: reading.profile,
          node,
          plan,
          cluster: await globalFilter(client),
          download,
          zone,
          routerId: selected,
          router: fw?.origin,
          initial: routes,
          routes,
          sources,
          owned: [],
          finished: [],
        }
        check(jobs.get(tab) === previous && previous?.phase !== 'running', 'busy')
        if (!previous && jobs.size >= 32) {
          const idle = [...jobs].find(([, candidate]) => candidate.phase !== 'running')
          check(idle, 'busy')
          jobs.delete(idle[0])
        }
        jobs.set(tab, job)
        return presentation(job)
      }
      check(
        body.confirmed === true &&
          sameHost(previous, reading) &&
          typeof body.token === 'string' &&
          (body.action === 'apply' ? previous.key : previous.retryToken) === body.token,
        'plan',
      )
      if (body.action === 'apply')
        check(previous.phase === 'review' && previous.expires > Date.now(), 'plan')
      else check(body.action === 'retry' && previous.phase === 'failed' && previous.canRetry, 'plan')
      return run(previous, ctx)
    },
  }
}
