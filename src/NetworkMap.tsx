import { useState } from 'react'
import { Server, Network, Box, Monitor, ArrowUpRight } from 'lucide-react'
import { consolidate } from './fleet.ts'
import { segment, segmentKey } from './exploration.ts'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'
import type { Overview } from './timeline.ts'

export function NetworkMap({ projects, open }: { projects: Overview[]; open: (p: Overview) => void }) {
  const { networks } = consolidate(projects)
  const [selected, select] = useState('')
  const group = networks.find((n) => n.key === selected) ?? networks[0]
  if (!group)
    return (
      <Notice>
        {l(
          'Aucun segment commun dans cette sélection. Deux hôtes du même client, site, datacenter et cluster doivent avoir un bridge et un VLAN identiques dans leurs relevés.',
          'No common segment in this selection. Two hosts in the same customer, site, datacenter and cluster must report a matching bridge and VLAN.',
        )}
      </Notice>
    )
  const { hosts, lane } = group
  return (
    <section className="panel pv-map">
      <div className="split">
        <h2>
          <Network size={18} />
          {l('Cartographie inter-hôtes', 'Cross-host map')}
        </h2>
        <select
          aria-label={l('Segment commun', 'Shared segment')}
          value={group.key}
          onChange={(e) => select(e.target.value)}
        >
          {networks.map((n) => (
            <option key={n.key} value={n.key}>
              {n.title}
            </option>
          ))}
        </select>
      </div>
      <div className="pv-tree">
        <div className="pv-hub">
          <Network size={22} />
          <div>
            <b>{lane.name}</b>
            <small>
              {[hosts[0].meta?.client, hosts[0].meta?.site, hosts[0].meta?.dc, hosts[0].meta?.cluster]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
        </div>
        <div className="pv-branches">
          {hosts.map((p) => (
            <div key={p.id} className="pv-branch">
              <button className="pv-host" onClick={() => open(p)}>
                <Server size={18} />
                <span>
                  <b>{p.board.report.name}</b>
                  <small>{p.name}</small>
                </span>
                <ArrowUpRight size={16} />
              </button>
              {p.board.report.guests.map((g) => {
                const nics = g.ports?.filter((port) => {
                  const s = segment(port)
                  return s && segmentKey(s) === segmentKey(lane)
                })
                if (!nics?.length) return null
                const Icon = g.kind === 'VM' ? Monitor : Box
                return (
                  <div key={g.id} className="pv-guest">
                    <Icon size={16} />
                    <span>
                      {g.name}
                      <small>
                        {g.kind} {g.id} · {nics.map((n) => n.nic).join(', ')}
                      </small>
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <p>
        {l(
          'Le rapprochement repose sur les bridges et VLAN observés. Confirme les liaisons physiques et les trunks sur les équipements.',
          'Inferred from observed bridges and VLANs. Verify physical links and trunks on your equipment.',
        )}
      </p>
    </section>
  )
}
