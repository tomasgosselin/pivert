// Build and smoke-test the portable on the destination OS and architecture.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  chmodSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'

if (!['linux', 'darwin'].includes(process.platform)) throw new Error('Use portable.ps1 on Windows')
const root = mkdtempSync(join(tmpdir(), 'pivert-'))
const stage = join(root, 'PiVErt')
mkdirSync(stage)
const copy = (from, to = from) => cpSync(from, join(stage, to), { recursive: true, dereference: true })
for (const file of [
  'deploy/pivert.service',
  'dist/index.html',
  'dist/pivert.svg',
  'dist/PiVErt.html',
  'LICENSE',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'ROADMAP.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'package.json',
  'host.example.json',
  'connections.example.json',
  'notifications.example.json',
  'models.example.json',
  'integrations.example.json',
  'catalog.example.json',
  'scripts/pivert.mjs',
  'scripts/account.mjs',
  'scripts/releve.mjs',
  'scripts/releve.py',
])
  copy(file)
execFileSync(process.execPath, ['scripts/portable-assets.mjs', stage])
for (const pkg of ['jose', 'fflate', 'nodemailer', 'yaml']) {
  for (const file of ['package.json', 'LICENSE', 'LICENSE.md', 'dist', 'lib', 'esm']) {
    const path = 'node_modules/' + pkg + '/' + file
    if (existsSync(path)) copy(path)
  }
}
execFileSync(process.execPath, ['scripts/ssh-runtime.mjs', stage], { stdio: 'inherit' })
for (const path of execFileSync('git', ['ls-files', 'server', 'src', 'docs'], { encoding: 'utf8' })
  .trim()
  .split('\n')) {
  if (/^(server\/[\w.-]+\.mjs|src\/[\w.-]+\.ts|docs\/[\w./-]+)$/.test(path)) copy(path)
}
execFileSync(process.execPath, ['scripts/portable-auth.mjs', stage])
copy(process.execPath, 'node')
const license = resolve(dirname(process.execPath), '../LICENSE')
if (existsSync(license)) copy(license, 'NODE-LICENSE.txt')
else {
  const result = await fetch(
    'https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE',
  )
  if (!result.ok) throw new Error('License unavailable')
  writeFileSync(join(stage, 'NODE-LICENSE.txt'), await result.text())
}
writeFileSync(
  join(stage, 'Start.command'),
  '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec ./node server/index.mjs\n',
)
for (const name of ['node', 'Start.command']) chmodSync(join(stage, name), 0o755)
execFileSync(join(stage, 'node'), ['server/index.mjs', '--check'], { cwd: stage, stdio: 'inherit' })
const archive = resolve(
  'dist',
  'PiVErt-' + (process.platform === 'darwin' ? 'macOS' : 'Linux') + '-' + process.arch + '.tar.gz',
)
execFileSync('tar', ['-czf', archive, '-C', root, 'PiVErt'])
console.log(createHash('sha256').update(readFileSync(archive)).digest('hex'), archive)
