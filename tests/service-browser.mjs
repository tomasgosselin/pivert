import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { serviceFixture } from './service-fixture.mjs'
import { login } from './appliance-fixture.mjs'

const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
await mkdir('.reports', { recursive: true })
async function scenario(recover) {
  const f = await serviceFixture()
  const page = await browser.newPage({ viewport: { width: 1370, height: 940 } })
  page.setDefaultTimeout(10500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const modal = page.getByRole('dialog')
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const field = (name, root = page) => root.getByLabel(name, { exact: true })
  const shot = async (name, mobile = false) => {
    if (mobile) await page.setViewportSize({ width: 340, height: 780 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: '.reports/service-' + name + '.png',
      fullPage: true,
      animations: 'disabled',
    })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    if (await modal.count())
      assert.ok(
        await modal.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        name,
      )
    if (mobile) await page.setViewportSize({ width: 1370, height: 940 })
  }
  try {
    if (recover) {
      await f.setup()
      f.fw.rejectAt = 2
    }
    await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
    await click('Connecter et gérer')
    await button('Gérer services-web').waitFor()
    await click('Déployer une application', page.locator('main'))
    await click('Nginx')
    if (recover) {
      await field('Phrase du coffre').fill(f.password)
      await click('Déverrouiller')
    } else {
      await click('Connecter OPNsense pour les accès entre réseaux')
      await field('Adresse HTTPS d’OPNsense').fill(login.origin)
      await field('Fichier API OPNsense').setInputFiles({
        name: 'apikey.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('key=' + login.key + '\nsecret=' + login.secret),
      })
      await field('Phrase du coffre').fill(f.password)
      await field('Confirmer la phrase').fill(f.password)
      await click('Enregistrer et connecter OPNsense')
    }
    await button('Bureau · 10.0.1.0/24').waitFor()
    await field('Nom du CT').fill('portal')
    await page
      .getByRole('combobox', { name: 'Zone réseau', exact: true })
      .selectOption({ label: 'Web · vmbr0 · VLAN 20' })
    await page.getByRole('combobox', { name: 'Machine existante', exact: true }).selectOption('121')
    await page.getByText('services-web · 10.0.1.12', { exact: true }).waitFor()
    await click('VPN · 10.0.3.0/24')
    await click('Toute la zone du CT')
    if (!recover) {
      await shot('catalog')
      await shot('mobile', true)
    }
    await click('Vérifier le déploiement')
    await button('Déployer et appliquer', modal).waitFor()
    assert.match(await modal.innerText(), /OPNsense · Bureau/)
    assert.deepEqual(f.fw.events, [])
    if (!recover) {
      await shot('review')
      await shot('review-mobile', true)
      await click('Modifier', modal)
      await click('Vérifier le déploiement')
    }
    await click('Déployer et appliquer', modal)
    if (recover) {
      await button('Reprendre sur ce CT', modal).waitFor({ timeout: 30000 })
      assert.equal(f.fw.start, 0)
      assert.equal(f.fw.rules.size, 0)
      await shot('retry')
      f.fw.rejectAt = 0
      await click('Reprendre sur ce CT', modal)
    }
    await modal.getByText('Application déployée', { exact: true }).waitFor({ timeout: 30000 })
    await modal.getByText('10.0.2.21:80', { exact: true }).waitFor()
    await button('Gérer l’instance', modal).waitFor()
    assert.equal(f.fw.start, 1)
    assert.equal(f.fw.rules.size, 2)
    assert.equal(f.fw.ingress.length, 3)
    assert.match(f.fw.net, /tag=20/)
    assert.equal(f.fw.events.filter((x) => x === 'ct').length, 1)
    if (!recover) await shot('done')
    await click('Gérer l’instance', modal)
    await modal.getByText('portal', { exact: true }).waitFor()
    await click('Fermer', modal)
    await click('English')
    await button('Deploy an app').waitFor()
    assert.ok(
      !(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(
        login.secret,
      ),
    )
    assert.deepEqual(errors, [])
  } catch (e) {
    await page.screenshot({ path: '.reports/service-error.png', fullPage: true })
    console.log((await page.locator('body').innerText()).slice(-1020))
    throw e
  } finally {
    await page.close()
    await f.close()
  }
}
try {
  await scenario(false)
  await scenario(true)
  console.log(
    'Déploiement · CT, Docker, 3 accès Proxmox, 2 règles OPNsense, récupération, FR/EN et mobile validés sur serveurs éphémères.',
  )
} finally {
  await browser.close()
}
