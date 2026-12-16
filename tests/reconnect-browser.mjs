import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import ssh2 from 'ssh2'
import { windowsVault } from '../server/windows-vault.mjs'
import { appliance, login } from './appliance-fixture.mjs'

// Use the actual Windows provider with a disposable vault, a loopback SSH
// server and a simulated appliance. No existing profile or browser data.
if (!windowsVault) {
  console.log('Reprise avec le compte Windows · Windows requis.')
  process.exit(0)
}
const f = await appliance({ protector: windowsVault })
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'fr-BE' })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const nav = (name) => click(name, page.locator('aside'))
  const fill = (name, text) => page.getByLabel(name, { exact: true }).fill(text)
  const launch = () => page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  const restart = async () => {
    await page.goto('about:blank')
    await f.restart()
    await launch()
  }
  const password = randomUUID()
  await launch()
  await nav('Règles OPNsense')
  assert.ok(await page.getByLabel(/Rouvrir le coffre SSH/).isChecked())
  await fill('Phrase du coffre', password)
  await fill('Confirmer la phrase', password)
  await fill('Adresse HTTPS d’OPNsense', login.origin)
  await click('Saisie manuelle')
  await fill('Clé API', login.key)
  await fill('Secret API', login.secret)
  const started = Promise.withResolvers()
  const gate = Promise.withResolvers()
  f.state.waitForInterfaces = () => {
    started.resolve()
    return gate.promise
  }
  await click('Tester et se connecter')
  await started.promise
  await nav('Connexion SSH')
  gate.resolve()
  await click('Coffre')
  await click('Générer une clé Ed25519')
  await fill('Nom de la clé', 'Test local')
  await fill('Hôte Proxmox', f.target.host)
  await fill('Port SSH', String(f.target.port))
  await fill('Compte Linux', f.target.user)
  await fill('Empreinte Ed25519 du serveur', f.target.hostKey)
  await click('Générer la clé')
  const publicKey = await page.locator('.ssh-pin details > .ssh-copy code').first().innerText()
  f.auth.users = [ssh2.utils.parseKey(publicKey.split('" ')[1])]
  await click('Connecter le nœud')
  await button('Gérer ct-local').waitFor()
  await nav('Règles OPNsense')
  await button('Déconnecter').waitFor()
  await page.getByText('Reconnexion automatique').waitFor()
  assert.equal(f.calls.length, 1)
  await nav('Vue d’ensemble')
  await click('Enregistrer', page.locator('main'))
  await fill('Nom du projet', 'Carte de test')
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/ssh/activate') && !!response.request().postDataJSON().project,
  )
  await click('Enregistrer', page.getByRole('dialog'))
  assert.ok((await saved).ok())
  f.auth.output = f.auth.output.replace('ct-local', 'ct-relu')
  await restart()
  await button('Gérer ct-relu').waitFor()
  assert.equal(f.events.commands.length, 2)
  await nav('Règles OPNsense')
  await button('Déconnecter').waitFor()
  assert.equal(f.calls.length, 2)
  await click('Règles PiVErt')
  await page.getByRole('heading', { name: 'Règles PiVErt' }).waitFor()
  assert.equal(f.state.writes.length, 0)
  await page.screenshot({ path: '.reports/reconnect-opnsense.png' })
  const storage = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, document.cookie]),
  )
  for (const secret of [login.key, login.secret, password]) assert.ok(!storage.includes(secret))
  await click('Déconnecter')
  await button(login.origin).waitFor()
  await nav('Connexion SSH')
  await button('Déconnecter SSH').waitFor()
  await page.screenshot({ path: '.reports/reconnect-ssh.png' })
  await click('Déconnecter SSH')
  await button('Déconnecter SSH').waitFor({ state: 'hidden' })
  await click('Verrouiller')
  await button('Déverrouiller').waitFor()
  await restart()
  await page.getByLabel('Phrase du coffre', { exact: true }).waitFor()
  await nav('Règles OPNsense')
  await button('Déverrouiller').waitFor()
  assert.equal(f.events.commands.length, 2)
  assert.equal(f.calls.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'Reprise Windows · navigation pendant la connexion, coffre partagé, projet, redémarrage, déconnexions et verrouillage vérifiés.',
  )
} finally {
  await browser.close()
  await f.close()
}
