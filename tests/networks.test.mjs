import test from 'node:test'
import assert from 'node:assert/strict'
import { networkCards, matchInterface, overviewInterfaces, subnet } from '../server/network-links.mjs'
import { assignAddresses } from '../server/network-read.mjs'
import { networkGraph, networkResult } from '../server/networks.mjs'
import { opnsense } from '../server/opnsense.mjs'
import { sharingMode } from '../src/assistant-data.ts'
import { login } from './appliance-fixture.mjs'

const mac = 'aa:bb:00:00:00:01'
const vm = (extra = '') => networkCards({ net0: 'virtio=' + mac + ',bridge=vmbr0' + extra }, 'VM')
const iface = { id: 'lan', label: 'Invités du site', mac, vlan: null, addresses: ['10.0.0.251/25'] }
const policy = () => ({ bridges: new Map(), names: true, addresses: true })
const appliance = { id: 100, kind: 'VM', state: 'running', cards: vm(), errors: {} }
const guest = {
  id: 101,
  kind: 'CT',
  state: 'stopped',
  errors: {},
  cards: networkCards(
    {
      net1: 'name=eth1,bridge=vmbr0,ip=10.10.1.7/22,gw=10.10.0.22,firewall=1',
      net0: 'name=eth0,bridge=vmbr0,ip=dhcp,tag=400,hwaddr=00:00:00:00:00:00',
    },
    'CT',
  ),
}
const snapshot = () => ({
  at: 100,
  interfaces: [iface],
  gateway: 100,
  guests: [appliance, guest],
  bridges: [{ bridge: 'vmbr0', configured: [] }],
  unread: [],
  omitted: 0,
  errors: {},
})

test('Réseaux · jamais de préfixe implicite, masques IPv4 et IPv6 non alignés', () => {
  assert.equal(subnet('10.0.0.254/25'), '10.0.0.128/25')
  assert.equal(subnet('172.21.253.7/22'), '172.21.252.0/22')
  assert.equal(subnet('2001:db8:0:1:ffef::5/71'), '2001:db8:0:1:fe00::/71')
  assert.equal(subnet('::ffff:192.0.2.1/120'), '::ffff:c000:200/120')
  for (const s of [
    '1.2.3.4',
    '::2',
    '1.2.3.4/33',
    '1.2.3.999/24',
    'fe80::1%eth0/64',
    '::/129',
    '10.1.2.3/24/25',
    'secret',
  ])
    assert.equal(subnet(s), null)
})

test('Réseaux · refus des MAC dupliquées et incohérences de tags, de trunk ou de lien', () => {
  assert.equal(matchInterface([...vm(), ...vm()], iface).issue, 'ambiguous_mac')
  assert.equal(matchInterface(vm(',tag=20'), { ...iface, vlan: 20 }).issue, 'double_tag')
  assert.equal(matchInterface(vm(',trunks=20;30'), { ...iface, vlan: 40 }).issue, 'vlan_mismatch')
  assert.equal(matchInterface(vm(',tag=4095'), iface).issue, 'vlan_mismatch')
  assert.equal(matchInterface(vm(',link_down=1'), iface).issue, 'invalid_link')
  assert.equal(matchInterface(vm(), { ...iface, disabled: true }).issue, 'disabled')
  assert.equal(matchInterface(vm(), { ...iface, mac: '00:00:00:00:00:00' }).issue, 'missing_mac')
  assert.deepEqual(matchInterface(vm(',trunks=30;20'), { ...iface, vlan: 20 }), {
    bridge: 'vmbr0',
    vlan: 20,
    nic: 'net0',
  })
})

test('Réseaux · plusieurs sous-réseaux sur un bridge, la passerelle provient uniquement de la carte', () => {
  const data = networkGraph(snapshot(), policy())
  const zone = data.zones.find((z) => z.interface)
  assert.equal(zone.interface.label, 'Invités du site')
  assert.deepEqual(zone.subnets, [
    { cidr: '10.0.0.128/25', sources: ['opnsense'] },
    { cidr: '10.10.0.0/22', sources: ['configured'] },
  ])
  assert.deepEqual(zone.gateways, [
    { source: 'configured', guest: 101, nic: 'net1', ip: '10.10.0.22', count: 1 },
  ])
  assert.equal(data.zones.length, 2)
  assert.deepEqual(data.multiNicCT, [101])
  assert.equal(data.guests[1].interfaces[1].mac, null)
  assert.equal(data.guests[1].interfaces[1].active, null)
  assert.equal(data.guests[1].interfaces[1].ipv4, 'dhcp')
  assert.equal(data.zones[1].interface, null)
  assert.throws(() => networkResult(data, 'inspect_network', 'N77'), /missing/)
})

