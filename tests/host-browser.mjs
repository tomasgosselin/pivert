import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fixture } from './ssh-fixture.mjs'
import { reportCommand } from '../src/host.ts'

const f = await fixture()
const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  await mkdir('.reports', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const nav = (name) => click(name, page.locator('aside'))
  const modal = page.getByRole('dialog')
  const main = page.locator('main')
  const photo = (name) =>
    page.screenshot({ path: '.reports/host-' + name + '.png', animations: 'disabled' })
  const mobile = async (name) => {
    await page.setViewportSize({ width: 320, height: 860 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    await photo(name + '-mobile')
    await page.setViewportSize({ width: 1440, height: 960 })
  }
  await page.goto(f.base)
  await page.getByText('Ouvre le lien privé du lanceur').waitFor()
  await page.goto(f.base + '/#home?ssh=' + f.headers['x-pivert-ssh'])
  await page.getByText('Choisis ton hôte Proxmox').waitFor()
  await photo('start')
  await mobile('start')
  await nav('Connexion SSH')
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  await fill('Hôte Proxmox', f.target.host)
  await fill('Port SSH', String(f.target.port))
  await fill('Compte Linux', f.target.user)
  await fill('VM OPNsense', '100')
  await fill('Empreinte Ed25519 du serveur', f.target.hostKey)
  await click('Lister les clés de l’agent')
  await page.getByLabel('Clé à utiliser').selectOption({ index: 1 })
  await page.getByLabel('Relevé détaillé par SSH').check()
  await click('Coffre')
  await click('Agent SSH')
  await page.getByLabel('Clé à utiliser').selectOption({ index: 1 })
  assert.ok(await page.getByLabel('Relevé détaillé par SSH').isChecked())
  f.auth.users = [f.keys[0]]
  const inventory = {
    format: 'pve-manager-inventory-v1',
    name: 'pve-lab',
    metrics: { status: 'online', cpu: 0.21, mem: 10 * 2 ** 30, maxmem: 32 * 2 ** 30, maxcpu: 8 },
    firewall: { datacenter: false, host: true, ipv4: { policies: { INPUT: 'DROP' }, rules: 31 } },
    storage: [
      {
        storage: 'ssd-lab',
        type: 'zfspool',
        used: 2 ** 30,
        total: 3 * 2 ** 30,
        active: true,
        cached: true,
        enabled: true,
      },
    ],
    guests: Array.from({ length: 16 }, (_, i) => ({
      name: ['gateway-lab', 'atlas-lab', 'web-lab'][i] ?? 'app-' + i,
      id: 100 + i,
      kind: i % 4 === 0 ? 'VM' : 'CT',
      metrics: { status: i < 13 ? 'running' : 'stopped', cpu: i / 100, mem: 2 ** 28, maxmem: 2 ** 30 },
      disks: [{ slot: 'rootfs', storage: 'ssd-lab' }],
      ports: [{ nic: 'net0', bridge: 'vmbr0', tag: ((i % 3) + 1) * 10, trunk: false, firewall: false }],
    })),
  }
  f.auth.output = JSON.stringify(inventory)
  await click('Connecter le nœud')
  await button('Gérer atlas-lab').waitFor()
  assert.deepEqual(f.events.commands, [reportCommand])
  await nav('Vue d’ensemble')
  await button('atlas-lab').waitFor()
  assert.match(await main.innerText(), /4 VM · 12 CT/)
  assert.match(await main.innerText(), /21\s*%/)
  assert.doesNotMatch(await page.locator('body').innerText(), /pve-01|pve-atelier|caddy-proxy/)
  assert.equal(await main.getByRole('button', { name: 'Déployer', exact: true }).count(), 0)
  await main.getByRole('button', { name: 'Déployer une application', exact: true }).waitFor()
  await photo('overview')
  await mobile('overview')
  await nav('Instances')
  assert.equal(await main.locator('tbody tr').count(), 16)
  await fill('Filtrer les instances', 'VLAN 20')
  assert.equal(await main.locator('tbody tr').count(), 5)
  await click('atlas-lab')
  await modal.getByText('ssd-lab').waitFor()
  await click('Console Proxmox', modal)
  await main.getByRole('link', { name: 'Ouvrir la console' }).waitFor()
  assert.equal(
    await main.getByRole('link', { name: 'Ouvrir la console' }).getAttribute('href'),
    'https://127.0.0.1:8006/?console=lxc&xtermjs=1&node=pve-lab&vmid=101',
  )
  await page.getByLabel('Console à ouvrir').selectOption('100')
  assert.equal(
    await main.getByRole('link', { name: 'Ouvrir la console' }).getAttribute('href'),
    'https://127.0.0.1:8006/?console=kvm&novnc=1&node=pve-lab&vmid=100',
  )
  await nav('Instances')
  await click('atlas-lab')
  await click('Fermer', modal)
  await mobile('instances')
  await nav('Topologie')
  assert.equal(await main.locator('.pv-branch').count(), 3)
  assert.equal(await main.locator('.pv-guest').count(), 16)
  await photo('topology')
  await mobile('topology')
  await nav('Zones réseau')
  assert.equal(await main.locator('tbody tr').count(), 3)
  await nav('Stockages')
  await main.getByText('ssd-lab', { exact: true }).waitFor()
  await nav('Pare-feu hôte')
  await main.getByText('DROP').waitFor()
  await nav('Exploration')
  await main.getByText('OPNsense · VM 100').waitFor()
  assert.match(await main.innerText(), /0 à classer/)
  await page.keyboard.press('Control+k')
  await modal.locator('input').fill('atlas-lab')
  await modal.getByRole('button', { name: /atlas-lab/ }).waitFor()
  await modal.locator('input').press('Enter')
  await photo('search')
  await modal.getByText('vmbr0 · VLAN 20').waitFor()
  await click('Fermer', modal)
  await nav('Ouvrir la simulation')
  await button('Déployer').waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /pve-lab|atlas-lab/)
  await nav('Hôte et mode de connexion')
  await modal.getByRole('button', { name: /pve-lab/ }).click()
  await button('atlas-lab').waitFor()
  assert.equal(f.events.commands.length, 1)
  inventory.metrics.cpu = 0.37
  f.auth.output = JSON.stringify(inventory)
  await click('Actualiser par SSH')
  await main.getByText(/37\s*%/).waitFor()
  f.auth.output = JSON.stringify([
    { type: 'node', node: 'pve-lab' },
    { type: 'lxc', node: 'pve-lab', vmid: 101, name: 'atlas-lab' },
  ])
  await click('Actualiser par SSH')
  await page.getByText(/Le relevé précédent reste affiché/).waitFor()
  await main.getByText(/37\s*%/).waitFor()
  assert.match(await main.innerText(), /4 VM · 12 CT/)
  await click('Enregistrer', main)
  await fill('Nom du projet', 'Atelier 16')
  await click('Enregistrer', modal)
  await main.getByText(/Atelier 16 · r1/).waitFor()
  await nav('Connexion SSH')
  assert.ok(await page.getByLabel('Relevé détaillé par SSH').isChecked())
  await click('Connecter le nœud')
  await main.getByText(/La carte détaillée reste active/).waitFor()
  assert.equal(await button('Actualiser la carte active').count(), 0)
  await nav('Vue d’ensemble')
  await button('atlas-lab').waitFor()
  await page.reload()
  await main.getByText(/Atelier 16 · r1/).waitFor()
  await button('atlas-lab').waitFor()
  assert.equal(f.events.commands.length, 4)
  assert.equal(await button('Actualiser par SSH').count(), 0)
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
    /atlas-lab|gateway-lab|pve-lab|SHA256/,
  )
  await nav('Mon parc')
  await button('Versions · 1').waitFor()
  await nav('Vue d’ensemble')
  await click('Enregistrer', main)
  await click('Enregistrer', modal)
  await main.getByText(/Atelier 16 · r2/).waitFor()
  await nav('Exploration')
  await click('OPNsense · VM 100')
  await click('Confirmer le rôle', modal)
  await nav('Mon parc')
  await click('Versions · 2')
  page.once('dialog', (d) => d.dismiss())
  await modal.getByRole('button', { name: /^r1/ }).click()
  await click('Fermer', modal)
  await click('Actualiser')
  await page.reload()
  await button('Versions · 2').waitFor()
  assert.equal(await page.locator('article.pv-row').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    'Inventaire actif · SSH détaillé, 16 instances, réseau, simulation isolée, actualisation et reprise validés.',
  )
} finally {
  await browser.close()
  await f.close()
}
