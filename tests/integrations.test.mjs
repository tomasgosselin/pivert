import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { extensions, projectData } from '../server/integrations.mjs'
import { automationFiles } from '../src/automation-files.ts'
import { addRecipes, recipe } from '../src/catalog.ts'
import { example } from '../src/exploration.ts'
test('Extensions filtrent les données et le catalogue ne charge aucune commande', () => {
  assert.throws(() =>
    extensions([{ type: 'json', name: 'Bad', url: 'http://public.invalid', fields: ['name'] }]),
  )
  for (const [type, raw] of [
    ['json', [{ name: 'a', token: 'hidden' }]],
    ['netbox', { results: [{ address: 'ip', token: 'hidden' }] }],
    ['homeassistant', [{ state: 'on', token: 'hidden' }]],
    ['caddy', { one: { listen: [':80'], routes: [], token: 'hidden' } }],
    ['kuma', { heartbeatList: { 1: [{ status: 1, token: 'hidden' }] } }],
  ]) {
    assert.doesNotMatch(JSON.stringify(projectData({ type, fields: ['name'] }, raw)), /hidden/)
  }
  const doc = JSON.stringify({
    format: 'pivert-catalog-v1',
    apps: [
      {
        id: 'sample',
        name: 'App',
        description: 'demo',
        engine: 'Docker',
        image: 'example/app',
        cpu: 1,
        ram: 512,
        disk: 8,
        port: 80,
        command: 'hidden',
      },
    ],
  })
  assert.equal(addRecipes(doc), 1)
  assert.equal(recipe('community-sample').command, undefined)
  assert.throws(() => addRecipes(doc))
})
test('Adresses réservées vers inventaire Ansible, Terraform et zone DNS', () => {
  const files = automationFiles([
    {
      id: 'lab',
      board: example(),
      addresses: [{ name: 'caddy', kind: 'device', start: '2001:db8::1' }],
    },
  ])
  assert.match(files['dns.zone'], /AAAA/)
  assert.equal(
    JSON.parse(files['ansible-inventory.yml']).all.hosts.pve_lab_101.ansible_host,
    '2001:db8::1',
  )
  assert.ok(JSON.parse(files['pivert.tfvars.json']).pivert_projects.lab)
})
test('Une passerelle ou une adresse ambiguë ne devient pas une cible par défaut', () => {
  const project = { id: 'lab', board: example() }
  const hosts = (addresses) =>
    JSON.parse(automationFiles([{ ...project, addresses }])['ansible-inventory.yml']).all.hosts
  const a = { name: 'caddy', kind: 'reserved', start: '192.0.2.2' }
  const gateway = { ...a, kind: 'gateway', start: '192.0.2.1' }
  assert.deepEqual(hosts([gateway]), {})
  assert.equal(hosts([gateway, a]).pve_lab_101.ansible_host, a.start)
  assert.deepEqual(hosts([a, { ...a, start: '192.0.2.3' }]), {})
  project.board.report.guests[0].name = 'caddy'
  assert.deepEqual(hosts([a]), {})
})
test('CLI locale, export et sauvegarde restaurable dans un autre dossier', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pv-cli-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const call = (path, ...args) =>
    execFileSync(process.execPath, ['scripts/pivert.mjs', ...args], {
      env: { ...process.env, PIVERT_DATA_DIR: path },
      encoding: 'utf8',
    })
  const path = join(dir, 'report.json')
  writeFileSync(path, JSON.stringify([{ node: 'lab', type: 'node' }]))
  const { id } = JSON.parse(call(dir, 'import', path))
  call(dir, 'export', id, join(dir, 'docs.zip'))
  assert.ok(existsSync(join(dir, 'docs.zip')))
  const copy = join(dir, 'copy')
  call(dir, 'backup', copy)
  assert.equal(JSON.parse(call(copy, 'list'))[0].id, id)
})
import { makeServer } from '../server/app.mjs'
import { openProjects } from '../server/projects.mjs'
test('API v1 limitée aux UUID demandés, GET uniquement', async (t) => {
  const db = openProjects(':memory:')
  const add = () =>
    db.save({
      name: 'lab',
      id: crypto.randomUUID(),
      board: example(),
      rev: 0,
      saved: 0,
      keep: 30,
      infra: {
        cluster: 'private-cluster',
        nodes: [{ name: 'private-node' }],
        users: [{ name: 'private-account' }],
      },
    })
  const a = add(),
    b = add(),
    apiToken = 'x'.repeat(35)
  const metricsToken = 'm'.repeat(24)
  const server = makeServer({ apiToken, metricsToken, apiProjects: [a.id], projectStore: () => db })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/projects'
  const headers = { authorization: 'Bearer ' + apiToken }
  const metrics = new URL('/metrics', url)
  assert.equal((await fetch(metrics, { headers })).status, 403)
  const scrape = await fetch(metrics, { headers: { authorization: 'Bearer ' + metricsToken } })
  assert.equal(scrape.status, 200)
  assert.match(await scrape.text(), /pivert_guests/)
  assert.equal((await fetch(url)).status, 403)
  assert.equal((await fetch(url, { headers, method: 'POST' })).status, 403)
  assert.equal((await (await fetch(url, { headers })).json()).length, 1)
  assert.equal((await fetch(url + '/' + b.id + '/versions/1', { headers })).status, 404)
  assert.equal((await (await fetch(url + '/' + a.id + '/versions/1', { headers })).json()).name, a.name)
  for (const suffix of ['', '/versions', '/versions/1']) {
    const res = await fetch(url + '/' + a.id + suffix, { headers })
    assert.equal(res.status, 200)
    assert.doesNotMatch(await res.text(), /private-|sharedIssues/)
  }
})
