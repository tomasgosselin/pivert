import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { SshError, requireValue } from './ssh-keys.mjs'

const derive = promisify(scrypt)
// The v1 format includes the original spelling, independent of the display name.
const context = Buffer.from('Pivert SSH vault v1 · scrypt 131072/8/1 · AES-256-GCM')
const publicPart = ({ name, type, fingerprint, publicKey }) => ({ name, type, fingerprint, publicKey })

function seal(key, entries) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(context)
  const clear = Buffer.from(JSON.stringify(entries))
  try {
    const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
  } finally {
    clear.fill(0)
  }
}
function unseal(key, row) {
  let clear
  try {
    const payload = Buffer.from(row.payload)
    requireValue(row.version === 1 && payload.length > 28 && payload.length < 2 * 1024 * 1024)
    const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12), { authTagLength: 16 })
    decipher.setAAD(context)
    decipher.setAuthTag(payload.subarray(12, 28))
    clear = decipher.update(payload.subarray(28))
    decipher.final()
    const keys = JSON.parse(clear.toString('utf8'))
    requireValue(Array.isArray(keys))
    return keys
  } catch {
    throw new SshError('unlock')
  } finally {
    clear?.fill(0)
  }
}

// Separate from projects, their backups, activity journal and API exports.
// Only ciphertext and public connection settings ever reach SQLite.
export function openSshStore(directory, idleMs = 10 * 60 * 1000) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'ssh.sqlite')
  closeSync(openSync(file, 'a', 0o600))
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout=1000')
  db.exec(
    'CREATE TABLE IF NOT EXISTS vault (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, salt BLOB NOT NULL, payload BLOB NOT NULL)',
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS profiles (host TEXT NOT NULL, port INTEGER NOT NULL, user TEXT NOT NULL, opnsenseVmid INTEGER, hostKey TEXT NOT NULL, method TEXT NOT NULL, identity TEXT NOT NULL, PRIMARY KEY(host,port))',
  )
  const current = () => db.prepare('SELECT * FROM vault WHERE id=1').get()
  let key, owner, timer, expires
  function lock() {
    clearTimeout(timer)
    key?.fill(0)
    key = owner = expires = undefined
  }
  function touch() {
    clearTimeout(timer)
    expires = Date.now() + idleMs
    timer = setTimeout(lock, idleMs)
    timer.unref()
  }
  function active(tab) {
    if (Date.now() >= expires) lock()
    return !!key && owner === tab
  }
  function read(tab) {
    requireValue(active(tab), 'locked')
    const row = current()
    try {
      return { row, entries: unseal(key, row) }
    } catch (error) {
      lock()
      throw error
    }
  }
  function update(row, entries) {
    // Refuse to overwrite a newer revision from a second PiVErt process.
    const result = db
      .prepare('UPDATE vault SET payload=? WHERE id=1 AND payload=?')
      .run(seal(key, entries), row.payload)
    requireValue(result.changes === 1, 'changed')
    touch()
  }
  function pin({ host, port }) {
    return db.prepare('SELECT hostKey FROM profiles WHERE host=? AND port=?').get(host, port)?.hostKey
  }
  return {
    lock,
    close() {
      lock()
      db.close()
    },
    status(tab) {
      const unlocked = active(tab)
      return {
        exists: !!current(),
        expires: unlocked ? expires : null,
        keys: unlocked ? read(tab).entries.map(publicPart) : [],
        profiles: db
          .prepare(
            'SELECT host, port, user, opnsenseVmid, hostKey, method, identity FROM profiles ORDER BY host,port',
          )
          .all(),
      }
    },
    async open(tab, password, create) {
      requireValue(
        typeof password === 'string' && password.length >= 14 && password.length <= 512,
        'password',
      )
      const row = current()
      requireValue(create === !row, 'changed')
      const salt = create ? randomBytes(16) : row.salt
      requireValue(salt?.length === 16, 'unlock')
      const derived = await derive(password, salt, 32, {
        N: 131072,
        r: 8,
        p: 1,
        maxmem: 192 * 1024 * 1024,
      })
      try {
        if (create) {
          db.prepare('INSERT INTO vault VALUES (1,1,?,?)').run(salt, seal(derived, []))
        } else {
          unseal(derived, current())
        }
        lock()
        owner = tab
        key = derived
        touch()
      } catch (error) {
        derived.fill(0)
        throw error
      }
    },
    check(tab) {
      requireValue(active(tab), 'locked')
    },
    add(tab, name, entry) {
      const { row, entries } = read(tab)
      requireValue(
        typeof name === 'string' && name.trim() && name.length <= 64 && !/[\x00-\x1f]/.test(name),
      )
      requireValue(entries.length < 32, 'full')
      requireValue(
        !entries.some((x) => x.fingerprint === entry.fingerprint || x.name === name.trim()),
        'duplicate',
      )
      const item = { ...entry, name: name.trim() }
      update(row, [...entries, item])
      return publicPart(item)
    },
    remove(tab, id) {
      const { row, entries } = read(tab)
      const rest = entries.filter((entry) => entry.fingerprint !== id)
      requireValue(rest.length < entries.length, 'missing')
      update(row, rest)
    },
    get(tab, id) {
      const entry = read(tab).entries.find((entry) => entry.fingerprint === id)
      requireValue(entry, 'missing')
      touch()
      return entry
    },
    pin,
    remember({ host, port, user, opnsenseVmid, hostKey, method, identity }) {
      const result = db
        .prepare(
          'INSERT INTO profiles VALUES (?,?,?,?,?,?,?) ON CONFLICT(host,port) DO UPDATE SET user=excluded.user, opnsenseVmid=excluded.opnsenseVmid, method=excluded.method, identity=excluded.identity WHERE hostKey=excluded.hostKey',
        )
        .run(host, port, user, opnsenseVmid, hostKey, method, identity)
      requireValue(result.changes === 1, 'pin')
    },
    forget({ host, port, hostKey }) {
      const result = db
        .prepare('DELETE FROM profiles WHERE host=? AND port=? AND hostKey=?')
        .run(host, port, hostKey)
      requireValue(result.changes === 1, 'changed')
    },
  }
}
