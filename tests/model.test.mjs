import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  draftFor,
  gateway,
  initLab,
  nextAddress,
  plan,
  removeInstance,
  route,
  validate,
  validateZone,
} from '../src/model.ts'
import { catalog } from '../src/catalog.ts'

test('Le plan n’écrit rien dans le modèle de départ', () => {
  const lab = initLab()
  const d = draftFor(lab, 'nginx')
  const { next, changes } = plan(lab, { ...d, sources: ['i101', 'zops', 'i101'] })
  assert.equal(d.ip, '10.0.10.5')
  assert.equal(route(lab, 'i101', d), 'Proxmox')
  assert.equal(route(lab, 'zops', d), 'OPNsense + Proxmox')
  assert.equal(next.rules.length, lab.rules.length + 2)
  assert.deepEqual(lab, initLab())
  assert.ok(changes.some((s) => s.includes('entrée Management')))
  assert.ok(changes.some((s) => s.includes('caddy-proxy') && !s.includes('OPNsense')))
})
test('Le changement de zone recalcule les règles dont le service est la source', () => {
  const lab = initLab()
  const before = lab.instances.find((i) => i.id === 101)
  const { next, changes } = plan(lab, {
    ...before,
    ip: nextAddress(lab, 'ops'),
    zone: 'ops',
    sources: [],
  })
  assert.equal(changes.filter((s) => s.startsWith('Retirer')).length, 3)
  assert.equal(changes.filter((s) => s.includes('entrée Management')).length, 3)
  assert.equal(next.instances.find((i) => i.id === 101).ip, '10.0.40.5')
  assert.equal(next.rules.length, lab.rules.length)
  assert.ok(changes.some((s) => s.includes('Accès hérité') && s.includes('grafana')))
})
test('Un changement de mémoire laisse les règles réseau inchangées', () => {
  const lab = initLab()
  const item = lab.instances.find((i) => i.id === 104)
  const { changes } = plan(lab, { ...item, ram: 3072, sources: ['i101'] })
  assert.equal(changes.filter((s) => s.startsWith('Retirer') || s.startsWith('Autoriser')).length, 0)
})
test('Port et droits modifiés, arrêt des accès retirés et suppression des références', () => {
  const lab = initLab()
  const before = lab.instances.find((i) => i.id === 104)
  const { next } = plan(lab, { ...before, port: 8081, sources: ['zweb'] })
  assert.deepEqual(
    next.rules.filter((r) => r.target === 104),
    [{ source: 'zweb', target: 104, port: 8081 }],
  )
  const result = removeInstance(next, before)
  assert.equal(
    result.rules.some((r) => r.target === 104 || r.source === 'i104'),
    false,
  )
  assert.equal(nextAddress(result, 'apps'), before.ip)
  assert.throws(() => removeInstance(lab, lab.instances[0]), /protégée/)
})
test('VLAN, IP, réseau réservé et collisions', () => {
  const lab = initLab()
  const z = { id: 'z', name: 'Lab', network: '10.0.50.0/24', vlan: 50 }
  assert.equal(validateZone(lab, z), '')
  assert.equal(gateway(z), '10.0.50.1')
  for (const network of [
    '10.0.10.0/24',
    '192.168.1.0/24',
    '127.0.0.0/24',
    '10.0.256.0/24',
    '10.1.2.0/16',
    '8.8.8.0/24',
  ])
    assert.ok(validateZone(lab, { ...z, network }), network)
  for (const vlan of [0, 4095, 10, 20, 1.5]) assert.ok(validateZone(lab, { ...z, vlan }))
  const d = draftFor(lab, 'nginx')
  for (const ip of [
    '10.0.10.2',
    '10.0.10.0',
    '10.0.10.1',
    '10.0.10.255',
    '10.0.20.2',
    '10.0.10.09',
    'abc',
  ])
    assert.ok(validate(lab, { ...d, ip }), ip)
  for (const diff of [
    { name: 'wordpress' },
    { name: '-test' },
    { name: 'bad name' },
    { image: 'a;echo' },
    { image: 'user:pass@reg/svc' },
    { sources: ['i40'] },
    { port: 0 },
    { port: 65536 },
    { disk: 0 },
    { cpu: 0 },
    { ram: 65536 },
  ])
    assert.throws(() => plan(lab, { ...d, ...diff }))
})
test('Chaque modèle fonctionne dans chacune des quatre zones, sans accès par défaut', () => {
  const lab = initLab()
  for (const r of catalog)
    for (const z of lab.zones) {
      const d = draftFor(lab, r.id, z.id)
      if (r.id === 'custom') d.image = 'registry.example.net:5000/service:1'
      assert.equal(validate(lab, d), '', r.id)
      assert.equal(plan(lab, d).next.rules.length, lab.rules.length)
    }
})
