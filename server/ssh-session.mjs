import ssh2 from 'ssh2'
import { readFile } from 'node:fs/promises'
import { reportCommand } from '../src/host.ts'
import { command, normalize } from './inventory.mjs'
import { SshError, fingerprint } from './ssh-keys.mjs'

export const quote = (value) => "'" + String(value).replaceAll("'", "'\\''") + "'"

// Inventory, management and PTYs share one host check and one selected signer.
export function connect(target, signer, observeGuestKey) {
  return new Promise((resolve, reject) => {
    const client = new ssh2.Client()
    let failure = 'connect'
    function fail() {
      client.destroy()
      reject(new SshError(failure))
    }
    client.on('error', fail)
    client.once('close', fail)
    client.once('ready', () => {
      client.off('close', fail)
      // Deployment uses many short, sequential exec channels. Send channel
      // requests immediately instead of waiting for a delayed ACK on Linux.
      client.setNoDelay(true)
      resolve(client)
    })
    try {
      client.connect({
        host: target.host,
        port: target.port,
        username: target.user,
        algorithms: observeGuestKey ? {} : { serverHostKey: ['ssh-ed25519'] },
        hostVerifier(key) {
          const presented = fingerprint(key)
          observeGuestKey?.(presented)
          if (presented !== target.hostKey) {
            failure = 'pin'
            return false
          }
          failure = 'auth'
          return true
        },
        authHandler: ['agent'],
        agent: signer,
        agentForward: false,
        readyTimeout: 12000,
      })
    } catch {
      fail()
    }
  })
}

// Never expose command stderr in HTTP errors. In particular, Compose can echo
// interpolated environment variables when it reports a validation failure.
export function execute(
  client,
  command,
  failure,
  { input, timeout = 15000, limit = 2 * 1024 * 1024, codes = {}, stderr = false } = {},
) {
  return new Promise((resolve, reject) => {
    let finished = false,
      size = 0,
      exit
    const chunks = []
    const timer = setTimeout(() => finish('timeout'), timeout)
    const closed = () => finish(failure)
    function finish(code) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      client.off('close', closed)
      if (code) reject(new SshError(code))
      else resolve(Buffer.concat(chunks))
    }
    client.once('close', closed)
    client.exec(command, { pty: false, agentForward: false }, (error, stream) => {
      if (error || finished) return closed()
      function count(chunk, save) {
        size += chunk.length
        if (size > limit) finish('limit')
        if (!finished && save) chunks.push(chunk)
      }
      stream.stderr.on('data', (chunk) => count(chunk, stderr))
      stream.on('data', (chunk) => count(chunk, true))
      stream.once('exit', (code) => {
        exit = code
      })
      stream.on('error', closed)
      stream.once('close', () => finish(exit === 0 ? null : (codes[exit] ?? failure)))
      stream.end(input)
    })
  })
}

export async function collect(client, target, detailed = false) {
  // Inventory always runs the fixed read-only command or the bundled collector.
  const input = detailed ? await readFile(new URL('../scripts/releve.py', import.meta.url)) : undefined
  const failure = detailed ? 'report' : 'inventory'
  const output = await execute(client, detailed ? reportCommand : command, failure, {
    input,
    timeout: detailed ? 180000 : 15000,
  })
  try {
    return normalize(JSON.parse(output.toString('utf8')), target.opnsenseVmid)
  } catch {
    throw new SshError(failure)
  }
}
