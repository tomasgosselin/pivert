import ssh2 from 'ssh2'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { makeServer } from '../server/app.mjs'
import { fingerprint, localAgent } from '../server/ssh-keys.mjs'
import { openProjects } from '../server/projects.mjs'

// A real SSH handshake and a private, disposable agent socket. Never use
// SSH_AUTH_SOCK, the Windows service or an existing PiVErt data directory.
export async function fixture({ idleMs, app = makeServer } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'pivert-ssh-'))
  const socket =
    process.platform === 'win32' ? '\\\\.\\pipe\\pivert-test-' + randomUUID() : join(directory, 'a.sock')
  const host = ssh2.utils.generateKeyPairSync('ed25519')
  // Fingerprint the same ephemeral host key the fixture passes to the SSH server.
  const hostKey = fingerprint(ssh2.utils.parseKey(host.private).getPublicSSH())
  const events = { commands: [], offers: [], signed: [], listings: 0, forwarded: 0 }
  const auth = {
    users: [],
    output: JSON.stringify([
      { type: 'node', node: 'lab-local' },
      { type: 'lxc', node: 'lab-local', vmid: 121, name: 'ct-local', status: 'running' },
    ]),
    code: 0,
  }
  const keys = [0, 1].map(() => ssh2.utils.parseKey(ssh2.utils.generateKeyPairSync('ed25519').private))
  const agent = createServer((client) => {
    const protocol = new ssh2.AgentProtocol(false)
    protocol.on('identities', (request) => {
      events.listings++
      protocol.getIdentitiesReply(request, keys)
    })
    protocol.on('sign', (request, key, data, options) => {
      const match = keys.find((k) => k.getPublicSSH().equals(key.getPublicSSH()))
      if (!match) return protocol.failureReply(request)
      events.signed.push(fingerprint(key.getPublicSSH()))
      protocol.signReply(request, match.sign(data, options.hash))
    })
    client.on('error', () => client.destroy())
    client.pipe(protocol).pipe(client)
  })
  agent.listen(socket)
  await once(agent, 'listening')
  const remote = new ssh2.Server({ hostKeys: [host.private] }, (client) => {
    client.setNoDelay(true)
    client.on('error', () => {})
    client.on('authentication', (ctx) => {
      events.offers.push(ctx.key ? fingerprint(ctx.key.data) : ctx.method)
      const key = auth.users.find((item) => item.getPublicSSH().equals(ctx.key?.data ?? Buffer.alloc(0)))
      if (
        ctx.method === 'publickey' &&
        ctx.username === 'lab' &&
        key &&
        (!ctx.signature || key.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true)
      )
        ctx.accept()
      else ctx.reject(['publickey'])
    })
    client.on('ready', () =>
      client.on('session', (accept) => {
        const session = accept()
        session.on('auth-agent', (_, reject) => {
          events.forwarded++
          reject()
        })
        if (auth.session) return auth.session(session)
        session.on('exec', (allow, _, info) => {
          events.commands.push(info.command)
          const stream = allow()
          stream.write(auth.output)
          stream.exit(auth.code)
          stream.end()
        })
      }),
    )
  })
  remote.listen(0, '127.0.0.1')
  await once(remote, 'listening')
  let sshToken = randomBytes(32).toString('base64url')
  const start = () =>
    app({
      sshToken,
      sshOptions: { directory, agent: localAgent(socket), idleMs },
      getConfig: () => null,
      projectStore: () => openProjects(':memory:'),
    })
  let server = start()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const headers = {
    origin: base,
    // A restart reuses the same port. Do not let fetch reuse a connection
    // from the previous process while Windows is closing the old socket.
    connection: 'close',
    'content-type': 'application/json',
    'x-pve-request': 'local',
    'x-pivert-tab': randomUUID(),
    'x-pivert-ssh': sshToken,
  }
  const target = {
    host: '127.0.0.1',
    port: remote.address().port,
    user: 'lab',
    opnsenseVmid: null,
    hostKey,
  }
  return {
    directory,
    auth,
    events,
    keys,
    base,
    headers,
    target,
    url: base + '/#explore?ssh=' + sshToken,
    async request(action, body = {}, change = {}) {
      if (
        ['ct', 'guest', 'provision'].includes(action) &&
        body.confirmed === true &&
        body.action !== 'validate'
      ) {
        const review = await thisRequest('plan', { family: action, input: body }, change)
        if (review.status !== 200) return review
        return thisRequest('apply', { token: review.json.token }, change)
      }
      return thisRequest(action, body, change)
    },
    rawRequest: thisRequest,
    async restart() {
      // Reopen PiVErt with the same temporary data directory and a fresh
      // private launch. Keep only the simulated SSH host and its agent.
      const { port } = server.address()
      await new Promise((ok) => server.close(ok))
      sshToken = randomBytes(32).toString('base64url')
      headers['x-pivert-ssh'] = sshToken
      headers['x-pivert-tab'] = randomUUID()
      server = start()
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
    },
    async close() {
      await Promise.all([server, agent, remote].map((s) => new Promise((ok) => s.close(ok))))
      await rm(directory, { recursive: true, force: true })
    },
  }
  async function thisRequest(action, body = {}, change = {}) {
    const reply = await fetch(base + '/api/ssh/' + action, {
      method: 'POST',
      headers: { ...headers, ...change },
      body: JSON.stringify(body),
    })
    return { status: reply.status, json: await reply.json() }
  }
}
