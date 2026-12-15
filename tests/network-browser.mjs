import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'
import { mockNetwork } from './network-fixture.mjs'
import { login } from './appliance-fixture.mjs'

const network = mockNetwork()
const f = await astraFixture(network.send)
network.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
page.setDefaultTimeout(7500)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const click = (name, root = page) => root.getByRole('button', { name, exact: true }).click()
const nav = (name) => click(name, page.locator('aside'))
const read = page.locator('.live-network')
const photo = (name) =>
  page.screenshot({ path: '.reports/network-' + name + '.png', animations: 'disabled' })
const ask = async (q) => {
  await page.getByLabel('Question à l’assistant').fill(q)
  await click('Envoyer à l’assistant')
}
const done = async (n) => {
  await page
    .locator('.ai-turn .ai-text')
    .nth(n - 1)
    .waitFor()
  await page.getByRole('button', { name: 'Arrêter la réponse' }).waitFor({ state: 'hidden' })
}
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
  const activation = page.waitForRequest(
    (req) => req.url().endsWith('/api/ssh/activate') && req.postDataJSON().access,
  )
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await click('Connecter et gérer')
  const tab = (await activation).headers()['x-pivert-tab']
  const connection = await page.request.post(f.base + '/api/opnsense/connect', {
    headers: { ...f.headers, 'x-pivert-tab': tab },
    data: login,
  })
  assert.equal(connection.status(), 200)
  await nav('Zones réseau')
  await click('Lire les réseaux')
  await read.getByText(/Bridges sans invité · vmbr9/).waitFor()
  await read.locator('summary').filter({ hasText: 'Bureau' }).click()
  assert.match(await read.innerText(), /10\.7\.7\.0\/26/)
  assert.match(await read.innerText(), /Invites.*VLAN 30.*0 invité/)
  assert.match(await read.innerText(), /vmbr0.70.*VLAN 70.*0 invité/)
  assert.match(await read.innerText(), /CT 122 archive/)
  const main = page.locator('main')
  const header = main.locator('.actions').filter({ hasText: 'Bridges du nœud' })
  assert.match(await header.innerText(), /vmbr0[\s\S]*vmbr9/)
  assert.doesNotMatch(
    await main.innerText(),
    /Lecture indisponible|Charger les cartes réseau|Aucune zone identifiée/,
  )
  await read
    .locator('summary')
    .filter({ hasText: /^Services · vmbr0/ })
    .click()
  assert.match(await read.innerText(), /Routes par défaut · IPv4 \/ IPv6 · non consultées/)
  assert.ok(!f.events.commands.some((cmd) => cmd.includes('pct exec')))
  await photo('zones')
  const router = read.locator('select')
  await router.selectOption('off')
  assert.equal(await read.locator('.network-zone').count(), 0)
  assert.doesNotMatch(await header.innerText(), /vmbr9/)
  const before = network.requests.length
  await click('Lire les réseaux')
  await read.getByText(/Bridges sans invité · vmbr9/).waitFor()
  assert.doesNotMatch(await read.innerText(), /Bureau/)
  assert.equal(network.requests.length, before)
  await router.selectOption('')
  network.rows[0].vlan_tag = 10
  await click('Lire les réseaux')
  await read.getByText(/Bridges sans invité · vmbr9/).waitFor()
  await nav('Instances')
  const row = main.locator('tbody tr').filter({ hasText: 'services-web' })
  assert.match(await row.innerText(), /net0 · vmbr0 · VLAN 10/)
  assert.match(await row.innerText(), /10\.0\.2\.23\/24/)
  await page.getByLabel('Filtrer les instances').fill('10.0.2.23')
  assert.equal(await main.locator('tbody tr').count(), 1)
  await page.getByLabel('Filtrer les instances').fill('')
  await photo('instances')
  await click('Gérer services-web')
  await read.getByText('Double marquage VLAN', { exact: true }).filter({ visible: true }).waitFor()
  assert.doesNotMatch(await read.innerText(), /Bureau · OPNsense lan/)
  assert.match(await read.innerText(), /MAC absente/)
  await photo('ambiguity')
  delete network.rows[0].vlan_tag
  await click('Lire le réseau')
  await read.getByText('10.0.2.1', { exact: true }).waitFor()
  assert.equal(await read.locator('.network-card').count(), 2)
  assert.match(await read.innerText(), /10\.1\.1\.1/)
  assert.match(await read.innerText(), /Services · OPNsense opt1/)
  assert.match(await read.innerText(), /10\.0\.2\.23\/24/)
  await read.scrollIntoViewIfNeeded()
  await photo('ct')
  await page.setViewportSize({ width: 360, height: 720 })
  await read.locator('.network-card').last().scrollIntoViewIfNeeded()
  assert.ok(await read.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await photo('ct-mobile')
  await page.setViewportSize({ width: 1440, height: 940 })
  assert.equal(f.mock.requests.length, 0)
  await click('Fermer', page.getByRole('dialog'))
  assert.match(await row.innerText(), /10\.0\.2\.1\b/)
  await nav('Zones réseau')
  assert.match(await read.innerText(), /Relevé limité à CT 121/)
  assert.doesNotMatch(await main.innerText(), /Lecture indisponible|Double marquage VLAN/)
  const refreshed = page.waitForResponse((res) => res.url().endsWith('/api/ssh/inventory'))
  await click('Actualiser par SSH')
  await refreshed
  await read.locator('.network-facts').waitFor({ state: 'hidden' })
  assert.doesNotMatch(await main.innerText(), /10\.0\.2\.1\b|vmbr9/)
  await nav('Instances')
  await click('Gérer services-web')
  await click('Demander à Astra')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  f.mock.config.respond = (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (!outputs.length)
      return sse([completed([call('get_guest_network', { id: 121 }), call('list_networks', {})])])
    const result = JSON.parse(outputs[0].output)
    return finalText(result.addresses ? 'CT 121 · 10.0.2.23/24' : 'CT 121 · deux interfaces')
  }
  await ask('Quelle est l’adresse du CT et quelles sont ses zones ?')
  await page.getByLabel(/Autoriser Astra à lire/).check()
  const share = page.getByLabel(/Partager les adresses IP et MAC/)
  assert.equal(await share.isChecked(), false)
  await share.check()
  await page.getByLabel(/Inclure les noms du nœud/).check()
  assert.ok(await page.locator('.astra-checklist select').evaluate((s) => s.clientHeight < 50))
  await photo('sharing')
  await click('Envoyer avec lecture')
  await done(1)
  const trace = page.locator('.astra-trace').first()
  await trace.getByText(/Réseau de l’invité 121/).click()
  await trace.getByText('Résultat filtré pour le modèle').filter({ visible: true }).click()
  assert.match(await trace.innerText(), /10\.0\.2\.23\/24/)
  assert.doesNotMatch(await trace.textContent(), /private-setting|cipassword|fake-|demo\.invalid/)
  await photo('trace')
  await page.getByRole('button', { name: /Voir les données/ }).click()
  await share.uncheck()
  await click('Terminé')
  await ask('Et combien de cartes ?')
  // Keep the prior answer on screen but never resend it without consent.
  await page.getByText('CT 121 · deux interfaces', { exact: true }).waitFor()
  await done(2)
  assert.equal(await page.locator('.ai-question').count(), 2)
  assert.match(await page.locator('.ai-turn .ai-text').first().innerText(), /10\.0\.2\.23/)
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests.slice(2)),
    /10\.0\.2\.|10\.1\.1\.|aa:bb:|2001:db8|private-setting|cipassword|demo\.invalid/,
  )
  assert.equal(f.mock.requests.length, 4)
  assert.deepEqual(errors, [])
  assert.ok(network.requests.every((r) => r.method === 'GET'))
  console.log(
    'Réseaux · OPNsense de l’onglet, zones, CT, mobile, adresses, trace et retrait du partage vérifiés.',
  )
} catch (error) {
  await photo('error')
  console.error(errors)
  throw error
} finally {
  await browser.close()
  await f.close()
}
