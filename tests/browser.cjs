const { chromium } = require('playwright')
const { mkdir } = require('node:fs/promises')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')

async function test() {
  await mkdir('.reports', { recursive: true })
  const browser = await chromium.launch({
    channel: process.env.PVE_MANAGER_BROWSER || 'chrome',
    headless: true,
  })
  try {
    const { makeServer } = await import('../server/app.mjs')
    const { fakeOpenAI } = await import('./fake-openai.mjs')
    const fixture = await fakeOpenAI()
    const server = makeServer({ getConfig: () => null, assistant: fixture.assistant })
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
    server.unref()
    const base = 'http://127.0.0.1:' + server.address().port
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'fr-BE' })
    await page.context().route('https://**/*', async (route) => {
      const url = route.request().url()
      if (!url.startsWith('https://auth.openai.com/api/accounts/authorize?')) return route.abort()
      return route.fulfill({ status: 302, headers: { location: fixture.authorize(url).href } })
    })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    const button = (name, ctx = page) => ctx.getByRole('button', { name, exact: true })
    const modal = page.getByRole('dialog')
    const snap = async (name) => {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: '.reports/' + name + '.png' })
    }
    const click = (name) => button(name, modal).click()
    const go = async (name) => {
      await page.locator('nav').getByRole('button', { name, exact: true }).click()
    }
    const confirm = () => click('Appliquer à la démo')
    const checkBrand = async () => {
      assert.equal(await page.title(), 'PiVErt')
      assert.equal((await button('Pili').textContent()).trim(), 'Pili')
      const wordmark = page.locator('.brand .wordmark')
      assert.equal(await wordmark.textContent(), 'PiVErt')
      assert.equal((await wordmark.locator('span').allTextContents()).join(''), 'PVE')
      await page.locator('.brand img').evaluate((logo) => logo.decode())
    }
    await page.goto(base)
    await page.getByText('Choisis ton hôte Proxmox').waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /pve-01|pve-atelier/)
    const example = async () => {
      await go('Exploration')
      await button('Nouvelle carte').click()
      await click('Reprendre l’exemple')
    }
    await button('Ouvrir la simulation').click()
    await page.getByText('Topologie réseau', { exact: true }).waitFor()
    await checkBrand()
    await snap('dashboard')
    await button('Quitter la simulation').click()
    await example()
    await go('Stockages')
    await page.getByLabel('Taille (Gio)').fill('150')
    await page.getByText('Espace insuffisant', { exact: true }).waitFor()
    await page.getByText('Capacité suffisante', { exact: true }).waitFor()
    await page.getByLabel('Taille (Gio)').blur()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(200)
    await snap('storage')
    await page.setViewportSize({ width: 320, height: 780 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Storage mobile',
    )
    await page.setViewportSize({ width: 1440, height: 960 })
    await button('English').click()
    await button('Pili').click()
    const pili = page.getByRole('dialog', { name: 'Pili, your PiVErt assistant' })
    await pili.getByRole('heading', { name: 'Pili', exact: true }).waitFor()
    await pili.getByRole('textbox', { name: 'Question for Pili' }).waitFor()
    assert.equal(await pili.getByPlaceholder('Ask Pili…').count(), 1)
    await button('Send to Pili', pili).waitFor()
    await button('Close Pili', pili).click()
    await page.getByLabel('Target').selectOption('images')
    assert.equal(await page.getByLabel('Size (GiB)').inputValue(), '150')
    await go('Host firewall')
    await page.getByText('Default policies').waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    await snap('firewall-en')
    await page.setViewportSize({ width: 320, height: 780 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Firewall mobile',
    )
    await page.setViewportSize({ width: 1440, height: 960 })
    await go('Discovery')
    await button('Import report').waitFor()
    await button('Open simulation').click()
    await page.getByText('Network topology', { exact: true }).waitFor()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(200)
    await snap('dashboard-en')
    await button('Deploy').click()
    await modal.getByRole('button', { name: /Nginx/ }).click()
    await modal.getByLabel('Service name').fill('web-internal')
    await click('Network access')
    await click('Review plan')
    assert.match(await modal.innerText(), /Deny other sources on TCP/)
    assert.doesNotMatch(await modal.innerText(), /passerelle|Créer|Gio|étape/i)
    await click('Close')
    await button('Français').click()
    await page.reload()
    await button('Activer le thème clair').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await button('Activer le thème clair').click()
    await page.reload()
    await button('Activer le thème sombre').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await snap('theme-clair')
    await button('Activer le thème sombre').click()
    for (const width of [1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      if ([1280, 390, 1024].includes(width)) await snap('overview-' + width)
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Largeur ' + width,
      )
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    await button('Déployer').click()
    await modal.getByRole('button', { name: /Nginx/ }).click()
    await snap('config')
    await modal.getByLabel('Nom du service').fill('vitrine-01')
    await click('Accès réseau')
    await modal.getByRole('checkbox', { name: /Management/ }).check()
    await click('Instances')
    await modal.getByRole('checkbox', { name: /caddy-proxy/ }).check()
    await snap('sources')
    await click('Voir le plan')
    assert.match(await modal.innerText(), /entrée Management/)
    await snap('plan')
    await confirm()
    await page.reload()
    await button('vitrine-01').click()
    await click('Modifier')
    await modal.getByLabel('Zone réseau').selectOption('apps')
    await click('Accès réseau')
    await click('Voir le plan')
    assert.match(await modal.innerText(), /entrée Web/)
    await confirm()
    await go('Topologie')
    await snap('map')
    await go('Catalogue')
    await snap('catalog')
    await go('Règles d’accès')
    await snap('access')
    await go('Zones réseau')
    await button('Nouvelle zone').click()
    await modal.getByLabel('Nom de la zone').fill('Labo')
    await click('Voir le plan')
    await confirm()
    await go('Topologie')
    await page.waitForTimeout(300)
    await snap('map-five')
    await button('vitrine-01').dragTo(button('Explorer la zone Labo'))
    assert.match(await modal.innerText(), /Plan de déplacement/)
    assert.match(await modal.innerText(), /VLAN 50/)
    await snap('move')
    await confirm()
    await page.setViewportSize({ width: 980, height: 940 })
    await page.waitForTimeout(300)
    await snap('map-multi')
    await page.setViewportSize({ width: 1366, height: 900 })
    await go('Instances')
    await button('vitrine-01').click()
    await click('Supprimer')
    await click('Supprimer de la démo')
    await go('Historique')
    await page.getByText('Suppression de vitrine-01', { exact: true }).waitFor()
    await button('Quitter la simulation').click()
    await go('Connexion SSH')
    await page.getByText('Le fichier host.local.json est facultatif.').waitFor()
    await snap('ssh')
    await example()
    await page.getByRole('status').waitFor({ state: 'hidden', timeout: 5500 })
    await page.waitForTimeout(200)
    await snap('exploration')
    await button('Pili').click()
    const login = button('Continuer avec ChatGPT')
    await login.waitFor()
    await page.getByRole('dialog', { name: 'Pili, l’assistante de PiVErt' }).waitFor()
    await page.getByPlaceholder('Pose une question à Pili…').waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-oai-siwc-button]').disabled)
    await snap('assistant')
    const see = page.getByRole('button', { name: /Voir les données/ })
    await see.click()
    const payload = async () => JSON.parse(await page.locator('.ai-json').textContent())
    assert.ok(!(await page.locator('.ai-json').textContent()).includes('caddy'))
    assert.equal((await payload()).context.machines[1][0], 'M2')
    await snap('data')
    const names = page.getByLabel(/Inclure les noms/)
    await names.check()
    assert.equal((await payload()).context.machines[1][1], 'caddy')
    await names.uncheck()
    const share = page.getByLabel(/Joindre la carte/)
    await share.uncheck()
    assert.equal((await payload()).context, null)
    await share.check()
    await button('Terminé').click()
    await button('Comment réorganiser ces zones ?').click()
    assert.equal(fixture.calls.length, 0)
    await login.click()
    await button('Compris').click({ timeout: 10000 })
    const models = page.getByLabel('Modèle ChatGPT')
    await page.waitForFunction(
      () => document.querySelector('.ai-settings select')?.value === 'test-mini',
    )
    assert.equal(await models.locator('option').count(), 2)
    assert.ok(await page.getByLabel('Mode éco').isChecked())
    await models.selectOption('test-model')
    assert.equal(await page.evaluate(() => localStorage.getItem('pve-manager.model')), 'test-model')
    await button('Envoyer à Pili').click()
    await button('Simuler sur la carte').waitFor()
    await page.locator('.ai-legend').getByText('M2 · caddy', { exact: true }).waitFor()
    assert.equal(fixture.requests.length, 1)
    assert.match(fixture.requests[0].instructions, /^Tu es Pili,/)
    assert.equal((await page.locator('.ai-reply').innerText()).trim(), 'Pili')
    assert.ok(!JSON.stringify(fixture.requests).includes('caddy'))
    await snap('proposal')
    await button('Simuler sur la carte').click()
    const target = page.locator('.lane').filter({ hasText: 'Applications' })
    await target.getByText('caddy', { exact: true }).waitFor()
    await button('Annuler la simulation').click()
    await target.getByText('caddy', { exact: true }).waitFor({ state: 'hidden' })
    await see.click()
    assert.equal((await payload()).history.length, 2)
    assert.ok(!JSON.stringify((await payload()).history).includes('caddy'))
    await share.uncheck()
    assert.equal((await payload()).history.length, 0)
    await button('Terminé').click()
    await page.reload()
    await button('Pili').click()
    await page.waitForFunction(
      () => document.querySelector('.ai-settings select')?.value === 'test-model',
    )
    await button('Déconnecter ChatGPT').click()
    await login.waitFor()
    await button('Fermer Pili').click()
    await example()
    await button('Identifier la VM').click()
    await click('Confirmer le rôle')
    await button('Classer caddy net0').dragTo(page.locator('.lane').filter({ hasText: 'Applications' }))
    await page.getByRole('button', { name: /Comparaison/ }).click()
    await page.getByText('Écart', { exact: true }).waitFor()
    await snap('comparison')
    await page.getByRole('button', { name: /Points à vérifier/ }).click()
    await page.getByText(/unprivileged=0/).waitFor()
    await page.getByText(/firewall=0/).waitFor()
    await snap('checks')
    await button('Nouvelle carte').click()
    await click('Partir de zéro')
    await button('Ajouter une zone').click()
    await modal.getByLabel('Nom de la zone').fill('Sites')
    await click('Enregistrer la zone')
    await button('Importer un relevé').click()
    const report = {
      format: 'pve-manager-inventory-v1',
      name: 'pve-local',
      storage: [
        {
          storage: 'data-home',
          type: 'zfspool',
          enabled: true,
          active: true,
          shared: false,
          content: 'rootdir',
          used: 2 ** 30,
          total: 4 * 2 ** 30,
          cached: true,
        },
      ],
      firewall: { host: false, ipv4: { policies: { INPUT: 'DROP' }, rules: 0 } },
      guests: [
        {
          id: 220,
          kind: 'CT',
          name: 'service-test',
          disks: [{ slot: 'rootfs', storage: 'data-home' }],
          ports: [{ nic: 'net0', bridge: 'vmbr0', tag: 10, firewall: false, trunk: false }],
        },
      ],
    }
    await modal.getByLabel('Fichier du relevé').setInputFiles({
      name: 'sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(report)),
    })
    await snap('import')
    await click('Tracer la carte')
    await page.locator('.lane').filter({ hasText: 'Sites' }).getByText('service-test').waitFor()
    await go('Stockages')
    await page.getByText('Libre estimé', { exact: true }).waitFor()
    assert.match(await page.locator('.host-caption').innerText(), /pve-local/)
    await page.getByText('3 Gio', { exact: true }).waitFor()
    await page.getByText('Disques identifiés · 1').click()
    await page.getByText(/service-test · rootfs/).waitFor()
    await go('Pare-feu hôte')
    await page.getByText('DROP', { exact: true }).waitFor()
    assert.equal(await page.getByText('Non lu', { exact: true }).count(), 2)
    await go('Exploration')
    await button('Pili').click()
    await see.click()
    assert.equal((await payload()).context, null)
    await share.check()
    const first = (await payload()).context.machines[0]
    assert.equal(first.ref ?? first[0], 'M1')
    assert.ok(!JSON.stringify(await payload()).includes('service-test'))
    await button('Terminé').click()
    await button('Fermer Pili').click()
    await page.reload()
    await button('Ajouter une zone').waitFor()
    assert.equal(await page.getByText('service-test').count(), 0)
    for (const width of [1024, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      if (width === 390) await snap('explore-mobile')
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Exploration ' + width,
      )
      await button('Pili').click()
      await login.waitFor()
      if (width === 390) await snap('assistant-mobile')
      assert.ok(await page.locator('.ai-thread').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await see.click()
      await button('Terminé').click()
      await button('Fermer Pili').click()
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    await button('Ouvrir la simulation').click()
    await page.setViewportSize({ width: 390, height: 844 })
    await button('Déployer').click()
    await modal.getByRole('button', { name: /Nginx/ }).click()
    await click('Accès réseau')
    await click('Voir le plan')
    await snap('mobile-plan')
    await confirm()
    const external = []
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) external.push(req.url())
    })
    await page.goto(pathToFileURL(resolve('dist/PiVErt.html')).href)
    await button('Menu').click()
    await button('Ouvrir la simulation').click()
    await page.getByText('Topologie réseau', { exact: true }).waitFor()
    await checkBrand()
    assert.match(
      await page.locator('link[rel="icon"]').getAttribute('href'),
      /^data:image\/svg\+xml;base64,/,
    )
    await button('Pili').click()
    await page.getByText('Version hors ligne', { exact: true }).waitFor()
    await button('Fermer Pili').click()
    await button('Déployer').click()
    await modal.getByRole('button', { name: /Nginx/ }).click()
    await click('Accès réseau')
    await click('Voir le plan')
    await confirm()
    await button('nginx-01').click()
    await modal.getByLabel('Fermer').click()
    await page.goto(pathToFileURL(resolve('dist/PiVErt.html')).href + '#ssh')
    await page.getByText(/entièrement hors ligne/).waitFor()
    await button('Explorer un relevé hors ligne').click()
    await button('Importer un relevé').click()
    await click('Dans le terminal Proxmox')
    await modal
      .locator('pre')
      .getByText(/python3 -I -B/)
      .waitFor()
    await modal.locator('textarea').fill(
      JSON.stringify([
        { type: 'node', node: 'pve-test' },
        { type: 'lxc', node: 'pve-test', vmid: 103, name: 'ct-test' },
      ]),
    )
    await click('Vérifier le JSON')
    await click('Tracer la carte')
    await page.getByText('ct-test', { exact: true }).waitFor()
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    console.log('Parcours complet validé sur hôte de test éphémère, sans SSH.')
  } finally {
    await browser.close()
  }
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
