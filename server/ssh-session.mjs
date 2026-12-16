import ssh2 from 'ssh2'
import { cause } from './activity.mjs'
import { isIPv4, isIP } from 'node:net'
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
        // A silent Proxmox task can run for hours. Detect a dead link instead
        // of holding the operation lock until the command deadline.
        keepaliveInterval: 30000,
        keepaliveCountMax: 4,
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
  {
    input,
    timeout = 15000,
    limit = 2 * 1024 * 1024,
    codes = {},
    stderr = false,
    capture,
    tail = false,
  } = {},
) {
  return new Promise((resolve, reject) => {
    let finished = false,
      size = 0,
      exit
    const chunks = []
    const diagnostics = []
    let diagnostic = '',
      accepted = false
    const timer = setTimeout(() => finish('timeout'), timeout)
    const closed = () => finish(accepted && !Number.isInteger(exit) ? 'unverified' : failure)
    function finish(code) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      client.off('close', closed)
      const output = !code || capture ? Buffer.concat(chunks) : undefined
      // Only the approved plan consumes these buffers. It filters whole
      // streams before making excerpts, including on a nonzero exit.
      if (capture) {
        if (Number.isInteger(exit)) capture.exit = exit
        capture.stdout = output
        capture.stderr = Buffer.concat(diagnostics)
        capture.incomplete = code === 'limit' || code === 'timeout' || !Number.isInteger(exit)
      }
      if (code) {
        // Only a fixed classification can cross the SSH boundary. In particular,
        // never log the original stderr, which can contain interpolated secrets.
        const denied = /permission denied|not permitted|permission check failed|access denied/i.test(
          diagnostic,
        )
        if (denied) cause('denied')
        else if (/no space left|not enough free space|disk full/i.test(diagnostic)) cause('space')
        else if (/digest|configuration file .*modified/i.test(diagnostic)) cause('stale')
        else if (/unable to acquire lock|can't lock|is locked/i.test(diagnostic)) cause('busy')
        else if (exit === 127 || /command not found/i.test(diagnostic)) cause('command')
        const error = new SshError(code)
        if (denied) error.detail = 'denied'
        else if (
          code === 'edit' &&
          /digest mismatch|checksum mismatch|configuration file .*modified/i.test(diagnostic)
        )
          error.detail = 'stale'
        reject(error)
      } else resolve(output)
    }
    client.once('close', closed)
    client.exec(command, { pty: false, agentForward: false }, (error, stream) => {
      if (error || finished) return closed()
      accepted = true
      function count(chunk, save, errorStream = false) {
        if (finished) return
        // A task log has no useful size limit. Keep the end, where pvesh
        // prints its result, instead of interrupting the running task.
        if (tail) {
          if (!save) return
          chunks.push(chunk)
          size += chunk.length
          while (size - chunks[0].length >= limit) size -= chunks.shift().length
          return
        }
        const part = size + chunk.length <= limit ? chunk : chunk.subarray(0, limit - size)
        if (save) chunks.push(part)
        if (errorStream && capture) diagnostics.push(part)
        size += chunk.length
        if (size > limit) finish('limit')
      }
      stream.stderr.on('data', (chunk) => {
        if (diagnostic.length < 8192) diagnostic += chunk.toString().slice(0, 8192 - diagnostic.length)
        count(chunk, stderr, true)
      })
      stream.on('data', (chunk) => count(chunk, true))
      stream.once('exit', (code) => {
        exit = code
      })
      stream.on('error', closed)
      stream.once('close', () =>
        Number.isInteger(exit) ? finish(exit === 0 ? null : (codes[exit] ?? failure)) : closed(),
      )
      stream.end(input)
    })
  })
}

// These local readings stay outside projects and exports. Sharing addresses
// with Pili uses the separate, explicitly authorized network reader.
function liveAddress(value) {
  if (typeof value !== 'string' || value.includes('%')) return false
  const [ip, mask, ...rest] = value.split('/')
  const version = isIP(ip)
  return (
    version &&
    !rest.length &&
    (mask === undefined || (/^\d{1,3}$/.test(mask) && Number(mask) <= (version === 4 ? 32 : 128)))
  )
}
function liveDetails(raw, data) {
  const bridges = Array.isArray(raw?.bridges)
    ? [
        ...new Set(
          raw.bridges.filter(
            (b) => typeof b === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,14}$/.test(b),
          ),
        ),
      ].sort()
    : null
  const ports = {}
  for (const guest of data.guests) {
    const rows = {}
    for (const { nic } of guest.ports ?? []) {
      const row = raw?.ports?.[guest.id]?.[nic]
      const ip = row?.configured
      const valid =
        typeof ip === 'string' &&
        (/^(dhcp|manual)$/.test(ip) ||
          (/^[\d.]+(?:\/(?:[0-9]|[12]\d|3[0-2]))?$/.test(ip) && isIPv4(ip.split('/')[0])))
      rows[nic] = {
        configured: valid ? ip : undefined,
        gateway: isIPv4(row?.gateway) ? row.gateway : undefined,
        addresses: Array.isArray(row?.addresses)
          ? [...new Set(row.addresses.filter(liveAddress))]
          : null,
        ...(row?.partial === true && { partial: true }),
      }
    }
    ports[guest.id] = rows
  }
  return { bridges, ports }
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
    const raw = JSON.parse(output.toString('utf8'))
    const data = normalize(raw, target.opnsenseVmid)
    if (detailed) data.live = liveDetails(raw.live, data)
    return data
  } catch {
    throw new SshError(failure)
  }
}
