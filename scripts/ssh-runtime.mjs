// Resolve each dependency from its parent so pnpm's private layout is never
// copied into a portable build. The optional native addons are not required.
import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const stage = resolve(process.argv[2])
function copy(parent, pkg, entry) {
  const manifest = createRequire(parent).resolve(pkg + '/package.json')
  const target = join(stage, 'node_modules', pkg)
  mkdirSync(target, { recursive: true })
  for (const file of ['package.json', 'LICENSE', entry]) {
    cpSync(join(dirname(manifest), file), join(target, file), {
      recursive: true,
      filter: (path) => !path.endsWith('.node') && !path.endsWith('.cc') && !path.endsWith('.gyp'),
    })
  }
  return manifest
}
const ssh = copy(import.meta.url, 'ssh2', 'lib')
const asn = copy(ssh, 'asn1', 'lib')
copy(asn, 'safer-buffer', 'safer.js')
const bcrypt = copy(ssh, 'bcrypt-pbkdf', 'index.js')
copy(bcrypt, 'tweetnacl', 'nacl-fast.js')
