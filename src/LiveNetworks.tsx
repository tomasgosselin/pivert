import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LoaderCircle, Network, ShieldCheck } from 'lucide-react'
import { l } from './locale.ts'
import { privateResponse, sshMessage } from './ssh-client.ts'
import { profiles } from './OpnAccessForm.tsx'
import './live-networks.css'

type Vlan = number | null | 'unknown'
type Member = { id: number; kind: string; name?: string; nic: string; role: string }
type Zone = {
  ref: string
  hostVlans?: { device?: string; configured?: string[] }[]
  bridgeOnly?: boolean
  bridge: string | null
  vlan: Vlan
  issue?: string
  interface?: {
    id: string
    label?: string
    addresses?: string[]
    mac?: string
    vm?: number
    nic?: string
    vlan: Vlan
  }
  subnets?: { cidr: string; sources: string[] }[]
  gateways?: { ip: string; source: string; guest: number; nic: string; count: number }[]
  members?: Member[]
  memberCount?: number
}
type Card = {
  nic: string
  device?: string
  observedMac?: string
  mac?: string
  bridge: string | null
  vlan: Vlan
  zones: string[]
  issue?: string
  trunks: Vlan[]
  firewall: boolean | null
  disconnected: boolean
  ipv4: string
  ipv6: string
  configured?: string[]
  active?: string[] | null
  gateways?: string[]
  routes?: string[] | null
  gatewayConfigured: boolean
  activeKnown: boolean
}
type Guest = {
  kind: string
  id: number
  name?: string
  interfaces: Card[] | null
  errors: Record<string, string>
  checkedAt?: number
}
export type NetworkReading = {
  at: number
  errors?: Record<string, string>
  addresses?: boolean
  completeMembership?: boolean
  guest?: Guest
  guests?: Guest[]
  zones?: Zone[]
  zone?: Zone
  members?: Member[]
  network?: string
  multiNicCT?: number[]
  vlans?: number[]
  trunkVlans?: number[]
  unusedBridges?: string[]
  omitted?: number
  unread?: number[]
  bridges?: { bridge: string; declared: boolean | null; used: boolean | null; guests: number }[]
}

const unknown = () => l('Inconnu', 'Unknown')
const tag = (v: Vlan) => (v === null ? l('Sans tag', 'Untagged') : 'VLAN ' + (v === 'unknown' ? '?' : v))
const mode = (v: string) =>
  v === 'unknown' ? '?' : v === 'static' ? l('statique', 'static') : v === 'dhcp' ? 'DHCP' : v
function reason(code: string) {
  const values: Record<string, string> = {
    off: l('Source désactivée', 'Source disabled'),
    ct_scope: l('Périmètre limité au CT', 'CT scope only'),
    missing: l('Aucune connexion disponible', 'No connection available'),
    locked: l('Coffre verrouillé', 'Vault locked'),
    multiple_profiles: l('Choisis un profil OPNsense', 'Choose an OPNsense profile'),
    ambiguous_vm: l('Identification de la VM ambiguë', 'Ambiguous VM identity'),
    unverified_vm: l('Aucune VM vérifiée par MAC', 'No VM verified by MAC'),
    missing_mac: l('MAC absente', 'Missing MAC'),
    ambiguous_mac: l('Plusieurs cartes correspondent', 'Multiple adapters match'),
    unmatched_mac: l('MAC sans correspondance', 'Unmatched MAC'),
    invalid_link: l('Liaison non vérifiée', 'Unverified link'),
    disabled: l('Interface désactivée', 'Disabled interface'),
    double_tag: l('Double marquage VLAN', 'Double VLAN tagging'),
    vlan_mismatch: l('VLAN incompatible ou inconnu', 'Unknown or incompatible VLAN'),
    duplicate_interface: l('Interface en double', 'Duplicate interface'),
    ambiguous_segment: l('Plusieurs interfaces possibles', 'Several possible interfaces'),
    trunk: l('Trunk, affectation à vérifier', 'Trunk, verify membership'),
    agent_disabled: l('Agent invité désactivé', 'Guest agent disabled'),
    unverified: l('Carte non identifiée', 'Unverified adapter'),
    denied: l('Accès refusé', 'Access denied'),
    changed: l('Cible modifiée', 'Target changed'),
    limit: l('Relevé incomplet', 'Incomplete reading'),
  }
  return values[code] ?? l('Lecture indisponible', 'Read unavailable')
}

