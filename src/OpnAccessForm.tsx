import { useEffect, useState, type FormEvent } from 'react'
import { privateRequest, sshRequest, sshMessage, watchVault } from './ssh-client.ts'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'
import { problem, type Vault } from './service.ts'
import { VaultPreference, vaultFields } from './VaultPreference.tsx'

export const profiles = () => privateRequest<Vault>('opnsense/profiles', {})

export function OpnAccessForm({
  saveOnly,
  initial,
  loading,
  setLoading,
  done,
}: {
  initial: Vault
  saveOnly?: boolean
  loading: boolean
  setLoading: (active: boolean) => void
  done: (id: string) => void
}) {
  const [vault, update] = useState(initial)
  useEffect(() => watchVault(({ exists, expires }) => update((v) => ({ ...v, exists, expires }))), [])
  const [error, warn] = useState('')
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
        await sshRequest(vault?.exists ? 'unlock' : 'create', vaultFields(data))
      }
      const { id } = await privateRequest<{ id: string }>('opnsense/save', {
        origin: String(data.get('origin')).trim(),
        key,
        secret,
        ca: cert?.size ? (await cert.text()).trim() : '',
      })
      form.reset()
      setLoading(false)
      done(id)
    } catch (e) {
      warn((e as Error).message)
      setLoading(false)
    }
  }

  return (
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
      {!vault.expires && <VaultPreference />}
      <div>
        <button className="secondary" disabled={loading}>
          {saveOnly
            ? l('Enregistrer le profil API', 'Save API profile')
            : l('Enregistrer et connecter OPNsense', 'Save and connect OPNsense')}
        </button>
      </div>
      {error && <Notice error>{problem(error, sshMessage)}</Notice>}
    </form>
  )
}
