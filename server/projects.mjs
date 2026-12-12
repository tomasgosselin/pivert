import { overview, sample } from '../src/timeline.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { advance, isId, normalizeProject, projectLimit } from '../src/projects.ts'
import { normalizeInfra } from '../src/infra.ts'

// Only node-local facts are shareable. IDs in imported reports are editable,
// so they cannot authorize access to records in a shared PBS namespace.
export function sharedProject(p) {
  const { infra, policy, ...project } = p
  return {
    ...project,
    policy: { ...policy, checkAdmins: false },
    ...(infra ? { infra: normalizeInfra({ version: infra.version, updates: infra.updates }) } : {}),
  }
}

// Bump whenever sample or the audit rules change. Old rows remain readable.
const auditVersion = 1
function storedPoint(p) {
  const point = sample(p)
  const sharedIssues = p.policy?.checkAdmins ? sample(sharedProject(p)).issues : point.issues
  return JSON.stringify({ ...point, auditVersion, sharedIssues })
}

export const dataDir = () => process.env.PIVERT_DATA_DIR || join(homedir(), '.pivert')
export function openProjects(path) {
  if (!path) {
    mkdirSync(dataDir(), { recursive: true, mode: 0o700 })
    path = join(dataDir(), 'projects.sqlite')
  }
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000')
  const schema = db.prepare('PRAGMA user_version').get().user_version
  if (schema > 3) {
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
        update.run(storedPoint(read(row)), row.id, row.rev)
      }
      db.exec('PRAGMA user_version=2')
    })
  if (schema < 3)
    transaction(() => {
      db.exec(`CREATE TABLE heads (
        id TEXT PRIMARY KEY, rev INTEGER NOT NULL, saved INTEGER NOT NULL, name TEXT NOT NULL, client TEXT
      ) WITHOUT ROWID;
      CREATE INDEX heads_client ON heads(client);
      INSERT INTO heads SELECT id, rev, saved, json_extract(data,'$.name'), json_extract(data,'$.meta.client')
        FROM versions JOIN (SELECT id,max(rev) AS rev FROM versions GROUP BY id) USING(id,rev);
      PRAGMA user_version=3`)
    })
  db.exec(`CREATE TABLE IF NOT EXISTS journal (n INTEGER PRIMARY KEY, id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS digests (id TEXT, period TEXT, at INTEGER NOT NULL, PRIMARY KEY(id,period));`)
  const head = (id) => db.prepare('SELECT rev FROM heads WHERE id=?').get(id)?.rev ?? 0
  const get = (id, rev) =>
    read(db.prepare('SELECT data FROM versions WHERE id=? AND rev=?').get(id, rev ?? head(id)))
  function current(scope, detail = false) {
    const sql = detail
      ? 'SELECT data FROM heads JOIN versions USING(id,rev)'
      : 'SELECT id,rev,saved,name FROM heads'
    const order = ' ORDER BY heads.saved DESC,heads.id'
    if (!scope) return db.prepare(sql + order).all()
    const { projects = [], clients = [] } = scope
    const where = ' WHERE heads.id IN (SELECT value FROM json_each(?))'
    const args = [JSON.stringify(projects)]
    if (clients.length) args.push(JSON.stringify(clients))
    const byClient = clients.length ? ' OR heads.client IN (SELECT value FROM json_each(?))' : ''
    return db.prepare(sql + where + byClient + order).all(...args)
  }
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
    list: (scope) => current(scope),
    all: (scope) => current(scope, true).map(read),
    metrics: () =>
      db
        .prepare('SELECT id,rev,point FROM heads JOIN versions USING(id,rev)')
        .all()
        .map((row) => {
          const cached = JSON.parse(row.point)
          const point = cached?.auditVersion === auditVersion ? cached : sample(get(row.id, row.rev))
          return { id: row.id, ...point }
        }),
    revisions: (id, can) => {
      const fields = can ? "point,json_extract(data,'$.meta.client') AS client" : 'point'
      return db
        .prepare('SELECT ' + fields + ' FROM versions WHERE id=? ORDER BY rev DESC')
        .all(id)
        .filter((row) => !can || can({ id, meta: { client: row.client } }))
        .map((row) => {
          const { auditVersion: version, sharedIssues, ...point } = JSON.parse(row.point)
          if (!can) return point
          const issues =
            version === auditVersion ? sharedIssues : sample(sharedProject(get(id, point.rev))).issues
          return { ...point, issues }
        })
    },
    get,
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
          storedPoint(next),
        )
        db.prepare('INSERT OR REPLACE INTO heads(id,rev,saved,name,client) VALUES(?,?,?,?,?)').run(
          next.id,
          next.rev,
          next.saved,
          next.name,
          next.meta.client ?? null,
        )
        db.prepare('DELETE FROM versions WHERE id=? AND rev<=?').run(next.id, next.rev - next.keep)
        return next
      }),
    remove: (id, rev) =>
      transaction(() => {
        if (!rev || head(id) !== rev) return null
        db.prepare('DELETE FROM heads WHERE id=?').run(id)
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
  const admin = access.role === 'admin'
  const view = (p) => (admin ? p : sharedProject(p))
  const scope = admin ? undefined : (access.scope ?? {})
  if (req.method === 'GET' && req.url === '/api/projects/index') return json(200, db.list(scope))
  if (req.method === 'GET' && req.url === '/api/projects/overview')
    return json(
      200,
      db
        .all(scope)
        .filter(access.can)
        .map((p) => overview(view(p))),
    )
  const [, , , id, rev, extra] = req.url.split('/')
  const summary = req.method === 'GET' && rev === 'overview'
  const missing = () => json(404, { error: 'Introuvable.' })
  const result = (p) => (p ? json(200, p) : json(409, { error: 'Version obsolète.' }))
  if (
    extra !== undefined ||
    (id !== undefined && !isId(id)) ||
    (rev !== undefined && !summary && !/^[1-9]\d{0,9}$/.test(rev))
  )
    return missing()
  if (req.method === 'GET') {
    if (!id) return json(200, db.all(scope).filter(access.can).map(view))
    const current = db.get(id)
    if (!current || !access.can(current)) return missing()
    if (summary) return json(200, overview(view(current)))
    if (!rev) return json(200, db.revisions(id, admin ? undefined : access.can))
    const p = current.rev === Number(rev) ? current : db.get(id, Number(rev))
    return p && access.can(p) ? json(200, view(p)) : missing()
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
    if (!admin) {
      p.infra = old.infra
      p.policy.checkAdmins = old.policy.checkAdmins
    }
    access.log('save ' + p.id)
    const saved = db.save(p)
    return result(saved && view(saved))
  }
  if (req.method === 'DELETE' && id && rev) {
    if (access.role !== 'admin') return json(403, {})
    access.log('delete ' + id)
    return result(db.remove(id, Number(rev)))
  }
  return missing()
}
