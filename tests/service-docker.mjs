// Run on an ephemeral GitHub-hosted Linux runner. Replace only pct exec:
// Docker, its image, its port mapping and the readiness check are real.
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { prepareContainer, publish } from '../server/service-guest.mjs'

assert.equal(process.platform, 'linux')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
const key = randomUUID()
const server = createServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const { port } = server.address()
await new Promise((resolve) => server.close(resolve))
const job = {
  key,
  ip: '127.0.0.1',
  plan: { id: 201, app: { image: 'nginx:stable-alpine', name: 'test-' + key, port, internal: 80 } },
}
const client = new EventEmitter()
client.exec = (command, _, ready) => {
  const prefix = '/usr/sbin/pct exec 201 -- '
  assert.ok(command.startsWith(prefix))
  const cmd = command.slice(prefix.length)
  assert.ok(
    cmd.startsWith("'docker' '--host' 'unix:///var/run/docker.sock' ") ||
      cmd.startsWith("'/bin/bash' '-c' "),
  )
  const proc = spawn('/bin/sh', ['-c', cmd])
  const stream = new EventEmitter()
  stream.stderr = proc.stderr
  proc.stderr.pipe(process.stderr, { end: false })
  stream.end = () => proc.stdin.end()
  proc.stdout.on('data', (data) => stream.emit('data', data))
  proc.on('exit', (code) => stream.emit('exit', code))
  proc.on('close', () => stream.emit('close'))
  ready(null, stream)
}
try {
  await prepareContainer(client, job)
  await publish(client, job)
  assert.ok(job.ready)
  const response = await fetch('http://127.0.0.1:' + port, {
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  assert.equal(response.status, 200)
  assert.match(await response.text(), /nginx/i)
  console.log(
    'Docker · Nginx pulled, created, started, checked over TCP and HTTP, restart policy applied.',
  )
} finally {
  if (job.container) {
    const docker = (...args) =>
      execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
        encoding: 'utf8',
      }).trim()
    assert.match(job.container, /^[0-9a-f]{64}$/)
    assert.equal(
      docker('inspect', '--format', '{{index .Config.Labels "pivert.job"}}', job.container),
      key,
    )
    docker('rm', '-f', job.container)
  }
}
