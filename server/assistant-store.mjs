import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dataDir } from './projects.mjs'
import { ExpiredSession, PublicError } from './openai.mjs'

// The random 256-bit HttpOnly session cookie is the key, never a provider
// token. A copy of the database alone cannot resume a session or read a chat.
export const rememberSeconds = 30 * 86400
const digest = (key) => createHash('sha256').update(key).digest('hex')
const aad = (scope) => Buffer.from('PiVErt assistant v1/' + scope)
function seal(key, value, scope = 'session') {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), iv)
  cipher.setAAD(aad(scope))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}
function open(key, payload, scope = 'session') {
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(key, 'base64url'),
    payload.subarray(0, 12),
  )
  decipher.setAAD(aad(scope))
  decipher.setAuthTag(payload.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString())
}
function credentials(key, account) {
  const { client, subject, email, token, refresh, enabled, expires, scopes } = account
  return seal(key, { client, subject, email, token, refresh, enabled, expires, scopes })
}

export function assistantStore(directory = dataDir()) {
  let connection
  function db() {
    if (connection) return connection
    mkdirSync(directory, { mode: 0o700, recursive: true })
    const path = join(directory, 'assistant.sqlite')
    closeSync(openSync(path, 'a', 0o600))
    const sql = new DatabaseSync(path)
    sql.exec(`PRAGMA busy_timeout=1000;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload BLOB NOT NULL, renewing INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        scope TEXT NOT NULL, updated INTEGER NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(id,scope)
      );
      CREATE TABLE IF NOT EXISTS sharing (
        id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        profile TEXT NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(id,profile)
      );`)
    connection = sql
    return sql
  }
  const expiry = () => Date.now() + rememberSeconds * 1000
  const prune = () => db().prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now())
  return {
    save(key, account) {
      prune()
      db()
        .prepare('INSERT INTO sessions(id,expires,payload) VALUES(?,?,?)')
        .run(digest(key), expiry(), credentials(key, account))
    },
    restore(key) {
      prune()
      const row = db().prepare('SELECT payload FROM sessions WHERE id=?').get(digest(key))
      return row && open(key, row.payload)
    },
    touch(key) {
      if (
        !db()
          .prepare('UPDATE sessions SET expires=? WHERE id=? AND expires>?')
          .run(expiry(), digest(key), Date.now()).changes
      )
        throw new ExpiredSession()
    },
    // The provider also coalesces concurrent refreshes within the process.
    // Claim a short lease before sending a rotating token to the provider.
    async rotate(key, account, renew) {
      const id = digest(key)
      const until = Date.now() + 60000
      const row = db()
        .prepare('UPDATE sessions SET renewing=? WHERE id=? AND renewing<? RETURNING payload')
        .get(until, id, Date.now())
      if (!row) throw new PublicError('Renouvellement en cours. Réessaie dans un instant.', 409)
      try {
        const latest = open(key, row.payload)
        if (latest.token !== account.token || latest.refresh !== account.refresh) {
          Object.assign(account, latest)
          return
        }
        await renew()
        if (
          !db()
            .prepare('UPDATE sessions SET payload=? WHERE id=? AND renewing=?')
            .run(credentials(key, account), id, until).changes
        )
          throw new ExpiredSession()
      } finally {
        db().prepare('UPDATE sessions SET renewing=0 WHERE id=? AND renewing=?').run(id, until)
      }
    },
    forget(key) {
      db().prepare('DELETE FROM sessions WHERE id=?').run(digest(key))
    },
    sharing(key, profile, value) {
      const context = 'sharing/' + profile
      if (value) {
        db()
          .prepare('INSERT OR REPLACE INTO sharing VALUES(?,?,?)')
          .run(digest(key), profile, seal(key, value, context))
        return value
      }
      const row = db()
        .prepare('SELECT payload FROM sharing WHERE id=? AND profile=?')
        .get(digest(key), profile)
      return row && open(key, row.payload, context)
    },
    read(key, scope) {
      const row = db()
        .prepare('SELECT payload FROM threads WHERE id=? AND scope=?')
        .get(digest(key), scope)
      return row && open(key, row.payload, scope)
    },
    write(key, scope, thread) {
      const id = digest(key)
      db()
        .prepare('INSERT OR REPLACE INTO threads VALUES(?,?,?,?)')
        .run(id, scope, Date.now(), seal(key, thread, scope))
      db()
        .prepare(
          'DELETE FROM threads WHERE id=? AND scope NOT IN (SELECT scope FROM threads WHERE id=? ORDER BY updated DESC,rowid DESC LIMIT 16)',
        )
        .run(id, id)
    },
    clear(key, scope) {
      if (scope) db().prepare('DELETE FROM threads WHERE id=? AND scope=?').run(digest(key), scope)
      else db().prepare('DELETE FROM threads WHERE id=?').run(digest(key))
    },
    close() {
      connection?.close()
      connection = undefined
    },
  }
}
