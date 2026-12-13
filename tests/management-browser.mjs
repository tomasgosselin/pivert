import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { provisionFixture } from './provision-fixture.mjs'
import { appliance, login } from './appliance-fixture.mjs'
const f = await provisionFixture()
const fw = await appliance()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1370, height: 940 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const modal = page.getByRole('dialog')
  const main = page.locator('main')
  const button = (name, ctx = page) => ctx.getByRole('button', { name, exact: true })
  const click = (name, ctx) => button(name, ctx).click()
  const nav = (name) => click(name, page.locator('aside'))
  const field = (name, ctx = page) => ctx.getByLabel(name, { exact: true })
  const accept = () => page.once('dialog', (d) => d.accept())
  const shot = async (name, mobile = false) => {
    if (mobile) await page.setViewportSize({ width: 340, height: 795 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: '.reports/manage-' + name + '.png',
      animations: 'disabled',
      fullPage: true,
    })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    if (await modal.count())
      assert.ok(
        await modal.locator('.modal-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        name,
      )
    if (mobile) await page.setViewportSize({ width: 1370, height: 940 })
  }
  const launch = (x) => page.goto(x.base + '/#home?ssh=' + x.headers['x-pivert-ssh'])
  await f.request('inventory', f.profile)
  await launch(f)
  await click('Connecter et gérer')
  await button('Gérer services-web').waitFor()
  await shot('home')
  await click('Gérer services-web')
  assert.match(
    await modal.getByRole('link', { name: 'Proxmox VE' }).getAttribute('href'),
    /#v1:0:=lxc%2F121:/,
  )
  await shot('guest')
  await shot('guest-mobile', true)
  await click('Ressources', modal)
  await field('Cœurs', modal).fill('3')
  await field('Démarrer avec le nœud', modal).check()
  accept()
  await click('Appliquer les modifications', modal)
  await modal.getByText('Opération terminée').waitFor()
  assert.equal(f.state.cfg.cores, 3)
  await click('Réseau', modal)
  await field('VLAN', modal).fill('42')
  await shot('network')
  accept()
  await click('Appliquer le réseau', modal)
  await modal.getByText('Opération terminée').waitFor()
  assert.match(f.state.cfg.net0, /tag=42/)
  await click('Snapshots et clone', modal)
  await field('Nom du snapshot', modal).fill('avant-test')
  accept()
  await click('Créer un snapshot', modal)
  await modal.getByText('avant-test', { exact: true }).waitFor()
  await click('Fermer', modal)
  await click('Clé SSH de services-web')
  await click('Agent SSH', modal)
  await modal.getByRole('combobox', { name: 'Clé à autoriser' }).selectOption({ index: 2 })
  await field('Compte dans l’instance', modal).fill('deploy')
  await shot('key')
  await shot('key-mobile', true)
  accept()
  await click('Ajouter la clé publique', modal)
  await modal.getByText(/Clé ajoutée/).waitFor()
  accept()
  await click('Ajouter la clé publique', modal)
  await modal.getByText(/Clé déjà présente/).waitFor()
  assert.equal(f.state.keys.length, 1)
  await click('Fermer', modal)
  await click('Gérer vm-lab')
  accept()
  await click('Éteindre', modal)
  await button('Démarrer', modal).waitFor()
  accept()
  await click('Démarrer', modal)
  await button('Éteindre', modal).waitFor()
  await click('Clé SSH', modal)
  await field('Clé publique OpenSSH', modal).fill(
    'ssh-ed25519 ' + f.keys[0].getPublicSSH().toString('base64'),
  )
  accept()
  await click('Activer dans Proxmox', modal)
  await modal.getByText('L’agent répond').waitFor()
  assert.equal(f.state.cfg.agent, 'enabled=1')
  accept()
  await click('Ajouter la clé publique', modal)
  await modal.getByText(/Clé ajoutée/).waitFor()
  assert.ok(f.events.commands.at(-1).includes('qm guest exec'))
  await click('Fermer', modal)
  await click('Déployer une application', main)
  await click('Nouveau CT')
  await field('Nom de l’instance').fill('portal')
  await field('VLAN').fill('20')
  await shot('catalog')
  await shot('catalog-mobile', true)
  await click('Vérifier le plan')
  await click('Créer un CT', modal)
  await modal.getByText('Instance créée', { exact: true }).waitFor()
  await button('Gérer l’instance', modal).click()
  await modal.getByText('portal', { exact: true }).waitFor()
  await click('Fermer', modal)
  await nav('Instances')
  await button('Gérer portal').waitFor()
  await click('English')
  await click('Manage portal')
  await button('SSH key', modal).click()
  await shot('keys-en')
  await click('Close', modal)
  await page.goto('about:blank')
  await launch(fw)
  await nav('Règles OPNsense')
  await button('Créer le coffre').waitFor()
  await field('Adresse HTTPS d’OPNsense').fill(login.origin)
  await page.locator('input[name=api]').setInputFiles({
    name: 'apikey.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('key=' + login.key + '\nsecret=' + login.secret),
  })
  const pass = 'Management browser test vault'
  await field('Phrase du coffre').fill(pass)
  await field('Confirmer la phrase').fill(pass)
  fw.state.offline = true
  await click('Tester et se connecter')
  await main.getByText(/Accès enregistré dans le coffre chiffré/).waitFor()
  await main.getByText(/API de filtrage inaccessible/).waitFor()
  await shot('offline')
  await click('Verrouiller')
  await main.getByText(/1 accès enregistré/).waitFor()
  fw.state.offline = false
  await field('Phrase du coffre').fill(pass)
  await click('Déverrouiller')
  await click(login.origin)
  await field('Nom de la règle').fill('Web')
  await page.locator('select[name=iface]').selectOption('lan')
  await page.locator('select[name=action]').selectOption('pass')
  await field('Source · IPv4 / CIDR').fill('10.0.1.0/24')
  await field('Destination · IPv4 / CIDR').fill('10.0.2.20')
  await field('Port de destination').fill('443')
  await click('Vérifier la règle')
  await click('Créer la règle désactivée')
  await click('Activer la règle')
  await button('Appliquer et recharger', modal).waitFor()
  assert.equal(fw.state.writes[0].enabled, '0')
  await click('Appliquer et recharger', modal)
  await main.getByText(/Règle activée et pare-feu rechargé/).waitFor()
  assert.equal(fw.state.writes[0].enabled, '1')
  assert.ok(
    !(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes(login.secret),
  )
  assert.deepEqual(errors, [])
  console.log(
    'Administration · reconnexion, CT, VM, clés, réseau, catalogue et OPNsense validés sur serveurs fictifs.',
  )
} finally {
  await browser.close()
  await f.close()
  await fw.close()
}