function Problems({ errors }: { errors?: Record<string, string> }) {
  const keys: Record<string, string> = {
    opnsense: 'OPNsense',
    bridges: 'Bridges',
    config: l('Configuration', 'Configuration'),
    active: l('Adresses actives', 'Live addresses'),
    addresses: 'IP',
    routes4: 'Routes IPv4',
    routes6: 'Routes IPv6',
  }
  return Object.entries(errors ?? {}).map(([k, v]) => (
    <small className="network-issue" key={k}>
      {keys[k] ?? k} · {reason(v)}
    </small>
  ))
}

function source(s: string) {
  if (s === 'host_vlan') return l('VLAN du nœud', 'host VLAN')
  return s === 'active'
    ? l('relevé', 'observed')
    : s === 'configured'
      ? l('configuration', 'configured')
      : s === 'opnsense'
        ? 'OPNsense'
        : s
}
function zoneName(z: Zone) {
  return (
    [
      z.interface?.label || z.interface?.id || z.hostVlans?.[0]?.device,
      z.bridge,
      !z.bridgeOnly && tag(z.vlan),
    ]
      .filter(Boolean)
      .join(' · ') || z.ref
  )
}
function Members({ rows }: { rows: Member[] }) {
  return (
    <div className="network-members">
      {rows.map((m) => (
        <span key={m.id + m.nic}>
          {m.kind} {m.id} {m.name} · {m.nic}
          {m.role === 'router' && ' · OPNsense'}
        </span>
      ))}
    </div>
  )
}
function ZoneDetails({ z }: { z: Zone }) {
  const iface = z.interface
  return (
    <div className="network-lines">
      {z.issue && <small className="network-issue">{reason(z.issue)}</small>}
      {z.hostVlans?.map((row, i) => (
        <span key={i}>
          {l('VLAN du nœud', 'Host VLAN')} · {row.device} {row.configured?.join(', ')}
        </span>
      ))}
      {iface ? (
        <>
          <span>
            OPNsense · {iface.id} {iface.vm && ' · VM ' + iface.vm + ' / ' + iface.nic}{' '}
            {iface.mac && ' · ' + iface.mac}
          </span>
          {!!iface.addresses?.length && (
            <span>
              {l('Adresses de l’interface', 'Interface addresses')} · {iface.addresses.join(', ')}
            </span>
          )}
        </>
      ) : (
        <span>{l('Interface OPNsense non identifiée', 'OPNsense interface unknown')}</span>
      )}
      {z.subnets && (
        <span>
          {l('Préfixes calculés', 'Derived prefixes')} ·{' '}
          {z.subnets.map((s) => s.cidr + ' (' + s.sources.map(source).join(', ') + ')').join(' · ') ||
            '—'}
        </span>
      )}
      {z.gateways && (
        <span>
          {l('Passerelles des invités', 'Guest gateways')} ·{' '}
          {z.gateways
            .map(
              (g) =>
                g.ip +
                ' (' +
                source(g.source) +
                ' · ' +
                g.guest +
                '/' +
                g.nic +
                (g.count > 1 ? ' +' + (g.count - 1) : '') +
                ')',
            )
            .join(' · ') || '—'}
        </span>
      )}
      {z.members && <Members rows={z.members} />}
    </div>
  )
}

