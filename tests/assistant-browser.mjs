import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { makeServer } from '../server/app.mjs'
import { assistantStore } from '../server/assistant-store.mjs'
import { fakeOpenAI } from './fake-openai.mjs'
import { finalText } from './astra-fixture.mjs'
import { ctFixture } from './ct-fixture.mjs'

const mock = await fakeOpenAI()
const f = await ctFixture({
  app: (options) =>
    makeServer({ ...options, assistant: mock.handler(assistantStore(options.sshOptions.directory)) }),
})
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7500)
  await page.context().route('https://**/*', (route) => {
    const url = route.request().url()
    if (!url.startsWith('https://auth.openai.com/api/accounts/authorize?')) return route.abort()
    return route.fulfill({ status: 302, headers: { location: mock.authorize(url).href } })
  })
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const nav = (name) => click(name, page.locator('aside'))
  const question = page.getByLabel('Question à l’assistant')
  const payload = async () => JSON.parse(await page.locator('.ai-json').textContent())
  const see = () => page.getByRole('button', { name: /Voir les données/ }).click()
  const send = async (text, count) => {
    if (text) await question.fill(text)
    await click('Envoyer à l’assistant')
    await page
      .locator('.ai-turn .ai-text')
      .nth(count - 1)
      .waitFor()
    await page.getByLabel('Arrêter la réponse').waitFor({ state: 'hidden' })
  }
  await f.request('inventory', f.profile)
  const launch = () => page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await launch()
  await click('Connecter et gérer')
  await click('Gérer services-web')
  const finish = Promise.withResolvers()
  f.state.beforeCommand = (cmd) => (cmd.includes('pct shutdown 121') ? finish.promise : undefined)
  await click('Éteindre')
  await click('Appliquer')
  try {
    await page.getByRole('dialog').getByText('Arrêt en arrière-plan…').waitFor()
    await click('Fermer')
    await nav('CT et Docker')
    assert.ok(await button('Éteindre le CT').isDisabled())
  } finally {
    finish.resolve()
  }
  await button('Démarrer le CT').waitFor()
  await click('Activité')
  await click('Fermer')
  await click('Assistant')
  const persist = page.getByLabel(/Garder ma connexion/)
  await persist.waitFor()
  assert.ok(await persist.isChecked())
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  await see()
  assert.deepEqual(await payload(), { context: null, history: [], question: '', proxmox: true })
  await click('Terminé')
  await click('Examiner le CT 121 · services-web')
  assert.equal(await page.locator('#assistant dialog[open]').count(), 0)
  await click('Accès et analyse')
  await page.getByLabel('Joindre l’activité récente de PiVErt').check()
  const preview = await payload()
  assert.equal(preview.context, null)
  assert.equal(preview.activity.page, 'containers')
  assert.equal(preview.activity.selected.state, 'stopped')
  assert.equal(preview.activity.events[0].action, 'shutdown')
  assert.equal(preview.activity.events[0].outcome, 'succeeded')
  assert.equal(mock.requests.length, 0)
  await page.screenshot({ path: '.reports/assistant-ct.png' })
  await click('Terminé')
  const first = 'Diagnostic du proxy Docker au démarrage'
  await send(first, 1)
  assert.doesNotMatch(
    JSON.stringify(mock.requests),
    /services-web|127\.0\.0\.1|SHA256|private-setting|pve-lab/,
  )
  await send('Vérifier le stockage des sauvegardes', 2)
  await question.fill('Proxy Docker au démarrage ?')
  await see()
  assert.ok((await payload()).history[0].content.includes(first))
  await page.getByLabel('Privilégier une question similaire').uncheck()
  assert.ok((await payload()).history[2].content.includes('sauvegardes'))
  await page.getByLabel('Joindre l’activité récente de PiVErt').uncheck()
  assert.deepEqual((await payload()).history, [])
  await click('Terminé')
  await nav('Instances')
  await page.locator('.ai-question').getByText(first).waitFor()
  await nav('Connexion SSH')
  await page.locator('.ai-question').getByText(first).waitFor()
  await nav('Règles OPNsense')
  await page.locator('.ai-question').getByText(first).waitFor()
  assert.equal(await question.inputValue(), 'Proxy Docker au démarrage ?')
  await nav('CT et Docker')
  await page.getByText(first, { exact: true }).waitFor()
  await click('Nouvelle discussion')
  await page.locator('.ai-question').first().waitFor({ state: 'hidden' })
  const last = 'Pourquoi mon CT ne démarre-t-il plus ?'
  await question.fill(last)
  await click('Envoyer à l’assistant')
  // The earlier choice to chat without reads also applies to a new thread.
  assert.equal(await page.getByLabel(/Autoriser Astra à lire/).count(), 0)
  await page.locator('.ai-turn .ai-text').first().waitFor()
  await button('Arrêter la réponse').waitFor({ state: 'hidden' })
  assert.equal(mock.requests.at(-1).tools, undefined)
  assert.match(mock.requests.at(-1).instructions, /inventaire SSH actif/)
  assert.doesNotMatch(
    JSON.stringify(mock.requests.at(-1).input),
    /"page"|"selected"|services-web|pve-lab/,
  )
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie])),
    /proxy Docker|démarre-t-il|secret-|pve_manager_/,
  )
  await page.reload()
  await launch()
  await click('Connecter et gérer')
  await click('Assistant')
  await page.getByText(last, { exact: true }).waitFor()
  await see()
  const restored = await payload()
  assert.equal(restored.history.length, 2)
  assert.equal(restored.history[0].content, last)
  assert.equal(restored.activity, undefined)
  assert.equal(restored.context, null)
  await click('Terminé')
  const second = await page.context().newPage()
  second.setDefaultTimeout(7500)
  await second.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await second.getByRole('button', { name: 'Connecter et gérer' }).click()
  await second.getByRole('button', { name: 'Assistant', exact: true }).click()
  await second.getByText(last, { exact: true }).waitFor()
  const next = 'et sur mon LAN ?'
  mock.config.respond = () => finalText('Suite de la discussion')
  await question.fill(next)
  await see()
  await page.getByLabel(/Autoriser Astra à lire/).check()
  await page.getByLabel(/Partager les adresses/).check()
  assert.equal((await payload()).history[0].content, last)
  await click('Envoyer avec lecture')
  await second.locator('.ai-question').getByText(next).waitFor()
  await second.getByRole('button', { name: /Voir les données/ }).click()
  assert.equal(await second.getByLabel(/Autoriser Astra à lire/).isChecked(), false)
  assert.equal(JSON.parse(await second.locator('.ai-json').textContent()).history.length, 2)
  await second.getByRole('button', { name: 'Terminé', exact: true }).click()
  await page.locator('.ai-memory').click()
  await page.getByText(first, { exact: true }).waitFor()
  await page.setViewportSize({ width: 360, height: 800 })
  await page.screenshot({ path: '.reports/assistant-memory.png' })
  assert.ok(await page.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  page.once('dialog', (dialog) => dialog.accept())
  await click('Effacer ce contexte')
  for (const tab of [page, second]) {
    const questions = tab.locator('.ai-question')
    await questions.first().waitFor({ state: 'hidden' })
    assert.equal(await questions.count(), 0)
  }
  await click('Déconnecter ChatGPT')
  await button('Continuer avec ChatGPT').waitFor()
  await second.getByRole('button', { name: 'Continuer avec ChatGPT' }).waitFor()
  await second.close()
  assert.deepEqual(errors, [])
  console.log('Assistant · activité CT, confidentialité, rappel, reprise et effacement vérifiés.')
} finally {
  await browser.close()
  await f.close()
}
