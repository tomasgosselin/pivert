import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  blank,
  example,
  review,
  summary,
  parseReport,
  withReport,
  placements,
  relane,
  observed,
  limit,
} from '../src/exploration.ts'
import { cleanBoard } from '../src/projects.ts'

const raw = [
  { type: 'node', node: 'atelier' },
  { type: 'qemu', vmid: 100, node: 'atelier', name: 'firewall', description: 'do-not-save' },
  { type: 'lxc', vmid: 201, name: 'unused', node: 'atelier', template: 1 },
]
const report = {
  format: 'pve-manager-inventory-v1',
  name: 'pve',
  guests: [
    {
      kind: 'VM',
      id: 111,
      name: 'proxy',
      notes: 'private',
      ports: [
        { nic: 'net0', bridge: 'vmbr0', tag: 10, trunk: false, firewall: false, hwaddr: 'private' },
        { nic: 'net1', bridge: 'vmbr1', tag: 10, trunk: false, firewall: true },
        { nic: 'net2', bridge: 'vmbr0', tag: null, trunk: true },
      ],
    },
    {
      kind: 'CT',
      id: 112,
      name: 'blog',
      unprivileged: false,
      ports: [{ nic: 'net0', bridge: 'vmbr0', tag: null, trunk: false }],
    },
    { kind: 'CT', id: 113, name: 'data', ports: null },
  ],
}
test('Un inventaire simple ne confirme ni privilèges, ni VLAN, ni OPNsense', () => {
  const parsed = parseReport(JSON.stringify(raw))
  assert.equal(parsed.guests.length, 1)
  assert.equal(parsed.guests[0].ports, null)
  assert.equal(JSON.stringify(parsed).includes('do-not-save'), false)
  const b = withReport(parsed, example())
  assert.deepEqual(b.lanes, [])
  assert.equal(b.gateway, undefined)
  assert.equal(placements(b)[0].state, 'À classer')
  assert.deepEqual(review(parsed), [])
})
test('Deux bridges avec le même tag sont distincts et les trunks restent à vérifier', () => {
  const parsed = parseReport(JSON.stringify(report))
  assert.ok(!JSON.stringify(parsed).includes('private'))
  assert.equal(observed(parsed).length, 3)
  assert.equal(review(parsed).length, 2)
  const b = withReport(parsed, blank())
  assert.deepEqual(
    placements(b).map((p) => p.state),
    ['Concordant', 'Concordant', 'À classer', 'Concordant', 'À classer'],
  )
  b.moves = { '111/net0': 'vmbr1:10', '111/net2': 'vmbr0:10', '113/?': 'vmbr0:10' }
  assert.deepEqual(
    placements(b).map((p) => p.state),
    ['Écart', 'Concordant', 'À vérifier', 'Concordant', 'À vérifier'],
  )
  assert.equal(summary(b).attachments[0].observed, 'vmbr0 · VLAN 10')
  b.gateway = 111
  assert.equal(placements(b).length, 2)
  assert.equal(review(b.report).length, 2)
})
test('Les zones dessinées précèdent le relevé, les exemples n’y sont jamais ajoutés', () => {
  const drawing = blank()
  drawing.lanes.push({ name: 'Web', bridge: 'vmbr0', tag: 10 })
  const b = withReport(parseReport(JSON.stringify(report)), drawing)
  assert.deepEqual(b.lanes, drawing.lanes)
  assert.equal(placements(b).filter((p) => p.lane).length, 1)
  assert.equal(placements(b)[0].lane.name, 'Web')
  assert.ok(!JSON.stringify(summary(b)).includes('caddy'))
})
test('Un pare-feu de datacenter explicitement désactivé évite les alertes par interface', () => {
  const parsed = parseReport(JSON.stringify(report))
  assert.equal(review({ ...parsed, firewall: { datacenter: false } }).length, 1)
  assert.equal(review({ ...parsed, firewall: { datacenter: null } }).length, 2)
  assert.equal(review({ ...parsed, firewall: { datacenter: true } }).length, 2)
})
test('Les relevés ambigus ou trop volumineux sont rejetés', () => {
  for (const input of [
    [...raw, raw[0]],
    [...raw, raw[1]],
    [...raw, { ...raw[1], node: 'second' }],
    {},
    null,
    {
      ...report,
      guests: [{ ...report.guests[0], ports: [report.guests[0].ports[0], report.guests[0].ports[0]] }],
    },
  ]) {
    assert.throws(() => parseReport(JSON.stringify(input)))
  }
  assert.throws(() => parseReport('x'.repeat(limit + 1)), /2 Mio/)
  assert.throws(() => parseReport('{'), /JSON/)
})

test('Une zone modifiée emmène aussi la cible posée sur la VM devenue OPNsense', () => {
  const board = { ...example(), gateway: 103, moves: { '103/net0': 'vmbr0:10' } }
  const web = board.lanes[0]
  const renamed = relane(board, web, { ...web, name: 'Frontal' })
  assert.deepEqual(renamed.moves, board.moves)
  assert.equal(cleanBoard(renamed).lanes[0].name, 'Frontal')
  const retagged = relane(board, web, { ...web, tag: 11 })
  assert.deepEqual(retagged.moves, {
    '101/net0': 'vmbr0:11',
    '102/net0': 'vmbr0:11',
    '103/net0': 'vmbr0:11',
  })
  assert.deepEqual(cleanBoard(retagged).moves, retagged.moves)
  const removed = relane(board, web, null)
  assert.deepEqual(
    removed.lanes.map((z) => z.name),
    ['Applications', 'Données'],
  )
  assert.deepEqual(removed.moves, { '101/net0': '', '102/net0': '', '103/net0': '' })
  assert.deepEqual(cleanBoard(removed).moves, removed.moves)
})
