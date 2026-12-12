import { Boxes, Server, HardDrive, MemoryStick, Network } from 'lucide-react'
import { consolidate } from './fleet.ts'
import { l, locale } from './locale.ts'
import { gib } from './host.ts'
import type { Project } from './projects.ts'

export function size(bytes?: number | null) {
  if (bytes == null) return '—'
  return (bytes / gib).toLocaleString(locale(), { maximumFractionDigits: 1 }) + l(' Gio', ' GiB')
}
export function FleetStats({ projects, open }: { projects: Project[]; open: (p: Project) => void }) {
  const stats = consolidate(projects)
  const cards = [
    { label: l('Hôtes distincts', 'Unique hosts'), value: stats.hosts, icon: Server },
    { label: l('Instances', 'Instances'), value: stats.vm + ' VM · ' + stats.ct + ' CT', icon: Boxes },
    { label: l('RAM libre mesurée', 'Measured free RAM'), value: size(stats.ram), icon: MemoryStick },
    {
      label: l('Stockage libre estimé', 'Estimated free space'),
      value: size(stats.free),
      icon: HardDrive,
    },
  ]
  return (
    <>
      <div className="pv-stats">
        {cards.map(({ label, value, icon: Icon }) => (
          <section className="panel" key={label}>
            <small>
              <Icon size={16} />
              {label}
            </small>
            <b>{value}</b>
          </section>
        ))}
      </div>
      {!!stats.networks.length && (
        <details className="panel pv-connections">
          <summary>
            {l('Segments communs possibles', 'Possible shared segments')} · {stats.networks.length}
          </summary>
          <p>
            {l(
              'Même bridge et VLAN dans le même périmètre. Vérifie la connectivité physique.',
              'Matching bridge and VLAN within the same scope. Check physical connectivity.',
            )}
          </p>
          {stats.networks.map((network, i) => (
            <div className="pv-path" key={i}>
              <b>
                <Network size={16} />
                {network.title}
              </b>
              <div>
                {network.hosts.map((p) => (
                  <button key={p.id} onClick={() => open(p)}>
                    <Server size={15} />
                    {p.board.report.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </details>
      )}
    </>
  )
}