test('Réseaux · ambiguïté conservée entre interfaces, entre VM et en présence d’un trunk', () => {
  const snap = snapshot()
  snap.interfaces.push({ ...iface, id: 'opt1' })
  const data = networkGraph(snap, policy())
  assert.equal(
    data.zones.filter((z) => z.interface && z.issue === 'ambiguous_segment' && z.members.length === 0)
      .length,
    2,
  )
  assert.equal(data.zones.find((z) => z.members.some((m) => m.nic === 'net1')).interface, null)
  const ambiguous = snapshot()
  ambiguous.gateway = null
  ambiguous.guests.push({ ...appliance, id: 110 })
  const result = networkGraph(ambiguous, policy())
  assert.equal(result.errors.opnsense, 'ambiguous_vm')
  assert.equal(result.zones.find((z) => z.interface).bridge, null)
  const trunk = snapshot()
  trunk.guests = [{ ...appliance, cards: vm(',trunks=10;20') }]
  trunk.interfaces = []
  const unassigned = networkGraph(trunk, policy())
  assert.equal(unassigned.guests[0].interfaces[0].issue, 'trunk')
  assert.deepEqual(unassigned.unusedBridges, [])
  assert.equal(unassigned.zones.length, 0)
})

test('Réseaux · VM, cloud-init et agent invité par MAC, aucune association par rang', () => {
  const cfg = {
    net2: 'virtio=' + mac + ',bridge=vmbr1',
    ipconfig2: 'ip=192.0.2.7/24,gw=192.0.2.254,ip6=auto',
    cipassword: 'secret',
  }
  const cards = networkCards(cfg, 'VM')
  const row = {
    'hardware-address': mac.toUpperCase(),
    'ip-addresses': [{ 'ip-address': '192.0.2.21', prefix: 24 }, { 'ip-address': 'sensitive' }],
  }
  assignAddresses(cards, [{ ...row, 'hardware-address': 'aa:00:00:00:00:04' }, row], true)
  assert.deepEqual(cards[0].configured, ['192.0.2.7/24'])
  assert.deepEqual(cards[0].gateways, ['192.0.2.254'])
  assert.deepEqual(cards[0].active, ['192.0.2.21/24'])
  assert.doesNotMatch(JSON.stringify(cards), /secret|sensitive/)
  const duplicate = networkCards(cfg, 'VM')
  assignAddresses(duplicate, [row, row], true)
  assert.equal(duplicate[0].active, null)
  const ct = networkCards({ net0: 'name=eth0,bridge=vmbr1,hwaddr=' + mac }, 'CT')
  assignAddresses(ct, [{ name: 'eth0', hwaddr: 'aa:00:00:00:00:04', inet: '192.0.2.3/24' }], false)
  assert.equal(ct[0].active, null)
})

test('Réseaux · la désactivation du partage retire les adresses de tous les résultats et sépare l’historique', () => {
  const scope = { ...policy(), names: false, addresses: false }
  const data = networkGraph(snapshot(), scope)
  for (const action of [
    'list_networks',
    'get_guest_network',
    'inspect_network',
    'list_network_members',
  ]) {
    const output = networkResult(data, action, action === 'get_guest_network' ? 101 : 'N1')
    assert.doesNotMatch(JSON.stringify(output), /Invités|vmbr|aa:bb|10\.0\.|10\.10\.|\/22|\/25/)
  }
  assert.notEqual(sharingMode(null, null, scope), sharingMode(null, null, { ...scope, addresses: true }))
  const changed = networkGraph(
    { ...snapshot(), bridges: [{ bridge: 'vmbrA', configured: ['192.0.2.1/24'] }] },
    scope,
  )
  assert.equal(changed.zones.find((z) => z.interface).ref, data.zones[0].ref)
})

test('Réseaux · plusieurs profils exigent une sélection, session et rotation contrôlées, aucun POST', async () => {
  let current = login
  const calls = []
  const store = { firewalls: () => [{ id: '1' }, { id: '2' }], firewall: () => current }
  const api = opnsense(async (url, options) => {
    calls.push(url)
    assert.equal(options.method, 'GET')
    if (url.includes('interfacesInfo')) throw Error('unsupported')
    if (url.includes('interfaces_info'))
      return {
        rows: [{ identifier: 'lan', macaddr_hw: mac, ipv4: [{ ipaddr: '192.0.2.6', prefixlen: 26 }] }],
      }
    return { rule: { interface: { lan: { value: 'Équipe' } } } }
  })
  await assert.rejects(
    api.network('tab', store, undefined, () => {}),
    /multiple_profiles/,
  )
  assert.equal(calls.length, 0)
  const result = await api.network('tab', store, '2', () => {})
  assert.equal(result.interfaces[0].label, 'Équipe')
  assert.deepEqual(result.interfaces[0].addresses, ['192.0.2.6/26'])
  assert.equal(matchInterface(vm(), result.interfaces[0]).bridge, 'vmbr0')
  current = { ...login, key: 'new-fake-credential' }
  assert.throws(result.verify, /changed/)
  const [unresolved] = overviewInterfaces([{ identifier: 'opt2', macaddr: mac, is_vlan: true }])
  assert.equal(matchInterface(vm(), unresolved).issue, 'vlan_mismatch')
})

