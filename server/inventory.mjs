import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { inventoryCommand, resourceStores, isTemplate } from '../src/host.ts'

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
    return parseConfig(JSON.parse(await readFile(configURL, 'utf8')))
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
  if (!Array.isArray(data)) throw new Error('Format d’inventaire inconnu')
  const nodes = data.filter((r) => r.type === 'node')
  if (nodes.length !== 1 || !nodes[0].node) throw new Error('Un seul nœud est attendu')
  const node = nodes[0]
  const number = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
  const label = (v) => String(v ?? '').slice(0, 100)
  const guests = data
    .filter(
      (r) =>
        ['lxc', 'qemu'].includes(r.type) &&
        !isTemplate(r.template) &&
        r.node === node.node &&
        Number.isInteger(r.vmid),
    )
    .map((r) => ({
      name: label(r.name || r.id),
      id: r.vmid,
      kind: r.type === 'lxc' ? 'CT' : 'VM',
      firewall: r.type === 'qemu' && r.vmid === opnsenseVmid,
      active: r.status === 'running',
      status: label(r.status),
      cpu: number(r.cpu),
      mem: number(r.mem),
      maxmem: number(r.maxmem),
    }))
    .sort((a, b) => a.id - b.id)
  return {
    name: label(node.node),
    cpu: number(node.cpu),
    mem: number(node.mem),
    maxmem: number(node.maxmem),
    storage: resourceStores(data, node.node),
    guests,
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
