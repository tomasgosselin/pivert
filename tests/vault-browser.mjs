import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import ssh2 from 'ssh2'
import { piliFixture } from './pili-fixture.mjs'
import { shellFixture } from './ssh-steps-fixture.mjs'

// A disposable vault that really locks when idle, an emulated OS account, a
// loopback SSH server and a simulated model.
const keys = new Map()
const protector = {
  protect(key) {
    const handle = randomBytes(64)
    keys.set(handle.toString('hex'), Buffer.from(key))
    return handle
  },
  unprotect: (handle) => Buffer.from(keys.get(Buffer.from(handle).toString('hex'))),
}
const idleMs = 10000
const f = await piliFixture(undefined, { protector, idleMs })
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'fr-BE' })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const field = (name, root = page) => root.getByLabel(name, { exact: true })
  const launch = () => page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  const pin = '493827'
  const password = randomUUID()
  await page.context().route('https://**/*', (route) => {
    if (!route.request().url().startsWith('https://auth.openai.com/api/accounts/authorize?'))
      return route.abort()
    return route.fulfill({
      status: 302,
      headers: { location: f.mock.authorize(route.request().url()).href },
    })
  })
  await f.request('create', { password })
  const { added } = (await f.request('generate', { name: 'simulation' })).json
  f.auth.users = [ssh2.utils.parseKey(added.publicKey)]
  await f.request('inventory', { ...f.profile, method: 'vault', identity: added.fingerprint })
  await f.request('lock')

  // Set the PIN next to the lock button. It replaces the automatic reopening.
  await launch()
  const reopen = page.getByLabel(/Rouvrir le coffre SSH/)
  assert.ok(await reopen.isChecked())
  await field('Phrase du coffre').fill(password)
  await click('Connecter et gérer')
  await button('Gérer services-web').waitFor()
  await click('Connexion SSH', page.locator('aside'))
  await page.getByText('Reprise avec ton compte Windows').waitFor()
  await click('Définir un PIN')
  await page.screenshot({ path: '.reports/vault-pin-setup.png' })
  await field('Nouveau PIN').fill(pin)
  await field('Confirmer le PIN').fill('000000')
  await click('Enregistrer le PIN')
  await page.getByText('Les deux PIN ne correspondent pas.').waitFor()
  await field('Nouveau PIN').fill(pin)
  await field('Confirmer le PIN').fill(pin)
  await click('Enregistrer le PIN')
  await button('Modifier le PIN').waitFor()
  await page.getByText(/Verrouillage après 10 min/).waitFor()

  // A restart asks for the PIN. The passphrase stays one click away.
  await page.goto('about:blank')
  await f.restart()
  await launch()
  await field('Code PIN du coffre').waitFor()
  assert.equal(await reopen.isChecked(), false)
  await click('Utiliser la phrase')
  await field('Phrase du coffre').waitFor()
  await click('Utiliser le PIN')
  await page.screenshot({ path: '.reports/vault-pin-home.png' })
  await field('Code PIN du coffre').fill(pin)
  await click('Connecter et gérer')
  await button('Gérer services-web').waitFor()

  // The vault locks while a plan waits. The decision survives it.
  const shell = shellFixture()
  shell.configure(f)
  f.mock.config.respond = (body) => shell.respond(body)
  const operations = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/ssh/apply')) operations.push(request.postDataJSON())
  })
  await page.getByRole('button', { name: /Pili/ }).first().click()
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await field('Modèle ChatGPT').selectOption('test-model')
  await page.getByRole('button', { name: /Voir les données/ }).click()
  await page.getByLabel(/Autoriser Pili à lire/).check()
  await page.getByLabel(/Inclure les noms du nœud/).check()
  await page.getByLabel(/Partager les adresses IP/).check()
  const plans = page.getByLabel(/Préparer des plans/)
  if (!(await plans.isChecked())) await plans.check()
  await click('Terminé')
  const input = page.getByLabel('Question à Pili')
  const ask = async (question) => {
    await input.fill(question)
    await click('Envoyer à Pili')
    await plan.waitFor()
  }
  const plan = page.getByRole('region', { name: 'Plan SSH' })
  const idle = () => page.waitForTimeout(idleMs + 500)
  const notice = plan.getByText('Le coffre s’est verrouillé.', { exact: false })
  // Pili cannot read anything while the vault is closed. Open it from its panel.
  async function openFromPanel() {
    await idle()
    await page.getByRole('button', { name: /Voir les données/ }).click()
    const panel = page.getByRole('region', { name: 'Accès et analyse' })
    await click('Revérifier les accès', panel)
    await field('Code PIN du coffre', panel).fill(pin)
    await click('Déverrouiller', panel)
    await button('Modifier le PIN', panel).waitFor()
    await click('Terminé')
  }
  await openFromPanel()
  await ask('Recharge le service et active-le au démarrage.')
  await idle()
  assert.equal((await f.request('status')).json.expires, null)
  await click('Appliquer', plan)
  await notice.waitFor()
  assert.equal(shell.executed.length, 0)
  await page.screenshot({ path: '.reports/vault-pin-plan.png' })
  await field('Code PIN du coffre', plan).fill('111111')
  await click('Déverrouiller', plan)
  await plan.getByText(/PIN incorrect/).waitFor()
  assert.equal(shell.executed.length, 0)
  await field('Code PIN du coffre', plan).fill(pin)
  await click('Déverrouiller', plan)
  await page
    .locator('.ai-text')
    .last()
    .filter({ hasText: 'Les deux contrôles SSH ont réussi.' })
    .waitFor()
  assert.equal(shell.executed.length, 4)
  // Same plan, same approval: no second click on Apply.
  assert.equal(operations.length, 2)
  assert.deepEqual(operations[0], operations[1])
  await button('Envoyer à Pili').waitFor()

  // Taking back control while the vault is closed cancels the pending decision.
  await openFromPanel()
  await ask('Recommence ces contrôles.')
  await page.getByLabel('Approuver à ma place', { exact: true }).check()
  await idle()
  await click('Appliquer', plan)
  await notice.waitFor()
  // The automatic timer must not answer in place of the closed vault.
  await page.waitForTimeout(3500)
  assert.equal(operations.length, 3)
  await click('Reprendre la main')
  await field('Code PIN du coffre', plan).fill(pin)
  await click('Déverrouiller', plan)
  await button('Appliquer', plan).waitFor()
  assert.equal(operations.length, 3)
  assert.equal(shell.executed.length, 4)
  await idle()
  await click('Appliquer', plan)
  await notice.waitFor()
  await page.setViewportSize({ width: 360, height: 720 })
  await plan.getByText('Annuler ce plan').scrollIntoViewIfNeeded()
  await page.screenshot({ path: '.reports/vault-pin-mobile.png' })
  assert.ok(await page.locator('#assistant').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1440, height: 940 })
  await click('Annuler ce plan', plan)
  await button('Envoyer à Pili').waitFor()
  assert.equal(operations.length, 4)
  assert.equal(shell.executed.length, 4)

  // Five errors remove the PIN. The form switches to the passphrase by itself.
  await page.goto('about:blank')
  await f.restart()
  await launch()
  for (let i = 0; i < 5; i++) {
    await field('Code PIN du coffre').fill('111111')
    await click('Connecter et gérer')
    await page.getByText(i < 4 ? /PIN incorrect/ : /PIN désactivé/).waitFor()
    await button('Connecter et gérer').waitFor()
  }
  await field('Phrase du coffre').fill(password)
  assert.equal(await field('Code PIN du coffre').count(), 0)
  await click('Connecter et gérer')
  await button('Gérer services-web').waitFor()
  const storage = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, document.cookie]),
  )
  for (const secret of [pin, password]) assert.ok(!storage.includes(secret))
  assert.deepEqual(errors, [])
  console.log(
    'Coffre · PIN, verrouillage réel pendant un plan de Pili, reprise de la main, annulation et retour à la phrase vérifiés.',
  )
} finally {
  await browser.close()
  await f.close()
}
