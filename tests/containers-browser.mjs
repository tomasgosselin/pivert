import { chromium } from 'playwright'
import ssh2 from 'ssh2'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { ctFixture } from './ct-fixture.mjs'

const f = await ctFixture()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1370, height: 940 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const nav = (name) => click(name, page.locator('aside'))
  const modal = page.getByRole('dialog')
  const main = page.locator('main')
  const shot = async (name, mobile = false) => {
    if (mobile) await page.setViewportSize({ width: 320, height: 780 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    await page.screenshot({
      path: '.reports/ct-' + name + '.png',
      animations: 'disabled',
      fullPage: true,
    })
    if (mobile) await page.setViewportSize({ width: 1370, height: 940 })
  }
  const password = 'PiVErt test vault only'
  await f.request('create', { password })
  const { added } = (await f.request('generate', { name: 'test key' })).json
  f.auth.users = [ssh2.utils.parseKey(added.publicKey)]
  await f.request('inventory', { ...f.profile, method: 'vault', identity: added.fingerprint })
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await nav('CT et Docker')
  await main.getByText('Ouvre un inventaire SSH').waitFor()
  await click('Connexion SSH', main)
  await page.getByLabel('Phrase secrète du coffre', { exact: true }).fill(password)
  await click('Déverrouiller')
  await click('Connecter le nœud')
  await button('Gérer services-web').waitFor()
  await nav('Instances')
  await click('services-web')
  await click('Gérer le CT et Docker', modal)
  await click('Détecter Docker')
  await button('Compose 1').waitFor()
  assert.equal(await main.locator('article').count(), 3)
  await shot('docker')
  await shot('mobile', true)
  await page.getByLabel('Filtrer Docker').fill('nginx')
  await click('Logs')
  await modal.getByText(f.state.logs).waitFor()
  await click('Fermer', modal)
  await click('Redémarrer')
  await click('Annuler', modal)
  assert.ok(!f.events.commands.some((cmd) => cmd.includes("'restart'")))
  await click('Redémarrer')
  await click('Appliquer', modal)
  await button('Images 4').click()
  await shot('images')
  await page.getByLabel('Image à télécharger').fill('nginx:stable')
  await click('Pull par nom')
  await click('Appliquer', modal)
  await click('Compose 1')
  await click('Modifier · /opt/web/compose.yaml')
  const editor = modal.getByLabel('Fichier Compose')
  const draft = f.state.file.replace('alpine', 'stable')
  f.state.invalid = true
  await editor.fill('services: [')
  await click('Vérifier', modal)
  await modal.getByText(/Erreur YAML à la ligne/).waitFor()
  f.state.invalid = false
  await editor.fill(draft)
  await f.request('lock')
  await click('Vérifier', modal)
  await modal.getByLabel('Phrase du coffre').fill(password)
  await click('Déverrouiller', modal)
  assert.equal(await editor.inputValue(), draft)
  await click('Vérifier', modal)
  await modal.getByText('Configuration validée par Docker Compose.').waitFor()
  await shot('editor')
  await shot('editor-mobile', true)
  const original = f.state.file
  f.state.file += '# changed elsewhere'
  await click('Enregistrer', modal)
  await click('Appliquer')
  await modal.getByText(/Le fichier distant a changé/).waitFor()
  assert.equal(await editor.inputValue(), draft)
  f.state.file = original
  await click('Enregistrer', modal)
  await click('Appliquer')
  await modal.getByText(/Sauvegarde ·/).waitFor()
  assert.ok(f.state.file.includes('stable'))
  assert.ok(!f.events.commands.some((cmd) => cmd.includes("'up'")))
  await modal.getByText('Fermer', { exact: true }).click()
  await click('Up')
  await click('Appliquer', modal)
  await click('Console intégrée')
  await modal.getByText('Connecté', { exact: true }).waitFor()
  await page.keyboard.type('echo hello')
  await page.keyboard.press('Enter')
  await modal
    .locator('.xterm-rows')
    .getByText(/echo hello/)
    .waitFor()
  assert.ok(f.state.input.includes('echo hello'))
  await shot('console')
  await click('Agrandir', modal)
  await shot('console-mobile', true)
  await click('Déconnecter', modal)
  const finish = Promise.withResolvers()
  f.state.beforeCommand = (cmd) => (cmd.includes('pct shutdown 121') ? finish.promise : undefined)
  await click('Éteindre le CT')
  await click('Appliquer', modal)
  try {
    await main.getByText('Arrêt en arrière-plan…').waitFor()
    assert.ok(await button('Redémarrer le CT').isDisabled())
    await page.getByLabel('Conteneur LXC').selectOption('122')
    await click('Actualiser l’état')
    await main.getByText(/Vérifié par SSH/).waitFor()
    await nav('Instances')
  } finally {
    finish.resolve()
  }
  await page.locator('.power-toast').getByText('CT arrêté').waitFor()
  await click('Activité')
  await modal
    .getByText(/CT 121 · services-web/)
    .first()
    .waitFor()
  await shot('activity')
  await click('Fermer', modal)
  await nav('CT et Docker')
  await button('Démarrer le CT').waitFor()
  assert.ok(await button('Détecter Docker').isDisabled())
  f.state.custom = (cmd) => (cmd.includes('pct start 121') ? ['', 1] : undefined)
  await click('Démarrer le CT')
  await click('Appliquer', modal)
  await page.locator('.power-toast').getByText('Démarrage en échec').waitFor()
  await shot('power-failed', true)
  f.state.custom = undefined
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers()
  f.state.beforeCommand = (cmd) => {
    if (cmd.includes('pct start 121')) {
      started.resolve()
      return resume.promise
    }
  }
  await click('Démarrer le CT')
  await click('Appliquer', modal)
  try {
    await started.promise
    await page.reload()
    await button('Démarrer le CT').waitFor()
    await click('Activité')
    await modal
      .locator('.op-entry.op-running')
      .getByText(/CT 121 · services-web/)
      .waitFor()
    await shot('running')
  } finally {
    resume.resolve()
  }
  await modal.locator('.op-entry.op-done').getByText('Démarrer', { exact: true }).waitFor()
  await click('Fermer', modal)
  await button('Éteindre le CT').waitFor()
  assert.equal(f.events.commands.filter((c) => c.includes('pct start 121')).length, 2)
  await click('Détecter Docker')
  await click('Compose 1')
  await click('Activer le thème clair')
  await click('English')
  await shot('compose-en')
  await shot('compose-en-mobile', true)
  await page.getByLabel('LXC container').selectOption('122')
  assert.equal(await main.locator('article').count(), 0)
  await nav('Shell and consoles')
  await click('Open built-in console')
  await modal.getByText('Connected', { exact: true }).waitFor()
  await f.request('lock')
  await modal.getByText('Disconnected', { exact: true }).waitFor()
  await click('Close console', modal)
  await page.evaluate(() => {
    window.chrome.webview = { postMessage: () => {} }
  })
  await page.getByLabel('Console to open').selectOption('150')
  assert.equal(await button('Open built-in console').count(), 0)
  assert.equal(
    await main.getByRole('link', { name: 'Open in PiVErt' }).getAttribute('href'),
    'https://127.0.0.1:8006/?console=kvm&novnc=1&node=pve-lab&vmid=150#pivert-console',
  )
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    /private-setting|sha256|Listening on port/i,
  )
  assert.deepEqual(errors, [])
  console.log(
    'CT et Docker · gestion, images, édition, console SSH, mobile et langues validés sur un nœud fictif.',
  )
} finally {
  await browser.close()
  await f.close()
}
