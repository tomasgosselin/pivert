import { checkUpdates, release, stageInstaller } from './updates.mjs'
import { createInterface } from 'node:readline'
import { unlink } from 'node:fs/promises'
import { readExtensions } from './integrations.mjs'
import { readModels } from './advice.mjs'
import { serverConfig } from './access.mjs'
import { readNotifications } from './monitor.mjs'
import { readProfiles } from './pve.mjs'
import { frame, makeServer } from './app.mjs'
import { dataDir } from './projects.mjs'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const verify = process.argv.includes('--check')
const launch = process.argv.includes('--open')
const desktop = process.argv.includes('--desktop')
const staging = desktop && process.platform === 'win32' && process.env.PIVERT_DESKTOP_UPDATE_DIR
const port = verify ? 0 : Number(process.env.PVE_MANAGER_PORT || 4310)
function fail(text) {
  console.error('PiVErt · ' + text)
  process.exit(1)
}
// A mistake in a settings file is the likeliest startup failure. Name the file
// and the rule that refused it, never its content: a JSON syntax error quotes
// the surrounding text, which may be a password hash or a TOTP secret.
function load(source, read) {
  try {
    return read()
  } catch (error) {
    const where = source + ' · ' + dataDir() + ' · '
    if (error.code === 'ENOENT')
      fail(
        where +
          'fichier absent · missing file' +
          (error.path?.endsWith('users.json') ? ' · node scripts/account.mjs NAME admin --otp' : ''),
      )
    const detail =
      error instanceof SyntaxError
        ? 'JSON illisible · invalid JSON' +
          (/ at position \d+(?: \(line \d+ column \d+\))?/.exec(error.message)?.[0] ?? '')
        : /^(?:Projet invalide|Invalid or incompatible)/.test(error.message)
          ? 'valeur refusée · rejected value'
          : error.message
    fail(where + detail + ' · ' + frame(error))
  }
}
const access = verify ? {} : load('PIVERT_ORIGIN, users.json, LDAP, OIDC', serverConfig)
if (desktop && (access.users || access.publicOrigin)) fail('PiVErt Desktop · mode personnel uniquement')
const localAI = !verify && process.env.PIVERT_LOCAL_AI === 'yes'
// A loopback listener may be reachable by other OS accounts. Give the
// launching user the SSH capability in a URL fragment, never a query parameter.
const sshToken = !verify && !access.users ? randomBytes(32).toString('base64url') : undefined
const settings = verify
  ? { models: [], integrations: [], profiles: [] }
  : {
      models: load('models.json', () => readModels(localAI)),
      integrations: load('integrations.json', readExtensions),
      profiles: load('connections.json', readProfiles),
      alerts: load('notifications.json', readNotifications),
    }
const server = load('PIVERT_*', () =>
  makeServer({
    sshToken,
    updateCheck: staging ? async () => ({ ...(await release()), installed: true }) : release,
    localAI,
    ...settings,
    ...access,
    apiToken: process.env.PIVERT_API_TOKEN,
    apiProjects: (process.env.PIVERT_API_PROJECTS ?? '').split(',').map((s) => s.trim()),
    writes: process.env.PIVERT_ENABLE_WRITES === 'yes',
    metricsToken: process.env.PIVERT_METRICS_TOKEN,
  }),
)
const host = access.publicOrigin && process.env.PIVERT_LISTEN === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1'
server.once('error', (error) => {
  if ((launch || desktop) && error.code === 'EADDRINUSE') return server.listen(0, host)
  if (error.code !== 'EADDRINUSE') throw error
  fail('port ' + port + ' occupé · already in use · PVE_MANAGER_PORT')
})
server.once('listening', async () => {
  const base = 'http://' + host + ':' + server.address().port
  const url = (access.publicOrigin ?? base) + '/#home' + (sshToken ? '?ssh=' + sshToken : '')
  if (desktop) {
    // Private pipe owned by the native window. EOF also stops an orphaned child.
    process.stdout.write(url + '\n')
    return
  }
  if (sshToken) console.log('Lien privé de lancement · Keep this local link private')
  console.log('PiVErt · ' + url)
  if (verify) {
    try {
      const page = await (await fetch(base)).text()
      if (!page.includes('PiVErt')) throw new Error('Missing production build')
      const assets = [...page.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])
      if (!assets.some((a) => a.endsWith('.js'))) throw new Error('No bundled application')
      for (const path of [...assets, '/api/status', '/api/assistant/session']) {
        const res = await fetch(base + path, { headers: { 'X-PVE-Request': 'local' } })
        if (!res.ok) throw new Error('Unavailable: ' + path)
        await res.arrayBuffer()
      }
      console.log('OK · local server, assets and API')
    } finally {
      server.close()
    }
    return
  }
  if (launch && process.platform === 'win32') {
    console.log(
      'Garde cette fenêtre ouverte. Ctrl+C pour arrêter.\nKeep this window open. Press Ctrl+C to stop.',
    )
    spawn(
      join(process.env.SystemRoot, 'System32', 'rundll32.exe'),
      ['url.dll,FileProtocolHandler', url],
      {
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      },
    )
      .on('error', () => console.log('Open the link above in your browser.'))
      .unref()
  }
})
if (!verify && process.env.PIVERT_CHECK_UPDATES === 'yes') {
  const check = () => checkUpdates().catch(() => console.warn('PiVErt · GitHub unavailable'))
  void check()
  setInterval(check, 86400000).unref()
}
// Node running as PID 1 in a container ignores SIGTERM unless it is handled,
// so a stop would wait for the kill. Close the listener instead: the database
// is released and the vault key is erased before the process ends.
function stop() {
  server.close()
  server.closeAllConnections()
  setTimeout(() => process.exit(0), 3000).unref()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
if (desktop) {
  process.stdin.once('end', stop)
  if (staging) {
    // Only the installed Windows launcher has this pipe. No HTTP install route.
    const commands = createInterface({ input: process.stdin, crlfDelay: Infinity })
    const report = (message) => process.stdout.write('update:' + message + '\n')
    let active = false
    commands.on('line', async (line) => {
      const request = /^install (v?\d+\.\d+\.\d+) ([a-f0-9]{64}) ([a-f0-9]{32})$/.exec(line.trim())
      if (!request || active) return
      if (!server.canRestart()) return report('busy')
      active = true
      const file = join(staging, request[3] + '.msi')
      try {
        const digest = await stageInstaller(request[1], request[2], file, (n) => report(String(n)))
        if (!server.canRestart()) {
          await unlink(file)
          return report('busy')
        }
        report('ready:' + digest)
      } catch (error) {
        report(['changed', 'integrity'].includes(error.message) ? error.message : 'failed')
      } finally {
        active = false
      }
    })
  }
  process.stdin.resume()
}
server.listen(port, host)
