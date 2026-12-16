import { useState, useEffect, useRef, type FormEvent } from 'react'
import { Plug } from 'lucide-react'
import { InventoryProgress } from './InventoryProgress.tsx'
import { VaultPreference, vaultFields } from './VaultPreference.tsx'
import { l } from './locale.ts'
import { Notice, useUI } from './ui.tsx'
import {
  launched,
  sshRequest,
  sshMessage,
  sshReport,
  watchVault,
  type VaultStatus,
} from './ssh-client.ts'
import { losesNetwork, type Host } from './useHost.tsx'
import type { Library } from './useLibrary.tsx'

export function QuickConnect({ host, library }: { host: Host; library: Library }) {
  const { go } = useUI()
  const [vault, update] = useState<VaultStatus>()
  const [index, pick] = useState(0)
  const [error, warn] = useState('')
  const [stage, work] = useState<false | 'unlock' | 'inventory'>(false)
  const busy = !!stage
  const profile = vault?.profiles[index]
  const locked = profile?.method === 'vault' && !vault?.expires
  const pending = useRef(0)
  useEffect(() => {
    work(false)
    return () => {
      pending.current++
    }
  }, [library.board, library.active, library.busy])
  useEffect(() => {
    if (launched)
      void sshRequest('status', {
        project: library.active && library.active.id + ':' + library.active.rev,
      })
        .then((result) => {
          update(result)
          pick(result.preferred ?? 0)
        })
        .catch((e) => warn(sshMessage(e.message)))
    return watchVault(update)
  }, [library.active?.id, library.active?.rev])
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!profile || busy) return
    const request = ++pending.current
    const fields = vaultFields(new FormData(e.currentTarget))
    if (locked) (e.currentTarget.elements.namedItem('password') as HTMLInputElement).value = ''
    work(locked ? 'unlock' : 'inventory')
    warn('')
    try {
      if (locked) update(await sshRequest('unlock', fields))
      if (pending.current !== request) return
      work('inventory')
      const detailed = !!profile.detailed
      const { data, access } = await sshRequest('inventory', { ...profile, detailed })
      if (pending.current !== request) return
      if (!access || !data) throw Error('changed')
      const report = sshReport(data)
      if (!library.empty && report.name !== library.board.report.name) throw Error('mismatch')
      if (!library.empty && losesNetwork(library.board.report, report)) throw Error('report')
      host.activate(
        {
          report,
          profile: { ...profile, detailed, access, live: data.live },
          gateway: data.guests.find((g) => g.firewall)?.id,
        },
        !library.empty,
      )
    } catch (e) {
      if (pending.current !== request) return
      const code = (e as Error).message
      if (code === 'locked') update((v) => v && { ...v, expires: null })
      warn(
        code === 'mismatch'
          ? l(
              'Le nœud ne correspond pas à cette carte. Choisis un autre profil ou ouvre-le dans Connexion SSH.',
              'This node does not match the map. Choose another profile or open it in SSH connection.',
            )
          : sshMessage(code),
      )
    } finally {
      if (pending.current === request) work(false)
    }
  }
  if (!profile) return null
  return (
    <section className="panel adm-panel quick-connect">
      <form className="actions" autoComplete="off" onSubmit={connect} aria-busy={busy}>
        <label>
          {l('Profil SSH enregistré', 'Saved SSH profile')}
          <select value={index} disabled={busy} onChange={(e) => pick(Number(e.target.value))}>
            {vault?.profiles.map((p, i) => (
              <option value={i} key={i}>
                {p.user}@{p.host}:{p.port} ·{' '}
                {p.method === 'vault' ? l('Coffre', 'Vault') : l('Agent SSH', 'SSH agent')}
              </option>
            ))}
          </select>
        </label>
        {locked && (
          <label>
            {l('Phrase du coffre', 'Vault passphrase')}
            <input
              type="password"
              autoComplete="off"
              name="password"
              required
              minLength={14}
              maxLength={512}
            />
          </label>
        )}
        {locked && <VaultPreference />}
        <button className="primary" disabled={busy || library.busy}>
          <Plug size={15} />
          {stage === 'unlock'
            ? l('Déverrouillage…', 'Unlocking…')
            : busy
              ? l('Lecture des CT et VM…', 'Reading CTs and VMs…')
              : l('Connecter et gérer', 'Connect and manage')}
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => go('ssh')}>
          {l('Autre connexion', 'Other connection')}
        </button>
      </form>
      {stage === 'inventory' && <InventoryProgress />}
      {error && <Notice error>{error}</Notice>}
    </section>
  )
}
