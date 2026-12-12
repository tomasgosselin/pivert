import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  copyFileSync,
  chmodSync,
  constants,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { dataDir, openProjects } from '../server/projects.mjs'
import { dossier } from '../src/reports.ts'
import { diff } from '../src/timeline.ts'
import { ensure, projectFormat, importProject } from '../src/projects.ts'
import { parseReport, blank, withReport } from '../src/exploration.ts'

const [command, id, arg, to] = process.argv.slice(2)
const out = (value) => console.log(JSON.stringify(value, null, 2))
const usage =
  'pivert list | show UUID [REV] | diff UUID A B | import FILE | export UUID ZIP | backup NEW_DIRECTORY'
async function snapshot(destination) {
  ensure(destination && destination.trim())
  const target = resolve(destination)
  mkdirSync(target, { mode: 0o700 })
  const dbPath = join(dataDir(), 'projects.sqlite')
  if (existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const file = join(target, 'projects.sqlite')
    try {
      await backup(db, file)
      chmodSync(file, 0o600)
    } finally {
      db.close()
    }
  }
  for (const name of [
    'connections.json',
    'users.json',
    'notifications.json',
    'models.json',
    'integrations.json',
  ]) {
    const file = join(dataDir(), name)
    if (existsSync(file)) {
      copyFileSync(file, join(target, name), constants.COPYFILE_EXCL)
      chmodSync(join(target, name), 0o600)
    }
  }
  out({ directory: target, containsPrivateData: true })
}
async function cli() {
  if (command === 'backup') return snapshot(id)
  if (!['list', 'show', 'diff', 'import', 'export'].includes(command)) {
    console.log(usage)
    return
  }
  const db = openProjects()
  try {
    if (command === 'list')
      return out(db.all().map(({ name, id, meta, rev, saved }) => ({ id, name, meta, rev, saved })))
    if (command === 'import') {
      const raw = readFileSync(id, 'utf8').replace(/^\uFEFF/, '')
      let p
      if (JSON.parse(raw)?.format === projectFormat) p = importProject(raw)
      else {
        const report = parseReport(raw)
        p = {
          id: crypto.randomUUID(),
          board: withReport(report, blank()),
          name: report.name,
          keep: 30,
          rev: 0,
          saved: 0,
        }
      }
      return out({ id: db.save(p).id })
    }
    const p = db.get(id, command === 'show' && arg ? Number(arg) : undefined)
    ensure(p)
    if (command === 'show') return out({ format: projectFormat, project: p })
    if (command === 'diff') {
      const a = db.get(id, Number(arg)),
        b = db.get(id, Number(to))
      ensure(a && b)
      return out(diff(a.board, b.board))
    }
    if (command === 'export') writeFileSync(arg, dossier([p], p.name), { mode: 0o600, flag: 'wx' })
  } finally {
    db.close()
  }
}
cli().catch(() => {
  console.error('PiVErt · ' + usage)
  process.exitCode = 1
})
