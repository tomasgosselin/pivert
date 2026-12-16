import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { piliFixture } from './pili-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { moveFixture, simulate, args } from './move-fixture.mjs'

const firewall = moveFixture(),
  f = await piliFixture(firewall.send)
firewall.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (e) => errors.push(e.stack ?? e.message))
const click = (name, root = page) => root.getByRole('button', { name, exact: true }).click()
const photo = (name) =>
  page.screenshot({ path: '.reports/move-' + name + '.png', animations: 'disabled' })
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
    (r) => r.url().endsWith('/api/ssh/activate') && r.postDataJSON().access,
  )
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await click('Connecter et gérer')
  const tab = (await activation).headers()['x-pivert-tab']
  const connection = await page.request.post(f.base + '/api/opnsense/connect', {
    headers: { ...f.headers, 'x-pivert-tab': tab },
    data: login,
  })
  assert.equal(connection.status(), 200)
  await click('Gérer services-web')
  await click('Déplacer entre zones')
  const form = page.locator('.move-form')
  const selection = form.getByLabel('Zone de destination')
  await selection.selectOption({ label: 'Services · vmbr0 · VLAN 20' })
  await form.getByLabel('IPv4', { exact: true }).fill('10.0.2.42')
  await form.scrollIntoViewIfNeeded()
  await photo('guest')
  await page.setViewportSize({ width: 360, height: 720 })
  await form.scrollIntoViewIfNeeded()
  await photo('mobile')
  assert.ok(await form.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1440, height: 940 })
  await click('Préparer le déplacement', form)
  const review = page.getByRole('dialog').filter({ hasText: '10.0.2.42' })
  await review.getByText('10.0.2.42/24', { exact: true }).waitFor()
  await photo('review')
  await click('Annuler', review)
  assert.deepEqual(firewall.writes, [])
  await click('Fermer le déplacement')
  await click('Demander à Pili')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  let revised = false
  f.mock.config.respond = (body) => simulate(body, revised ? { ...args, ipv4: '10.0.2.45' } : args)
  await page.getByLabel('Question à Pili').fill('Déplace le CT 121 dans Services.')
  await click('Envoyer à Pili')
  await page.getByLabel(/Autoriser Pili à lire/).check()
  await click('Envoyer avec lecture')
  const plan = page.getByRole('region', { name: 'Plan de déplacement' })
  await plan.getByText('10.0.2.2/24', { exact: true }).waitFor()
  await photo('pili')
  await plan.getByLabel('Modifier la demande').fill('Finalement, utilise plutôt 10.0.2.45.')
  assert.equal(await plan.getByRole('button', { name: 'Appliquer' }).isDisabled(), true)
  revised = true
  await click('Annuler ce plan et recalculer', plan)
  await plan.getByText('10.0.2.45/24', { exact: true }).waitFor()
  assert.equal(
    await page.locator('.ai-question').last().textContent(),
    'Déplace le CT 121 dans Services.\nFinalement, utilise plutôt 10.0.2.45.',
  )
  assert.match(JSON.stringify(f.mock.requests.at(-1)), /Finalement, utilise plutôt/)
  assert.deepEqual(firewall.writes, [])
  await plan.getByText('Effets possibles sur les accès', { exact: false }).scrollIntoViewIfNeeded()
  await photo('access')
  const refresh = page.waitForResponse((r) => r.url().endsWith('/api/ssh/inventory'))
  const zones = page.waitForResponse((r) => r.url().endsWith('/api/ssh/network') && r.ok())
  const rules = page.waitForResponse((r) => r.url().endsWith('/api/ssh/firewall') && r.ok())
  await click('Appliquer', plan)
  await page.getByText('Résultat du déplacement · verified').waitFor()
  await Promise.all([refresh, zones, rules])
  assert.equal(firewall.writes.filter((v) => v === 'ct').length, 1)
  assert.equal(firewall.aliases[0].content, '10.0.2.45')
  assert.equal(firewall.guest[2].dest, '10.0.2.45')
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests),
    /REDACT_ME|10\.1\.1\.2|demo.invalid|fake-transient-secret|private-setting/,
  )
  assert.deepEqual(errors, [])
  await page.locator('.pili-outcome[data-status=verified]').scrollIntoViewIfNeeded()
  await photo('outcome')
  console.log(
    'Déplacement · fiche, écran étroit, annulation, nouvelle demande dans Pili, décision unique et actualisation des trois relevés vérifiées.',
  )
} catch (e) {
  await photo('issue')
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await f.close()
}
