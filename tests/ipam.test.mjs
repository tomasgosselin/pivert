import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanPlan, ip } from '../src/ipam.ts'
import { router } from '../server/pve.mjs'
const r = {
  segment: 'web',
  network: '10.0.0.0/25',
  name: 'test',
  kind: 'dhcp',
  start: '10.0.0.2',
  end: '10.0.0.126',
  depends: '',
}
test('CIDR IPv4 ou IPv6 et collisions inclusives sur un même segment', () => {
  assert.equal(ip('2001:0db8::1').text, '2001:db8::1')
  assert.throws(() => ip('10.0.0.256'))
  assert.throws(() => ip('1::2::'))
  assert.throws(() => cleanPlan([{ ...r, end: '10.0.0.127' }]))
  assert.throws(() => cleanPlan([{ ...r, network: '10.0.0.1/24' }]))
  assert.throws(() => cleanPlan([r, { ...r, kind: 'reserved', start: r.end }]))
  assert.equal(cleanPlan([r, { ...r, segment: 'other' }]).length, 2)
  const v6 = { ...r, network: '2001:db8::/64', start: '2001:db8::1', end: '2001:db8::ffff' }
  assert.equal(cleanPlan([r, v6]).length, 2)
  assert.throws(() => cleanPlan([v6, { ...v6, kind: 'reserved', start: '2001:0db8:0::ff' }]))
})
test('Interface OPNsense seule, sans secret ni configuration brute', async () => {
  process.env.PIVERT_TEST_OPN = 'example:fake'
  const rows = await router(
    { tokenEnv: 'PIVERT_TEST_OPN', url: 'https://test.invalid' },
    async (path) => {
      assert.equal(path, 'https://test.invalid/api/interfaces/overview/interfaces_info')
      return { rows: [{ description: 'LAN', addr4: '10.1.1.1/24', status: 'up', private: 'unknown' }] }
    },
  )
  assert.deepEqual(rows, [{ name: 'LAN', address: '10.1.1.1/24', status: 'up' }])
})
