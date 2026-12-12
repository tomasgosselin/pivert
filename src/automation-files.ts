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
    const guests = report.guests.map((g) => {
      const address = addresses.find((a) => a.name === g.name && a.kind !== 'dhcp')?.start ?? null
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
