import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { inventoryCommand } from '../src/host.ts'
import { parseReport } from '../src/exploration.ts'
import { dataDir } from './projects.mjs'

const run = promisify(execFile)
const configURL = new URL('../host.local.json', import.meta.url)
export const command = inventoryCommand

export function parseEndpoint(c) {
  if (
    !c ||
    typeof c.host !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(c.host) ||
    typeof c.user !== 'string' ||
    !/^[a-z_][a-z0-9_-]{0,31}$/.test(c.user) ||
    !Number.isInteger(c.port) ||
    c.port < 1 ||
    c.port > 65535 ||
    (c.opnsenseVmid !== null &&
      (!Number.isInteger(c.opnsenseVmid) || c.opnsenseVmid < 100 || c.opnsenseVmid > 999999999))
  )
    throw new Error('Configuration SSH invalide')
  const { host, user, port, opnsenseVmid } = c
  return { host, user, port, opnsenseVmid }
}
export function parseConfig(c) {
  function safeFile(s) {
    return typeof s === 'string' && isAbsolute(s) && !/[\x00-\x1f"%$`]/.test(s) && !/^[\\/]{2}/.test(s)
  }
  const endpoint = parseEndpoint(c)
  const { identityFile, knownHostsFile } = c
  if (!safeFile(identityFile) || !safeFile(knownHostsFile) || endpoint.opnsenseVmid === null)
    throw new Error('Configuration SSH invalide')
  return { ...endpoint, identityFile, knownHostsFile }
}
export async function localConfig() {
  try {
    return parseConfig(
      JSON.parse(
        await readFile(
          process.argv.includes('--desktop') ? join(dataDir(), 'host.local.json') : configURL,
          'utf8',
        ),
      ),
    )
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}

// The legacy file connector accepts configuration only from host.local.json.
export function sshArgs(config) {
  const c = parseConfig(config)
  const known = c.knownHostsFile.replaceAll('\\', '/')
  return [
    '-F',
    'none',
    '-T',
    '-n',
    '-o',
    'BatchMode=yes',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    'PreferredAuthentications=publickey',
    '-o',
    'PasswordAuthentication=no',
    '-o',
    'KbdInteractiveAuthentication=no',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'UpdateHostKeys=no',
    '-o',
    'GlobalKnownHostsFile=none',
    '-o',
    'UserKnownHostsFile="' + known + '"',
    '-o',
    'ConnectTimeout=6',
    '-o',
    'ClearAllForwardings=yes',
    '-o',
    'ForwardAgent=no',
    '-o',
    'ForwardX11=no',
    '-i',
    c.identityFile,
    '-p',
    String(c.port),
    c.user + '@' + c.host,
    command,
  ]
}
export function normalize(data, opnsenseVmid) {
  // A forced command may return either the resource list or a filtered PiVErt report.
  // Keep the original API fields for clients using host.local.json.
  const report = parseReport(JSON.stringify(data))
  const usage = (m) => ({ cpu: m?.cpu ?? null, mem: m?.mem ?? null, maxmem: m?.maxmem ?? null })
  return {
    ...report,
    collectedAt: report.collectedAt ?? Date.now(),
    ...usage(report.metrics),
    guests: report.guests
      .sort((a, b) => a.id - b.id)
      .map((g) => ({
        ...g,
        ...usage(g.metrics),
        firewall: g.kind === 'VM' && g.id === opnsenseVmid,
        active: g.metrics?.status === 'running',
        status: g.metrics?.status ?? '',
      })),
  }
}
export async function readInventory(config, exec = run) {
  const { stdout } = await exec(process.platform === 'win32' ? 'ssh.exe' : 'ssh', sshArgs(config), {
    timeout: 15000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    shell: false,
    encoding: 'utf8',
  })
  return normalize(JSON.parse(stdout), config.opnsenseVmid)
}
