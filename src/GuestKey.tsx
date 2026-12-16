import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound, LockKeyhole, Info, Plug } from 'lucide-react'
import { GuestSshTest } from './GuestSshTest.tsx'
import { VaultPreference, vaultFields } from './VaultPreference.tsx'
import { l } from './locale.ts'
import { type Identity, sshRequest, sshMessage } from './ssh-client.ts'
import { Notice } from './ui.tsx'

export function Unlock({ done }: { done: () => void }) {
  const [busy, work] = useState(false)
  const [error, warn] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = vaultFields(new FormData(e.currentTarget))
    e.currentTarget.reset()
    work(true)
    try {
      await sshRequest('unlock', fields)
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
      <VaultPreference />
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

export type KeyActions = {
  binding: { access: string; id: number; kind: 'VM' | 'CT' }
  testing: (active: boolean) => void
  clearFeedback: () => void
}

export function GuestKey({
  method,
  blocked,
  alternative,
  binding,
  suggestedHost,
  canReadAddresses,
  testing,
  clearFeedback,
  submit,
}: KeyActions & {
  method: 'ct' | 'vm' | 'opnsense'
  blocked?: string
  alternative?: ReactNode
  suggestedHost?: string
  canReadAddresses?: boolean
  submit: (account: string, publicKey: string, label: string) => void
}) {
  const [account, setAccount] = useState('root')
  const [showTest, toggleTest] = useState(false)
  const formId = useId()
  const reasonId = useId()
  function resetResult() {
    clearFeedback()
    toggleTest(false)
  }
  const [source, choose] = useState('manual')
  const [keys, list] = useState<Identity[]>([])
  const [publicKey, fill] = useState('')
  const [reading, work] = useState(false)
  const [error, warn] = useState('')
  const [locked, lock] = useState(false)
  const selected = keys.find((k) => k.publicKey === publicKey)
  async function load(next: string) {
    resetResult()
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
  const value = publicKey.trim()
  const parts = value.split(/[ \t]+/)
  const key = parts.slice(0, 2).join(' ')
  const invalid = reading
    ? l('Lecture des clés…', 'Loading keys…')
    : locked
      ? l('Déverrouille le coffre pour choisir une clé.', 'Unlock the vault to choose a key.')
      : !/^[a-z_][a-z0-9_-]{0,31}$/.test(account)
        ? l(
            'Renseigne un compte valide dans l’instance, par exemple root.',
            'Enter a valid guest account, such as root.',
          )
        : !value
          ? source === 'manual'
            ? l('Colle ou importe une clé publique.', 'Paste or import a public key.')
            : l('Sélectionne la clé à utiliser.', 'Select a key to use.')
          : !/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))[ \t]+[A-Za-z0-9+/]+={0,2}(?:[ \t]+[^\r\n]*)?$/.test(
                value,
              )
            ? l(
                'Utilise une seule clé publique OpenSSH, sans options.',
                'Enter one OpenSSH public key without options.',
              )
            : ''
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (blocked || invalid) return
    warn('')
    toggleTest(false)
    submit(account, key, selected?.fingerprint ?? parts[0] + ' …' + parts[1].slice(-16))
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
      <form className="adm-stack" id={formId} onSubmit={send} autoComplete="off" onChange={resetResult}>
        <label>
          {l('Compte dans l’instance', 'Guest account')}
          <input
            required
            name="account"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            maxLength={32}
            spellCheck={false}
          />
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
        {!blocked && (
          <small>
            {method === 'opnsense'
              ? l(
                  'Ajout par API sans QEMU. Le service SSH et les règles d’accès restent inchangés.',
                  'API access works without QEMU. SSH service and access rules are unchanged.',
                )
              : l(
                  'Ajout à ~/.ssh/authorized_keys. Les clés existantes et leurs restrictions sont conservées.',
                  'Appends to ~/.ssh/authorized_keys, preserving existing keys and their restrictions.',
                )}
          </small>
        )}
        {error && <Notice error>{error}</Notice>}
      </form>
      {(blocked || invalid) && (
        <div role="status" id={reasonId} className={blocked ? 'key-blocked' : 'key-hint'}>
          {blocked && (
            <span>
              <Info size={15} />
              {blocked} {alternative}
            </span>
          )}
          {invalid && !error && <small>{invalid}</small>}
        </div>
      )}
      <div className="actions">
        <button
          type="submit"
          form={formId}
          className="primary"
          disabled={!!blocked || !!invalid}
          aria-describedby={blocked || invalid ? reasonId : undefined}
        >
          <KeyRound size={15} />
          {l('Ajouter la clé publique', 'Add public key')}
        </button>
        <button
          type="button"
          className="secondary"
          aria-expanded={showTest}
          disabled={!!invalid}
          aria-describedby={invalid ? reasonId : undefined}
          onClick={() => {
            clearFeedback()
            toggleTest(!showTest)
          }}
        >
          <Plug size={15} />
          {l('Tester la connexion SSH', 'Test SSH connection')}
        </button>
      </div>
      {showTest && !invalid && (
        <GuestSshTest
          binding={binding}
          testing={testing}
          account={account}
          source={source}
          publicKey={key}
          suggestedHost={suggestedHost}
          canReadAddresses={method === 'ct' || !!canReadAddresses}
        />
      )}
    </div>
  )
}
