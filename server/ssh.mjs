import ssh2 from 'ssh2'
import { readFile } from 'node:fs/promises'
import { reportCommand } from '../src/host.ts'
import { command, normalize, parseEndpoint } from './inventory.mjs'
import { dataDir, readBody } from './projects.mjs'
import {
  SelectedIdentity,
  SshError,
  fingerprint,
  generateKey,
  importKey,
  listAgent,
  localAgent,
  requireValue,
} from './ssh-keys.mjs'
import { openSshStore } from './ssh-vault.mjs'
import { opnsense } from './opnsense.mjs'

const validFingerprint = (value) => typeof value === 'string' && /^SHA256:[A-Za-z0-9+/]{43}$/.test(value)
function destination(body) {
  let target
  try {
    target = parseEndpoint(body)
  } catch {
    throw new SshError('endpoint')
  }
  target.host = target.host.toLowerCase().replace(/\.$/, '')
  requireValue(
    target.host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
    'endpoint',
  )
  requireValue(validFingerprint(body.hostKey), 'fingerprint')
  return { ...target, hostKey: body.hostKey }
}

async function collect(target, signer, detailed) {
  // Only the bundled, read-only collector can be sent. Never use client-supplied code.
  const script = detailed ? await readFile(new URL('../scripts/releve.py', import.meta.url)) : undefined
  return new Promise((resolve, reject) => {
    const client = new ssh2.Client()
    let finished = false
    let failure = 'connect'
    const timer = setTimeout(() => finish('timeout'), detailed ? 180000 : 15000)
    function finish(code, inventory) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      client.destroy()
      if (code) reject(new SshError(code))
      else resolve(inventory)
    }
    client.on('error', () => finish(failure))
    client.once('close', () => finish(failure))
    client.once('ready', () => {
      failure = detailed ? 'report' : 'inventory'
      client.exec(
        detailed ? reportCommand : command,
        { pty: false, agentForward: false },
        (error, stream) => {
          if (error) return finish(failure)
          let size = 0,
            exit
          const chunks = []
          function count(chunk) {
            size += chunk.length
            if (size > 2 * 1024 * 1024) finish('limit')
          }
          stream.stderr.on('data', count)
          stream.on('data', (chunk) => {
            count(chunk)
            if (!finished) chunks.push(chunk)
          })
          stream.once('exit', (code) => {
            exit = code
          })
          stream.on('error', () => finish(failure))
          stream.once('close', () => {
            if (finished || exit !== 0) return finish(failure)
            try {
              const result = normalize(
                JSON.parse(Buffer.concat(chunks).toString('utf8')),
                target.opnsenseVmid,
              )
              requireValue(result.guests.length <= 3000)
              finish(null, result)
            } catch {
              finish(failure)
            }
          })
          stream.end(script)
        },
      )
    })
    try {
      client.connect({
        host: target.host,
        port: target.port,
        username: target.user,
        algorithms: { serverHostKey: ['ssh-ed25519'] },
        hostVerifier(key) {
          if (fingerprint(key) !== target.hostKey) {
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
      finish(failure)
    }
  })
}

export function sshConnector({
  directory = dataDir(),
  agent = localAgent(),
  idleMs,
  firewallRequest,
} = {}) {
  const firewall = opnsense(firewallRequest)
  let store,
    busy = false
  async function inventory(tab, body) {
    const target = destination(body)
    const pinned = store.pin(target)
    requireValue(!pinned || pinned === target.hostKey, 'pin')
    const { method, identity } = body
    requireValue(['vault', 'agent', 'once'].includes(method))
    let signer
    if (method === 'once') {
      signer = new SelectedIdentity(await importKey(body))
    } else {
      requireValue(validFingerprint(identity), 'missing')
      if (method === 'vault') signer = new SelectedIdentity(store.get(tab, identity))
      else {
        const entry = (await listAgent(agent)).find((k) => k.fingerprint === identity)
        requireValue(entry, 'missing')
        signer = new SelectedIdentity(entry, agent)
      }
    }
    const result = await collect(target, signer, body.detailed === true)
    if (body.remember === true && method !== 'once')
      store.remember({ ...target, method, identity, detailed: body.detailed === true })
    return result
  }
  async function handle(action, tab, body) {
    requireValue(body && typeof body === 'object' && !Array.isArray(body))
    store ??= openSshStore(directory, idleMs)
    if (action.startsWith('/api/opnsense/'))
      return firewall.handle(action.slice('/api/opnsense/'.length), tab, body, store)
    action = action.slice('/api/ssh/'.length)
    let added, agents, data
    switch (action) {
      case 'status':
        break
      case 'agent':
        agents = await listAgent(agent)
        break
      case 'create':
      case 'unlock':
        await store.open(tab, body.password, action === 'create')
        break
      case 'lock':
        firewall.close()
        store.lock()
        break
      case 'generate':
      case 'import': {
        store.check(tab)
        const entry = action === 'generate' ? generateKey() : await importKey(body)
        added = store.add(tab, body.name, entry)
        break
      }
      case 'remove':
        store.remove(tab, body.identity)
        break
      case 'inventory':
        data = await inventory(tab, body)
        break
      case 'forget':
        store.forget(destination(body))
        break
      default:
        throw new SshError('invalid')
    }
    return { ...store.status(tab), added, agents, data }
  }
  return {
    close() {
      firewall.close()
      store?.close()
    },
    async route(req, json) {
      const tab = req.headers['x-pivert-tab']
      if (typeof tab !== 'string' || !/^[a-f0-9-]{36}$/.test(tab)) return json(403, {})
      let body
      try {
        body = await readBody(req, 65536)
      } catch {
        return json(400, { error: 'invalid' })
      }
      if (busy) return json(409, { error: 'busy' })
      busy = true
      try {
        return json(200, await handle(req.url, tab, body))
      } catch (error) {
        return json(422, { error: error instanceof SshError ? error.message : 'unavailable' })
      } finally {
        busy = false
      }
    },
  }
}
