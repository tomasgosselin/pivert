import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { piliFixture, call, completed, sse, finalText, planResult } from './pili-fixture.mjs'
import { adaptiveShellFixture, shellFixture } from './ssh-steps-fixture.mjs'
import { reportCommand } from '../src/host.ts'

const f = await piliFixture()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(7500)
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const input = page.getByLabel('Question à Pili')
const ask = async (question) => {
  await input.fill(question)
  assert.equal(await input.inputValue(), question)
  await click('Envoyer à Pili')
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
  const inventory = Promise.withResolvers()
  f.state.beforeCommand = (cmd) => (cmd === reportCommand ? inventory.promise : undefined)
  await click('Connecter et gérer')
  const bar = page.getByRole('progressbar', { name: 'Lecture de l’inventaire SSH' })
  try {
    await bar.waitFor()
    await page
      .getByRole('timer')
      .filter({ hasText: /[1-9]\d* s/ })
      .waitFor()
    assert.equal(await bar.getAttribute('aria-valuenow'), null)
    await page.screenshot({ path: '.reports/inventory-progress.png' })
  } finally {
    inventory.resolve()
  }
  await bar.waitFor({ state: 'hidden' })
  f.state.beforeCommand = undefined
  await click('Gérer services-web')
  await click('Examiner les services du CT')
  await page
    .locator('.pili-local')
    .getByText(/nginx:alpine/)
    .waitFor()
  assert.equal(f.mock.requests.length, 0)
  await page.screenshot({ path: '.reports/pili-local.png' })
  await click('Demander à Pili')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  await ask('Qu’est-ce qu’il y a dans mes CT ?')
  const consent = page.getByLabel(/Autoriser Pili à lire/)
  assert.equal(await consent.isChecked(), false)
  assert.equal(await page.locator('#assistant dialog[open]').count(), 0)
  await consent.check()
  await page.screenshot({ path: '.reports/pili-sharing.png' })
  assert.equal(f.mock.requests.length, 0)
  f.state.beforeCommand = (cmd) => (cmd.includes('/proc/[0-9]*/comm') ? pause.promise : undefined)
  await click('Envoyer avec lecture')
  await page.locator('.pili-stage').filter({ hasText: 'Détection de Docker' }).waitFor()
  assert.equal(await input.inputValue(), '')
  assert.deepEqual(await page.locator('.ai-question').allTextContents(), [
    'Qu’est-ce qu’il y a dans mes CT ?',
  ])
  await page.screenshot({ path: '.reports/pili-progress.png' })
  pause.resolve()
  await done(1)
  assert.equal(f.mock.requests.length, 3)
  assert.match(f.mock.requests[0].input[0].content, /"selected":\{"id":121/)
  assert.match(await page.locator('.ai-text').innerText(), /nginx:alpine/)
  const trace = page.locator('.pili-trace').first()
  assert.equal(await trace.locator('.pili-result').count(), 3)
  await trace.getByText('CT 121 · Inspection terminée').click()
  await trace.getByText('Résultat filtré pour le modèle').filter({ visible: true }).click()
  assert.doesNotMatch(await trace.textContent(), /private-setting|10\.1\.1|services-web|\/opt\/|pve-lab/)
  await page.screenshot({ path: '.reports/pili-results.png' })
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
  assert.match(f.mock.requests.at(-1).instructions, /Inspection ciblée en lecture seule/)
  assert.ok(f.mock.requests.at(-1).tools[0].tools.every((tool) => !tool.name.startsWith('prepare_')))
  await page.setViewportSize({ width: 980, height: 700 })
  await page.screenshot({ path: '.reports/pili-narrow.png' })
  assert.ok(await page.locator('#assistant').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  const stop = Promise.withResolvers()
  try {
    f.mock.config.respond = () => sse([completed([call('inspect_ct', { id: 121 })])])
    f.state.beforeCommand = (cmd) => (cmd.includes('systemctl list-units') ? stop.promise : undefined)
    await ask('Réexamine celui-ci.')
    await page.locator('.pili-stage').filter({ hasText: 'Services système' }).waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(await page.locator('.ai-question').last().textContent(), 'Réexamine celui-ci.')
    await click('Arrêter la réponse')
    await page.getByText(/Réponse arrêtée/).waitFor()
    assert.equal(await input.inputValue(), 'Réexamine celui-ci.')
  } finally {
    stop.resolve()
  }
  assert.deepEqual(errors, [])
  assert.equal(f.mock.requests.length, 7)
  f.state.beforeCommand = undefined
  await page.setViewportSize({ width: 1440, height: 940 })
  await page.getByRole('button', { name: /Voir les données/ }).click()
  await page.getByLabel(/Limiter à ce CT/).check()
  assert.equal(await page.getByLabel(/Préparer des plans CT/).isChecked(), true)
  await click('Terminé')
  await button('Terminé').waitFor({ state: 'hidden' })
  const plan = page.getByRole('region', { name: 'Plan CT' })
  const operations = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/ssh/apply')) operations.push(request.postDataJSON())
  })
  let tool = 'prepare_ct_resource'
  let args = { target: 'services-web', field: 'memory', mode: 'set', value: 4096 }
  const delay = Promise.withResolvers()
  f.mock.config.respond = async (body) => {
    if (!planResult(body)) return sse([completed([call(tool, args)])])
    const result = JSON.parse(body.input.at(-1).output)
    if (result.status === 'cancelled') return finalText('Plan annulé. Aucune modification.')
    if (result.status === 'failed' && result.error === 'stale')
      return finalText('La configuration a changé. Le redémarrage du CT ' + result.id + ' a été refusé.')
    if (result.observed?.memory) {
      await delay.promise
      return finalText(
        'PiVErt a vérifié la RAM du CT ' + result.id + ' · ' + result.observed.memory + ' Mio.',
      )
    }
    return finalText('Le CT ' + result.id + ' a maintenant ' + result.observed?.cores + ' cœurs.')
  }
  await ask('Passe services-web à 4 Go de RAM.')
  await plan.getByText('CT 121 — services-web').waitFor()
  assert.equal(
    await page.locator('.ai-question').last().textContent(),
    'Passe services-web à 4 Go de RAM.',
  )
  assert.match(await plan.innerText(), /2048 Mio/)
  assert.match(await plan.innerText(), /4096 Mio/)
  assert.equal(f.state.cfg.memory, 2048)
  await plan.getByText('Étapes du plan').click()
  assert.match(
    await plan.locator('.plan-list').innerText(),
    /Contrôler la configuration[\s\S]*Vérifier le résultat/,
  )
  await plan.getByText('Étapes du plan').click()
  await page.screenshot({ path: '.reports/pili-plan.png' })
  await button('Appliquer').evaluate((el) => el.click())
  assert.equal(operations.length, 0)
  const refreshed = page.waitForResponse((r) => r.url().endsWith('/api/ssh/activate') && r.ok())
  try {
    await click('Appliquer')
    await page.getByText('Résultat vérifié', { exact: true }).waitFor()
    await refreshed
    await page.locator('main').getByText(/4 Gio/).first().waitFor()
    await page.screenshot({ path: '.reports/pili-verified.png' })
  } finally {
    delay.resolve()
  }
  await done(4)
  assert.match(
    f.mock.requests.at(-1).instructions,
    /Par défaut, chaque nouveau plan demande un nouveau clic/,
  )
  assert.ok(f.mock.requests.at(-1).tools)
  assert.equal(f.state.cfg.memory, 4096)
  assert.equal(operations.length, 1)
  assert.deepEqual(Object.keys(operations[0]), ['token'])
  assert.ok(!JSON.stringify(f.mock.requests).includes(operations[0].token))
  assert.match(await page.locator('.ai-text').last().innerText(), /vérifié.*4096 Mio/)
  assert.ok(!JSON.stringify(f.mock.requests.at(-1)).includes('pve-lab'))
  await button('Examiner le CT 121 · services-web').waitFor()
  args = { target: '@previous', field: 'cores', mode: 'add', value: 2 }
  await ask('Et donne-lui aussi deux cœurs supplémentaires.')
  await plan.waitFor()
  assert.match(f.mock.requests.at(-1).input.at(-2).content, /"previous":\{"kind":"CT","id":121/)
  assert.match(f.mock.requests.at(-1).input.at(-2).content, /"scope":\{"ct":121/)
  assert.match(f.mock.requests.at(-1).instructions, /Mode administration/)
  assert.ok(f.mock.requests.at(-1).tools[0].tools.some((tool) => tool.name === 'prepare_ct_resource'))
  assert.match(await plan.innerText(), /Cœurs\s+2\s+4/)
  await page.setViewportSize({ width: 360, height: 720 })
  await page.waitForFunction(
    () => document.querySelector('.pili-decide')?.getBoundingClientRect().bottom <= innerHeight,
  )
  await page.screenshot({ path: '.reports/pili-plan-mobile.png' })
  assert.ok(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.ok(await page.locator('#assistant').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await click('Annuler')
  await done(5)
  assert.equal(f.state.cfg.cores, 2)
  assert.equal(operations.length, 1)
  await page.getByText('Plan annulé', { exact: true }).waitFor()
  await page.setViewportSize({ width: 1440, height: 940 })
  await ask('Ajoute deux cœurs à ce CT.')
  await plan.waitFor()
  const changed = page.waitForResponse((r) => r.url().endsWith('/api/ssh/activate') && r.ok())
  await click('Appliquer')
  await done(6)
  await changed
  assert.equal(f.state.cfg.cores, 4)
  assert.equal(operations.length, 2)
  await click('Activité')
  await page.locator('.op-entry').filter({ hasText: 'services-web' }).first().waitFor()
  assert.equal(await page.locator('.op-entry').count(), 2)
  await page.locator('.op-entry summary').last().click()
  assert.match(await page.locator('.op-entry').last().innerText(), /4096 Mio/)
  await page.screenshot({ path: '.reports/pili-activity.png' })
  await click('Fermer')
  tool = 'prepare_ct_power'
  args = { target: '@selected', action: 'reboot' }
  await ask('Redémarre ce CT.')
  await plan.waitFor()
  const staleRefresh = page.waitForResponse((r) => r.url().endsWith('/api/ssh/activate') && r.ok())
  f.state.cfg.digest = '9'.repeat(40)
  await click('Appliquer')
  await done(7)
  assert.match(await page.locator('.ai-text').last().innerText(), /configuration a changé.*refusé/)
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('pct reboot')))
  await page.screenshot({ path: '.reports/pili-stale.png' })
  await staleRefresh
  // The second plan requires a separate click. Cancellation ends the loop,
  // even when the provider tries to submit yet another call.
  f.mock.config.respond = (body) => {
    const result = planResult(body)
    if (!result)
      return sse([completed([call('prepare_ct_onboot', { target: '@selected', enabled: true })])])
    return sse([
      completed([
        call('prepare_ct_power', { target: '121', action: body.tools ? 'reboot' : 'shutdown' }),
      ]),
    ])
  }
  const prompt = 'Active son démarrage automatique puis redémarre-le.'
  await ask(prompt)
  await plan.waitFor()
  await click('Appliquer')
  await plan
    .getByText(/Redémarrer/)
    .first()
    .waitFor()
  assert.equal(operations.length, 4)
  assert.equal(f.state.cfg.onboot, 1)
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('pct reboot')))
  await click('Annuler')
  await page.getByText(/Explication de Pili indisponible/).waitFor()
  assert.equal(await plan.count(), 0)
  assert.equal(await input.inputValue(), '')
  assert.equal(f.state.cfg.onboot, 1)
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('pct shutdown')))
  assert.match(await page.locator('.pili-outcome').last().innerText(), /Plan annulé/)
  assert.match(await page.locator('.pili-outcome').nth(-2).innerText(), /Résultat vérifié/)
  assert.equal(operations.length, 4)
  // The operation was already saved. The same exchange continues without a
  // duplicate, a reload or a conflict with the stored chat.
  const onboot = page.locator('.ai-question').filter({ hasText: prompt })
  assert.equal(await onboot.count(), 1)
  const exchanges = await page.locator('.ai-turn .ai-text').count()
  f.mock.config.respond = () => finalText('Le démarrage automatique est déjà actif.')
  await ask('Où en est-on ?')
  await done(exchanges + 1)
  assert.match(await page.locator('.ai-text').last().innerText(), /déjà actif/)
  assert.equal(await onboot.count(), 1)
  // A refused call is shown as such, then the corrected one answers.
  let attempts = 0
  f.mock.config.respond = () =>
    attempts++ > 1
      ? finalText('CT 121 relu après correction.')
      : sse([completed([call('inspect_ct', { id: attempts > 1 ? 121 : '121' })])])
  await ask('Relis le CT.')
  await done(exchanges + 2)
  assert.match(await page.locator('.ai-text').last().innerText(), /relu après correction/)
  const refusal = page.getByText('Appel refusé, à corriger par Pili', { exact: true })
  await refusal.first().waitFor()
  await refusal.first().click()
  await page.screenshot({ path: '.reports/pili-refused-call.png' })
  // A failure before an outcome keeps the original untrimmed draft editable.
  await page.route(
    '**/api/assistant/investigate',
    (route) => route.fulfill({ status: 503, json: { error: 'Interruption simulée.' } }),
    { times: 1 },
  )
  const draft = '  Où en est le CT ?\n'
  await input.fill(draft)
  await button('Envoyer à Pili').click()
  await page.getByText('Interruption simulée.', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), draft)
  assert.equal(await page.locator('.ai-question').filter({ hasText: draft.trim() }).count(), 0)
  assert.equal(operations.length, 4)
  // The CT restriction hides node-wide SSH. Removing it brings back a
  // per-chat switch, without changing any stored approval.
  const sshOnly = page.getByLabel('SSH uniquement', { exact: true })
  assert.equal(await sshOnly.count(), 0)
  await page.getByRole('button', { name: /Voir les données/ }).click()
  await page.getByLabel(/Limiter à ce CT/).uncheck()
  await click('Terminé')
  await button('Terminé').waitFor({ state: 'hidden' })
  await sshOnly.check()
  const shell = shellFixture()
  shell.configure(f)
  const grant = page.getByLabel('Approuver à ma place', { exact: true })
  const takeBack = button('Reprendre la main')
  const automatic = page.getByText('Application automatique après 3 secondes', { exact: true })
  assert.equal(await takeBack.count(), 0)
  f.mock.config.respond = (body) => {
    if (!body.tools) return finalText('Suite annulée.')
    assert.ok(
      body.tools[0].tools.every((t) =>
        [
          'prepare_ssh',
          'list_ssh_outputs',
          'read_ssh_output',
          'read_conversation',
          'read_tool_result',
        ].includes(t.name),
      ),
    )
    const index = body.input.filter((i) => i.type === 'function_call_output').length
    if (index === 2) return finalText('Fin des deux contrôles.')
    return sse([completed([call('prepare_ssh', { steps: [shell.steps[index]] })])])
  }
  await ask('Recharge le service et active-le au démarrage.')
  await grant.waitFor()
  assert.equal(await grant.isChecked(), false)
  await grant.evaluate((el) => el.click())
  assert.equal(await grant.isChecked(), false)
  await grant.check()
  await page.screenshot({ path: '.reports/pili-delegate.png' })
  await click('Appliquer')
  await automatic.waitFor()
  assert.equal(operations.length, 5)
  assert.equal(operations.at(-1).approval, 'delegate')
  assert.equal(shell.executed.length, 2)
  assert.ok(await takeBack.isVisible())
  await page.screenshot({ path: '.reports/pili-automatic.png' })
  await button('Arrêter la réponse').waitFor({ state: 'hidden' })
  await page.locator('.ai-text').last().filter({ hasText: 'Fin des deux contrôles.' }).waitFor()
  assert.equal(operations.length, 6)
  assert.equal(operations.at(-1).approval, 'automatic')
  assert.notEqual(operations.at(-1).token, operations.at(-2).token)
  assert.deepEqual(shell.executed, shell.wire)
  assert.equal(await takeBack.count(), 0)
  await page.locator('.pili-outcome').last().getByText('Approbation automatique').waitFor()
  await button('Envoyer à Pili').waitFor()
  assert.ok(await sshOnly.isChecked())
  await ask('Reprends la suite de contrôles.')
  await grant.waitFor()
  assert.equal(await grant.isChecked(), false)
  await grant.check()
  await click('Appliquer')
  await automatic.waitFor()
  await page.setViewportSize({ width: 360, height: 720 })
  assert.ok(await takeBack.isVisible())
  await page.screenshot({ path: '.reports/pili-automatic-mobile.png' })
  await click('Reprendre la main')
  await grant.waitFor()
  await page.waitForTimeout(3200)
  assert.equal(await takeBack.count(), 0)
  assert.equal(await grant.isChecked(), false)
  assert.equal(operations.length, 7)
  assert.equal(shell.executed.length, 6)
  await click('Annuler')
  await button('Envoyer à Pili').waitFor()
  assert.equal(operations.length, 7)
  // A failed command with a known result keeps the option on. The corrected
  // plan is shown, then sent without another click.
  await page.setViewportSize({ width: 1280, height: 800 })
  const adaptive = adaptiveShellFixture()
  adaptive.configure(f)
  f.mock.config.respond = (body) => adaptive.respond(body)
  await ask('Recharge le service de traitement.')
  await grant.check()
  await click('Appliquer')
  await automatic.waitFor()
  assert.equal(operations.length, 8)
  assert.equal(adaptive.executed.length, 1)
  assert.ok(await takeBack.isVisible())
  await page.locator('.pili-outcome[data-status=partial]').last().waitFor()
  await page.screenshot({ path: '.reports/pili-automatic-after-failure.png' })
  await page.locator('.ai-text').last().filter({ hasText: 'Le service renommé est actif.' }).waitFor()
  assert.equal(operations.length, 9)
  assert.equal(operations.at(-1).approval, 'automatic')
  assert.equal(adaptive.executed.length, 3)
  await button('Envoyer à Pili').waitFor()
  assert.equal(await takeBack.count(), 0)
  await click('Nouvelle discussion')
  await page.locator('.ai-question').first().waitFor({ state: 'hidden' })
  assert.equal(await sshOnly.isChecked(), false)
  assert.deepEqual(errors, [])
  console.log(
    'Pili · plan intégré, accord explicite, résultat, actualisation, ajout relatif, annulation et refus vérifiés.',
  )

  console.log(
    'Pili · fiche locale, consentement, flux, relance, sélection, inspection et annulation vérifiés.',
  )
} catch (error) {
  await page.screenshot({ path: '.reports/pili-error.png' })
  console.error(errors)
  throw error
} finally {
  pause.resolve()
  await browser.close()
  await f.close()
}
