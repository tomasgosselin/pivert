import { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, LoaderCircle } from 'lucide-react'
import { l } from './locale.ts'
import type { NetworkView } from './LiveNetworks.tsx'
import { moveLabel, MoveResult } from './MoveInfo.tsx'
import { approve, privateRequest, sshMessage, moved, type FirewallReport } from './ssh-client.ts'
import { FirewallReports } from './FirewallInfo.tsx'

type Result = {
  status: string
  error?: string
  live?: string
  connectivity?: string
  reports: FirewallReport[]
}
export default function MoveGuest({ id, view }: { id?: number; view: NetworkView }) {
  const [open, show] = useState(false)
  const [busy, work] = useState(false)
  const [error, warn] = useState('')
  const [result, report] = useState<Result>()
  const [guest, pick] = useState(id)
  const [port, choose] = useState('')
  const [zone, select] = useState('')
  const [policy, setPolicy] = useState('preserve')
  const [keep, retain] = useState<string[]>([])
  const [rules, offer] = useState<
    {
      ref: string
      action: string
      layer: string
      protocol: string
      port: string
      destination: string
      source: string
    }[]
  >([])
  const guests = view.data?.guests ?? []
  const current = guests.find((g) => g.id === guest)
  const cards = current?.interfaces ?? []
  const nic = cards.length === 1 ? cards[0].nic : port
  const card = cards.find((c) => c.nic === nic)
  const zones =
    view.data?.zones?.filter(
      (z) =>
        z.selector &&
        z.bridge &&
        z.vlan !== 'unknown' &&
        !z.issue &&
        !z.bridgeOnly &&
        !current?.interfaces?.some((c) => c.zones.includes(z.ref)),
    ) ?? []
  const target = zones.find((z) => z.selector === zone)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const access = view.access
  useEffect(() => {
    retain([])
    offer([])
    if (!open || !guest || policy !== 'selected') return
    let active = true
    void privateRequest<{
      rules: ((typeof rules)[number] & {
        enabled: boolean
        match: { cards: string[] }
        interface: string
      })[]
    }>('ssh/firewall', { access, id: guest, router: view.router || undefined })
      .then((r) => {
        if (active)
          offer(
            r.rules.filter(
              (rule) =>
                rule.enabled &&
                ['PASS', 'ACCEPT'].includes(rule.action) &&
                (rule.layer === 'opnsense' ||
                  (rule.layer === 'guest' && rule.match.cards.includes(nic))),
            ),
          )
      })
      .catch((e) => {
        if (active) warn(sshMessage(e.message))
      })
    return () => {
      active = false
    }
  }, [open, access, view.router, guest, nic, policy])
  async function toggle() {
    if (open) {
      show(false)
      return
    }
    work(true)
    warn('')
    report(undefined)
    select('')
    choose('')
    setPolicy('preserve')
    request.current = new AbortController()
    try {
      await view.load(undefined, request.current)
      if (!request.current.signal.aborted) show(true)
    } catch (e) {
      if (!request.current.signal.aborted) warn(sshMessage((e as Error).message))
    } finally {
      work(false)
    }
  }
  async function review(form: HTMLFormElement) {
    if (!card || !target || !access || !guest || busy) return
    const values = new FormData(form)
    const field = (k: string) => String(values.get(k) ?? '').trim() || null
    work(true)
    warn('')
    report(undefined)
    try {
      const token = await approve('move', {
        access,
        action: 'move',
        router: view.router || undefined,
        id: guest,
        nic,
        network: zone,
        policy,
        keep,
        ipv4: field('ipv4'),
        gw4: field('gw4'),
        ipv6: field('ipv6'),
        gw6: field('gw6'),
      })
      const reply = await privateRequest<Result>('ssh/apply', { token })
      moved(access, guest, view.router)
      report(reply)
      show(false)
    } catch (e) {
      const code = (e as Error).message
      warn(moveLabel(code) ?? sshMessage(code))
    } finally {
      work(false)
    }
  }
  if (!access) return null
  return (
    <>
      <div className="network-toolbar">
        <button className="secondary" type="button" disabled={busy} onClick={() => void toggle()}>
          {busy ? <LoaderCircle className="spin" size={15} /> : <ArrowRightLeft size={15} />}
          {open
            ? l('Fermer le déplacement', 'Close move')
            : l('Déplacer entre zones', 'Move between zones')}
        </button>
      </div>
      {open && (
        <form
          className="move-form"
          onSubmit={(e) => {
            e.preventDefault()
            void review(e.currentTarget)
          }}
        >
          <fieldset disabled={busy}>
            {!id && (
              <label>
                {l('Invité', 'Guest')}
                <select
                  required
                  value={guest ?? ''}
                  onChange={(e) => {
                    pick(Number(e.target.value))
                    choose('')
                    select('')
                  }}
                >
                  <option value="">{l('Sélectionner', 'Select')}</option>
                  {guests.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.kind} {g.id} · {g.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {l('Carte à déplacer', 'Adapter to move')}
              <select
                required
                value={nic}
                onChange={(e) => {
                  choose(e.target.value)
                  select('')
                }}
              >
                <option value="">{l('Sélectionner', 'Select')}</option>
                {cards.map((c) => (
                  <option key={c.nic} value={c.nic}>
                    {c.nic} · {c.bridge} · {c.vlan ? 'VLAN ' + c.vlan : l('Sans tag', 'Untagged')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {l('Zone de destination', 'Destination zone')}
              <select required value={zone} onChange={(e) => select(e.target.value)}>
                <option value="">{l('Sélectionner', 'Select')}</option>
                {zones.map((z) => (
                  <option key={z.ref} value={z.selector}>
                    {[
                      z.interface?.label,
                      z.bridge,
                      z.vlan !== null ? 'VLAN ' + z.vlan : l('Sans tag', 'Untagged'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </label>
            {target && (
              <small>
                {target.subnets?.map((s) => s.cidr).join(' · ') ||
                  l('Préfixe inconnu', 'Unknown prefix')}
              </small>
            )}
            <div className="move-inputs" key={[guest, nic, zone].join('/')}>
              {[4, 6].map((f) => (
                <div key={f}>
                  <label>
                    IPv{f}
                    <input
                      name={'ipv' + f}
                      maxLength={54}
                      placeholder={
                        f === 4
                          ? l('Proposer, CIDR ou dhcp', 'Suggest, CIDR or dhcp')
                          : l('Proposer, CIDR, auto ou dhcp', 'Suggest, CIDR, auto or dhcp')
                      }
                    />
                  </label>
                  <label>
                    {l('Passerelle', 'Gateway')} IPv{f}
                    <input
                      name={'gw' + f}
                      maxLength={48}
                      placeholder={l('Déduire, IP ou none', 'Infer, IP or none')}
                    />
                  </label>
                </div>
              ))}
            </div>
            <small>
              {l(
                'Laisse les champs vides pour une proposition. « none » retire la passerelle.',
                'Leave blank for a proposal. “none” removes the gateway.',
              )}
            </small>
            <label>
              {l('Accès réseau', 'Network access')}
              <select value={policy} onChange={(e) => setPolicy(e.target.value)}>
                {['preserve', 'zone', 'selected', 'network'].map((p) => (
                  <option key={p} value={p}>
                    {moveLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            {policy === 'selected' && (
              <div className="move-impacts">
                {rules.map((r) => (
                  <label key={r.ref}>
                    <input
                      type="checkbox"
                      checked={keep.includes(r.ref)}
                      onChange={(e) =>
                        retain(e.target.checked ? [...keep, r.ref] : keep.filter((k) => r.ref !== k))
                      }
                    />
                    {r.ref} · {r.layer} · {r.protocol} · {r.source} → {r.destination} · {r.port}
                  </label>
                ))}
              </div>
            )}
            <button
              type="submit"
              className="primary"
              disabled={!card || !target || (policy === 'selected' && !keep.length)}
            >
              {l('Préparer le déplacement', 'Prepare move')}
            </button>
          </fieldset>
        </form>
      )}
      {error && (
        <div role="alert" className="danger">
          {error}
        </div>
      )}
      {result && (
        <div role="status">
          <MoveResult result={result} />
          <FirewallReports items={result.reports} />
          {result.error && (moveLabel(result.error) ?? sshMessage(result.error))}
        </div>
      )}
    </>
  )
}
