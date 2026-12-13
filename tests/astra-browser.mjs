import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'

const f = await astraFixture()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(7500)
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const input = page.getByLabel('Question à l’assistant')
const ask = async (question) => {
  await input.fill(question)
  await click('Envoyer à l’assistant')
}
const done = async (n) => {
  await page
    .locator('.ai-turn .ai-text')
    .nth(n - 1)
    .waitFor()
  await button('Arrêter la réponse').waitFor({ state: 'hidden' })
}
const pause = Promise.withResolvers()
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
  await f.request('inventory', f.profile)
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await click('Connecter et gérer')
  await click('Gérer services-web')
  await click('Examiner les services du CT')
  await page
    .locator('.astra-local')
    .getByText(/nginx:alpine/)
    .waitFor()
  assert.equal(f.mock.requests.length, 0)
  await page.screenshot({ path: '.reports/astra-local.png' })
  await click('Demander à Astra')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  await ask('Qu’est-ce qu’il y a dans mes CT ?')
  const consent = page.getByLabel(/Autoriser Astra à lire/)
  assert.equal(await consent.isChecked(), false)
  await consent.check()
  await page.screenshot({ path: '.reports/astra-sharing.png' })
  assert.equal(f.mock.requests.length, 0)
  f.state.beforeCommand = (cmd) => (cmd.includes('/proc/[0-9]*/comm') ? pause.promise : undefined)
  await click('Envoyer avec lecture')
  await page.locator('.astra-stage').filter({ hasText: 'Détection de Docker' }).waitFor()
  await page.screenshot({ path: '.reports/astra-progress.png' })
  pause.resolve()
  await done(1)
  assert.equal(f.mock.requests.length, 3)
  assert.match(f.mock.requests[0].input[0].content, /"selected":\{"id":121/)
  assert.match(await page.locator('.ai-text').innerText(), /nginx:alpine/)
  const trace = page.locator('.astra-trace').first()
  assert.equal(await trace.locator('.astra-result').count(), 3)
  await trace.getByText('CT 121 · Inspection terminée').click()
  await trace.getByText('Résultat filtré pour le modèle').filter({ visible: true }).click()
  assert.doesNotMatch(await trace.textContent(), /private-setting|10\.1\.1|services-web|\/opt\/|pve-lab/)
  await page.screenshot({ path: '.reports/astra-results.png' })
  f.mock.config.respond = (body) =>
    body.input.some((i) => i.type === 'function_call_output')
      ? finalText('CT 121 · PostgreSQL')
      : sse([completed([call('inspect_ct', { id: 121 })])])
  await ask('Et celui-là, il sert à quoi ?')
  await done(2)
  assert.equal(f.mock.requests.length, 5)
  assert.match(f.mock.requests[3].input[1].content, /nginx:alpine/)
  assert.equal(f.mock.requests[3].input[0].role, 'user')
  f.mock.config.respond = () => finalText('Inspection ciblée du CT 121.')
  await click('Examiner le CT 121 · services-web')
  await done(3)
  assert.equal(f.mock.requests.length, 6)
  assert.match(f.mock.requests.at(-1).input.at(-2).content, /postgresql/)
  await page.setViewportSize({ width: 980, height: 700 })
  await page.screenshot({ path: '.reports/astra-narrow.png' })
  assert.ok(await page.locator('#assistant').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  const stop = Promise.withResolvers()
  try {
    f.mock.config.respond = () => sse([completed([call('inspect_ct', { id: 121 })])])
    f.state.beforeCommand = (cmd) => (cmd.includes('systemctl list-units') ? stop.promise : undefined)
    await ask('Réexamine celui-ci.')
    await page.locator('.astra-stage').filter({ hasText: 'Services système' }).waitFor()
    await click('Arrêter la réponse')
    await page.getByText(/Réponse arrêtée/).waitFor()
    assert.equal(await input.inputValue(), 'Réexamine celui-ci.')
  } finally {
    stop.resolve()
  }
  assert.deepEqual(errors, [])
  assert.equal(f.mock.requests.length, 7)
  console.log(
    'Astra · fiche locale, consentement, flux, relance, sélection, inspection et annulation vérifiés.',
  )
} catch (error) {
  await page.screenshot({ path: '.reports/astra-error.png' })
  console.error(errors)
  throw error
} finally {
  pause.resolve()
  await browser.close()
  await f.close()
}
