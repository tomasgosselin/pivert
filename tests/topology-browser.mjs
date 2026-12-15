import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { topologyFixture, migration } from './topology-fixture.mjs'

const lab = topologyFixture()
const f = await astraFixture(lab.send)
lab.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(7500)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const input = page.getByLabel('Question à l’assistant')
const checklist = page.locator('.astra-checklist')
const password = randomUUID()
try {
  await mkdir('.reports', { recursive: true })
  await page.context().route('https://**/*', (route) => {
    if (!route.request().url().startsWith('https://auth.openai.com/api/accounts/authorize?'))
      return route.abort()
    return route.fulfill({
      status: 302,
      headers: { location: f.mock.authorize(route.request().url()).href },
    })
  })
  assert.equal((await f.request('create', { password })).status, 200)
  const saved = await fetch(f.base + '/api/opnsense/save', {
    method: 'POST',
    headers: f.headers,
    body: JSON.stringify(login),
  })
  assert.equal(saved.status, 200)
  assert.equal((await f.request('lock')).status, 200)
  await f.request('inventory', f.profile)
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await click('Assistant')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  const prompt = 'Prépare le WAN .251 sur vmbr0, le LAN sur vmbr1 avec les CT 121 et 122.'
  await input.fill(prompt)
  await click('Connecter et gérer')
  await page.getByRole('button', { name: 'Gérer services-web' }).waitFor()
  await page.getByRole('button', { name: /Reprendre ma demande avant connexion/ }).click()
  assert.equal(await input.inputValue(), prompt)
  // Start without any grant and only unlock after a follow-up. The final
  // short reply must include both decisions and the end of the long answer.
  f.mock.config.chat = () => finalText('Quelle passerelle ?')
  await click('Envoyer à l’assistant')
  await click('Envoyer sans lecture')
  await page.getByText('Quelle passerelle ?', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Arrêter la réponse' }).waitFor({ state: 'hidden' })
  f.mock.config.chat = () =>
    finalText('Analyse des contraintes. '.repeat(80) + 'Conserver la gestion sur .250, WAN .251.')
  await input.fill('La box en .1, garde SSH et le port 8006 sur .250.')
  await click('Envoyer à l’assistant')
  await page
    .locator('.ai-text')
    .filter({ hasText: /Conserver la gestion/ })
    .first()
    .waitFor()
  await page.getByRole('button', { name: 'Arrêter la réponse' }).waitFor({ state: 'hidden' })
  assert.equal(f.mock.requests.length, 2)
  assert.ok(f.mock.requests.every((r) => !r.tools))
  await page.getByRole('button', { name: /Accès et analyse/ }).click()
  await page.getByLabel('Phrase du coffre PiVErt').fill(password)
  await click('Déverrouiller')
  await checklist.getByText('Profil unique', { exact: true }).waitFor()
  lab.legacy = true
  lab.noGateway = true
  lab.interfaces.wan.blockpriv = '1'
  await click('Vérifier l’API OPNsense')
  const facts = checklist.locator('.astra-router-facts')
  await facts.getByText('Migration bloquée').waitFor()
  assert.match(await facts.innerText(), /26\.7/)
  assert.match(await facts.innerText(), /HTTP 404/)
  assert.match(await facts.innerText(), /192\.168\.30\.2\/24/)
  assert.match(await facts.innerText(), /Aucune passerelle/)
  assert.doesNotMatch(await facts.innerText(), /vtnet|private-setting|demo\.invalid|fake-/)
  await facts.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: '.reports/astra-compatibility.png' })
  await page.setViewportSize({ width: 360, height: 720 })
  assert.ok(await checklist.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1440, height: 940 })
  lab.legacy = false
  lab.noGateway = false
  lab.interfaces.wan.blockpriv = '0'
  await click('Vérifier l’API OPNsense')
  await facts.getByText(/Lecture réussie/).waitFor()
  await click('Analyser les réseaux')
  await checklist.getByText(/\d+ zones/).waitFor()
  assert.equal(f.mock.requests.length, 2)
  assert.equal(await page.getByLabel(/Autoriser Astra à lire/).isChecked(), false)
  await page.getByLabel(/Autoriser Astra à lire/).check()
  await page.getByLabel(/Inclure les noms du nœud/).check()
  await page.getByLabel(/Partager les adresses IP/).check()
  await checklist.getByText(/Lecture validée/).waitFor()
  await checklist.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: '.reports/astra-access.png' })
  await page.setViewportSize({ width: 360, height: 720 })
  await checklist.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  assert.ok(await checklist.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: '.reports/astra-access-mobile.png' })
  await page.setViewportSize({ width: 1440, height: 940 })
  await click('Terminé')
  await checklist.waitFor({ state: 'hidden' })
  await input.fill('Voilà')
  f.mock.config.respond = (body) => {
    if (!body.tools) return finalText('Résultat du plan réseau')
    const seq = [
      call('list_networks', {}),
      call('inspect_router', { id: 150 }),
      call('prepare_router_migration', migration),
    ]
    return sse([completed([seq[body.input.filter((i) => i.type === 'function_call_output').length]])])
  }
  await click('Envoyer à l’assistant')
  const plan = page.locator('.astra-plan')
  await plan
    .getByText(/192\.0\.2\.251/)
    .first()
    .waitFor()
  const apply = plan.getByRole('button', { name: 'Appliquer' })
  const resumed = f.mock.requests[2]
  assert.equal(resumed.input[0].content, prompt)
  assert.match(resumed.input[2].content, /8006 sur \.250/)
  assert.match(resumed.input[3].content, /WAN \.251\./)
  assert.match(resumed.input.at(-1).content, /Voilà/)
  assert.match(resumed.instructions, /Reprends l’objectif/)
  assert.ok(await apply.isDisabled())
  await plan.getByLabel(/J’ai vérifié/).check()
  assert.ok(await apply.isEnabled())
  assert.deepEqual(lab.writes, [])
  await page.screenshot({ path: '.reports/astra-migration.png' })
  await apply.click()
  await page
    .getByText(/Configuration, API et SSH vérifiés/)
    .first()
    .waitFor()
  await page.getByText('Résultat du plan réseau', { exact: true }).waitFor()
  assert.equal(lab.interfaces.wan.ipaddr, migration.wan)
  assert.ok(!JSON.stringify(f.mock.requests).includes(password))
  assert.deepEqual(errors, [])
  console.log(
    'Astra · coffre, analyse locale sans partage et migration simulée avec confirmation vérifiés.',
  )
} catch (e) {
  await page.screenshot({ path: '.reports/astra-access-error.png' })
  throw e
} finally {
  await browser.close()
  await f.close()
}
