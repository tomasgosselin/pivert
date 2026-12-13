import { step } from './activity.mjs'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { requireValue, SshError } from './ssh-keys.mjs'
import { collect, execute, quote } from './ssh-session.mjs'

const pct = '/usr/sbin/pct'
const digest = (value) => createHash('sha256').update(value).digest('hex')
const fileLimit = 256 * 1024
const long = { timeout: 600000 }
const changes = [
  'start',
  'shutdown',
  'reboot',
  'container-start',
  'container-stop',
  'container-restart',
  'pull',
  'compose-pull',
  'compose-up',
  'compose-restart',
  'compose-stop',
  'save',
]
const reads = ['status', 'docker', 'logs', 'edit', 'validate']
export const isImage = (value) =>
  typeof value === 'string' &&
  value.length <= 512 &&
  /^(?:[a-zA-Z0-9.-]+(?::\d{1,5})?\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*(?::[\w][\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/.test(
    value,
  ) &&
  !value.startsWith('-') &&
  !value.startsWith('.')

export function checkAction(body) {
  const { action, confirmed, content, version } = body
  requireValue(reads.includes(action) || (changes.includes(action) && confirmed === true))
  if (action === 'pull') requireValue(isImage(body.image), 'image')
  if (action === 'save' || action === 'validate') {
    requireValue(
      typeof content === 'string' &&
        content.trim() &&
        !content.includes('\0') &&
        Buffer.byteLength(content) <= fileLimit,
      'fileSize',
    )
    requireValue(typeof version === 'string' && /^[a-f0-9]{64}$/.test(version))
  }
}

async function status(client, id) {
  const result = await execute(client, pct + ' status ' + id, 'pct')
  const state = /^status:\s*(running|stopped)$/.exec(result.toString().trim())?.[1]
  requireValue(state, 'pct')
  return state
}

// Recheck the node, type and name on the same connection used for the operation.
// No guest from an imported report, VM or template can become a pct target.
export async function verifyTarget(client, reading, id) {
  const current = await collect(client, reading.profile)
  requireValue(current.name === reading.node, 'changed')
  if (id === null) return
  const guest = current.guests.find((g) => g.id === id && g.kind === 'CT')
  requireValue(guest && reading.cts.get(id) === guest.name, 'changed')
  return status(client, id)
}

const fields = [
  '.ID',
  '.Names',
  '.Image',
  '.State',
  '.Status',
  '.Ports',
  ...['project', 'service', 'project.working_dir', 'project.config_files'].map(
    (label) => '(.Label "com.docker.compose.' + label + '")',
  ),
]
const format = (fields) => '[' + fields.map((key) => '{{json ' + key + '}}').join(',') + ']'

function rows(output, length) {
  try {
    const lines = output.toString().trim().split('\n').filter(Boolean)
    requireValue(lines.length <= 5000)
    return lines.map((line) => {
      const row = JSON.parse(line)
      requireValue(
        Array.isArray(row) && row.length === length && row.every((v) => typeof v === 'string'),
      )
      return row
    })
  } catch {
    throw new SshError('docker')
  }
}

function validPath(path) {
  return (
    path.length <= 1024 &&
    path.startsWith('/') &&
    path === posix.normalize(path) &&
    !/[\x00-\x1f\x7f\\\u202a-\u202e\u2066-\u2069]/.test(path)
  )
}

export async function listDocker(run) {
  const output = await run(['docker', 'ps', '-a', '--no-trunc', '--format', format(fields)], 'docker')
  const projects = new Map()
  const containers = rows(output, fields.length).map(
    ([id, name, image, state, status, ports, project, service, dir, config]) => {
      requireValue(/^[a-f0-9]{64}$/.test(id), 'docker')
      if (/^[a-z0-9][a-z0-9_-]{0,127}$/.test(project)) {
        const files = config.split(',')
        const valid =
          validPath(dir) &&
          dir !== '/' &&
          files.length <= 12 &&
          files.every((file) => validPath(file) && file.startsWith(dir + '/') && /\.ya?ml$/i.test(file))
        const key = digest(JSON.stringify([project, dir, files]))
        const prev = projects.get(project)
        if (!prev)
          projects.set(project, { key, name: project, dir, files: valid ? files : [], count: 1 })
        else {
          prev.count++
          if (prev.key !== key) prev.files = []
        }
      }
      return { id, name, image, state, status, ports, project, service }
    },
  )
  return { containers, projects: [...projects.values()] }
}

async function inspect(run, data) {
  const fields = ['.ID', '.Repository', '.Tag', '.Size', '.CreatedSince']
  const output = await run(['docker', 'image', 'ls', '--no-trunc', '--format', format(fields)], 'docker')
  const images = rows(output, fields.length).map(([id, repo, tag, size, created]) => {
    const ref = repo + ':' + tag
    return { id, repo, tag, size, created, pullable: isImage(ref) }
  })
  const version = await run(['sh', '-c', 'docker compose version --short 2>/dev/null || :'], 'docker')
  return { ...data, images, compose: version.toString().trim().slice(0, 60) }
}

// All filesystem operations run INSIDE the CT. Paths come only from the latest
// Docker labels, never from a browser field. Reject symlinks and special files.
const checkFiles = [
  'set -eu',
  'dir=$1; shift',
  'test "$(readlink -f "$dir")" = "$dir" && cd "$dir" || exit 41',
  'for f do test -f "$f" && test "$(readlink -f "$f")" = "$f" || exit 41; done',
].join('\n')

// Stdin holds the document, never a command argument. Validate with the same
// project, directory and ordered overrides. Keep the original until rename.
export const saveScript = [
  'set -eu',
  'umask 077',
  'file=$1; expected=$2; incoming=$3; shift 3',
  'check() { test -f "$file" && test "$(readlink -f "$file")" = "$file" && test "$(sha256sum < "$file" | cut -d " " -f1)" = "$expected" || exit 42; }',
  'check',
  'tmp=$(mktemp "$file.pivert-XXXXXX")',
  'trap \'rm -f "$tmp"\' EXIT',
  'cp -p "$file" "$tmp"',
  'cat > "$tmp"',
  'test "$(sha256sum < "$tmp" | cut -d " " -f1)" = "$incoming" || exit 43',
  'cd "$1"; shift',
  '"$@" < "$tmp" || exit 44',
  'check',
  'backup=$(mktemp "$file.bak-XXXXXX")',
  'cat "$file" > "$backup"',
  'check',
  'mv -f "$tmp" "$file"',
  'printf "%s" "$backup"',
].join('\n')
const codes = { 41: 'file', 42: 'conflict', 43: 'save', 44: 'composeInvalid' }

async function compose(run, projects, body) {
  const { action, file, version, content } = body
  const project = projects.find((p) => p.key === body.project)
  requireValue(project?.files.length, 'project')
  const { name, dir, files } = project
  await run(['sh', '-c', checkFiles, 'pivert', dir, ...files], 'file', { codes })
  const args = ['docker', 'compose', '--project-directory', dir, '-p', name]
  const operations = {
    'compose-up': ['up', '-d'],
    'compose-restart': ['restart'],
    'compose-stop': ['stop'],
    'compose-pull': ['pull', '--quiet'],
  }
  if (Object.hasOwn(operations, action)) {
    await run([...args, ...files.flatMap((f) => ['-f', f]), ...operations[action]], 'compose', long)
    step('verify')
    const rows = (await listDocker(run)).containers.filter((c) => c.project === name)
    if (action === 'compose-stop')
      requireValue(rows.length && rows.every((c) => c.state !== 'running'), 'unverified')
    if (action === 'compose-up' || action === 'compose-restart')
      requireValue(rows.length && rows.every((c) => c.state === 'running'), 'unverified')
    return {}
  }

  requireValue(Number.isInteger(file) && file >= 0 && file < files.length)
  const path = files[file]
  if (action === 'edit') {
    const raw = await run(['head', '-c', String(fileLimit + 1), path], 'file')
    const content = raw.toString('utf8')
    requireValue(
      raw.length <= fileLimit && !content.includes('\0') && raw.equals(Buffer.from(content)),
      'fileSize',
    )
    return { content, version: digest(raw) }
  }
  const validation = [
    ...args,
    ...files.flatMap((f, index) => ['-f', index === file ? '-' : f]),
    'config',
    '-q',
  ]
  if (action === 'validate') {
    await run(validation, 'composeInvalid', { input: content, timeout: 60000 })
    return {}
  }
  requireValue(action === 'save')
  const backup = await run(
    ['sh', '-c', saveScript, 'pivert', path, version, digest(content), dir, ...validation],
    'save',
    { input: content, codes, timeout: 60000 },
  )
  step('verify')
  const after = await run(['head', '-c', String(fileLimit + 1), path], 'unverified')
  requireValue(digest(after) === digest(content), 'unverified')
  return { version: digest(content), backup: backup.toString() }
}

export async function manage(client, state, body) {
  const { id, action } = body
  if (action === 'status') return { state }
  if (['start', 'shutdown', 'reboot'].includes(action)) {
    requireValue(state === (action === 'start' ? 'stopped' : 'running'), 'state')
    await execute(client, pct + ' ' + action + ' ' + id, 'power', { timeout: 180000 })
    step('verify')
    const after = await status(client, id).catch(() => null)
    requireValue(after === (action === 'shutdown' ? 'stopped' : 'running'), 'unverified')
    return { state: after }
  }
  requireValue(state === 'running', 'state')
  const run = (args, failure, options) =>
    execute(client, pct + ' exec ' + id + ' -- ' + args.map(quote).join(' '), failure, options)
  if (action === 'pull') {
    await run(['docker', 'pull', '--quiet', body.image], 'pull', long)
    step('verify')
    const imageId = await run(
      ['docker', 'image', 'inspect', '--format', '{{.Id}}', body.image],
      'unverified',
    )
    requireValue(/^sha256:[a-f0-9]{64}$/.test(imageId.toString().trim()), 'unverified')
    return {}
  }
  const data = await listDocker(run)
  if (action === 'docker') return inspect(run, data)
  if (action === 'logs' || action.startsWith('container-')) {
    const item = data.containers.find((c) => c.id === body.container)
    requireValue(item, 'changed')
    if (action === 'logs') {
      const logs = await run(['docker', 'logs', '--tail', '100', item.id], 'logs', { stderr: true })
      return { logs: logs.toString() }
    }
    await run(['docker', action.slice('container-'.length), item.id], 'container', { timeout: 120000 })
    step('verify')
    const after = (await listDocker(run)).containers.find((c) => c.id === item.id)
    requireValue(
      after && after.state === (action === 'container-stop' ? 'exited' : 'running'),
      'unverified',
    )
    return {}
  }
  return compose(run, data.projects, body)
}
