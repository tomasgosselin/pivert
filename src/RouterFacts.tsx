import { l } from './locale.ts'
import { sshMessage } from './ssh-client.ts'

type Side = { ipv4?: string; nic?: string; bridge?: string; blockPrivate?: boolean | null }
type Endpoint = { endpoint?: string; http?: number }
export type RouterReport = Endpoint & {
  at: number
  firmware?: string
  source?: 'overview' | 'assignment'
  migration?: 'review' | 'blocked' | 'proxmox_only'
  fallback?: Endpoint
  issues?: string[]
  error?: string
  wan?: Side
  lan?: Side
  gateway?: string | null
  otherLinks?: { nic: string; interface: string; issue: string }[]
}

const route = ({ endpoint, http }: Endpoint) =>
  [endpoint, http && 'HTTP ' + http].filter(Boolean).join(' · ')
const describe = (side: Side) => [side.nic, side.bridge, side.ipv4].filter(Boolean).join(' · ')

export function RouterFacts({ report: r }: { report: RouterReport }) {
  const title =
    r.source === 'overview'
      ? l('Vue d’ensemble', 'Overview')
      : r.source === 'assignment'
        ? l('Affectations', 'Assignments')
        : l('Diagnostic API', 'API check')
  return (
    <section
      className="astra-router-facts"
      data-blocked={r.migration === 'blocked' || !!r.error}
      aria-label={l('Diagnostic OPNsense', 'OPNsense diagnostics')}
    >
      <b>
        OPNsense {r.firmware} · {title}
      </b>
      <small>{new Date(r.at).toLocaleTimeString()}</small>
      {r.wan && <div>WAN · {describe(r.wan)}</div>}
      {r.lan && <div>LAN · {describe(r.lan)}</div>}
      {r.gateway && (
        <div>
          {l('Passerelle WAN', 'WAN gateway')} · {r.gateway}
        </div>
      )}
      {r.fallback && (
        <small>
          {route(r.fallback)} · {l('Lecture de compatibilité', 'Compatibility read')}
        </small>
      )}
      {r.error && (
        <div role="alert" className="danger">
          {route(r) && <div>{route(r)}</div>}
          {sshMessage(r.error)}
        </div>
      )}
      {r.issues?.map((issue) => (
        <div key={issue}>{sshMessage(issue)}</div>
      ))}
      {r.otherLinks?.map((link) => (
        <small key={link.nic}>
          {link.nic} · {link.interface} ·{' '}
          {link.issue === 'missing_bridge'
            ? l('Sans bridge identifié', 'No identified bridge')
            : l('Lien déconnecté', 'Disconnected link')}
        </small>
      ))}
      {r.migration === 'blocked' && <b>{l('Migration bloquée', 'Migration blocked')}</b>}
      {r.migration === 'review' && (
        <small>
          {l(
            'Lecture réussie. Les droits d’écriture ne sont pas testés.',
            'Read succeeded. Write privileges were not tested.',
          )}
        </small>
      )}
    </section>
  )
}
