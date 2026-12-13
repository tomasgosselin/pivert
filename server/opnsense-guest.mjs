import { setTimeout as wait } from 'node:timers/promises'
import { requireValue as check, SshError } from './ssh-keys.mjs'

// A saved API profile is independent of the selected Proxmox node. Bind it
// to a live NIC before touching the plugin or a local OPNsense account.
export async function verifyAppliance(call, cfg) {
  const macs = new Set()
  for (const [name, value] of Object.entries(cfg)) {
    if (!/^net\d+$/.test(name) || typeof value !== 'string') continue
    const mac = /(?:^|,)[a-z0-9_-]+=((?:[a-f0-9]{2}:){5}[a-f0-9]{2})(?:,|$)/i.exec(value)?.[1]
    if (mac && mac !== '00:00:00:00:00:00') macs.add(mac.toLowerCase())
  }
  check(macs.size, 'opnMismatch')
  const result = await call('interfaces/overview/interfaces_info?current=1&rowCount=-1')
  const rows = result?.rows ?? result
  check(
    Array.isArray(rows) &&
      rows.some((row) =>
        [row?.macaddr, row?.macaddr_hw].some(
          (mac) => typeof mac === 'string' && macs.has(mac.toLowerCase()),
        ),
      ),
    'opnMismatch',
  )
}

const plugin = 'os-qemu-guest-agent'
async function settings(call) {
  const reply = await call('qemuguestagent/settings/get')
  const active = String(reply?.qemuguestagent?.general?.Enabled)
  check(active === '1' || active === '0', 'opnPlugin')
  return active === '1'
}

async function ensureInstalled(call) {
  try {
    return await settings(call)
  } catch (e) {
    // An uninstalled plugin may produce 403, 404 or a non-JSON response.
    // Only the package inventory can confirm that installation is needed.
    if (!['denied', 'remote', 'opnPlugin'].includes(e.message)) throw e
    const list = (await call('core/firmware/info'))?.plugin
    const entry = Array.isArray(list) && list.find((p) => p?.name === plugin)
    if (String(entry?.installed) === '1') throw e
    check(
      String(entry?.installed) === '0' &&
        String(entry?.provided) === '1' &&
        entry.repository === 'OPNsense',
      'opnPlugin',
    )
  }
  check((await call('core/firmware/running'))?.status === 'ready', 'opnBusy')
  const reply = await call('core/firmware/install/' + plugin, {})
  check(reply?.status === 'ok', 'opnInstall')
  // Firmware installation is asynchronous. Never send a second install or
  // infer success from the job acknowledgement.
  const deadline = Date.now() + 45000
  do {
    await wait(1500)
    if ((await call('core/firmware/running'))?.status !== 'ready') continue
    try {
      return await settings(call)
    } catch (e) {
      if (!['remote', 'denied', 'opnPlugin'].includes(e.message)) throw e
      const list = (await call('core/firmware/info'))?.plugin
      if (Array.isArray(list) && list.some((p) => p?.name === plugin && String(p.installed) === '1'))
        throw e
    }
  } while (Date.now() < deadline)
  throw new SshError('opnInstall')
}

export async function configureAgent(call) {
  const active = await ensureInstalled(call)
  const running = async () => (await call('qemuguestagent/service/status'))?.status === 'running'
  if (active && (await running())) return 'running'
  if (!active) {
    // A partial update preserves DisabledRPCs and other local policy.
    const response = await call('qemuguestagent/settings/set', {
      qemuguestagent: { general: { Enabled: '1' } },
    })
    check(response?.result === 'saved' && (await settings(call)), 'opnEnable')
  }
  await call('qemuguestagent/service/reconfigure', {})
  return (await running()) ? 'running' : 'configured'
}

// OPNsense regenerates authorized_keys from its user database. Do not edit
// the FreeBSD file with a Linux shell script, or send back the whole user.
export async function authorizeKey(call, { account, publicKey, fingerprint }) {
  const search = await call(
    'auth/user/search?current=1&rowCount=-1&searchPhrase=' + encodeURIComponent(account),
  )
  const rows = Array.isArray(search?.rows) ? search.rows.filter((u) => u?.name === account) : []
  const uuid = rows[0]?.uuid
  check(
    rows.length === 1 &&
      typeof uuid === 'string' &&
      /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(uuid),
    'opnAccount',
  )
  const read = async () => {
    const { user } = await call('auth/user/get/' + uuid)
    check(user?.name === account && String(user.disabled) === '0', 'opnAccount')
    check(typeof user.authorizedkeys === 'string', 'opnKeys')
    return user.authorizedkeys.replace(/\r\n/g, '\n')
  }
  const keys = await read()
  const present = keys.split('\n').some((line) => {
    if (/^\s*#/.test(line)) return false
    const parts = line.trim().split(/\s+/)
    return parts.some((part, i) => part + ' ' + parts[i + 1] === publicKey)
  })
  if (present) return { outcome: 'already', account, fingerprint }
  const next = keys + (keys && !keys.endsWith('\n') ? '\n' : '') + publicKey
  check((await read()) === keys, 'opnKeys')
  const response = await call('auth/user/set/' + uuid, { user: { name: account, authorizedkeys: next } })
  check(response?.result === 'saved' && (await read()).trimEnd() === next, 'opnKeys')
  return { outcome: 'added', account, fingerprint }
}
