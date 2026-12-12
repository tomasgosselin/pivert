// Commande locale lancée par l’administrateur. Aucun appel depuis le serveur web.
import { readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { parseReport } from '../src/exploration.ts'

let target = process.argv[2]
if (target === undefined && process.stdin.isTTY) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log('Relevé en lecture seule sur un seul hôte. Utilise un accès SSH par clé déjà vérifié.')
    console.log('Read-only inventory of one host. Use an existing, verified SSH key connection.')
    target = (await prompt.question('Alias SSH / user@host > ')).trim()
  } finally {
    prompt.close()
  }
}
if (
  !target ||
  process.argv.length > 3 ||
  !/^(?:[a-z_][a-z0-9_-]*@)?[a-z0-9][a-z0-9._-]*$/i.test(target) ||
  target.length > 255
) {
  console.error('Utilisation : node scripts/releve.mjs utilisateur@hote ou alias-ssh')
  process.exit(1)
}
const script = await readFile(new URL('releve.py', import.meta.url))
const file = 'inventory-pve-' + Date.now() + '.json'
const child = spawn(
  process.platform === 'win32' ? 'ssh.exe' : 'ssh',
  [
    '-T',
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'UpdateHostKeys=no',
    '-o',
    'PreferredAuthentications=publickey',
    '-o',
    'ForwardAgent=no',
    '-o',
    'ForwardX11=no',
    '-o',
    'ClearAllForwardings=yes',
    '-o',
    'PermitLocalCommand=no',
    target,
    '/usr/bin/python3 -I -B - --progress',
  ],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], timeout: 180000 },
)
let size = 0
const buffers = []
child.stdout.on('data', (chunk) => {
  size += chunk.length
  if (size <= 2097152) buffers.push(chunk)
  else child.kill()
})
child.stdin.on('error', () => {})
child.stdin.end(script)
child.on('error', () => {
  console.error('Client OpenSSH indisponible.')
  process.exitCode = 1
})
child.on('close', async (code) => {
  try {
    if (code !== 0 || size > 2097152) throw new Error('Échec SSH ou relevé supérieur à 2 Mio.')
    const report = parseReport(Buffer.concat(buffers).toString('utf8'))
    await writeFile(file, JSON.stringify({ format: 'pve-manager-inventory-v1', ...report }, null, 2), {
      flag: 'wx',
      mode: 0o600,
    })
    console.log(
      'Relevé prêt · ' +
        file +
        ' · ' +
        report.guests.length +
        ' instance(s). Glisse ce fichier dans Exploration.\nDrag this JSON file into Discovery > Import report.',
    )
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
})
