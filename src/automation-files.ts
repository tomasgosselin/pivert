import type { Project } from './projects.ts'

export function automationFiles(projects: Project[]) {
  const hosts: Record<string, { ansible_host: string; pivert_vmid: number; pivert_kind: string }> = {}
  const records = new Set<string>()
  const variables: Record<
    string,
    { node: string; guests: { vmid: number; kind: string; name: string; address: string | null }[] }
  > = {}
  for (const p of projects) {
    const report = p.board.report
    const addresses = p.addresses ?? []
    // Omit ambiguous targets. The source order must never choose a machine.
    const unique = new Map<string, string | null>()
    for (const a of addresses) {
      if (a.kind !== 'reserved' && a.kind !== 'device') continue
      unique.set(a.name, unique.has(a.name) ? null : a.start)
    }
    const seen = new Set<string>()
    for (const g of report.guests) {
      if (seen.has(g.name)) unique.delete(g.name)
      seen.add(g.name)
    }
    const guests = report.guests.map((g) => {
      const address = unique.get(g.name) ?? null
      if (address)
        hosts['pve_' + p.id.replaceAll('-', '_') + '_' + g.id] = {
          ansible_host: address,
          pivert_vmid: g.id,
          pivert_kind: g.kind,
        }
      return { vmid: g.id, kind: g.kind, name: g.name, address }
    })
    variables[p.id] = { node: report.name, guests }
    for (const a of addresses)
      if (
        a.kind !== 'dhcp' &&
        /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,150}$/.test(a.name) &&
        !a.name.includes('..')
      ) {
        records.add(a.name + ' 300 IN ' + (a.start.includes(':') ? 'AAAA' : 'A') + ' ' + a.start)
      }
  }
  return {
    'ansible-inventory.yml': JSON.stringify({ all: { hosts } }, null, 2),
    'pivert.tfvars.json': JSON.stringify({ pivert_projects: variables }, null, 2),
    'dns.zone': [...records].join('\n') + '\n',
  }
}
