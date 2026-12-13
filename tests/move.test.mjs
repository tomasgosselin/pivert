import { test } from 'node:test'
import assert from 'node:assert/strict'
import { astraFixture } from './astra-fixture.mjs'
import { connectFilters } from './firewall-fixture.mjs'
import { moveFixture, args } from './move-fixture.mjs'
import { validMove } from '../server/move.mjs'

async function setup(t) {
  const c = moveFixture(),
    f = await astraFixture(c.send)
  t.after(() => f.close())
  c.configure(f)
  const access = await connectFilters(f)
  const graph = (await f.request('network', { access })).json
  const zone = graph.zones.find((z) => z.interface?.label === 'Services')
  assert.ok(zone?.selector)
  const input = { ...args, network: zone.selector, access, action: 'move' }
  const review = async (changes) =>
    (await f.request('plan', { family: 'move', input: { ...input, ...changes } })).json
  const apply = async (p) => {
    assert.ok(p.token, JSON.stringify(p))
    return (await f.request('apply', { token: p.token })).json
  }
  return { ...c, review, apply, f, access, graph }
}
test('Déplacement · un rejet du digest protège le VLAN choisi entre-temps par un tiers', async (t) => {
  const c = await setup(t)
  const p = await c.review()
  const { state } = c.f
  state.beforeCommand = (cmd) => {
    if (!cmd.includes('pct set 121')) return
    state.cfg.net0 = state.cfg.net0.replace('tag=10', 'tag=20')
    state.cfg.digest = 'f'.repeat(40)
    state.stderr = 'checksum mismatch, configuration file has been modified'
  }
  const r = await c.apply(p)
  assert.equal(r.status, 'failed')
  assert.equal(r.error, 'stale')
  assert.match(state.cfg.net0, /tag=20/)
  assert.match(state.cfg.net0, /ip=10.1.1.2/)
  assert.deepEqual(c.writes, ['ct'])
})
test('Déplacement · arguments fermés et modes compatibles', () => {
  assert.equal(validMove(args), true)
  for (const a of [
    { cmd: 'id' },
    { nic: 'eth0' },
    { ipv4: '1.2.3.4;id' },
    { ipv6: 'fe80::1%net0' },
    { keep: ['ssh'] },
    { policy: 'selected' },
    { gw4: '::1' },
    { ipv4: '10.1.2.3/33' },
  ])
    assert.equal(validMove({ ...args, ...a }), false)
})
test('Déplacement · CT actif, passerelle connue, groupe et MAC conservés, deux filtres et journal', async (t) => {
  const c = await setup(t)
  const p = await c.review()
  assert.equal(p.action, 'move', JSON.stringify(p))
  assert.equal(p.move.families[0].availability, 'candidate')
  assert.deepEqual(c.writes, [])
  const r = await c.apply(p)
  assert.equal(r.status, 'verified', JSON.stringify(r))
  assert.equal(r.connectivity, 'inconclusive')
  assert.deepEqual(r.network.active, ['10.0.2.2/24'])
  assert.deepEqual(r.network.routes, ['10.0.2.254'])
  assert.equal(r.live, 'observed')
  assert.equal(c.aliases[0].content, '10.0.2.2')
  assert.equal(c.rules[1].source_net, '10.0.2.2')
  assert.equal(c.rules[1].interface, 'opt1')
  assert.equal(c.rules[1].sequence, '20')
  assert.equal(c.guest[2].dest, '10.0.2.2')
  assert.equal(c.guest[0].action, 'clients')
  assert.match(
    c.f.state.cfg.net0,
    /ip=10.0.2.2\/24,gw=10.0.2.254,hwaddr=AA:BB:CC:DD:EE:FF,ip6=auto,rate=10,tag=20,firewall=1/,
  )
  assert.equal((await c.apply(p)).error, 'plan')
  const entry = (await c.f.request('activity', {})).json.items[0]
  assert.equal(entry.state, 'done')
  assert.equal(entry.reports.length, r.reports.length)
  assert.doesNotMatch(JSON.stringify(entry), /private-setting|REDACT_ME|digest|cipassword|web =/)
})
test('Déplacement · CT arrêté, autre carte intacte, IPv6 et adresse explicites, sans filtre', async (t) => {
  const c = await setup(t)
  c.f.state.power = 'stopped'
  const other = (c.f.state.cfg.net1 = 'name=eth1,bridge=vmbr0,ip=manual,tag=30')
  assert.equal((await c.review()).error, 'move_nic')
  c.net.rows[1].addr6 = '2001:db8:20::1/64'
  const p = await c.review({
    nic: 'net0',
    ipv4: '10.0.2.45',
    ipv6: '2001:db8:20::45/64',
    gw6: '2001:db8:20::1',
    policy: 'network',
  })
  const result = await c.apply(p)
  assert.equal(result.status, 'verified')
  assert.equal(result.live, 'stopped')
  assert.deepEqual(c.writes, ['ct'])
  assert.match(c.f.state.cfg.net0, /ip=10.0.2.45\/24/)
  assert.match(c.f.state.cfg.net0, /ip6=2001:db8:20::45\/64/)
  assert.equal(c.f.state.cfg.net1, other)
})
test('Déplacement · conflits, plages, réservations, manifeste périmé, annulation et refus de champs libres', async (t) => {
  const c = await setup(t)
  for (const ip of ['10.0.2.3', '10.0.2.8', '10.0.2.100', '10.0.2.254', '10.0.2.0', '10.0.2.255'])
    assert.equal((await c.review({ ipv4: ip })).error, 'move_conflict', ip)
  assert.equal((await c.review({ ipv4: '10.0.3.42/24' })).error, 'move_ipv4')
  assert.equal((await c.review({ command: 'id' })).error, 'invalid')
  c.reservations.push({ ip_address: '10.0.2.45', hw_address: 'AA:BB:CC:DD:EE:FF' })
  const p = await c.review()
  assert.equal(p.move.families[0].availability, 'reserved')
  await c.f.request('cancel', { token: p.token })
  assert.equal((await c.apply(p)).error, 'plan')
  const next = await c.review()
  c.rules[0].destination_port = '5432'
  assert.equal((await c.apply(next)).error, 'stale')
  assert.deepEqual(c.writes, [])
})
test('Déplacement · DHCP demandé, passerelle précédente retirée, adresse du bail non inventée', async (t) => {
  const c = await setup(t)
  const r = await c.apply(await c.review({ ipv4: 'dhcp' }))
  assert.equal(r.status, 'verified')
  assert.match(c.f.state.cfg.net0, /ip=dhcp/)
  assert.doesNotMatch(c.f.state.cfg.net0, /gw=/)
  assert.equal(c.aliases[0].content, '10.1.1.2')
})
test('Déplacement · panne de rechargement, compensation intégrale et revérifiée', async (t) => {
  const c = await setup(t)
  const original = c.f.state.cfg.net0
  c.cfg.reloadError = true
  const r = await c.apply(await c.review())
  assert.equal(r.status, 'failed', JSON.stringify(r))
  assert.equal(r.error, 'apply')
  assert.ok(r.reports.every((s) => s.state === 'restored'))
  assert.equal(c.f.state.cfg.net0, original)
  assert.equal(c.aliases[0].content, '10.1.1.2')
  assert.equal(c.rules[1].interface, 'lan')
  assert.equal(c.guest[2].dest, '10.1.1.2')
  assert.equal(c.writes.at(-1), 'apply')
})
test('Déplacement · ne pas écraser la carte modifiée par un tiers pendant le retour arrière', async (t) => {
  const c = await setup(t)
  c.cfg.reloadError = true
  // The mock has an independent observer for the appliance reload.
  const real = c.f.state.service
  c.f.state.service = (cmd, input) => {
    if (
      c.writes.includes('reconfigure') &&
      cmd.includes('/lxc/121/config') &&
      !c.f.state.cfg.net0.includes('mtu=')
    )
      c.f.state.cfg.net0 += ',mtu=1450'
    return real(cmd, input)
  }
  const r = await c.apply(await c.review())
  assert.equal(r.status, 'partial')
  assert.equal(r.reports[0].state, 'rollback_failed')
  assert.match(c.f.state.cfg.net0, /mtu=1450/)
  assert.equal(c.aliases[0].content, '10.1.1.2')
})
test('Déplacement · incohérence IP observée, retour avant bascule des règles', async (t) => {
  const c = await setup(t)
  c.f.state.power = 'running'
  const before = c.f.state.cfg.net0
  const original = c.f.state.service
  c.f.state.service = (cmd, input) => {
    if (cmd.endsWith('ip -j addr show') || cmd.includes('/lxc/121/interfaces'))
      return [JSON.stringify([{ name: 'eth0', inet: '10.1.1.2/24' }])]
    return original(cmd, input)
  }
  const r = await c.apply(await c.review())
  assert.equal(r.error, 'move_mismatch')
  assert.equal(r.status, 'failed')
  assert.equal(c.f.state.cfg.net0, before)
  assert.deepEqual(c.writes, ['ct', 'ct'])
})
test('Déplacement · VM, lien seul ou cloud-init, agent en lecture et résultat partiel', async (t) => {
  const c = await setup(t)
  assert.equal((await c.review({ id: 150 })).error, 'move_router')
  c.vm.ide2 = 'local:vm-151-cloudinit,media=cdrom'
  c.vm.ipconfig0 = 'ip=10.1.1.19/24,gw=10.1.1.1'
  const p = await c.review({ id: 151, policy: 'network' })
  assert.equal(p.move.cloud, true)
  const r = await c.apply(p)
  assert.equal(r.status, 'partial')
  assert.equal(r.error, 'move_vm')
  assert.match(c.vm.net0, /tag=20,rate=4/)
  assert.equal(c.vm.ipconfig0, 'ip=10.0.2.19/24,gw=10.0.2.254')
  assert.ok(!c.f.events.commands.some((v) => v.includes('guest exec')))
})
test('Déplacement · copie limitée, préparée désactivée et activée seulement après la carte', async (t) => {
  const c = await setup(t)
  c.rules[1].source_net = '10.1.1.0/24'
  const original = structuredClone(c.rules[1])
  let staged
  const handler = c.f.state.service
  c.f.state.service = (cmd, input) => {
    if (cmd.includes('pct set 121')) staged = c.rules.at(-1)?.enabled
    return handler(cmd, input)
  }
  const p = await c.review()
  assert.ok(p.stages.includes('move_stage'))
  const r = await c.apply(p)
  assert.equal(r.status, 'verified', JSON.stringify(r))
  assert.equal(staged, '0')
  assert.deepEqual(c.rules[1], original)
  assert.equal(c.rules[2].source_net, '10.0.2.2')
  assert.equal(c.rules[2].enabled, '1')
  assert.equal(c.rules[2].sequence, '21')
  assert.equal(c.rules[2].interface, 'opt1')
  assert.deepEqual(c.writes.slice(0, 2), ['addRule', 'ct'])
})
test('Déplacement · retrait de la copie en cas de panne du filtre et ordre initial intact', async (t) => {
  const c = await setup(t)
  c.rules[1].source_net = '10.1.1.0/24'
  const before = structuredClone(c.rules)
  c.cfg.reloadError = true
  const r = await c.apply(await c.review())
  assert.equal(r.status, 'failed', JSON.stringify(r))
  assert.ok(c.writes.includes('delRule'))
  assert.deepEqual(c.rules, before)
  assert.equal(c.aliases[0].content, '10.1.1.2')
  assert.ok(r.reports.every((s) => s.state === 'restored'))
})
test('Déplacement · échec du changement IP après bascule du lien, restauration conditionnelle du VLAN', async (t) => {
  const c = await setup(t)
  const cfg = c.f.state.cfg,
    prior = cfg.net0
  const service = c.f.state.service
  c.f.state.service = (cmd, input) => {
    if (cmd.includes('pct set 121') && cmd.includes('tag=20')) {
      cfg.net0 = cfg.net0.replace('tag=10', 'tag=20')
      cfg.digest = 'f'.repeat(40)
      return ['', 1]
    }
    return service(cmd, input)
  }
  const r = await c.apply(await c.review())
  assert.equal(r.status, 'failed', JSON.stringify(r))
  assert.equal(r.reports[0].state, 'restored')
  assert.equal(cfg.net0, prior)
  assert.deepEqual(c.writes, ['ct'])
})
test('Déplacement · mode zone, filtres collectifs intacts et désactivation des exceptions dédiées', async (t) => {
  const c = await setup(t)
  const result = await c.apply(await c.review({ policy: 'zone' }))
  assert.equal(result.status, 'verified')
  assert.equal(c.rules[1].enabled, '0')
  assert.equal(c.guest[2].enable, '0')
  assert.equal(c.guest[0].enable, 1)
  assert.equal(c.rules[0].enabled, '1')
  assert.equal(c.aliases[0].content, '10.1.1.2')
})
test('Déplacement · garder uniquement des exceptions par référence, ne pas adapter les alias partagés', async (t) => {
  const c = await setup(t)
  c.aliases[0].content = '10.1.1.2,10.1.1.9'
  const data = (await c.f.request('firewall', { access: c.access, id: 121 })).json
  const keep = data.rules.filter((r) => r.port === '5432').map((r) => r.ref)
  assert.equal(keep.length, 2)
  assert.equal((await c.review({ policy: 'selected', keep: ['O0123456789ab'] })).error, 'move_access')
  const result = await c.apply(await c.review({ policy: 'selected', keep }))
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(c.rules[1].source_net, '10.0.2.2')
  assert.equal(c.guest[2].dest, '10.0.2.2')
  assert.equal(c.aliases[0].content, '10.1.1.2,10.1.1.9')
})
test('Déplacement · absence de passerelle validée, DHCP sans plage et candidat pris après approbation', async (t) => {
  const c = await setup(t)
  const network = c.graph.zones.find((z) => z.vlan === 30).selector
  assert.equal((await c.review({ network })).error, 'move_gateway4')
  const p = await c.review({ network, gw4: 'none' })
  assert.ok(p.token)
  c.reservations.push({ ip_address: '10.0.3.2', hw_address: '11:22:33:44:55:66' })
  assert.equal((await c.apply(p)).error, 'stale')
  c.f.state.cfg.net0 = c.f.state.cfg.net0.replace('ip=10.1.1.2/24,gw=10.1.1.1', 'ip=dhcp')
  assert.equal((await c.review({ network })).error, 'move_dhcp')
  assert.deepEqual(c.writes, [])
})
test('Déplacement · VM sans cloud-init, VLAN 30, aucun ipconfig écrit', async (t) => {
  const c = await setup(t)
  const network = c.graph.zones.find((z) => z.vlan === 30).selector
  const p = await c.review({ id: 151, network, policy: 'network' })
  assert.equal(p.move.cloud, false)
  const r = await c.apply(p)
  assert.equal(r.status, 'partial')
  assert.equal(r.error, 'move_vm')
  assert.match(c.vm.net0, /bridge=vmbr0,tag=30,rate=4/)
  assert.equal(c.vm.ipconfig0, undefined)
})
test('Déplacement · changement de bridge et retrait du VLAN sur une seule carte', async (t) => {
  const c = await setup(t)
  const service = c.f.state.service
  c.f.state.service = (cmd, input) => {
    if (cmd.includes("/network'"))
      return [
        JSON.stringify([
          { type: 'bridge', iface: 'vmbr0' },
          { type: 'bridge', iface: 'vmbr9', cidr: '198.51.100.22/24' },
        ]),
      ]
    return service(cmd, input)
  }
  const data = (await c.f.request('network', { access: c.access })).json
  const network = data.zones.find((z) => z.bridge === 'vmbr9').selector
  const p = await c.review({ network, gw4: 'none', policy: 'network' })
  const result = await c.apply(p)
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.match(c.f.state.cfg.net0, /bridge=vmbr9/)
  assert.doesNotMatch(c.f.state.cfg.net0, /tag=|gw=/)
})
test('Déplacement · réponse OPNsense perdue, carte rétablie, aucune réémission ni application hasardeuse', async (t) => {
  const c = await setup(t)
  c.cfg.drop = 'setRule'
  const result = await c.apply(await c.review())
  assert.equal(result.status, 'partial')
  assert.equal(result.reports[0].state, 'restored')
  assert.equal(result.reports.at(-1).state, 'uncertain')
  assert.equal(c.writes.filter((v) => v === 'setRule').length, 1)
  assert.ok(!c.writes.includes('apply') && !c.writes.includes('reconfigure'))
})
test('Déplacement · copie d’une exception PostgreSQL collective uniquement sur sélection explicite', async (t) => {
  const c = await setup(t)
  c.rules[1].source_net = 'any'
  const p = await c.review()
  assert.ok(!p.stages.includes('move_stage'))
  const rules = (await c.f.request('firewall', { access: c.access, id: 121 })).json.rules
  const keep = rules.filter((r) => r.port === '5432').map((r) => r.ref)
  const result = await c.apply(await c.review({ policy: 'selected', keep }))
  assert.equal(result.status, 'verified', JSON.stringify(result))
  assert.equal(c.rules[1].source_net, 'any')
  assert.equal(c.rules[2].source_net, '10.0.2.2')
  assert.equal(c.rules[2].destination_port, '5432')
})
test('Déplacement · VM en attente, aucun basculement implicite dans le système', async (t) => {
  const c = await setup(t)
  const p = await c.review({ id: 151, policy: 'network' })
  const read = c.f.state.service
  const before = structuredClone(c.vm)
  c.f.state.service = (cmd, input) =>
    cmd.includes('/qemu/151/config') && cmd.includes('--current')
      ? [JSON.stringify(before)]
      : read(cmd, input)
  const r = await c.apply(p)
  assert.equal(r.status, 'partial')
  assert.equal(r.live, 'pending')
  assert.equal(r.error, 'move_pending')
})
test('Déplacement · refus du plan si le profil est révoqué ou si la carte est devenue ambiguë', async (t) => {
  const c = await setup(t)
  const p = await c.review()
  c.f.state.cfg.net1 = 'name=eth1,bridge=vmbr0,ip=manual,tag=30'
  assert.equal((await c.apply(p)).error, 'move_nic')
  const other = await c.review({ nic: 'net0' })
  await c.f.request('activate', {})
  assert.equal((await c.apply(other)).error, 'changed')
  assert.deepEqual(c.writes, [])
})
