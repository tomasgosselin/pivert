import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { piliFixture, call, completed, sse, finalText, planResult } from './pili-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { topologyFixture, migration } from './topology-fixture.mjs'
import { assignment, routerFixture, routerConversation } from './opnsense-api-fixture.mjs'

const lab = topologyFixture()
const router = routerFixture(lab)
let assigning = false
const f = await piliFixture((...args) => (assigning ? router : lab).send(...args))
lab.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(7500)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const input = page.getByLabel('Question à Pili')
const checklist = page.locator('.pili-checklist')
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
  await click('Pili')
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
  await click('Envoyer à Pili')
  await click('Envoyer sans lecture')
  await page.getByText('Quelle passerelle ?', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Arrêter la réponse' }).waitFor({ state: 'hidden' })
  f.mock.config.chat = () =>
    finalText('Analyse des contraintes. '.repeat(80) + 'Conserver la gestion sur .250, WAN .251.')
  await input.fill('La box en .1, garde SSH et le port 8006 sur .250.')
  await click('Envoyer à Pili')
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
  const facts = checklist.locator('.pili-router-facts')
  await facts.getByText('Migration bloquée').waitFor()
  assert.match(await facts.innerText(), /26\.7/)
  assert.match(await facts.innerText(), /HTTP 404/)
  assert.match(await facts.innerText(), /192\.168\.30\.2\/24/)
  assert.match(await facts.innerText(), /Aucune passerelle/)
  assert.doesNotMatch(await facts.innerText(), /vtnet|private-setting|demo\.invalid|fake-/)
  await facts.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: '.reports/pili-compatibility.png' })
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
  assert.equal(await page.getByLabel(/Autoriser Pili à lire/).isChecked(), false)
  await page.getByLabel(/Autoriser Pili à lire/).check()
  await page.getByLabel(/Inclure les noms du nœud/).check()
  await page.getByLabel(/Partager les adresses IP/).check()
  await checklist.getByText(/Lecture validée/).waitFor()
  await checklist.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: '.reports/pili-access.png' })
  await page.setViewportSize({ width: 360, height: 720 })
  await checklist.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  assert.ok(await checklist.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: '.reports/pili-access-mobile.png' })
  await page.setViewportSize({ width: 1440, height: 940 })
  await click('Terminé')
  await checklist.waitFor({ state: 'hidden' })
  await input.fill('Voilà')
  f.mock.config.respond = (body) => {
    if (planResult(body)) return finalText('Résultat du plan réseau')
    const seq = [
      call('list_networks', {}),
      call('inspect_router', { id: 150 }),
      call('prepare_router_migration', migration),
    ]
    return sse([completed([seq[body.input.filter((i) => i.type === 'function_call_output').length]])])
  }
  await click('Envoyer à Pili')
  const plan = page.locator('.pili-plan')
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
  await page.screenshot({ path: '.reports/pili-migration.png' })
  const activation = () => page.waitForResponse((r) => r.url().endsWith('/api/ssh/activate') && r.ok())
  const migrated = activation()
  await apply.click()
  await page
    .getByText(/Configuration, API et SSH vérifiés/)
    .first()
    .waitFor()
  await page.getByText('Résultat du plan réseau', { exact: true }).waitFor()
  await migrated
  assert.equal(lab.interfaces.wan.ipaddr, migration.wan)
  assert.match(lab.ct.net0, /bridge=vmbr1/)

  // Follow the CT move with a bridge request, without a manual inventory refresh.
  const writes = lab.writes.length
  f.mock.config.respond = (body) => {
    if (!planResult(body)) return sse([completed([call('prepare_host_bridge', { bridge: 'vmbr5' })])])
    const result = JSON.parse(body.input.at(-1).output)
    return finalText(result.pending ? 'En attente d’activation.' : 'Création interrompue.')
  }
  const bridge = async (prompt) => {
    await input.fill(prompt)
    await click('Envoyer à Pili')
    await plan.getByText('vmbr5', { exact: true }).waitFor()
    assert.equal(lab.writes.length, writes)
  }
  await bridge('Crée un bridge privé vmbr5.')
  lab.bridges[0].bridge_ports = 'eth1'
  const changed = activation()
  await apply.click()
  await page.getByText(/Les ports d’un bridge ont changé depuis l’aperçu/).waitFor()
  await page.getByText('Création interrompue.', { exact: true }).waitFor()
  await changed
  assert.equal(lab.writes.length, writes)
  await page.screenshot({ path: '.reports/pili-bridge-conflict.png' })
  await click('Activité')
  const record = page.locator('.op-entry').filter({ hasText: 'Préparer un bridge privé' }).first()
  await record.locator('summary').click()
  assert.match(await record.innerText(), /Les ports d’un bridge ont changé depuis l’aperçu/)
  await click('Fermer')
  await bridge('Reprends la préparation.')
  lab.bridges.reverse()
  await apply.click()
  await page.getByText('Bridge enregistré, activation en attente', { exact: true }).waitFor()
  await page.getByText('En attente d’activation.', { exact: true }).waitFor()
  assert.equal(lab.writes.length, writes + 1)
  assert.match(lab.writes.at(-1), /pvesh create .*--iface 'vmbr5'/)
  await page.screenshot({ path: '.reports/pili-bridge.png' })
  assigning = true
  await page.setViewportSize({ width: 1440, height: 1100 })
  f.mock.config.respond = routerConversation([
    ['inspect_opnsense_interfaces', {}],
    ['prepare_opnsense_interface', assignment],
  ])
  await input.fill('Affecte le port vtnet2 à Atelier et active son adresse 192.0.2.1/24.')
  await click('Envoyer à Pili')
  await plan.getByText('POST interfaces/assignment/add_item').waitFor()
  await plan.getByText('POST interfaces/assignment/reconfigure').waitFor()
  assert.match(await plan.innerText(), /192\.0\.2\.1\/24/)
  assert.equal(router.writes.length, 0)
  await plan.screenshot({ path: '.reports/pili-assignment.png' })
  await apply.click()
  await page.getByText('Bilan OPNsense du laboratoire', { exact: true }).waitFor()
  assert.equal(router.writes.length, 2)
  assert.equal(router.pending, false)
  assert.match(await page.locator('body').innerText(), /opt7/)
  assert.ok(!JSON.stringify(f.mock.requests).includes(password))
  assert.deepEqual(errors, [])
  console.log('Pili · coffre, migration simulée, relecture automatique et contrôle du bridge vérifiés.')
} catch (e) {
  await page.screenshot({ path: '.reports/pili-access-error.png' })
  throw e
} finally {
  await browser.close()
  await f.close()
}
