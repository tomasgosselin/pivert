const { chromium } = require('playwright')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { mkdir } = require('node:fs/promises')
const assert = require('node:assert/strict')
async function run() {
  const { makeServer } = await import('../server/app.mjs')
  const { config } = await import('../server/pve.mjs')
  const { openProjects } = await import('../server/projects.mjs')
  const profile = config({
    id: crypto.randomUUID(),
    name: 'Atelier',
    node: 'pve',
    url: 'https://demo.invalid:8006',
    tokenEnv: 'PIVERT_TEST_TOKEN',
  })
  const server = makeServer({
    localAI: true,
    profiles: [profile],
    connect: () => async (path) => {
      if (path === '/cluster/resources')
        return [
          { type: 'node', node: 'pve', cpu: 0.21, mem: 500, maxmem: 1000, status: 'online' },
          { type: 'qemu', node: 'pve', name: 'test-vm', vmid: 123, cpu: 0.08, status: 'running' },
          { type: 'storage', node: 'pve', storage: 'ssd', maxdisk: 100, disk: 42, status: 'available' },
        ]
      if (path.endsWith('/config?current=1')) return { net0: 'bridge=vmbr0,tag=10' }
      throw Error('unavailable')
    },
    projectStore: () => openProjects(':memory:'),
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  server.unref()
  const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
  try {
    await mkdir('.reports', { recursive: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
    page.setDefaultTimeout(7500)
    const errors = []
    const requests = []
    page.on('pageerror', (e) => errors.push(e.message))
    let offline = true
    page.on('request', (req) => {
      requests.push(new URL(req.url()).pathname)
      if (offline && /^https?:/.test(req.url())) errors.push('unexpected external request')
    })
    const button = (name, target = page) =>
      target.getByRole('button', { name, exact: typeof name === 'string' })
    const dialog = page.getByRole('dialog')
    const photo = (name) =>
      page.screenshot({ path: '.reports/' + name + '.png', animations: 'disabled' })
    const narrow = async () => {
      await page.setViewportSize({ width: 320, height: 900 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Parc mobile',
      )
    }
    await page.goto(pathToFileURL(resolve('dist/PiVErt.html')).href + '#projects')
    await button('Charger le parc fictif').click()
    const articles = page.locator('article.pv-row')
    await articles.nth(2).waitFor()
    await page.reload()
    await articles.nth(2).waitFor()
    await page.evaluate(() => document.fonts.ready)
    await photo('fleet')
    await button('Versions · 14', articles.filter({ hasText: 'Démo · Services web' })).click()
    const change = dialog
      .getByRole('row')
      .filter({ hasText: 'CT 102 · portail · net0' })
      .filter({ hasText: 'VLAN' })
    await change.waitFor()
    assert.deepEqual((await change.locator('td').allTextContents()).slice(1), ['VLAN', '20', '10'])
    await button('Fermer', dialog).click()
    await button('Interconnexions').click()
    await page.locator('.pv-host').nth(1).waitFor()
    await page.getByLabel('Segment commun').selectOption({ index: 1 })
    assert.equal(await page.locator('.pv-branch').count(), 2)
    await page.locator('.pv-guest').first().waitFor()
    await photo('network')
    await button('Activer le thème clair').click()
    await photo('network-light')
    await narrow()
    await photo('network-mobile')
    await page.locator('.pv-host').first().click()
    await page.getByText(/Démo · Services web · r14/).waitFor()
    await page.setViewportSize({ width: 1440, height: 940 })
    await page.goto(pathToFileURL(resolve('dist/PiVErt.html')).href + '#projects')
    await button('Versions · 14').first().click()
    await dialog.getByLabel('Indicateur').selectOption('cpu')
    await dialog.getByLabel('Référence').selectOption('1')
    await dialog.getByText('r1', { exact: true }).first().waitFor()
    await dialog.locator('table tbody tr').first().waitFor()
    await photo('revisions')
    await button('Fermer', dialog).click()
    await button(/^Audit ·/)
      .first()
      .click()
    await dialog.getByText('Personnaliser les contrôles').click()
    await dialog.getByLabel(/VLAN autorisés/).fill('10,30')
    await button('Enregistrer les contrôles', dialog).click()
    await button('Versions · 15').waitFor()
    await button(/^IPAM ·/)
      .first()
      .click()
    await dialog.getByLabel('Sous-réseau CIDR').fill('2001:db8:1::/64')
    await dialog.getByLabel('IP', { exact: true }).fill('2001:db8:1::2')
    await dialog.getByLabel('Nom ou service').fill('v6-test')
    await button('Ajouter au plan', dialog).click()
    await button('Enregistrer le plan', dialog).click()
    await button('Versions · 16').waitFor()
    await page.reload()
    await button(/^IPAM ·/)
      .first()
      .click()
    await dialog.getByText('2001:db8:1::2', { exact: true }).waitFor()
    await button('Fermer', dialog).click()
    await narrow()
    assert.deepEqual(errors, [])
    offline = false
    await page.setViewportSize({ width: 1366, height: 900 })
    await page.goto('http://127.0.0.1:' + server.address().port + '/#projects')
    await button('Connexions et alertes').click()
    await button('Mesures en direct').click()
    await dialog.getByText('21.0%').waitFor()
    await dialog.getByText('42.0%').waitFor()
    await dialog.getByText('test-vm').waitFor()
    await button('Fermer', dialog).click()
    await button('Actualiser le relevé').click()
    await button('Actualiser le relevé').waitFor()
    await button('Inventaires').click()
    await button('Versions · 1').waitFor()
    assert.ok(requests.includes('/api/projects/overview'))
    assert.ok(!requests.includes('/api/projects/' + profile.id + '/1'))
    const mark = requests.length
    await Promise.all([page.waitForResponse('**/api/projects/index'), button('Actualiser').click()])
    assert.deepEqual(
      requests.slice(mark).filter((path) => path.startsWith('/api/projects')),
      ['/api/projects/index'],
    )
    await page.locator('.pv-health summary').click()
    await page
      .locator('.pv-health')
      .getByText(/test-vm/)
      .waitFor()
    await button('Assistant').click()
    await page.getByText('IA locale uniquement', { exact: true }).waitFor()
    assert.ok(!requests.some((url) => url.startsWith('/api/assistant/')))
    assert.deepEqual(errors, [])
    console.log('Fleet OK · 42 offline revisions, maps, policy, IPv6, mock PVE live reporting')
  } finally {
    await browser.close()
    server.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
