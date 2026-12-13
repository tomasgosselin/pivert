import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { astraFixture, call, completed, sse, finalText } from './astra-fixture.mjs'
import { login } from './appliance-fixture.mjs'
import { mockFilters, edit, allow } from './firewall-fixture.mjs'

const firewall = mockFilters(),
  f = await astraFixture(firewall.send)
firewall.configure(f)
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
page.setDefaultTimeout(9000)
const errors = []
page.on('pageerror', (e) => errors.push(e.stack ?? e.message))
const click = (name, root = page) => root.getByRole('button', { name, exact: true }).click()
const photo = (name) =>
  page.screenshot({ path: '.reports/firewall-' + name + '.png', animations: 'disabled' })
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
  await click('Pare-feu')
  const panel = page.locator('.guest-firewall')
  const entry = panel.locator('.fw-row').filter({ hasText: 'PASS' })
  await entry.locator('summary').click()
  assert.match(await entry.innerText(), /chargées dans PF pour ce repère · 2 · Paquets 9/)
  assert.match(await panel.innerText(), /Proxmox VE/)
  assert.match(await panel.innerText(), /règles historiques/)
  await photo('guest')
  await page.setViewportSize({ width: 360, height: 720 })
  await entry.scrollIntoViewIfNeeded()
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await photo('mobile')
  await page.setViewportSize({ width: 1440, height: 940 })
  await click('Désactiver', entry)
  const review = page.getByRole('dialog').filter({ hasText: 'Le rechargement OPNsense' })
  await review.getByText(/Le rechargement OPNsense/).waitFor()
  await photo('review')
  await click('Annuler', review)
  assert.deepEqual(firewall.writes, [])
  await click('Modifier', entry)
  await panel.getByLabel('Port destination').fill('8443')
  await click('Préparer le plan', panel)
  await review.getByText(/Le rechargement OPNsense/).waitFor()
  assert.deepEqual(firewall.writes, [])
  const refresh = page.waitForResponse((r) => r.url().endsWith('/api/ssh/inventory'))
  await click('Appliquer', review)
  await refresh
  await panel.getByText(/8443/).first().waitFor()
  assert.equal(firewall.rules[0].destination_port, '8443')
  await click('Nouvelle règle', panel.locator('.fw-level').first())
  const editor = panel.locator('.fw-editor')
  await editor.getByLabel('Source', { exact: true }).fill('10.0.0.4')
  await editor.getByLabel('Destination', { exact: true }).fill('@net0')
  await editor.getByLabel('Port destination').fill('6443')
  await click('Préparer le plan', editor)
  const guestPlan = page.getByRole('dialog').filter({ hasText: '6443' })
  await guestPlan
    .getByText(/10\.1\.1\.2/)
    .first()
    .waitFor()
  await click('Annuler', guestPlan)
  assert.equal(firewall.guest.length, 2)
  assert.deepEqual(firewall.writes, ['setRule', 'apply'])
  await click('Résumé')
  await click('Demander à Astra')
  await click('Continuer avec ChatGPT')
  await click('Compris')
  await page.getByLabel('Modèle ChatGPT').selectOption('test-model')
  f.mock.config.respond = (body) => {
    const outputs = body.input.filter((i) => i.type === 'function_call_output')
    if (!outputs.length) return sse([completed([call('inspect_firewall', { id: 121, page: 1 })])])
    if (outputs.length === 1) {
      const row = JSON.parse(outputs[0].output).rules.find((r) => r.origin === 'api')
      return sse([
        completed([
          call('prepare_firewall', {
            id: 121,
            steps: [edit('opnsense', 'disable', row.ref), edit('guest', 'create', '', allow)],
          }),
        ]),
      ])
    }
    const result = JSON.parse(outputs.at(-1).output)
    return finalText('Filtrage du CT 121 · ' + result.status)
  }
  await page
    .getByLabel('Question à l’assistant')
    .fill('Désactive la règle 8443 et ajoute une règle 5432 sur le CT 121.')
  await click('Envoyer à l’assistant')
  await page.getByLabel(/Autoriser Astra à lire/).check()
  await click('Envoyer avec lecture')
  const plan = page.getByRole('region', { name: 'Plan de pare-feu' })
  await plan.waitFor()
  assert.match(await plan.innerText(), /5432/)
  assert.equal(firewall.rules[0].enabled, '1')
  await photo('astra')
  await click('Appliquer', plan)
  await page.getByText('Filtrage du CT 121 · verified').waitFor()
  assert.equal(firewall.guest[0].dport, '5432')
  assert.equal(firewall.rules[0].enabled, '0')
  assert.doesNotMatch(
    JSON.stringify(f.mock.requests),
    /REDACT_ME|10\.1\.1\.2|demo.invalid|fake-transient-secret/,
  )
  assert.deepEqual(errors, [])
  await photo('outcome')
  console.log(
    'Pare-feu · fiche CT, mobile, création Proxmox annulée et modification OPNsense, approbation groupée avec Astra et relecture validées.',
  )
} catch (e) {
  await photo('issue')
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await f.close()
}
