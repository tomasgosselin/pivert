import { sample } from '../src/timeline.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { advance, isId, normalizeProject, projectLimit } from '../src/projects.ts'

export const dataDir = () => process.env.PIVERT_DATA_DIR || join(homedir(), '.pivert')
export function openProjects(path) {
  if (!path) {
    mkdirSync(dataDir(), { recursive: true, mode: 0o700 })
    path = join(dataDir(), 'projects.sqlite')
  }
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000')
  const schema = db.prepare('PRAGMA user_version').get().user_version
  if (schema > 2) {
    db.close()
    throw new Error('Unsupported database version')
  }
  if (!schema)
    db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS versions (
       id TEXT NOT NULL, rev INTEGER NOT NULL, saved INTEGER NOT NULL, data TEXT NOT NULL,
       PRIMARY KEY(id,rev)
    ) WITHOUT ROWID;
    PRAGMA user_version=1;
    COMMIT`)
  const read = (row) => (row ? normalizeProject(JSON.parse(row.data)) : null)
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  if (schema < 2)
    transaction(() => {
      db.exec('ALTER TABLE versions ADD COLUMN point TEXT')
      const update = db.prepare('UPDATE versions SET point=? WHERE id=? AND rev=?')
      for (const row of db.prepare('SELECT id,rev,data FROM versions').iterate()) {
        update.run(JSON.stringify(sample(read(row))), row.id, row.rev)
      }
      db.exec('PRAGMA user_version=2')
    })
  db.exec(`CREATE TABLE IF NOT EXISTS journal (n INTEGER PRIMARY KEY, id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS digests (id TEXT, period TEXT, at INTEGER NOT NULL, PRIMARY KEY(id,period));`)
  const head = (id) => db.prepare('SELECT max(rev) AS n FROM versions WHERE id=?').get(id).n ?? 0
  return {
    close: () => db.close(),
    log({ id, kind, text, at }) {
      db.prepare('INSERT INTO journal(id,kind,text,at) VALUES (?,?,?,?)').run(id, kind, text, at)
      db.exec('DELETE FROM journal WHERE n <= (SELECT max(n)-500 FROM journal)')
    },
    events: () => db.prepare('SELECT id,kind,text,at FROM journal ORDER BY n DESC LIMIT 500').all(),
    due: (id, period, at, span) =>
      transaction(() => {
        const prev = db.prepare('SELECT at FROM digests WHERE id=? AND period=?').get(id, period)
        if (prev && at - prev.at < span) return false
        db.prepare('INSERT OR REPLACE INTO digests VALUES(?,?,?)').run(id, period, at)
        return true
      }),
    all: () =>
      db
        .prepare(
          'SELECT data FROM versions JOIN (SELECT id,max(rev) AS rev FROM versions GROUP BY id) USING(id,rev) ORDER BY saved DESC',
        )
        .all()
        .map(read),
    revisions: (id, can) => {
      const fields = can ? "point,json_extract(data,'$.meta.client') AS client" : 'point'
      return db
        .prepare('SELECT ' + fields + ' FROM versions WHERE id=? ORDER BY rev DESC')
        .all(id)
        .filter((row) => !can || can({ id, meta: { client: row.client } }))
        .map((row) => JSON.parse(row.point))
    },
    get: (id, rev) =>
      read(db.prepare('SELECT data FROM versions WHERE id=? AND rev=?').get(id, rev ?? head(id))),
    save: (p) =>
      transaction(() => {
        const latest = head(p.id)
        if (latest !== p.rev) return null
        const next = advance(p, latest)
        db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(
          next.id,
          next.rev,
          next.saved,
          JSON.stringify(next),
          JSON.stringify(sample(next)),
        )
        db.prepare('DELETE FROM versions WHERE id=? AND rev<=?').run(next.id, next.rev - next.keep)
        return next
      }),
    remove: (id, rev) =>
      transaction(() => {
        if (!rev || head(id) !== rev) return null
        db.prepare('DELETE FROM versions WHERE id=?').run(id)
        db.prepare('DELETE FROM journal WHERE id=?').run(id)
        db.prepare('DELETE FROM digests WHERE id=?').run(id)
        return { id }
      }),
  }
}
export async function readBody(req, limit = projectLimit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('JSON expected')
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw new Error('Too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}
export async function projectsAPI(req, json, db, access) {
  const [, , , id, rev, extra] = req.url.split('/')
  const missing = () => json(404, { error: 'Introuvable.' })
  const result = (p) => (p ? json(200, p) : json(409, { error: 'Version obsolète.' }))
  if (
    extra !== undefined ||
    (id !== undefined && !isId(id)) ||
    (rev !== undefined && !/^[1-9]\d{0,9}$/.test(rev))
  )
    return missing()
  if (req.method === 'GET') {
    if (!id) return json(200, db.all().filter(access.can))
    if (!access.can(db.get(id))) return missing()
    if (!rev) return json(200, db.revisions(id, access.role === 'admin' ? undefined : access.can))
    const p = db.get(id, Number(rev))
    return p && access.can(p) ? json(200, p) : missing()
  }
  if (access.role === 'reader') return json(403, {})
  if (req.method === 'POST' && !id) {
    let p
    try {
      p = normalizeProject(await readBody(req))
    } catch {
      return json(422, { error: 'Projet invalide.' })
    }
    const old = db.get(p.id)
    if (
      access.role !== 'admin' &&
      (!old ||
        !access.can(old) ||
        !access.can(p) ||
        old.keep !== p.keep ||
        old.meta?.client !== p.meta?.client ||
        old.board.report.name !== p.board.report.name)
    )
      return json(403, {})
    access.log('save ' + p.id)
    return result(db.save(p))
  }
  if (req.method === 'DELETE' && id && rev) {
    if (access.role !== 'admin') return json(403, {})
    access.log('delete ' + id)
    return result(db.remove(id, Number(rev)))
  }
  return missing()
}
