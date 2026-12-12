import { useState, useContext } from 'react'
import { Cable, Trash2 } from 'lucide-react'
import { Shell, Notice } from './ui.tsx'
import { UserContext } from './Gate.tsx'
import { l } from './locale.ts'
import { segmentKey } from './exploration.ts'
import { cleanPlan, overlaps, type Lease } from './ipam.ts'
import type { Project } from './projects.ts'
import { saveProject } from './library.ts'

export function AddressBook({
  p,
  projects,
  refresh,
}: {
  p: Project
  projects: Project[]
  refresh: (p: Project) => void
}) {
  const [show, toggle] = useState(false)
  const [rows, edit] = useState(p.addresses ?? [])
  const [error, warn] = useState('')
  const [busy, block] = useState(false)
  const user = useContext(UserContext)
  const readonly = user?.role === 'reader'
  const [draft, set] = useState<Lease>({
    name: '',
    kind: 'reserved',
    start: '',
    end: '',
    network: '',
    segment: p.board.lanes[0] ? segmentKey(p.board.lanes[0]) : '',
    depends: '',
  })
  const names = {
    reserved: l('Réservation', 'Reservation'),
    dhcp: 'DHCP',
    device: l('Équipement physique', 'Physical device'),
    gateway: 'OPNsense',
  }
  const add = () => {
    try {
      const next = cleanPlan([...rows, draft])
      const conflict = projects.find(
        (q) =>
          q.id !== p.id &&
          q.meta?.client === p.meta?.client &&
          q.meta?.site === p.meta?.site &&
          q.addresses?.some((r) => overlaps(r, next.at(-1)!)),
      )
      if (conflict) throw new Error(l('Conflit avec ', 'Conflict with ') + conflict.name)
      edit(next)
      set({ ...draft, name: '', start: '', end: '', depends: '' })
      warn('')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function save() {
    block(true)
    try {
      refresh(await saveProject({ ...p, addresses: rows }))
      toggle(false)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      block(false)
    }
  }
  const input = (key: keyof Lease, label: string, placeholder = '', list?: string) => (
    <label>
      {label}
      <input
        maxLength={100}
        list={list}
        placeholder={placeholder}
        value={draft[key]}
        onChange={(e) => set({ ...draft, [key]: e.target.value })}
      />
    </label>
  )
  return (
    <>
      <button
        className="link"
        onClick={() => {
          edit(p.addresses ?? [])
          warn('')
          toggle(true)
        }}
      >
        <Cable size={15} />
        IPAM · {p.addresses?.length ?? 0}
      </button>
      {show && (
        <Shell
          wide
          title={l('Plan d’adressage', 'Address plan')}
          kicker={p.name}
          onClose={() => toggle(false)}
          footer={
            !readonly && (
              <button className="primary" disabled={busy} onClick={save}>
                {l('Enregistrer le plan', 'Save address plan')}
              </button>
            )
          }
        >
          <div className="pv-stack">
            <Notice>
              {l(
                'Plan déclaratif. Les réservations ne sont pas envoyées aux serveurs DHCP.',
                'Planning only. Reservations are not sent to DHCP servers.',
              )}
            </Notice>
            {p.infra?.routers?.map((r) => (
              <details key={r.name}>
                <summary>
                  OPNsense · {r.name} · {r.interfaces?.length ?? '?'}
                </summary>
                {r.interfaces?.map((port, j) => (
                  <p key={j}>
                    {port.name} · {port.status} · {port.address}
                  </p>
                ))}
              </details>
            ))}
            {!readonly && (
              <form
                className="pv-fields"
                onSubmit={(e) => {
                  e.preventDefault()
                  add()
                }}
              >
                <label>
                  Type
                  <select
                    value={draft.kind}
                    onChange={(e) => set({ ...draft, kind: e.target.value as Lease['kind'] })}
                  >
                    {Object.entries(names).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                {input('name', l('Nom ou service', 'Name or service'), '', 'pv-services')}
                {input('segment', 'Segment', 'vmbr0:10', 'pv-segments')}
                {input('network', l('Sous-réseau CIDR', 'CIDR network'), '10.0.0.0/24')}
                {input('start', draft.kind === 'dhcp' ? l('Première IP', 'First IP') : 'IP', '10.0.0.2')}
                {draft.kind === 'dhcp' && input('end', l('Dernière IP', 'Last IP'))}
                {input('depends', l('Dépend de', 'Depends on'), '', 'pv-services')}
                <datalist id="pv-services">
                  {[
                    ...new Set([
                      ...p.board.report.guests.map((g) => g.name),
                      ...rows.map((r) => r.name),
                    ]),
                  ].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </datalist>
                <datalist id="pv-segments">
                  {p.board.lanes.map((z) => (
                    <option key={segmentKey(z)}>{segmentKey(z)}</option>
                  ))}
                </datalist>
                <button className="secondary">{l('Ajouter au plan', 'Add to plan')}</button>
              </form>
            )}
            {error && <Notice error>{error}</Notice>}
            {rows.map((r, k) => (
              <div className="pv-path" key={k}>
                <b>
                  {r.segment} · {r.network}
                </b>
                <div>
                  <strong>
                    {names[r.kind]} · {r.name}
                    {r.depends && ' → ' + r.depends}
                  </strong>
                  <small>
                    {r.start}
                    {r.kind === 'dhcp' && ' – ' + r.end}
                  </small>
                </div>
                {!readonly && (
                  <button
                    className="icon-btn"
                    aria-label={l('Retirer', 'Remove') + ' ' + r.name}
                    onClick={() => edit(rows.filter((_, i) => k !== i))}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </Shell>
      )}
    </>
  )
}
