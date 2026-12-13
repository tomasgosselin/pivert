import { useEffect, useState, type FormEvent } from 'react'
import { Check, Plus, Trash2, LockKeyhole } from 'lucide-react'
import { privateRequest, sshRequest } from './ssh-client.ts'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'
import { Unlock } from './GuestKey.tsx'
import { service, type Link, type Vault, type Scope, type RouterZone } from './service.ts'
import type { Guest } from './exploration.ts'

type Address = { ip: string; nic: string }
const profiles = () => privateRequest<Vault>('opnsense/profiles', {})

// Entries are reused directly from the encrypted SSH/OPNsense vault. Only
// profile identifiers, interface labels and normalized ranges leave it.
export function ServiceAccess({
  access,
  guests,
  rows,
  change,
  router,
  useRouter,
  reason,
  loading,
  setLoading,
  gateway,
  onZones,
}: {
  gateway?: number | null
  onZones: (zones: RouterZone[]) => void
  access: string
  guests: Guest[]
  rows: Scope[]
  change: (rows: Scope[]) => void
  router: string
  useRouter: (id: string) => void
  reason: (code: string) => string
  loading: boolean
  setLoading: (active: boolean) => void
}) {
  const [vault, update] = useState<Vault>()
  const [error, warn] = useState('')
  const [links, setLinks] = useState<Link[]>([])
  const [manual, type] = useState('')
  const [guest, choose] = useState<number>()
  const [addresses, pick] = useState<Address[]>([])
  const [fresh, reset] = useState(0)
  const [inline, show] = useState(false)
  const station = guests.find((g) => g.id === guest)
  const local = rows.some((r) => r.source === 'zone')
  function append(row: Scope) {
    if (rows.some((r) => r.source === row.source)) return
    change([...rows, row])
  }
  async function load(id: string) {
    warn('')
    setLoading(true)
    setLinks([])
    onZones([])
    try {
      const status = await profiles()
      update(status)
      const selected =
        status.saved.find((s) => s.id === id) ??
        (status.saved.length === 1 ? status.saved[0] : undefined)
      useRouter(selected?.id ?? '')
      if (selected) {
        const { interfaces, zones } = await service<{ interfaces: Link[]; zones: RouterZone[] }>(
          access,
          'networks',
          { router: selected.id, gateway },
        )
        setLinks(interfaces)
        onZones(zones)
      }
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  // A refresh after applying a plan also rotates the SSH handle. Only reload
  // the selector on mount or an explicit refresh, never behind the result.
  useEffect(() => {
    void load(router)
  }, [fresh])
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    setLoading(true)
    warn('')
    try {
      const file = data.get('api') as File,
        cert = data.get('cert') as File
      if (!file?.size || file.size > 4096) throw Error('credentials')
      if (cert?.size > 24000) throw Error('ca')
      const text = (await file.text()).trim()
      const key = /^key\s*=\s*(\S+)\s*$/m.exec(text)?.[1]
      const secret = /^secret\s*=\s*(\S+)\s*$/m.exec(text)?.[1]
      if (!key || !secret) throw Error('credentials')
      if (!vault?.expires) {
        if (!vault?.exists && data.get('password') !== data.get('repeat')) throw Error('match')
        await sshRequest(vault?.exists ? 'unlock' : 'create', { password: data.get('password') })
        update(await profiles())
      }
      const { id } = await privateRequest<{ id: string }>('opnsense/save', {
        origin: String(data.get('origin')).trim(),
        key,
        secret,
        ca: cert?.size ? (await cert.text()).trim() : '',
      })
      form.reset()
      show(false)
      await load(id)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  async function selectGuest(id: number) {
    choose(id || undefined)
    pick([])
    warn('')
    if (!id) return
    setLoading(true)
    try {
      const data = await service<{ addresses: Address[] }>(access, 'addresses', { id })
      if (data.addresses.length === 1) {
        append({ source: data.addresses[0].ip, guest: id })
        choose(undefined)
      } else pick(data.addresses)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="adm-stack svc-audience">
      <div className="split">
        <h2>{l('Qui peut y accéder ?', 'Who can connect?')}</h2>
        {vault && vault.saved.length === 1 && <small>OPNsense · {vault.saved[0].origin}</small>}
      </div>
      <div className="svc-sources">
        <button
          type="button"
          className="secondary"
          aria-pressed={local}
          onClick={() =>
            local ? change(rows.filter((r) => r.source !== 'zone')) : append({ source: 'zone' })
          }
        >
          {local ? <Check size={15} /> : <Plus size={15} />}
          {l('Toute la zone du CT', 'Entire CT zone')}
        </button>
        {links.flatMap((link) =>
          link.networks.map((net) => {
            const active = rows.some((r) => r.source === net)
            return (
              <button
                type="button"
                key={link.id + net}
                className="secondary"
                aria-pressed={active}
                onClick={() =>
                  active
                    ? change(rows.filter((r) => r.source !== net))
                    : append({ source: net, iface: link.id })
                }
              >
                {active ? <Check size={15} /> : <Plus size={15} />}
                {link.label} · {net}
              </button>
            )
          }),
        )}
      </div>
      <div className="adm-grid">
        <label>
          {l('Machine existante', 'Existing guest')}
          <select
            disabled={loading}
            value={guest ?? ''}
            onChange={(e) => void selectGuest(Number(e.target.value))}
          >
            <option value="">{l('Ajouter un CT ou une VM…', 'Add a CT or VM…')}</option>
            {guests.map((g) => (
              <option key={g.id} value={g.id} disabled={g.metrics?.status === 'stopped'}>
                {g.kind} {g.id} · {g.name}
              </option>
            ))}
          </select>
        </label>
        <form
          className="svc-add"
          onSubmit={(e) => {
            e.preventDefault()
            append({ source: manual.trim() })
            type('')
          }}
        >
          <label>
            {l('Adresse IPv4 ou réseau', 'IPv4 address or subnet')}
            <input
              required
              value={manual}
              maxLength={18}
              onChange={(e) => type(e.target.value)}
              placeholder="10.0.1.15"
            />
          </label>
          <button className="secondary" disabled={!manual.trim() || loading}>
            <Plus size={15} />
            {l('Ajouter', 'Add')}
          </button>
        </form>
      </div>
      {!!addresses.length && station && (
        <div className="actions">
          {station.name}
          {addresses.map((a) => (
            <button
              type="button"
              className="secondary"
              key={a.nic + a.ip}
              onClick={() => {
                append({ source: a.ip, guest })
                choose(undefined)
                pick([])
              }}
            >
              {a.nic} · {a.ip}
            </button>
          ))}
        </div>
      )}
      {rows.length ? (
        <div className="svc-grants">
          {rows.map((row, i) => {
            const label = guests.find((g) => g.id === row.guest)?.name
            return (
              <div key={row.source} className="svc-grant">
                <b>
                  {label && label + ' · '}
                  {row.source === 'zone' ? l('Sous-réseau du CT', 'CT subnet') : row.source}
                </b>
                {row.source === 'zone' ? (
                  <small>Proxmox · {l('Même réseau', 'Same subnet')}</small>
                ) : (
                  <select
                    aria-label={l('Entrée pour ', 'Ingress for ') + row.source}
                    value={row.iface ?? (router ? 'auto' : 'direct')}
                    onChange={(e) =>
                      change(rows.map((s, n) => (n === i ? { ...row, iface: e.target.value } : s)))
                    }
                  >
                    {router && (
                      <option value="auto">{l('Détection automatique', 'Automatic detection')}</option>
                    )}
                    <option value="direct">{l('Même réseau', 'Same subnet')}</option>
                    {links.map((link) => (
                      <option key={link.id} value={link.id}>
                        OPNsense · {link.label} ({link.id})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={l('Retirer ', 'Remove ') + row.source}
                  onClick={() => change(rows.filter((_, index) => index !== i))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <small>
          {l(
            'Sélectionne les seules sources qui pourront joindre ce port TCP.',
            'Choose the only sources allowed to reach this TCP port.',
          )}
        </small>
      )}
      {vault && vault.saved.length > 1 && (
        <label>
          {l('Pare-feu OPNsense', 'OPNsense firewall')}
          <select
            disabled={loading}
            value={router}
            onChange={(e) => {
              change(
                rows.map((row) => ({ ...row, iface: row.iface === 'direct' ? 'direct' : undefined })),
              )
              void load(e.target.value)
            }}
          >
            <option value="">{l('Choisir un profil…', 'Choose a profile…')}</option>
            {vault.saved.map((s) => (
              <option key={s.id} value={s.id}>
                {s.origin}
              </option>
            ))}
          </select>
        </label>
      )}
      {vault && !!vault.count && !vault.expires && (
        <div className="svc-connect">
          <p>
            <LockKeyhole size={15} />{' '}
            {l(
              'Déverrouille le coffre pour utiliser OPNsense entre tes réseaux.',
              'Unlock the vault to apply OPNsense rules between networks.',
            )}
          </p>
          <Unlock done={() => reset((v) => v + 1)} />
        </div>
      )}
      {vault && !vault.count && (
        <div className="svc-connect">
          <button className="link" onClick={() => show(!inline)}>
            {inline
              ? l('Masquer la connexion', 'Hide connection')
              : l(
                  'Connecter OPNsense pour les accès entre réseaux',
                  'Connect OPNsense for routed access',
                )}
          </button>
          {inline && (
            <form className="adm-stack" autoComplete="off" onSubmit={connect}>
              <div className="adm-grid">
                <label>
                  {l('Adresse HTTPS d’OPNsense', 'OPNsense HTTPS address')}
                  <input type="url" required name="origin" placeholder="https://opnsense.example.net" />
                </label>
                <label>
                  {l('Fichier API OPNsense', 'OPNsense API file')}
                  <input name="api" type="file" required />
                </label>
                <label>
                  {l('Certificat PEM si nécessaire', 'PEM certificate if needed')}
                  <input type="file" name="cert" />
                </label>
              </div>
              {!vault.expires && (
                <div className="adm-grid">
                  <label>
                    {l('Phrase du coffre', 'Vault passphrase')}
                    <input
                      type="password"
                      autoComplete="off"
                      required
                      name="password"
                      minLength={14}
                      maxLength={512}
                    />
                  </label>
                  {!vault.exists && (
                    <label>
                      {l('Confirmer la phrase', 'Confirm passphrase')}
                      <input
                        name="repeat"
                        minLength={14}
                        maxLength={512}
                        type="password"
                        autoComplete="off"
                        required
                      />
                    </label>
                  )}
                </div>
              )}
              <div>
                <button className="secondary" disabled={loading}>
                  {l('Enregistrer et connecter OPNsense', 'Save and connect OPNsense')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      {loading && <small role="status">{l('Vérification des accès…', 'Checking access…')}</small>}
      {!loading && !router && rows.some((r) => r.source !== 'zone') && (
        <small>
          {l(
            'Sans profil OPNsense, ces adresses doivent être dans le même sous-réseau que le CT.',
            'Without an OPNsense profile, these addresses must be on the CT subnet.',
          )}
        </small>
      )}
      {error && (
        <Notice error>
          {reason(error)}{' '}
          <button className="link" type="button" disabled={loading} onClick={() => reset((v) => v + 1)}>
            {l('Actualiser les réseaux', 'Refresh networks')}
          </button>
        </Notice>
      )}
    </div>
  )
}
