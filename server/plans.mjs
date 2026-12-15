import { createHash } from 'node:crypto'
import { SshError, requireValue as check } from './ssh-keys.mjs'
import { checkGuestAction, guestAction, validateEdit } from './guests.mjs'
import { checkAction, manage } from './containers.mjs'
import { checkProvision } from './provision.mjs'
import { inspectUpdate } from './ct-update.mjs'

const power = ['start', 'shutdown', 'reboot']
const actions = {
  guest: [
    ...power,
    'update',
    'settings',
    'network',
    'snapshot',
    'clone',
    'authorize',
    'opnKey',
    'opnAgent',
    'enableAgent',
  ],
  ct: [
    ...power,
    'pull',
    'save',
    'container-start',
    'container-restart',
    'container-stop',
    'compose-up',
    'compose-pull',
    'compose-restart',
    'compose-stop',
  ],
  provision: ['create', 'install'],
}
export function isMutation(family, action) {
  return Object.hasOwn(actions, family) && actions[family].includes(action)
}

// Only the server reconstructs the executable request. No text from the UI
// is used as a command, progress message or persisted description.
export function validateInput(family, input, reading) {
  check(input && typeof input === 'object' && !Array.isArray(input) && isMutation(family, input.action))
  const g = reading.guests.get(input.id)
  const body = { ...input, confirmed: true }
  if (family === 'ct') {
    check(g?.kind === 'CT', 'changed')
    checkAction(body)
  } else if (family === 'guest') {
    check(g && g.kind === body.kind, 'changed')
    checkGuestAction(body)
  } else {
    checkProvision(body)
    if (body.action === 'install') check(g?.kind === 'CT', 'changed')
    else check(!g, 'taken')
  }
  return body
}

export function resources(reading, body) {
  const keys = [reading.profile.hostKey + '/' + (body.id ?? 'node')]
  if (body.action === 'clone') keys.push(reading.profile.hostKey + '/' + body.newId)
  if (body.action === 'opnKey' || body.action === 'opnAgent') keys.push('opnsense')
  return keys
}

export async function inspect(client, reading, current, family, body) {
  const { action, id } = body
  const guest = reading.guests.get(id)
  const create = action === 'create'
  const found = current.guests.find((g) => g.id === id)
  check(current.name === reading.node, 'changed')
  if (create) check(!found, 'taken')
  else check(found && found.kind === guest.kind && found.name === guest.name, 'changed')
  const view = {
    node: reading.node,
    guest: id,
    kind: create ? body.kind : guest.kind,
    name: create ? body.name : guest.name,
    action,
    changes: [],
    stages: ['checks', 'execute', 'verify'],
  }
  const guard = { name: view.name, kind: view.kind }
  function change(field, before, after) {
    view.changes.push({ field, before: before ?? null, after: after ?? null })
  }
  let cfg
  if (!create) {
    try {
      cfg = await guestAction(client, reading.node, guest, { action: 'config' })
    } catch (error) {
      if (family === 'ct' && error.message === 'management') throw new SshError('pct')
      throw error
    }
    check(!body.digest || body.digest === cfg.digest, 'stale')
    guard.digest = cfg.digest
    guard.state = cfg.state
  }
  if (action === 'update') {
    check(cfg.state === 'running', 'state')
    guard.update = await inspectUpdate(client, id)
    view.packages = guard.update.packages
    change('packages', 0, view.packages.length)
    view.stages = ['checks', 'apt_index', 'apt_upgrade', 'verify']
  } else if (power.includes(action)) {
    check(cfg.state === (action === 'start' ? 'stopped' : 'running'), 'state')
    change('state', cfg.state, action === 'shutdown' ? 'stopped' : 'running')
  } else if (action === 'settings' || action === 'network') {
    validateEdit(body, guest, cfg)
    if (action === 'settings') {
      for (const [k, v] of Object.entries(body.changes)) change(k, cfg[k], v)
    } else {
      check((body.ip === undefined) === (body.gw === undefined), 'address')
      const port = cfg.ports.find((p) => p.nic === body.nic)
      view.nic = body.nic
      for (const k of ['bridge', 'tag', 'firewall', 'ip', 'gw'])
        if (body[k] !== undefined) change(k, port?.[k] || (port?.[k] === false ? false : null), body[k])
    }
  } else if (action === 'clone') {
    check(!current.guests.some((g) => g.id === body.newId), 'taken')
    change('clone', null, body.newId + ' · ' + body.name)
  } else if (action === 'snapshot') {
    change('snapshot', null, body.name)
  } else if (action === 'authorize' || action === 'opnKey') {
    const key = checkGuestAction(body)
    change('account', null, key.account)
    change('key', null, key.fingerprint)
  } else if (action === 'enableAgent' || action === 'opnAgent') {
    change('agent', action === 'enableAgent' ? cfg.agent : null, true)
  } else if (family === 'provision') {
    if (create) {
      for (const field of ['media', 'storage', 'disk', 'cores', 'memory', 'bridge', 'tag', 'start'])
        change(field, null, body[field])
      if (body.kind === 'CT') for (const field of ['ip', 'gw']) change(field, null, body[field])
    }
    if (body.app) {
      change('image', null, body.app.image)
      change('service', null, 'pivert-' + body.app.name)
      change('port', null, body.app.bind + ':' + body.app.port + ' → ' + body.app.internal + '/TCP')
      change('docker', null, body.app.installDocker)
    }
    view.stages = [
      'checks',
      ...(create ? ['create', 'verify'] : []),
      ...(create && body.start ? ['start'] : []),
      ...(body.app ? ['install'] : []),
    ]
  } else if (action === 'pull') {
    check(cfg.state === 'running', 'state')
    change('image', null, body.image)
  } else {
    check(cfg.state === 'running', 'state')
    const docker = await manage(client, cfg.state, { action: 'docker', id })
    if (action.startsWith('container-')) {
      const item = docker.containers.find((row) => row.id === body.container)
      check(item, 'changed')
      change('container', null, item.name + ' · ' + item.id.slice(0, 12))
      change('state', item.state, action === 'container-stop' ? 'exited' : 'running')
      guard.container = item.state
    } else {
      const project = docker.projects.find((row) => row.key === body.project)
      check(project?.files.length, 'project')
      change('project', null, project.name)
      if (action.startsWith('compose-')) {
        const rows = docker.containers.filter((c) => c.project === project.name)
        guard.members = rows.map((c) => c.id + '/' + c.state).sort()
        const running = rows.filter((c) => c.state === 'running').length + ' / ' + rows.length
        change(
          'services',
          running,
          action === 'compose-pull' ? running : action === 'compose-stop' ? 'stopped' : 'running',
        )
      }
      if (action === 'save') {
        check(Number.isInteger(body.file) && !!project.files[body.file])
        change(
          'file',
          body.version.slice(0, 12),
          createHash('sha256').update(body.content).digest('hex').slice(0, 12),
        )
        change('path', null, project.files[body.file])
      }
    }
  }
  return { view, guard }
}
