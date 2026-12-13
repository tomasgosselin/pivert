import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { createConnection } from 'node:net'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import ssh2 from 'ssh2'

export class SshError extends Error {}
export function requireValue(ok, code = 'invalid') {
  if (!ok) throw new SshError(code)
}

export function fingerprint(blob) {
  return 'SHA256:' + createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')
}

const hashes = {
  'ssh-ed25519': null,
  'ecdsa-sha2-nistp256': 'sha256',
  'ecdsa-sha2-nistp384': 'sha384',
  'ecdsa-sha2-nistp521': 'sha512',
  'ssh-rsa': 'sha256',
}
const supported = (key) => key && Object.hasOwn(hashes, key.type)
function describe(key, name) {
  const blob = key.getPublicSSH()
  return {
    name,
    type: key.type,
    fingerprint: fingerprint(blob),
    publicKey: key.type + ' ' + blob.toString('base64'),
  }
}

// Accept one OpenSSH public key, never options, scripts, certificates or private material.
export function publicIdentity(line) {
  try {
    requireValue(typeof line === 'string' && line.length <= 8192)
    const parts =
      /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+([a-zA-Z0-9+/]+={0,2})(?:[ \t]+[^\x00-\x1f\x7f]*)?$/.exec(
        line.trim(),
      )
    requireValue(parts)
    const key = ssh2.utils.parseKey(parts[1] + ' ' + parts[2])
    requireValue(supported(key) && !key.isPrivateKey() && key.type === parts[1])
    const identity = describe(key, '')
    requireValue(identity.publicKey === parts[1] + ' ' + parts[2])
    const pub = createPublicKey(key.getPublicPEM())
    if (key.type === 'ssh-rsa') requireValue(pub.asymmetricKeyDetails.modulusLength >= 2048)
    return identity
  } catch {
    throw new SshError('publicKey')
  }
}

function parse(input, passphrase) {
  const key = ssh2.utils.parseKey(input, passphrase || undefined)
  requireValue(supported(key) && key.isPrivateKey(), 'key')
  const pem = key.getPrivatePEM()
  const privateKey = createPrivateKey(pem)
  requireValue(createPublicKey(privateKey).equals(createPublicKey(key.getPublicPEM())), 'key')
  if (key.type === 'ssh-rsa') requireValue(privateKey.asymmetricKeyDetails.modulusLength >= 2048, 'key')
  return { ...describe(key, ''), pem }
}

// Keep the potentially expensive OpenSSH key derivation off the HTTP event loop.
// Only the normalized key is returned. The original passphrase is discarded.
if (!isMainThread && workerData?.job === 'pivert-parse-ssh') {
  try {
    parentPort.postMessage(parse(workerData.input, workerData.passphrase))
  } catch {
    parentPort.postMessage(null)
  }
}
export async function importKey({ input, passphrase = '' }) {
  requireValue(
    typeof input === 'string' &&
      input.length > 0 &&
      input.length <= 32768 &&
      typeof passphrase === 'string' &&
      passphrase.length <= 1024,
    'key',
  )
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { job: 'pivert-parse-ssh', input, passphrase },
      execArgv: [],
    })
    const timer = setTimeout(() => worker.terminate(), 15000)
    let result
    worker.once('message', (key) => {
      result = key
    })
    worker.once('error', () => reject(new SshError('key')))
    worker.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0 && result) resolve(result)
      else reject(new SshError('key'))
    })
  })
}

export function generateKey() {
  return parse(ssh2.utils.generateKeyPairSync('ed25519').private)
}

// The browser cannot provide an IPC path or ask for an arbitrary signature.
export function agentPath(platform = process.platform, env = process.env) {
  if (platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent'
  return env.SSH_AUTH_SOCK
}
class LocalAgent extends ssh2.OpenSSHAgent {
  getStream(callback) {
    const socket = createConnection({ path: this.socketPath })
    const timer = setTimeout(() => socket.destroy(), 10000)
    let opened = false
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      clearTimeout(timer)
      if (!opened) callback(new SshError('agent'))
    })
    socket.once('connect', () => {
      opened = true
      callback(null, socket)
    })
  }
}
export function localAgent(path = agentPath()) {
  return path ? new LocalAgent(path) : null
}
export function listAgent(agent) {
  requireValue(agent, 'agent')
  return new Promise((resolve, reject) => {
    agent.getIdentities((error, keys) => {
      if (error) return reject(new SshError('agent'))
      const identities = keys.filter(supported).map((key) =>
        describe(
          key,
          String(key.comment ?? '')
            .replace(/[\x00-\x1f\x7f]/g, '')
            .slice(0, 80),
        ),
      )
      resolve([...new Map(identities.map((entry) => [entry.fingerprint, entry])).values()])
    })
  })
}

// Both backends expose exactly one public key to the SSH client. No fallback,
// general signing endpoint or agent forwarding, even with multiple loaded keys.
export class SelectedIdentity extends ssh2.BaseAgent {
  constructor(identity, agent) {
    super()
    this.signed = false
    this.key = ssh2.utils.parseKey(identity.publicKey)
    requireValue(
      supported(this.key) && fingerprint(this.key.getPublicSSH()) === identity.fingerprint,
      'key',
    )
    this.agent = agent
    if (!agent) this.privateKey = createPrivateKey(identity.pem)
  }
  getIdentities(done) {
    done(null, [this.key])
  }
  sign(key, data, options, done) {
    if (!key.getPublicSSH().equals(this.key.getPublicSSH())) return done(new SshError('key'))
    if (key.type === 'ssh-rsa' && !['sha256', 'sha512'].includes(options.hash))
      return done(new SshError('auth'))
    if (this.agent)
      return this.agent.sign(key, data, options, (err, signature) => {
        this.signed = !err && !!signature?.length
        done(err, signature)
      })
    let signature
    try {
      signature = sign(options.hash ?? hashes[key.type], data, this.privateKey)
    } catch {
      return done(new SshError('key'))
    }
    this.signed = true
    done(null, signature)
  }
}
