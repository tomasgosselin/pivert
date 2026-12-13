import { useState, type FormEvent } from 'react'
import { KeyRound, LockKeyhole } from 'lucide-react'
import { l } from './locale.ts'
import { type Identity, sshRequest, sshMessage } from './ssh-client.ts'
import { Notice } from './ui.tsx'

export function Unlock({ done }: { done: () => void }) {
  const [busy, work] = useState(false)
  const [error, warn] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = new FormData(e.currentTarget).get('password')
    e.currentTarget.reset()
    work(true)
    try {
      await sshRequest('unlock', { password })
      warn('')
      done()
    } catch (e) {
      warn(sshMessage((e as Error).message))
    } finally {
      work(false)
    }
  }
  return (
    <form className="adm-stack" onSubmit={submit}>
      <label>
        {l('Phrase du coffre', 'Vault passphrase')}
        <input
          type="password"
          autoComplete="off"
          name="password"
          minLength={14}
          maxLength={512}
          required
        />
      </label>
      {error && <Notice error>{error}</Notice>}
      <div>
        <button className="secondary" disabled={busy}>
          <LockKeyhole size={15} />
          {l('Déverrouiller', 'Unlock')}
        </button>
      </div>
    </form>
  )
}

export function GuestKey({
  method,
  disabled,
  submit,
}: {
  method: 'ct' | 'vm' | 'opnsense'
  disabled?: boolean
  submit: (account: string, publicKey: string, label: string) => void
}) {
  const [source, choose] = useState('manual')
  const [keys, list] = useState<Identity[]>([])
  const [publicKey, fill] = useState('')
  const [reading, work] = useState(false)
  const [error, warn] = useState('')
  const [locked, lock] = useState(false)
  const selected = keys.find((k) => k.publicKey === publicKey)
  async function load(next: string) {
    work(true)
    warn('')
    choose(next)
    fill('')
    list([])
    lock(false)
    try {
      if (next === 'manual') return
      const result = await sshRequest(next === 'agent' ? 'agent' : 'status', {})
      if (next === 'vault' && result.exists && !result.expires) {
        lock(true)
        return
      }
      const items = next === 'agent' ? (result.agents ?? []) : result.keys
      if (!items.length)
        warn(
          l(
            'Aucune clé disponible. Ajoute une clé dans Connexion SSH ou colle la partie publique.',
            'No key available. Add one under SSH connection or paste the public key.',
          ),
        )
      list(items)
      if (items.length === 1) fill(items[0].publicKey)
    } catch (e) {
      warn(sshMessage((e as Error).message))
    } finally {
      work(false)
    }
  }
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (disabled || reading) return
    const value = publicKey.trim()
    if (
      !/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+[A-Za-z0-9+/]+=*(?:[ \t]+[^\r\n]*)?$/.test(
        value,
      )
    ) {
      warn(
        l(
          'Utilise une seule clé publique OpenSSH, sans options.',
          'Enter one OpenSSH public key without options.',
        ),
      )
      return
    }
    const parts = value.split(/[ \t]+/)
    warn('')
    submit(
      String(new FormData(e.currentTarget).get('account')),
      parts.slice(0, 2).join(' '),
      selected?.fingerprint ?? parts[0] + ' …' + parts[1].slice(-16),
    )
  }
  return (
    <div className="adm-stack">
      {method === 'ct' && (
        <small>
          {l(
            'PiVErt passe par le nœud et pct exec. Aucun accès SSH préalable au CT n’est nécessaire.',
            'PiVErt uses the node and pct exec. No prior SSH access to the CT is required.',
          )}
        </small>
      )}
      <div className="adm-tabs">
        {[
          ['manual', l('Coller ou importer', 'Paste or import')],
          ['agent', l('Agent SSH', 'SSH agent')],
          ['vault', l('Coffre', 'Vault')],
        ].map(([key, title]) => (
          <button
            type="button"
            disabled={reading}
            key={key}
            aria-pressed={key === source}
            onClick={() => void load(key)}
          >
            {title}
          </button>
        ))}
      </div>
      {locked && <Unlock done={() => void load('vault')} />}
      <form className="adm-stack" onSubmit={send} autoComplete="off">
        <label>
          {l('Compte dans l’instance', 'Guest account')}
          <input required name="account" defaultValue="root" maxLength={32} spellCheck={false} />
        </label>
        {source === 'manual' ? (
          <>
            <label>
              {l('Clé publique OpenSSH', 'OpenSSH public key')}
              <textarea
                rows={3}
                value={publicKey}
                spellCheck={false}
                required
                maxLength={8192}
                placeholder="ssh-ed25519 AAAA…"
                onChange={(e) => {
                  fill(e.target.value)
                  warn('')
                }}
              />
            </label>
            <input
              aria-label={l('Fichier de clé publique', 'Public key file')}
              type="file"
              accept=".pub,text/plain"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                fill('')
                try {
                  const value = file.size <= 8192 ? (await file.text()).trim() : ''
                  if (!value || value.includes('PRIVATE KEY')) throw Error()
                  fill(value)
                  warn('')
                } catch {
                  warn(l('Choisis un fichier .pub de 8 Kio maximum.', 'Choose a .pub file up to 8 KiB.'))
                }
              }}
            />
          </>
        ) : (
          <>
            <label>
              {l('Clé à autoriser', 'Key to authorize')}
              <select value={publicKey} required onChange={(e) => fill(e.target.value)}>
                <option value="">{l('Sélectionner une clé', 'Choose a key')}</option>
                {keys.map((k) => (
                  <option key={k.fingerprint} value={k.publicKey}>
                    {k.name || k.type} · {k.fingerprint}
                  </option>
                ))}
              </select>
            </label>
            {selected && <code>{selected.fingerprint}</code>}
          </>
        )}
        <small>
          {method === 'opnsense'
            ? l(
                'PiVErt ajoute la clé au compte OPNsense via son API, même sans agent QEMU. Le service SSH et les règles d’accès restent inchangés.',
                'PiVErt adds the key to the OPNsense account through its API, even without QEMU. SSH service and access rules are unchanged.',
              )
            : l(
                'Ajout à ~/.ssh/authorized_keys. Les clés existantes et leurs restrictions sont conservées.',
                'Appends to ~/.ssh/authorized_keys, preserving existing keys and their restrictions.',
              )}
        </small>
        {error && <Notice error>{error}</Notice>}
        <div>
          <button className="primary" disabled={disabled || reading || !publicKey.trim()}>
            <KeyRound size={15} />
            {l('Ajouter la clé publique', 'Add public key')}
          </button>
        </div>
      </form>
    </div>
  )
}