test('Réseaux · LXC combine les formats, conserve les préfixes et indique les lignes inexploitables', () => {
  const make = () => networkCards({ net0: 'name=eth0,bridge=vmbr0,hwaddr=' + mac }, 'CT')
  const rows = [
    { 'ip-address': '192.0.2.1', prefix: 25, 'ip-address-type': 'inet' },
    { 'ip-address': '2001:0DB8::1', prefix: 64, 'ip-address-type': 'inet6' },
    { 'ip-address': '2001:db8::1', prefix: '64', 'ip-address-type': 'ipv6' },
    { 'ip-address': '2001:db8:1::1/71' },
    ...Array.from({ length: 40 }, (_, i) => ({ 'ip-address': '10.8.0.' + (i + 1), prefix: 28 })),
  ]
  for (const [field, value] of [
    ['hwaddr', mac],
    ['hardware-address', 'AA-BB-00-00-00-01'],
    ['address', 'aabb.0000.0001'],
    ['macaddr', 'AABB00000001'],
  ]) {
    const cards = make()
    assignAddresses(
      cards,
      [
        {
          name: 'eth0',
          [field]: value,
          inet: '192.0.2.1',
          inet6: '2001:db8::1/64',
          'ip-addresses': rows,
        },
      ],
      false,
    )
    assert.equal(cards[0].observedMac, mac)
    assert.equal(cards[0].active.length, 43)
    assert.deepEqual(cards[0].active.slice(0, 3), ['192.0.2.1/25', '2001:db8::1/64', '2001:db8:1::1/71'])
    assert.equal(cards[0].addressIssue, undefined)
  }
  const cards = make()
  assignAddresses(
    cards,
    [
      {
        name: 'eth0',
        inet6: '2001:db8::8/61',
        inet: '192.0.2.9/29',
        'ip-addresses': [
          { 'ip-address': 'secret' },
          { 'ip-address': '192.0.2.4', prefix: 33 },
          { 'ip-address': '::1', 'ip-address-type': 'inet' },
          null,
        ],
      },
    ],
    false,
  )
  assert.deepEqual(cards[0].active, ['192.0.2.9/29', '2001:db8::8/61'])
  assert.equal(cards[0].addressIssue, 'partial')
  assert.doesNotMatch(JSON.stringify(cards), /secret/)
  for (const rows of [
    [{ name: 'eth0', hwaddr: mac, 'hardware-address': 'aa:bb:cc:dd:ee:ff' }],
    [{ name: 'eth0' }, { name: 'eth0' }],
  ]) {
    const conflict = make()
    assignAddresses(conflict, rows, false)
    assert.equal(conflict[0].active, null)
    assert.equal(conflict[0].addressIssue, 'unverified')
  }
})

test('Réseaux · ambiguïtés transmises aux vues concernées sans fabriquer un lien', () => {
  for (const [issue, cards, interfaces] of [
    ['double_tag', vm(',tag=400'), [{ ...iface, vlan: 400 }]],
    ['disabled', vm(',tag=400'), [{ ...iface, disabled: true }]],
    ['vlan_mismatch', vm(',trunks=20;30'), [{ ...iface, vlan: 400 }]],
    ['ambiguous_mac', [...vm(',tag=400'), { ...vm(',tag=400')[0], nic: 'net1' }], [iface]],
    ['ambiguous_segment', vm(',tag=400'), [iface, { ...iface, id: 'opt1' }]],
    ['invalid_link', vm(',tag=400,link_down=1'), [iface]],
  ]) {
    const data = networkGraph(
      { ...snapshot(), guests: [{ ...appliance, cards }, guest], interfaces },
      policy(),
    )
    const detail = networkResult(data, 'get_guest_network', guest.id)
    const segment = detail.zones.find((z) => z.vlan === 400)
    assert.equal(segment.interface, null, issue)
    assert.ok(segment.issues.includes(issue), issue)
    assert.ok(detail.guest.interfaces[1].issues.includes(issue), issue)
    assert.ok(!detail.guest.interfaces[0].issues)
    assert.ok(networkResult(data, 'list_network_members', segment.ref).issues.includes(issue))
  }
  const orphan = networkGraph({ ...snapshot(), interfaces: [{ ...iface, mac: null }] }, policy())
  const detail = networkResult(orphan, 'get_guest_network', guest.id)
  assert.ok(detail.unresolved.includes('missing_mac'))
  assert.ok(detail.zones.every((z) => !z.interface && !z.issue))
})
