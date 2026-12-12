import { Boxes, Server, HardDrive, MemoryStick } from 'lucide-react'
import { consolidate } from './fleet.ts'
import { l, locale } from './locale.ts'
import { gib } from './host.ts'
import type { Overview } from './timeline.ts'

export function size(bytes?: number | null) {
  if (bytes == null) return '—'
  return (bytes / gib).toLocaleString(locale(), { maximumFractionDigits: 1 }) + l(' Gio', ' GiB')
}
export function FleetStats({ projects }: { projects: Overview[] }) {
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
  )
}
