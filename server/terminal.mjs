import { randomUUID } from 'node:crypto'
import { requireValue, SshError } from './ssh-keys.mjs'

function dimensions({ cols, rows }) {
  requireValue(
    Number.isInteger(cols) &&
      cols >= 2 &&
      cols <= 1000 &&
      Number.isInteger(rows) &&
      rows >= 1 &&
      rows <= 500,
  )
  return { term: 'xterm-256color', cols, rows }
}

function openPty(client, body) {
  const pty = dimensions(body)
  return new Promise((resolve, reject) => {
    const fail = () => done(true)
    const timer = setTimeout(fail, 15000)
    function done(error, stream) {
      clearTimeout(timer)
      client.off('close', fail)
      if (error) reject(new SshError('terminal'))
      else resolve(stream)
    }
    client.once('close', fail)
    if (body.id === null) client.shell(pty, { agentForward: false }, done)
    else client.exec('/usr/sbin/pct enter ' + body.id, { pty, agentForward: false }, done)
  })
}

// Output is a streaming response to a private, same-origin POST. Closing it
// releases both the channel and the SSH client. No credentials in URLs.
export function terminals() {
  const sessions = new Map()
  return {
    async open(tab, profile, client, body, res) {
      requireValue(!sessions.has(tab) && sessions.size < 8, 'busy')
      const stream = await openPty(client, body)
      requireValue(!res.destroyed, 'terminal')
      const token = randomUUID()
      const timer = setTimeout(close, 600000)
      timer.unref()
      function close() {
        if (sessions.get(tab)?.token !== token) return
        sessions.delete(tab)
        clearTimeout(timer)
        client.destroy()
        res.end()
      }
      sessions.set(tab, { token, stream, close, timer, profile })
      res.once('close', close)
      stream.on('error', close)
      stream.once('close', close)
      client.once('close', close)
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'X-Pivert-Terminal': token,
      })
      res.flushHeaders()
      stream.pipe(res, { end: false })
      stream.stderr.pipe(res, { end: false })
    },
    input(tab, { token, data, cols, rows }, store) {
      const session = sessions.get(tab)
      requireValue(session && session.token === token, 'terminal')
      const { stream, timer } = session
      if (cols !== undefined || rows !== undefined) {
        dimensions({ cols, rows })
        stream.setWindow(rows, cols, 0, 0)
      }
      if (data !== undefined) {
        requireValue(typeof data === 'string' && data.length <= 16384 && stream.writableLength < 65536)
        if (session.profile.method === 'vault') store.terminalActivity(tab)
        stream.write(data)
        timer.refresh()
      }
    },
    close(match = () => true) {
      for (const session of sessions.values()) if (match(session.profile)) session.close()
    },
  }
}
