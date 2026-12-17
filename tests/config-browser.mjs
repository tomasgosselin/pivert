import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { piliFixture, call, completed, sse, finalText, planResult } from './pili-fixture.mjs'
import { configFixture } from './config-fixture.mjs'
import { apiFixture } from './api-fixture.mjs'
import { shellFixture, adaptiveShellFixture, recallShell } from './ssh-steps-fixture.mjs'

const f = await piliFixture()
const lab = configFixture()
lab.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(9000)
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const launch = async (reconnect = false) => {
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  if (!reconnect) await click('Connecter et gérer')
  await button('Gérer services-web').waitFor()
  await click('Pili')
}
const send = async (text) => {
  await page.getByLabel('Question à Pili').fill(text)
  await click('Envoyer à Pili')
}
const done = async (text) => {
  await page.locator('.ai-text').filter({ hasText: text }).first().waitFor()
  await button('Arrêter la réponse').waitFor({ state: 'hidden' })
}
const changes = [
  { resource: 'lxc/121/config', field: 'cpuunits', value: '150' },
  { resource: 'qemu/150/config', field: 'net5.rate', value: '7' },
]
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
  await launch()
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  f.mock.config.respond = (body) => {
    if (planResult(body))
      return finalText(
        JSON.parse(body.input.at(-1).output).status === 'verified'
          ? 'Deux modifications vérifiées.'
          : 'Opération non vérifiée.',
      )
    if (!body.input.some((item) => item.phase === 'commentary')) {
      const text = 'Je vais vérifier les ressources.'
      return sse([
        { type: 'response.output_text.delta', delta: text },
        completed([
          {
            type: 'message',
            role: 'assistant',
            phase: 'commentary',
            content: [{ type: 'output_text', text }],
          },
        ]),
      ])
    }
    return sse([
      completed([
        body.input.some((item) => item.type === 'function_call_output')
          ? call('prepare_proxmox', { changes })
          : call('inspect_proxmox', { resources: changes.map((row) => row.resource) }),
      ]),
    ])
  }
  await send('Mets la priorité CPU du CT 121 à 150 et le débit de net5 sur la VM 150 à 7.')
  await button('Autoriser et envoyer').waitFor()
  assert.equal(await page.locator('#assistant dialog[open]').count(), 0)
  assert.equal(f.mock.requests.length, 0)
  await page.screenshot({ path: '.reports/config-first.png' })
  await click('Autoriser et envoyer')
  const plan = page.getByLabel('Plan Proxmox', { exact: true })
  await plan.waitFor()
  assert.equal(lab.writes.length, 0)
  assert.equal(f.mock.requests.length, 3)
  assert.match(await plan.innerText(), /CT 121 · cpuunits\s+80\s+150/)
  assert.match(await plan.innerText(), /VM 150 · net5.rate\s+3\s+7/)
  await page.screenshot({ path: '.reports/config-plan.png' })
  // Finish the answer before the refreshed inventory can rotate the SSH binding.
  const inventory = Promise.withResolvers()
  await page.route(
    '**/api/ssh/inventory',
    async (route) => {
      await inventory.promise
      await route.continue()
    },
    { times: 1 },
  )
  const refreshing = page.waitForRequest('**/api/ssh/inventory')
  await click('Appliquer')
  await done('Deux modifications vérifiées.')
  await page.getByText('Résultat vérifié', { exact: true }).waitFor()
  assert.equal(lab.writes.length, 2)
  assert.equal(lab.data['lxc/121/config'].cpuunits, 150)
  assert.match(lab.data['qemu/150/config'].net5, /rate=7/)
  assert.doesNotMatch(await page.locator('.ai-text').last().innerText(), /Je vais/)
  assert.deepEqual(f.mock.requests.at(-1).tools, f.mock.requests[0].tools)
  await page.screenshot({ path: '.reports/config-verified.png' })
  const native = apiFixture()
  native.configure(f)
  f.mock.config.respond = (body) =>
    native.respond(body, ([change, create, remove, commit]) => {
      const path = create.path + '/late'
      return [
        change,
        create,
        { ...change, path, effect: 'Configurer la nouvelle règle.', verify: { ...change.verify, path } },
        remove,
        commit,
      ]
    })
  const next = 'Applique mes priorités sur la nouvelle extension.'
  const question = page.getByLabel('Question à Pili')
  try {
    await refreshing
    await question.fill(next)
    await page.getByText('Actualisation de l’inventaire…', { exact: true }).waitFor()
    assert.ok(await button('Envoyer à Pili').isDisabled())
    await question.press('Enter')
    assert.equal(await question.inputValue(), next)
  } finally {
    inventory.resolve()
  }
  await click('Envoyer à Pili')
  await plan.waitFor()
  assert.equal(await plan.locator('.pili-api section').count(), 5)
  assert.match(await plan.locator('.pili-api section').nth(2).innerText(), /Après l’étape 2/)
  assert.ok((await plan.innerText()).includes('PUT ' + native.collection + '/early'))
  assert.ok((await plan.innerText()).includes(native.weight + '="5"'))
  assert.ok((await plan.innerText()).includes('DELETE ' + native.collection + '/obsolete'))
  assert.equal(native.writes.length, 0)
  await page.screenshot({ path: '.reports/native-review.png' })
  await button('Appliquer').evaluate((el) => el.click())
  assert.equal(native.writes.length, 0)
  await click('Appliquer')
  await done('Plan natif vérifié.')
  assert.equal(native.writes.length, 5)
  assert.equal(native.taskReads, 2)
  assert.deepEqual(
    [...native.records],
    [
      ['early', 5],
      ['late', 5],
    ],
  )
  await page
    .getByText(/Tâche terminée avec succès/)
    .last()
    .waitFor()
  await page.screenshot({ path: '.reports/native-done.png' })

  const shell = shellFixture()
  shell.configure(f)
  f.mock.config.respond = (body) => shell.respond(body)
  await send('Recharge le service demandé par SSH et active-le au démarrage.')
  const sshPlan = page.getByLabel('Plan SSH', { exact: true })
  await sshPlan.waitFor()
  assert.ok((await sshPlan.innerText()).includes('lab@127.0.0.1:' + f.target.port))
  assert.deepEqual(
    await sshPlan.locator('.pili-ssh code').allTextContents(),
    shell.steps.flatMap((s) => [s.command, s.verify]),
  )
  assert.deepEqual(shell.executed, [])
  await button('Appliquer').evaluate((element) => element.click())
  assert.deepEqual(shell.executed, [])
  await page.screenshot({ path: '.reports/ssh-plan.png' })
  await click('Annuler')
  await done('Le plan SSH est arrêté.')
  assert.deepEqual(shell.executed, [])

  await send('Propose à nouveau ces commandes.')
  await sshPlan.waitFor()
  await page.setViewportSize({ width: 390, height: 840 })
  assert.ok(await sshPlan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: '.reports/ssh-plan-mobile.png' })
  await click('Appliquer')
  await done('Les deux contrôles SSH ont réussi.')
  assert.deepEqual(shell.executed, shell.wire)
  await page.getByText('Contrôles SSH réussis', { exact: true }).waitFor()
  await page.getByText('Commandes et sorties locales', { exact: true }).click()
  await page.getByText('local-response', { exact: true }).waitFor()
  await page.screenshot({ path: '.reports/ssh-checked.png' })
  assert.match(JSON.stringify(f.mock.requests.at(-1).input), /local-response/)
  assert.doesNotMatch(JSON.stringify(f.mock.requests), /lab@127\.0\.0\.1/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const adaptive = adaptiveShellFixture('search')
  adaptive.configure(f)
  f.mock.config.respond = (body) => adaptive.respond(body)
  const before = f.mock.requests.length
  await send('Recharge le service de traitement et adapte-toi à son nom actuel.')
  await sshPlan.waitFor()
  assert.match(await sshPlan.innerText(), /Pili reçoit les sorties et erreurs filtrées via OpenAI/)
  assert.equal(adaptive.executed.length, 0)
  await click('Appliquer')
  await sshPlan.getByText('systemctl reload ' + adaptive.replacement, { exact: true }).waitFor()
  // Keep the plan open past the automatic inventory debounce. It must still
  // refer to the same binding when the user has read the proposal.
  await page.waitForTimeout(500)
  assert.equal(adaptive.executed.length, 1)
  assert.equal(f.mock.requests.length, before + 3)
  const reading = page.locator('.pili-result').filter({ hasText: 'Relecture de la sortie SSH' })
  await reading.locator('summary').first().click()
  assert.ok((await reading.innerText()).includes(adaptive.replacement))
  assert.ok(!(await reading.innerText()).includes('never-transmit'))
  await page.screenshot({ path: '.reports/ssh-search.png' })
  await reading.locator('summary').first().click()
  assert.doesNotMatch(JSON.stringify(f.mock.requests), /never-transmit/)
  await page.screenshot({ path: '.reports/ssh-follow-up.png' })
  await click('Appliquer')
  await done('Le service renommé est actif.')
  assert.equal(adaptive.executed.length, 3)
  assert.equal(await page.locator('.pili-outcome[data-status="partial"]').count(), 1)
  assert.equal(await page.getByText('Contrôles SSH réussis', { exact: true }).count(), 2)
  await page.screenshot({ path: '.reports/ssh-follow-up-done.png' })
  await page.getByText('Actualisation de l’inventaire…', { exact: true }).waitFor({ state: 'hidden' })
  await click('Nouvelle discussion')
  await page.locator('.ai-question').first().waitFor({ state: 'hidden' })
  f.mock.config.respond = () => finalText('Discussion indépendante.')
  await send('On passe à un autre sujet.')
  await done('Discussion indépendante.')
  assert.ok(
    !f.mock.requests
      .at(-1)
      .tools[0].tools.some((t) =>
        ['list_ssh_outputs', 'read_ssh_output', 'read_conversation'].includes(t.name),
      ),
  )
  assert.doesNotMatch(JSON.stringify(f.mock.requests.at(-1).input), /Le service renommé est actif/)
  await page.goto('about:blank')
  await f.restart()
  await launch(true)
  await page.locator('.pili-access').filter({ hasText: 'Lecture active' }).waitFor()
  await done('Discussion indépendante.')
  assert.equal(
    await page.locator('.ai-text').filter({ hasText: 'Le service renommé est actif.' }).count(),
    0,
  )
  await page.locator('.ai-memory').click()
  await page.locator('.ai-chat-open').waitFor()
  await page.screenshot({ path: '.reports/ssh-chats.png' })
  await page.locator('.ai-chat-open').click()
  await page.getByText('Le service renommé est actif.', { exact: true }).waitFor()
  assert.equal(await page.getByText('Contrôles SSH réussis', { exact: true }).count(), 2)
  assert.equal(await button('Appliquer').count(), 0)
  assert.equal(await page.locator('.ai-text').filter({ hasText: 'Discussion indépendante.' }).count(), 0)
  const commands = f.events.commands.length
  f.mock.config.respond = recallShell
  await send('Quel nom figurait dans la sortie de la commande précédente ?')
  await done('Ancien diagnostic retrouvé. ' + adaptive.replacement)
  assert.equal(f.events.commands.length, commands)
  await page.getByText('Résultats SSH précédents', { exact: true }).waitFor()
  await page.getByText('Relecture de la sortie SSH', { exact: true }).click()
  await page.screenshot({ path: '.reports/ssh-history.png' })
  assert.doesNotMatch(JSON.stringify(f.mock.requests), /never-transmit/)
  f.mock.config.respond = (body) => adaptive.respond(body)
  await page.getByRole('button', { name: /Voir les données/ }).click()
  await page.getByLabel('Partager les sorties SSH filtrées avec Pili').uncheck()
  await click('Terminé')
  await page.locator('.pili-consent').waitFor({ state: 'hidden' })
  await page.reload()
  await launch()
  await page.locator('.pili-access').filter({ hasText: 'Lecture active' }).waitFor()
  await click('Nouvelle discussion')
  await page.locator('.ai-question').first().waitFor({ state: 'hidden' })
  await send('Vérifie le service sans transmettre les sorties.')
  await sshPlan.waitFor()
  assert.match(await sshPlan.innerText(), /Sorties locales/)
  await click('Appliquer')
  await done('Sorties non partagées.')
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests.at(-1)),
    /Unit renamed|never-transmit|Alias no longer/,
  )
  assert.equal(f.mock.requests.at(-1).tools, undefined)
  f.mock.config.respond = () => finalText('Accès reconnu.')
  await send('Quelles données peux-tu lire ?')
  await done('Accès reconnu.')
  assert.equal(await page.locator('.pili-consent').count(), 0)
  assert.ok(f.mock.requests.at(-1).tools[0].tools.some((t) => t.name === 'prepare_proxmox'))
  await page.getByRole('button', { name: /Voir les données/ }).click()
  assert.equal(await page.getByLabel(/Partager les adresses/).isChecked(), true)
  assert.equal(await page.getByLabel('Partager les sorties SSH filtrées avec Pili').isChecked(), false)
  await page.getByLabel(/Autoriser Pili à lire/).uncheck()
  await click('Terminé')
  await page.locator('.pili-consent').waitFor({ state: 'hidden' })
  f.mock.config.chat = () => finalText('Accès retiré.')
  await send('Comment fonctionne la priorité CPU ?')
  await done('Accès retiré.')
  assert.equal(f.mock.requests.at(-1).tools, undefined)
  assert.doesNotMatch(JSON.stringify(f.mock.requests.at(-1).input), /Accès reconnu|pve-lab|services-web/)
  assert.deepEqual(errors, [])
  console.log(
    'Pili · approbation groupée, API dynamique, commandes SSH sur mobile, contrôles, reconnexion et révocation vérifiés.',
  )
} catch (e) {
  await page.screenshot({ path: '.reports/config-error.png' })
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await f.close()
}
