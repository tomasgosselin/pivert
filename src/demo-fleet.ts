import { example, observed } from './exploration.ts'
import { normalizeInfra } from './infra.ts'
import { normalizeProject, type Project } from './projects.ts'
import { gib } from './host.ts'
import { l } from './locale.ts'

// Synthetic data for the stand-alone edition. Never use a configured server profile.
export function demoFleet(now = Date.now()) {
  const day = 86400000
  const demo = l('Démo', 'Demo')
  return ['pve-brux-01', 'pve-brux-02', 'pve-namur'].map((node, k) => {
    const id = crypto.randomUUID()
    const paired = k !== 2
    const site = paired ? l('Bruxelles', 'Brussels') : 'Namur'
    const cluster = paired ? 'bru-prod' : null
    const client = paired ? 'Studio Canopée' : 'Atelier Mosan'
    const services = [
      ['opnsense', 'caddy', 'portail', 'forge', 'postgres', 'grafana', 'bureau'],
      ['erp', 'proxy', 'boutique', 'wiki', 'cache', 'metrics', 'rendu'],
      ['routeur', 'web', 'photos', 'planning', 'archives', 'sonde', 'atelier'],
    ][k]
    const revisions: Project[] = []
    for (let i = 0; i < 14; i++) {
      const saved = now - (13 - i) * day - k * 60000
      const board = example(),
        r = board.report
      board.origin = 'report'
      board.gateway = k === 1 ? null : 100 + k * 100
      r.name = node
      r.metrics = {
        status: 'online',
        cpu: 0.15 + k * 0.1 + ((i * 7 + 3) % 11) * 0.03,
        mem: (23 + i + k * 8) * gib,
        maxmem: 64 * gib,
        maxcpu: 16,
      }
      for (const s of r.storage ?? []) {
        if (s.storage === 'data-zfs') {
          s.used = (650 + 180 * k + i * (10 + k * 4)) * gib
          s.avail = s.total! - s.used
        }
      }
      if (i < 10) r.guests.pop()
      r.guests.forEach((g, j) => {
        g.id += k * 100
        g.name = services[j]
        if (k === 1 && j === 0)
          g.ports = [{ bridge: 'vmbr0', tag: 20, trunk: false, firewall: true, nic: 'net0' }]
        if (j === 2 && i < 13) g.ports![0].tag = 20
        g.metrics = {
          cpu: 0.04 * (1 + ((j + i) % 7)),
          mem: (1 + (j % 3)) * gib,
          maxmem: (j === 3 && i >= 12 ? 8 : 4) * gib,
          status: 'running',
          maxcpu: 2,
          netin: (12 + i * (6 + j)) * gib,
          netout: (8 + i * (4 + j)) * gib,
          hastate: paired && j === 3 ? 'started' : undefined,
        }
      })
      board.lanes = observed(r)
      const addresses = r.guests
        .filter((g) => g.ports?.[0]?.tag === 10)
        .map((g) => ({
          kind: 'reserved' as const,
          name: g.name,
          network: '192.0.2.0/24',
          segment: 'vmbr0:10',
          start: '192.0.2.' + (g.id - 90 * k - 90),
          end: '',
          depends: g.name === services[2] ? services[1] : '',
        }))
      const infra = normalizeInfra({
        cluster,
        quorate: paired ? true : null,
        nodes: (paired ? ['pve-brux-01', 'pve-brux-02'] : [node]).map((name) => ({
          name,
          online: true,
        })),
        jobs: [{ storage: 'pbs-demo', node, schedule: '02:00', enabled: true }],
        age: 7,
        pbs: true,
        version: '9.0 (demo)',
        updates: 4 + 10 * k,
        users: null,
        acl: null,
        templates: [],
        sdn: [],
        snapshots: r.guests
          .filter((g) => g.ports)
          .map((g) => ({
            vmid: g.id,
            kind: g.kind,
            time: saved - 3600000,
            size: 8 * gib,
            verified: 'ok',
          })),
      })
      revisions.push(
        normalizeProject({
          id,
          board,
          addresses,
          infra,
          rev: i + 1,
          saved,
          keep: 30,
          name:
            demo +
            ' · ' +
            [
              l('Services web', 'Web services'),
              l('Applications métier', 'Business apps'),
              l('Atelier graphique', 'Design studio'),
            ][k],
          auto: false,
          meta: { client, site, cluster: cluster ?? undefined, tags: demo },
        }),
      )
    }
    return revisions
  })
}
