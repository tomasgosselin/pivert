import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { accounts, hash, otpSecret } from '../server/access.mjs'
import { dataDir } from '../server/projects.mjs'

const [name, role, ...flags] = process.argv.slice(2)
if (!name || !['admin', 'editor', 'reader'].includes(role))
  throw new Error(
    'node scripts/account.mjs NAME admin|editor|reader [--otp] [--client=NAME] [--project=UUID]',
  )
const path = join(dataDir(), 'users.json')
mkdirSync(dataDir(), { recursive: true, mode: 0o700 })
let data = { groups: {}, users: [] }
try {
  data = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
} catch (e) {
  if (e.code !== 'ENOENT') throw e
}
const password = randomBytes(24).toString('base64url')
const otp = flags.includes('--otp') ? otpSecret() : undefined
const values = (prefix) => flags.filter((s) => s.startsWith(prefix)).map((s) => s.slice(prefix.length))
data.users.push({
  name,
  role,
  clients: values('--client='),
  projects: values('--project='),
  hash: await hash(password),
  otp,
})
accounts(data)
const tmp = path + '.' + randomBytes(8).toString('hex') + '.tmp'
writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
renameSync(tmp, path)
console.log('PiVErt · ' + name + ' · ' + role + '\nPassword · ' + password)
if (otp) console.log('TOTP · SHA1 · 6 digits · 30 s · ' + otp)
