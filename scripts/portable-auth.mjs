// Copy only runtime code and license files. Resolve nested paths with Node for pnpm layouts.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
const root = process.argv[2]
const req = createRequire(import.meta.url)
for (const name of ['openid-client', 'oauth4webapi', 'ldapts']) {
  const resolve = name === 'oauth4webapi' ? createRequire(req.resolve('openid-client')) : req
  const src = dirname(dirname(resolve.resolve(name)))
  const dest = join(root, 'node_modules', name)
  mkdirSync(dest, { recursive: true })
  for (const part of ['package.json', 'LICENSE', 'LICENSE.md', 'dist', 'build']) {
    const from = join(src, part)
    if (existsSync(from)) cpSync(from, join(dest, part), { recursive: true, dereference: true })
  }
}