function Cards({ guest, zones, addresses }: { guest: Guest; zones: Zone[]; addresses: boolean }) {
  const display = (values?: string[] | null) =>
    values?.join(', ') || (values ? l('Aucune', 'None') : unknown())
  return (
    <div className="network-cards">
      <Problems errors={guest.errors} />
      {guest.interfaces?.length === 0 && (
        <span>{l('Aucune interface configurée', 'No configured adapters')}</span>
      )}
      {guest.interfaces?.map((c) => {
        const matches = zones.filter((z) => c.zones.includes(z.ref))
        return (
          <div className="network-card" key={c.nic}>
            <strong>
              {c.nic}
              {c.device && ' / ' + c.device} · {c.bridge || '?'} · {tag(c.vlan)}
            </strong>
            <div className="network-lines">
              {c.issue && <small className="network-issue">{reason(c.issue)}</small>}
              {c.disconnected && (
                <small className="network-issue">{l('Lien déconnecté', 'Link down')}</small>
              )}
              {matches.map((z) => (
                <span key={z.ref}>
                  {l('Zone', 'Zone')} · {z.interface?.label || z.interface?.id || z.ref}
                  {z.interface?.vm
                    ? ' · OPNsense ' +
                      z.interface.id +
                      (z.interface.vlan ? ' · VLAN ' + z.interface.vlan : '')
                    : ' · ' + l('OPNsense non identifié', 'OPNsense unknown')}
                  {z.issue && ' · ' + reason(z.issue)}
                </span>
              ))}
              {!!c.trunks.length && <span>Trunk · {c.trunks.join(', ')}</span>}
              <span>
                {c.mac
                  ? 'MAC ' + c.mac + ' · '
                  : c.observedMac && l('MAC relevée ', 'Observed MAC ') + c.observedMac + ' · '}
                {l('Option pare-feu Proxmox', 'Proxmox firewall option')} ·{' '}
                {c.firewall === null
                  ? '?'
                  : c.firewall
                    ? l('activée', 'enabled')
                    : l('désactivée', 'disabled')}
              </span>
              <span>
                IPv4 · {mode(c.ipv4)}　 IPv6 · {mode(c.ipv6)}
              </span>
            </div>
            {addresses ? (
              <dl>
                <dt>{l('IP configurées', 'Configured IPs')}</dt>
                <dd>{display(c.configured)}</dd>
                <dt>{l('IP actives', 'Live IPs')}</dt>
                <dd>{display(c.active)}</dd>
                <dt>{l('Passerelle configurée', 'Configured gateway')}</dt>
                <dd>{display(c.gateways)}</dd>
                <dt>{l('Passerelle relevée', 'Observed gateway')}</dt>
                <dd>{display(c.routes)}</dd>
              </dl>
            ) : (
              <span>
                {l('Passerelle configurée', 'Gateway configured')} ·{' '}
                {c.gatewayConfigured ? l('Oui', 'Yes') : l('Non', 'No')}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function NetworkFacts({ data }: { data: NetworkReading }) {
  const zones = data.zones ?? []
  return (
    <div className="network-facts">
      <Problems errors={data.errors} />
      {data.guest && <Cards guest={data.guest} zones={zones} addresses={!!data.addresses} />}
      {data.bridges && (
        <>
          <div className="network-stats">
            {!!data.vlans?.length && <span>VLAN · {data.vlans.join(', ')}</span>}
            {!!data.trunkVlans?.length && (
              <span>
                {l('Autorisés sur les trunks', 'Allowed on trunks')} · {data.trunkVlans.join(', ')}
              </span>
            )}
            <span>
              {l('CT multi-interfaces', 'Multi-interface CTs')} · {data.multiNicCT?.join(', ') || '—'}
            </span>
            <span>
              {l('Bridges sans invité', 'Unused bridges')} · {data.unusedBridges?.join(', ') || '—'}
            </span>
          </div>
          {data.bridges.some((b) => b.used === null) && (
            <small>
              {l('Utilisation inconnue', 'Usage unknown')} ·{' '}
              {data.bridges
                .filter((b) => b.used === null)
                .map((b) => b.bridge)
                .join(', ')}
            </small>
          )}
          {!data.completeMembership && (
            <small className="network-issue">
              {l(
                'Inventaire partiel. Certains rattachements restent inconnus.',
                'Partial inventory. Some memberships are unknown.',
              )}{' '}
              {data.unread?.join(', ')} {!!data.omitted && '+' + data.omitted}
            </small>
          )}
        </>
      )}
      {data.zone && (
        <>
          <strong>{zoneName(data.zone)}</strong>
          <ZoneDetails z={data.zone} />
        </>
      )}
      {data.members && (
        <>
          <strong>
            {data.network} · {data.members.length} {l('cartes', 'adapters')}
          </strong>
          <Members rows={data.members} />
        </>
      )}
      {zones.map((z) => {
        const count =
          z.memberCount ?? new Set(z.members?.filter((m) => m.role === 'guest').map((m) => m.id)).size
        return (
          <details key={z.ref} className="network-zone">
            <summary>
              {zoneName(z)}
              {!data.guest &&
                !z.issue &&
                ' · ' +
                  count +
                  (count === 1
                    ? l(' invité identifié', ' identified guest')
                    : l(' invités identifiés', ' identified guests'))}
              {z.issue && ' · ' + l('À vérifier', 'Check link')}
            </summary>
            <ZoneDetails z={z} />
          </details>
        )
      })}
      {data.guests && (
        <details className="network-zone">
          <summary>
            {l('Cartes par invité', 'Adapters by guest')} · {data.guests.length}
          </summary>
          {data.guests.map((g) => (
            <details key={g.id}>
              <summary>
                {g.kind} {g.id} {g.name} · {g.interfaces?.length ?? '?'}
              </summary>
              <Cards guest={g} zones={zones} addresses={!!data.addresses} />
            </details>
          ))}
        </details>
      )}
    </div>
  )
}

export function NetworkSource({
  value,
  choose,
  disabled,
}: {
  value: string
  choose: (s: string) => void
  disabled: boolean
}) {
  const [options, set] = useState<{ id: string; origin: string }[]>([])
  useEffect(() => {
    let current = true
    void profiles()
      .then((v) => {
        if (current) set(v.saved)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  return (
    <label className="network-source">
      OPNsense
      <select value={value} disabled={disabled} onChange={(e) => choose(e.target.value)}>
        <option value="">{l('Session ou profil unique', 'Session or sole profile')}</option>
        {options.map((v) => (
          <option value={v.id} key={v.id}>
            {v.origin}
          </option>
        ))}
        {value && value !== 'off' && !options.some((v) => v.id === value) && (
          <option value={value}>{l('Profil indisponible', 'Unavailable profile')}</option>
        )}
        <option value="off">{l('Ne pas interroger', 'Skip')}</option>
      </select>
    </label>
  )
}

export function LocalNetwork({
  access,
  id,
  initial,
}: {
  access: string
  id?: number
  initial?: ReactNode
}) {
  const [router, setRouter] = useState('')
  const [data, show] = useState<NetworkReading>()
  const [error, warn] = useState('')
  const [busy, work] = useState(false)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  async function load() {
    if (current.current) {
      current.current.abort()
      return
    }
    const request = new AbortController()
    current.current = request
    work(true)
    show(undefined)
    warn('')
    try {
      const response = await privateResponse(
        'ssh/network',
        { access, id, router: router || undefined },
        request.signal,
      )
      const result = await response.json()
      if (!request.signal.aborted) show(result)
    } catch (e) {
      if (!request.signal.aborted) warn(sshMessage((e as Error).message))
    } finally {
      current.current = null
      work(false)
    }
  }
  return (
    <section className="live-network">
      <div className="network-toolbar">
        <strong>
          <Network size={16} />{' '}
          {id ? l('Réseau de l’invité', 'Guest network') : l('Réseaux du nœud', 'Node networks')}
        </strong>
        <NetworkSource
          value={router}
          choose={(v) => {
            setRouter(v)
            show(undefined)
            warn('')
          }}
          disabled={busy}
        />
        <button type="button" className="secondary" onClick={() => void load()}>
          {busy ? <LoaderCircle className="spin" size={14} /> : <ShieldCheck size={14} />}
          {busy
            ? l('Annuler le relevé', 'Cancel network read')
            : id
              ? l('Lire le réseau', 'Read network')
              : l('Lire les réseaux', 'Read networks')}
        </button>
      </div>
      <small>
        {l('Lecture locale, sans envoi à OpenAI', 'Local read, no data sent to OpenAI')}
        {data && ' · ' + new Date(data.guest?.checkedAt ?? data.at).toLocaleTimeString()}
      </small>
      {error && (
        <span role="alert" className="danger">
          {error}
        </span>
      )}
      {data ? <NetworkFacts data={data} /> : initial}
    </section>
  )
}
