import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { appliance, login } from './appliance-fixture.mjs'

const f = await appliance()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1370, height: 940 } })
  page.setDefaultTimeout(5600)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const nav = (name) => button(name, page.locator('aside')).click()
  const click = (name) => button(name).click()
  const fill = (name, v) => page.getByLabel(name, { exact: true }).fill(v)
  const main = page.locator('main')
  const shot = async (name, mobile = false) => {
    if (mobile) await page.setViewportSize({ width: 320, height: 780 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    await page.screenshot({
      path: '.reports/desktop-' + name + '.png',
      animations: 'disabled',
      fullPage: true,
    })
    if (mobile) await page.setViewportSize({ width: 1370, height: 940 })
  }
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await nav('Règles OPNsense')
  await button('Créer le coffre').waitFor()
  await shot('opnsense')
  await shot('opnsense-mobile', true)
  await fill('Phrase du coffre', 'temporary demo phrase')
  await fill('Confirmer la phrase', 'temporary demo phrase')
  await click('Créer le coffre')
  await button('Verrouiller').waitFor()
  await fill('Adresse HTTPS d’OPNsense', login.origin)
  await page.locator('input[name=api]').setInputFiles({
    name: 'apikey.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('key=' + login.key + '\r\nsecret=' + login.secret + '\r\n'),
  })
  await page.getByLabel('Enregistrer cet accès').check()
  await click('Tester et se connecter')
  await button('Déconnecter').waitFor()
  const reads = f.calls.length
  await nav('Instances')
  await nav('Règles OPNsense')
  await button('Déconnecter').waitFor()
  await page.reload()
  await button('Déconnecter').waitFor()
  assert.equal(f.calls.length, reads, 'navigation must retain the active connection')
  await fill('Nom de la règle', 'Portail')
  await page.locator('select[name=iface]').selectOption('lan')
  await page.locator('select[name=action]').selectOption('pass')
  await fill('Source · IPv4 / CIDR', '10.0.1.0/24')
  await fill('Destination · IPv4 / CIDR', '10.0.2.20')
  await fill('Port de destination', '443')
  await click('Vérifier la règle')
  await button('Appliquer').waitFor()
  assert.equal(f.state.writes.length, 0)
  await shot('preview')
  await shot('preview-mobile', true)
  await click('Modifier')
  await fill('Port de destination', '8443')
  await click('Vérifier la règle')
  await click('Appliquer')
  await page.getByText(f.uuid).waitFor()
  assert.equal(f.state.writes.length, 1)
  assert.equal(f.state.writes[0].destination_port, '8443')
  assert.equal(f.state.writes[0].enabled, '0')
  await click('Déconnecter')
  await nav('Instances')
  await nav('Règles OPNsense')
  await click(login.origin)
  await button('Déconnecter').waitFor()
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(login.secret))
  await nav('Shell et consoles')
  await fill('Adresse HTTPS de Proxmox', 'https://pve.example.net:8006')
  await fill('Nom du nœud', 'pve-node')
  const link = main.getByRole('link', { name: 'Ouvrir le shell' })
  assert.equal(
    await link.getAttribute('href'),
    'https://pve.example.net:8006/?console=shell&xtermjs=1&node=pve-node',
  )
  await shot('terminal')
  await shot('terminal-mobile', true)
  await fill('Adresse HTTPS de Proxmox', 'https://user@other.invalid')
  assert.equal(await link.count(), 0)
  await nav('Mises à jour')
  await click('Vérifier les mises à jour')
  await main.getByText(/Nouvelle version disponible/).waitFor()
  assert.equal(
    await page.getByRole('link', { name: 'Télécharger le MSI Windows x64' }).getAttribute('href'),
    'https://github.com/tomasgosselin/pivert/releases/download/v3.1.0/PiVErt-Windows-x64.msi',
  )
  await shot('updates-mobile', true)
  await click('Activer le thème clair')
  await click('English')
  await nav('OPNsense rules')
  await button('Disconnect').waitFor()
  await button('Lock').waitFor()
  await click('Lock')
  await button('Unlock').waitFor()
  await shot('opnsense-en')
  await nav('Open simulation')
  assert.equal(await button('OPNsense rules').count(), 0)
  assert.equal(await button('Shell and consoles').count(), 0)
  // A Desktop launch should reveal the release without a manual check and
  // reuse that response on the update page without starting the installer.
  await page.goto('about:blank')
  await page.addInitScript(() => {
    window.chrome.webview = Object.assign(new EventTarget(), {
      postMessage(value) {
        if (value.startsWith('update:')) throw Error('Unexpected install')
      },
    })
  })
  let checks = 0
  page.on('request', (req) => {
    if (req.url() === f.base + '/api/updates') checks++
  })
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  const badge = page.locator('aside .update-version')
  await badge.waitFor()
  assert.equal(await badge.textContent(), 'v3.1.0')
  await nav('Updates')
  await main.getByText(/New release available/).waitFor()
  assert.equal(checks, 1)
  await page.route('**/api/updates', (route) =>
    route.fulfill({ json: { latest: null, available: false } }),
  )
  await click('Check for updates')
  await badge.waitFor({ state: 'detached' })
  assert.equal(checks, 2)
  assert.deepEqual(errors, [])
  console.log(
    'Desktop · création OPNsense simulée, profils, consoles et versions validés en français et anglais.',
  )
} finally {
  await browser.close()
  await f.close()
}
