import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import ssh2 from 'ssh2'
import { fixture } from './ssh-fixture.mjs'
import { fingerprint } from '../server/ssh-keys.mjs'

await mkdir('.reports', { recursive: true })
const f = await fixture()
const browser = await chromium.launch({
  channel: process.env.PVE_MANAGER_BROWSER || 'chrome',
  headless: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'fr-BE' })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  const snapshot = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: '.reports/' + name + '.png', fullPage: true })
  }
  const mobile = async () => {
    await page.setViewportSize({ width: 320, height: 780 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.setViewportSize({ width: 1440, height: 940 })
  }
  await page.goto(f.url)
  await page.locator('nav').getByRole('button', { name: 'Connexion SSH' }).click()
  await button('Lister les clés de l’agent').waitFor()
  assert.equal(f.events.listings, 0)
  assert.ok(!page.url().includes(f.headers['x-pivert-ssh']))
  await mobile()
  await snapshot('ssh-agent')
  await fill('Hôte Proxmox', f.target.host)
  await fill('Port SSH', String(f.target.port))
  await fill('Compte Linux', f.target.user)
  await fill('Empreinte Ed25519 du serveur', '256 ' + f.target.hostKey + ' local (ED25519)')
  await click('Lister les clés de l’agent')
  f.auth.users = [f.keys[1]]
  const id = fingerprint(f.keys[1].getPublicSSH())
  await page.getByLabel('Clé à utiliser').selectOption(id)
  await click('Connecter le nœud')
  await page.getByText('ct-local', { exact: true }).waitFor()
  await button('Gérer ct-local').waitFor()
  assert.deepEqual(f.events.signed, [id])
  await snapshot('ssh-agent-read')
  await page.locator('aside').getByRole('button', { name: 'Connexion SSH', exact: true }).click()
  await click('Coffre')
  const password = 'fictif-' + randomUUID()
  await fill('Phrase secrète du coffre', password)
  await fill('Confirmer la phrase', password)
  await click('Créer le coffre')
  await click('Générer une clé Ed25519')
  await fill('Nom de la clé', 'PiVErt LAN')
  await click('Générer la clé')
  const restricted = page.locator('.ssh-pin details > .ssh-copy code').first()
  const line = await restricted.innerText()
  assert.ok(
    line.startsWith(
      'restrict,command="/usr/bin/sudo -n /usr/bin/pvesh get /cluster/resources --output-format json" ',
    ),
  )
  const publicKey = line.split('" ')[1]
  assert.match(publicKey, /^ssh-ed25519 /)
  f.auth.users = [ssh2.utils.parseKey(publicKey)]
  await mobile()
  await snapshot('ssh-vault')
  await click('Verrouiller')
  await fill('Phrase secrète du coffre', password)
  await click('Déverrouiller')
  await click('Connecter le nœud')
  await page.getByText('ct-local', { exact: true }).waitFor()
  await click('Usage unique')
  const once = ssh2.utils.generateKeyPairSync('ed25519')
  f.auth.users = [ssh2.utils.parseKey(once.public)]
  await fill('Clé privée OpenSSH', once.private)
  await click('Lire l’inventaire')
  await page.getByText('ct-local', { exact: true }).waitFor()
  assert.equal(await page.locator('.ssh-access textarea').inputValue(), '')
  const state = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href, document.body.innerText]),
  )
  assert.ok(!state.includes(password) && !state.includes(once.private.split('\n')[2]))
  assert.ok(!state.includes(f.headers['x-pivert-ssh']))
  await click('Coffre')
  await click('Importer une clé')
  await fill('Nom de la clé', 'Éphémère')
  await fill('Clé privée OpenSSH', once.private)
  await click('Enregistrer la clé')
  await page.getByText('Clé publique seule', { exact: true }).click()
  await page.getByText(once.public.trim(), { exact: true }).waitFor()
  await click('Verrouiller')
  await button('Déverrouiller').waitFor()
  assert.equal(await page.locator('.ssh-access textarea').count(), 0)
  assert.equal(f.events.commands.length, 3)
  await click('English')
  await button('Unlock').waitFor()
  await mobile()
  assert.deepEqual(errors, [])
  console.log('SSH · agent de test, coffre, usage unique, profil, FR / EN et mobile validés.')
} finally {
  await browser.close()
  await f.close()
}
