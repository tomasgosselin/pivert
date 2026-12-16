// Rebuild from a local opnsense/docs checkout. Only route signatures are kept.
// node scripts/opnsense-catalog.mjs <docs/source/development/api> <commit>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

const [, , root, revision] = process.argv
assert.match(revision, /^[0-9a-f]{40}$/)
const paths = new Set()
const rows = []
for (const section of ['core', 'plugins', 'be']) {
  const dir = join(root, section)
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.rst'))
    .sort()) {
    const source = readFileSync(join(dir, file), 'utf8')
    for (const line of source.split(/\r?\n/)) {
      if (!/^\s*"``(?:GET|POST)/.test(line)) continue
      const match = line.trim().match(/^"``(GET|POST|GET,POST)``","(\w+)","(\w+)","(\w+)","([^"]*)"$/)
      assert.ok(match, file + ' ' + line)
      const [, method, module, controller, action, args] = match
      const path = [module, controller, action].join('/')
      assert.ok(!paths.has(path), path)
      paths.add(path)
      rows.push([section, method, path, args].join(' ').trim())
    }
  }
}
assert(paths.has('interfaces/assignment/add_item') && rows.length > 2000)
writeFileSync(
  new URL('../server/opnsense-routes.txt', import.meta.url),
  [
    '# https://github.com/opnsense/docs/tree/' + revision + '/source/development/api',
    ...rows.sort(),
    '',
  ].join('\n'),
)
console.log(paths.size + ' routes')
