import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { SshError, requireValue } from './ssh-keys.mjs'

const derive = promisify(scrypt)
// The v1 format includes the original spelling, independent of the display name.
const context = Buffer.from('Pivert SSH vault v1 · scrypt 131072/8/1 · AES-256-GCM')
const publicPart = ({ name, type, fingerprint, publicKey }) => ({ name, type, fingerprint, publicKey })
const validPin = (code) => typeof code === 'string' && /^[0-9]{6,12}$/.test(code)
const digest = (s) => createHash('sha256').update(JSON.stringify(s)).digest('hex')
const profileTag = ({ host, port, user, hostKey, method, identity, opnsenseVmid }) =>
  digest([host, port, user, hostKey, method, identity, opnsenseVmid])

const derivedKey = (secret, salt) =>
  derive(secret, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })

// A PIN alone is too short to encrypt a copied file. Its envelope also needs a
// random secret bound to the local OS account, and five errors remove it.
const pinAttempts = 5
const pinContext = (vault) => Buffer.concat([Buffer.from('PiVErt PIN v1 '), vault.salt])
const pinKey = (pin, salt, secret) => derivedKey(pin, Buffer.concat([salt, secret]))

function encrypt(key, clear, aad) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
}
function decrypt(key, payload, aad) {
  const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12), { authTagLength: 16 })
  decipher.setAAD(aad)
  decipher.setAuthTag(payload.subarray(12, 28))
  const clear = decipher.update(payload.subarray(28))
  try {
    decipher.final()
    return clear
  } catch (error) {
    clear.fill(0)
    throw error
  }
}
function seal(key, entries, aad = context) {
  const clear = Buffer.from(JSON.stringify(entries))
  try {
    return encrypt(key, clear, aad)
  } finally {
    clear.fill(0)
  }
}
function unseal(key, row, aad = context) {
  let clear
  try {
    const payload = Buffer.from(row.payload)
    requireValue(row.version === 1 && payload.length > 28 && payload.length < 2 * 1024 * 1024)
    clear = decrypt(key, payload, aad)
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
export function openSshStore(directory, idleMs = 10 * 60 * 1000, onLock = () => {}, protector) {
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
  // Keep the original encrypted SSH format readable by previous releases.
  db.exec(
    'CREATE TABLE IF NOT EXISTS appliances (id TEXT PRIMARY KEY, version INTEGER NOT NULL, payload BLOB NOT NULL)',
  )
  // Persist selections, never an access handle, an inventory, a plan or the
  // passphrase. The optional key envelope is bound to the local OS account.
  db.exec(`CREATE TABLE IF NOT EXISTS reconnect (
    id INTEGER PRIMARY KEY CHECK(id=1), wrapped BLOB, ssh TEXT, node TEXT, detailed INTEGER,
    project TEXT, router TEXT
  );
  INSERT OR IGNORE INTO reconnect(id) VALUES (1);
  CREATE TRIGGER IF NOT EXISTS clear_router AFTER DELETE ON appliances
    BEGIN UPDATE reconnect SET router=NULL WHERE router=OLD.id; END;`)
  db.exec(
    'CREATE TABLE IF NOT EXISTS pin (id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, secret BLOB NOT NULL, payload BLOB NOT NULL, attempts INTEGER NOT NULL)',
  )
  const hasPin = () => !!protector && !!db.prepare('SELECT 1 FROM pin').get()
  const saved = () => db.prepare('SELECT * FROM reconnect WHERE id=1').get()
  const profiles = () =>
    db
      .prepare(
        'SELECT p.*, d.port AS detailed FROM profiles p LEFT JOIN detailed_profiles d USING(host,port) ORDER BY p.host,p.port',
      )
      .all()
      .map(({ detailed, ...profile }) => (detailed ? { ...profile, detailed: true } : profile))
  function clearHost() {
    db.exec('UPDATE reconnect SET ssh=NULL,node=NULL,detailed=NULL,project=NULL')
  }
  function clearIfChanged() {
    const { ssh } = saved()
    if (ssh && !profiles().some((p) => profileTag(p) === ssh)) clearHost()
  }
  // Keep the original profile column count for portable releases sharing this database.
  db.exec(
    'CREATE TABLE IF NOT EXISTS detailed_profiles (host TEXT, port INTEGER, PRIMARY KEY(host,port), FOREIGN KEY(host,port) REFERENCES profiles(host,port) ON DELETE CASCADE)',
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS guest_hosts (host TEXT NOT NULL, port INTEGER NOT NULL, guestHost TEXT NOT NULL, guestPort INTEGER NOT NULL, hostKey TEXT NOT NULL, guestId INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(host,port,guestHost,guestPort), FOREIGN KEY(host,port) REFERENCES profiles(host,port) ON DELETE CASCADE)',
  )
  const scope = (id) => Buffer.from('PiVErt OPNsense v1 ' + id)
  function appliances(tab) {
    requireValue(active(tab), 'locked')
    return db
      .prepare('SELECT * FROM appliances')
      .all()
      .map((row) => {
        const [profile] = unseal(key, row, scope(row.id))
        return { id: row.id, profile }
      })
  }
  const current = () => db.prepare('SELECT * FROM vault WHERE id=1').get()
  let key, owner, timer, expires, protectionFailed
  let holds = 0
  function lock() {
    clearTimeout(timer)
    key?.fill(0)
    key = owner = expires = undefined
    onLock()
  }
  function touch() {
    if (expires === 'session') return
    clearTimeout(timer)
    expires = Date.now() + idleMs
    timer = setTimeout(() => (holds ? touch() : lock()), idleMs)
    timer.unref()
  }
  function active(tab) {
    if (typeof expires === 'number' && Date.now() >= expires && !holds) lock()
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
  // Every successful unlock ends here, with the passphrase or with the PIN.
  function enter(tab, derived, persist) {
    let wrapped = null
    protectionFailed = false
    if (protector && persist) {
      try {
        wrapped = protector.protect(derived)
      } catch {
        // The vault is usable for this unlock only. Never fall back to
        // storing the derived key in cleartext.
        protectionFailed = true
      }
    }
    db.prepare('UPDATE reconnect SET wrapped=?').run(wrapped)
    db.exec('UPDATE pin SET attempts=0')
    lock()
    owner = tab
    key = derived
    if (wrapped) expires = 'session'
    touch()
  }
  function pin({ host, port }) {
    return db.prepare('SELECT hostKey FROM profiles WHERE host=? AND port=?').get(host, port)?.hostKey
  }
  return {
    lock() {
      db.exec('UPDATE reconnect SET wrapped=NULL')
      protectionFailed = false
      lock()
    },
    // Called only on the first private launch, never on a status poll, another
    // tab's request or after an explicit lock in the same process.
    restore(tab) {
      if (!protector || key) return
      const { wrapped } = saved()
      if (!wrapped) return
      let derived
      try {
        requireValue(wrapped.length > 32 && wrapped.length <= 16384, 'unlock')
        derived = protector.unprotect(wrapped)
        unseal(derived, current())
        key = derived
        owner = tab
        expires = 'session'
      } catch {
        derived?.fill(0)
        protectionFailed = true
      }
    },
    selectHost(profile, node, project) {
      db.prepare('UPDATE reconnect SET ssh=?,node=?,detailed=?,project=?').run(
        profileTag(profile),
        digest(node),
        Number(profile.detailed),
        project ?? null,
      )
    },
    clearHost,
    lastHost(project) {
      const row = saved()
      if (!row.ssh || row.project !== (project ?? null)) return
      const found = profiles().find((p) => profileTag(p) === row.ssh)
      if (!found) return
      return {
        profile: { ...found, detailed: !!row.detailed },
        matches: (node) => digest(node) === row.node,
      }
    },
    lastFirewall(tab) {
      if (active(tab)) return saved().router
    },
    selectFirewall(tab, id) {
      requireValue(active(tab), 'locked')
      db.prepare('UPDATE reconnect SET router=?').run(id)
    },
    guestEndpoint(node, guest) {
      return db
        .prepare(
          'SELECT guestHost AS host, guestPort AS port FROM guest_hosts WHERE host=? AND port=? AND guestId=? AND kind=? AND name=? ORDER BY rowid DESC LIMIT 1',
        )
        .get(node.host, node.port, guest.id, guest.kind, guest.name)
    },
    guestPin(node, target) {
      return db
        .prepare(
          'SELECT hostKey FROM guest_hosts WHERE host=? AND port=? AND guestHost=? AND guestPort=?',
        )
        .get(node.host, node.port, target.host, target.port)?.hostKey
    },
    rememberGuest(node, guest, target) {
      const saved = db
        .prepare(
          'INSERT INTO guest_hosts VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(host,port,guestHost,guestPort) DO UPDATE SET rowid=excluded.rowid, guestId=excluded.guestId, kind=excluded.kind, name=excluded.name WHERE hostKey=excluded.hostKey',
        )
        .run(
          node.host,
          node.port,
          target.host,
          target.port,
          target.hostKey,
          guest.id,
          guest.kind,
          guest.name,
        )
      requireValue(saved.changes === 1, 'pin')
    },
    close() {
      lock()
      db.close()
    },
    // Polling the local checklist must not open the vault or extend its lease.
    readiness(tab) {
      return {
        exists: !!current(),
        expires: active(tab) ? expires : null,
        ...(protector && { canPersist: true, pin: hasPin() }),
        ...(protectionFailed && { protectionFailed: true }),
      }
    },
    status(tab) {
      const unlocked = active(tab)
      return {
        ...this.readiness(tab),
        keys: unlocked ? read(tab).entries.map(publicPart) : [],
        profiles: profiles(),
      }
    },
    async open(tab, password, create, persist = true) {
      requireValue(
        typeof password === 'string' && password.length >= 14 && password.length <= 512,
        'password',
      )
      const row = current()
      requireValue(create === !row, 'changed')
      const salt = create ? randomBytes(16) : row.salt
      requireValue(salt?.length === 16, 'unlock')
      const derived = await derivedKey(password, salt)
      try {
        if (create) {
          db.prepare('INSERT INTO vault VALUES (1,1,?,?)').run(salt, seal(derived, []))
        } else {
          unseal(derived, current())
        }
        enter(tab, derived, persist)
      } catch (error) {
        derived.fill(0)
        throw error
      }
    },
    async openPin(tab, code, persist = false) {
      requireValue(validPin(code), 'pin_format')
      requireValue(hasPin(), 'pin_blocked')
      // Count the attempt before checking it. Closing PiVErt does not reset it.
      const row = db
        .prepare('UPDATE pin SET attempts=attempts+1 WHERE attempts<? RETURNING *')
        .get(pinAttempts)
      requireValue(row, 'pin_blocked')
      let secret, wrapping, derived
      try {
        secret = protector.unprotect(row.secret)
      } catch {
        db.exec('UPDATE pin SET attempts=attempts-1 WHERE attempts>0')
        throw new SshError('protection')
      }
      try {
        const vault = current()
        requireValue(vault, 'changed')
        wrapping = await pinKey(code, row.salt, secret)
        try {
          derived = decrypt(wrapping, Buffer.from(row.payload), pinContext(vault))
        } catch {
          const removed = db.prepare('DELETE FROM pin WHERE attempts>=?').run(pinAttempts)
          throw new SshError(removed.changes ? 'pin_blocked' : 'pin_wrong')
        }
        unseal(derived, vault)
        enter(tab, derived, persist)
      } catch (error) {
        derived?.fill(0)
        throw error
      } finally {
        secret.fill(0)
        wrapping?.fill(0)
      }
    },
    // A PIN replaces the automatic reopening: the vault locks when idle again.
    async setPin(tab, code) {
      requireValue(active(tab), 'locked')
      if (code === null) {
        db.exec('DELETE FROM pin')
        return
      }
      requireValue(validPin(code), 'pin_format')
      requireValue(protector, 'protection')
      const salt = randomBytes(16)
      const secret = randomBytes(32)
      let wrapping
      try {
        let bound
        try {
          bound = protector.protect(secret)
        } catch {
          throw new SshError('protection')
        }
        wrapping = await pinKey(code, salt, secret)
        requireValue(active(tab), 'locked')
        db.prepare('INSERT OR REPLACE INTO pin VALUES (1,?,?,?,0)').run(
          salt,
          bound,
          encrypt(wrapping, key, pinContext(current())),
        )
        db.exec('UPDATE reconnect SET wrapped=NULL')
        if (expires === 'session') expires = undefined
        touch()
      } finally {
        secret.fill(0)
        wrapping?.fill(0)
      }
    },
    check(tab) {
      requireValue(active(tab), 'locked')
    },
    // Waiting for an approved operation is not idling. An explicit lock still
    // closes the vault at once.
    hold() {
      let held = true
      holds++
      return () => {
        if (!held) return
        held = false
        holds--
        if (key) touch()
      }
    },
    terminalActivity(tab) {
      requireValue(active(tab), 'locked')
      touch()
    },
    // Resolve the source without decrypting profiles or extending the unlock period.
    firewallIds(tab) {
      return active(tab)
        ? db
            .prepare('SELECT id FROM appliances')
            .all()
            .map((row) => row.id)
        : []
    },
    firewalls(tab) {
      return active(tab)
        ? appliances(tab).map(({ id, profile }) => ({ id, origin: profile.origin }))
        : []
    },
    firewallCount() {
      return db.prepare('SELECT count(*) AS n FROM appliances').get().n
    },
    firewall(tab, id) {
      const saved = appliances(tab).find((item) => item.id === id)
      requireValue(saved, 'missing')
      touch()
      return saved.profile
    },
    rememberFirewall(tab, profile, replace) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const items = appliances(tab)
        const previous = items.find((x) => x.profile.origin === profile.origin)
        if (replace !== undefined) {
          requireValue(previous && previous.id === replace, 'changed')
          db.prepare('DELETE FROM appliances WHERE id=?').run(replace)
        } else {
          requireValue(!previous, 'duplicate')
          requireValue(items.length < 16, 'full')
        }
        // Rotation invalidates old sessions. Never substitute credentials under a live plan.
        const id = randomBytes(16).toString('hex')
        db.prepare('INSERT INTO appliances VALUES (?,1,?)').run(id, seal(key, [profile], scope(id)))
        db.exec('COMMIT')
        touch()
        return id
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    forgetFirewall(tab, id) {
      requireValue(
        appliances(tab).some((x) => x.id === id),
        'missing',
      )
      db.prepare('DELETE FROM appliances WHERE id=?').run(id)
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
      if (
        profiles().some(
          (p) => p.method === 'vault' && p.identity === id && profileTag(p) === saved().ssh,
        )
      )
        clearHost()
    },
    get(tab, id) {
      const entry = read(tab).entries.find((entry) => entry.fingerprint === id)
      requireValue(entry, 'missing')
      touch()
      return entry
    },
    pin,
    matches({ host, port, user, method, identity, hostKey }) {
      return !!db
        .prepare(
          'SELECT 1 FROM profiles WHERE host=? AND port=? AND user=? AND method=? AND identity=? AND hostKey=?',
        )
        .get(host, port, user, method, identity, hostKey)
    },
    remember({ host, port, user, opnsenseVmid, hostKey, method, identity, detailed }) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = db
          .prepare(
            'INSERT INTO profiles VALUES (?,?,?,?,?,?,?) ON CONFLICT(host,port) DO UPDATE SET user=excluded.user, opnsenseVmid=excluded.opnsenseVmid, method=excluded.method, identity=excluded.identity WHERE hostKey=excluded.hostKey',
          )
          .run(host, port, user, opnsenseVmid, hostKey, method, identity)
        requireValue(result.changes === 1, 'pin')
        clearIfChanged()
        db.prepare(
          detailed
            ? 'INSERT OR IGNORE INTO detailed_profiles VALUES (?,?)'
            : 'DELETE FROM detailed_profiles WHERE host=? AND port=?',
        ).run(host, port)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    forget({ host, port, hostKey }) {
      const result = db
        .prepare('DELETE FROM profiles WHERE host=? AND port=? AND hostKey=?')
        .run(host, port, hostKey)
      requireValue(result.changes === 1, 'changed')
      clearIfChanged()
    },
  }
}
