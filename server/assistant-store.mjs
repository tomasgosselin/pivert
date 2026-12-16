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

// Only the filtered SSH streams are retained. The encrypted directory is
// separate so listing results never decrypts or returns the transcripts.
const rights = (choice) => (choice.names ? 1 : 0) | (choice.addresses ? 2 : 0)
function sshHistory(sql, key, scope, profile, live, recall, signal) {
  const id = digest(key)
  const mask = rights(live)
  const router = digest(typeof live.router === 'string' ? live.router : '')
  const context = (ref, flags) => 'ssh/' + [scope, profile, router, flags, ref].join('/')
  const where = 'id=? AND scope=? AND profile=? AND router=? AND (rights & ?) = rights'
  const params = [id, scope, profile, router, mask]
  // Freeze the previous-turn index while new commands are being approved.
  const last = recall
    ? sql.prepare('SELECT max(seq) AS last FROM ssh_outputs WHERE ' + where).get(...params).last
    : null
  const current = new Set()
  return {
    previous: !!last,
    get hasCurrent() {
      return current.size > 0
    },
    list(page) {
      signal.throwIfAborted()
      const count = 12
      const rows = sql
        .prepare(
          'SELECT ref,rights,info FROM ssh_outputs WHERE ' +
            where +
            ' AND seq<=? ORDER BY seq DESC LIMIT ? OFFSET ?',
        )
        .all(...params, last, count + 1, (page - 1) * count)
      return {
        page,
        next: rows.length > count ? page + 1 : null,
        results: rows
          .slice(0, count)
          .map((row) => open(key, row.info, context(row.ref, row.rights) + '/info')),
      }
    },
    save(text, info) {
      signal.throwIfAborted()
      // The command can finish before the first answer is saved, or even
      // if the provider subsequently fails. Ensure its parent exists now.
      if (!current.size)
        sql
          .prepare('INSERT OR IGNORE INTO threads VALUES(?,?,?,?)')
          .run(id, scope, Date.now(), seal(key, { turns: [], start: 0, revision: '' }, scope))
      const ref = 'S' + randomBytes(10).toString('hex')
      const label = context(ref, mask)
      const descriptor = { ref, length: text.length }
      sql
        .prepare(
          'INSERT INTO ssh_outputs(id,scope,profile,router,rights,ref,info,payload) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(
          ...params,
          ref,
          seal(key, { ...info, ...descriptor }, label + '/info'),
          seal(key, text, label),
        )
      current.add(ref)
      return descriptor
    },
    get(ref) {
      signal.throwIfAborted()
      if (!current.has(ref) && !last) return
      const row = sql
        .prepare('SELECT rights,payload FROM ssh_outputs WHERE ' + where + ' AND ref=? AND seq<=?')
        .get(...params, ref, current.has(ref) ? Number.MAX_SAFE_INTEGER : last)
      return row && open(key, row.payload, context(ref, row.rights))
    },
    has(ref) {
      return current.has(ref)
    },
  }
}

export function assistantStore(directory = dataDir()) {
  let connection
  function db() {
    if (connection) return connection
    const path = directory === ':memory:' ? directory : join(directory, 'assistant.sqlite')
    if (path !== ':memory:') {
      mkdirSync(directory, { mode: 0o700, recursive: true })
      closeSync(openSync(path, 'a', 0o600))
    }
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
      );
      CREATE TABLE IF NOT EXISTS ssh_outputs (
        seq INTEGER PRIMARY KEY, id TEXT NOT NULL, scope TEXT NOT NULL, profile TEXT NOT NULL,
        router TEXT NOT NULL, rights INTEGER NOT NULL, ref TEXT NOT NULL UNIQUE, info BLOB NOT NULL, payload BLOB NOT NULL,
        FOREIGN KEY(id,scope) REFERENCES threads(id,scope) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS ssh_by_chat ON ssh_outputs(id,scope,profile,router,seq);`)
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
        const c = value.choice
        if (!c.enabled || c.only !== undefined || !c.plans || c.sshOutput === false)
          db().prepare('DELETE FROM ssh_outputs WHERE id=? AND profile=?').run(digest(key), profile)
        else
          db()
            .prepare('DELETE FROM ssh_outputs WHERE id=? AND profile=? AND (rights & ?) != rights')
            .run(digest(key), profile, rights(c))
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
    sshHistory(key, scope, profile, live, recall, signal) {
      return sshHistory(db(), key, scope, profile, live, recall, signal)
    },
    hasOutputs(key, scope) {
      return !!db()
        .prepare('SELECT 1 FROM ssh_outputs WHERE id=? AND scope=? LIMIT 1')
        .get(digest(key), scope)
    },
    transaction(change) {
      const sql = db()
      sql.exec('BEGIN IMMEDIATE')
      try {
        change()
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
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
        .prepare(
          'INSERT INTO threads VALUES(?,?,?,?) ON CONFLICT(id,scope) DO UPDATE SET updated=excluded.updated,payload=excluded.payload',
        )
        .run(id, scope, Date.now(), seal(key, thread, scope))
    },
    removeThread(key, scope) {
      db().prepare('DELETE FROM threads WHERE id=? AND scope=?').run(digest(key), scope)
    },
    clear(key, scope) {
      if (scope)
        db()
          .prepare('DELETE FROM threads WHERE id=? AND (scope=? OR scope GLOB ?)')
          .run(digest(key), scope, scope + '/*')
      else db().prepare('DELETE FROM threads WHERE id=?').run(digest(key))
    },
    close() {
      connection?.close()
      connection = undefined
    },
  }
}
