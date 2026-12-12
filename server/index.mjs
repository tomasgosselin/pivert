import { checkUpdates } from './updates.mjs'
import { readExtensions } from './integrations.mjs'
import { readModels } from './advice.mjs'
import { serverConfig } from './access.mjs'
import { readNotifications } from './monitor.mjs'
import { readProfiles } from './pve.mjs'
import { makeServer } from './app.mjs'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const verify = process.argv.includes('--check')
const launch = process.argv.includes('--open')
const port = verify ? 0 : Number(process.env.PVE_MANAGER_PORT || 4310)
const access = verify ? {} : serverConfig()
const localAI = !verify && process.env.PIVERT_LOCAL_AI === 'yes'
// A loopback listener may be reachable by other OS accounts. Give the
// launching user the SSH capability in a URL fragment, never a query parameter.
const sshToken = !verify && !access.users ? randomBytes(32).toString('base64url') : undefined
const server = makeServer({
  sshToken,
  localAI,
  models: verify ? [] : readModels(localAI),
  ...access,
  apiToken: process.env.PIVERT_API_TOKEN,
  apiProjects: (process.env.PIVERT_API_PROJECTS ?? '').split(',').map((s) => s.trim()),
  integrations: verify ? [] : readExtensions(),
  writes: process.env.PIVERT_ENABLE_WRITES === 'yes',
  profiles: verify ? [] : readProfiles(),
  alerts: verify ? undefined : readNotifications(),
  metricsToken: process.env.PIVERT_METRICS_TOKEN,
})
const host = access.publicOrigin && process.env.PIVERT_LISTEN === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1'
server.once('error', (error) => {
  if (launch && error.code === 'EADDRINUSE') return server.listen(0, host)
  throw error
})
server.once('listening', async () => {
  const base = 'http://' + host + ':' + server.address().port
  const url = (access.publicOrigin ?? base) + '/#explore' + (sshToken ? '?ssh=' + sshToken : '')
  if (sshToken) console.log('Lien privé de lancement · Keep this local link private')
  console.log('Pivert · ' + url)
  if (verify) {
    try {
      const page = await (await fetch(base)).text()
      if (!page.includes('Pivert')) throw new Error('Missing production build')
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
  const check = () => checkUpdates().catch(() => console.warn('Pivert · GitHub unavailable'))
  void check()
  setInterval(check, 86400000).unref()
}
server.listen(port, host)
