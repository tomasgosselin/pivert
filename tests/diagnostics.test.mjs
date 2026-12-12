import test from 'node:test'
import assert from 'node:assert/strict'
import { capacity, gib, stores, filterSummary, freeSpace } from '../src/host.ts'
import { example, parseReport, withReport } from '../src/exploration.ts'
import { contextPayload, snapshot } from '../src/assistant-data.ts'
import { normalize } from '../server/inventory.mjs'

test('Le choix CT ou VM respecte le contenu et l’espace réellement déclaré', () => {
  const [s] = stores([
    {
      storage: 'ssd',
      content: 'rootdir,backup',
      total: 100 * gib,
      used: 10 * gib,
      avail: 20 * gib,
      active: true,
      enabled: true,
    },
  ])
  assert.equal(capacity(s, 'rootdir', 20), 'fits')
  assert.equal(capacity(s, 'images', 1), 'incompatible')
  assert.equal(capacity(s, 'rootdir', 21), 'full')
  assert.equal(capacity({ ...s, enabled: false }, 'rootdir', 1), 'offline')
  assert.equal(capacity({ ...s, active: false }, 'rootdir', 1), 'offline')
  for (const partial of [{ content: [] }, { avail: null }, { active: null }, { enabled: null }]) {
    assert.equal(capacity({ ...s, ...partial }, 'rootdir', 1), 'unknown')
  }
})

test('Un relevé SSH conserve les métriques du cache et distingue estimation et disponibilité', () => {
  const rows = [
    { type: 'node', node: 'pve' },
    {
      type: 'storage',
      node: 'pve',
      storage: 'local',
      plugintype: 'dir',
      disk: 10 * gib,
      maxdisk: 90 * gib,
      status: 'available',
      shared: 0,
    },
  ]
  const report = parseReport(JSON.stringify(rows))
  assert.deepEqual(normalize(rows, 100).storage, report.storage)
  assert.equal(report.storage[0].avail, null)
  assert.equal(freeSpace(report.storage[0]), 80 * gib)
  assert.equal(freeSpace({ ...report.storage[0], active: null }), null)
  assert.equal(freeSpace({ ...report.storage[0], used: 120 * gib }), null)
  assert.equal(capacity({ ...report.storage[0], content: ['images'] }, 'images', 81), 'full')
  assert.equal(capacity({ ...report.storage[0], content: ['images'] }, 'images', 50), 'fits')
  assert.equal(report.storage[0].used, 10 * gib)
  assert.equal(capacity(report.storage[0], 'images', 1), 'unknown')
  assert.equal(report.firewall, undefined)
  const old = parseReport(JSON.stringify({ format: 'astra-inventory-v1', name: 'pve', guests: [] }))
  assert.equal(old.storage, undefined)
  assert.equal(old.firewall, undefined)
})

test('Les champs non autorisés, commentaires et chemins sont écartés. Le contexte IA exclut les diagnostics', () => {
  const report = parseReport(
    JSON.stringify({
      format: 'pve-manager-inventory-v1',
      name: 'pve',
      storage: [
        { storage: 'data-private', content: 'rootdir,images', path: 'SECRET' },
        { storage: 'data-private' },
        { storage: 'SECRET/path' },
      ],
      guests: [
        {
          name: 'srv',
          kind: 'VM',
          id: 111,
          disks: [{ slot: 'scsi0', storage: 'data-private', path: 'SECRET' }],
        },
      ],
      firewall: {
        host: true,
        ipv4: { rules: 0, policies: { INPUT: 'DROP', FORWARD: 'SECRET', SECRET: 'DROP' } },
        ipv6: null,
        nft: {
          rules: 13,
          chains: [
            { family: 'inet', hook: 'input', policy: 'drop', name: 'SECRET' },
            { family: 'SECRET', hook: 'output', policy: 'drop' },
          ],
        },
      },
    }),
  )
  assert.equal(report.storage.length, 1)
  assert.deepEqual(report.guests[0].disks, [{ slot: 'scsi0', storage: 'data-private' }])
  assert.deepEqual(report.firewall.ipv4, { rules: 0, policies: { INPUT: 'DROP' } })
  assert.equal(report.firewall.ipv6, null)
  assert.equal(report.firewall.nft.chains.length, 1)
  assert.doesNotMatch(JSON.stringify(report), /SECRET/)
  assert.equal(filterSummary({ ipv4: { rules: -1, policies: {} } }).ipv4, null)
  const view = withReport(report, example())
  const context = snapshot(view, true)
  assert.doesNotMatch(JSON.stringify(context), /private|scsi0|firewall|INPUT|DROP|ipv4|nft|storage/)
  const sample = snapshot(example())
  assert.ok(JSON.stringify(contextPayload(sample, true)).length < JSON.stringify(sample).length)
  assert.equal(contextPayload(sample, false), sample)
  assert.equal(contextPayload(null, true), null)
})
