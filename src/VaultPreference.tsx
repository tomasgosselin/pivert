import { useState, type FormEvent } from 'react'
import { l } from './locale.ts'
import { sshMessage, sshRequest, type VaultInfo } from './ssh-client.ts'
import { Notice, useUI } from './ui.tsx'

const pinInput = {
  type: 'password',
  inputMode: 'numeric',
  pattern: '[0-9]{6,12}',
  minLength: 6,
  maxLength: 12,
  required: true,
  autoComplete: 'off',
} as const

export function VaultPreference({ hint = false }: { hint?: boolean }) {
  const { canPersist, pin } = useUI()
  if (!canPersist && !hint) return null
  if (!canPersist)
    return (
      <small>
        {l(
          'Le coffre commun à SSH et OPNsense se verrouille après 10 minutes d’inactivité.',
          'The shared SSH and OPNsense vault locks after 10 minutes of inactivity.',
        )}
      </small>
    )
  return (
    <label className="adm-check">
      <input type="checkbox" name="persist" key={String(pin)} defaultChecked={!pin} />
      {l(
        'Rouvrir le coffre SSH et OPNsense avec mon compte Windows',
        'Reopen the SSH and OPNsense vault with my Windows account',
      )}
    </label>
  )
}

// One field for every form that opens the vault. The passphrase stays available
// when a PIN exists, and takes over when PiVErt removes the PIN.
export function VaultSecret({
  exists = true,
  phrase = l('Phrase du coffre', 'Vault passphrase'),
  placeholder,
  compact,
  disabled,
}: {
  exists?: boolean
  phrase?: string
  placeholder?: string
  compact?: boolean
  disabled?: boolean
}) {
  const { pin } = useUI()
  const [full, choose] = useState(false)
  const short = exists && pin && !full
  const name = short ? l('Code PIN du coffre', 'Vault PIN') : phrase
  const common = {
    disabled,
    'aria-label': compact ? name : undefined,
    placeholder: compact ? name : short ? undefined : placeholder,
  }
  const input = short ? (
    <input key="pin" name="pin" {...pinInput} {...common} />
  ) : (
    <input
      key="password"
      name="password"
      type="password"
      autoComplete="off"
      minLength={14}
      maxLength={512}
      required
      {...common}
    />
  )
  return (
    <>
      {compact ? (
        input
      ) : (
        <label>
          {name}
          {input}
        </label>
      )}
      {exists && pin && (
        <button type="button" className="link" disabled={disabled} onClick={() => choose(!full)}>
          {full ? l('Utiliser le PIN', 'Use PIN') : l('Utiliser la phrase', 'Use passphrase')}
        </button>
      )}
    </>
  )
}

export function vaultFields(data: FormData) {
  const name = data.has('pin') ? 'pin' : 'password'
  return { [name]: data.get(name), persist: data.has('persist') }
}

// Shown next to the state of an open vault.
export function VaultPin({ expires }: { expires: VaultInfo['expires'] }) {
  const { canPersist, pin, notify } = useUI()
  const [open, show] = useState(false)
  const [busy, work] = useState(false)
  const [error, warn] = useState('')
  if (!canPersist || !expires) return null
  async function save(value: FormDataEntryValue | null) {
    work(true)
    warn('')
    try {
      await sshRequest('pin', { pin: value })
      show(false)
      notify(value === null ? l('PIN retiré', 'PIN removed') : l('PIN enregistré', 'PIN saved'))
    } catch (e) {
      warn(sshMessage((e as Error).message))
    } finally {
      work(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    e.currentTarget.reset()
    if (data.get('code') !== data.get('repeat'))
      return warn(l('Les deux PIN ne correspondent pas.', 'The PINs do not match.'))
    void save(data.get('code'))
  }
  return (
    <div className="vault-pin">
      <button
        type="button"
        className="link"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          show(!open)
          warn('')
        }}
      >
        {pin ? l('Modifier le PIN', 'Change PIN') : l('Définir un PIN', 'Set a PIN')}
      </button>
      {open && (
        <form className="adm-stack" autoComplete="off" onSubmit={submit}>
          <small>
            {l(
              'PiVErt demandera ce PIN au lancement et après 10 minutes sans activité. Après cinq erreurs, il faudra la phrase du coffre.',
              'PiVErt will ask for this PIN at launch and after 10 minutes of inactivity. After five errors, the vault passphrase is required.',
            )}
            {expires === 'session' &&
              ' ' +
                l(
                  'Il remplace la réouverture automatique avec ton compte Windows.',
                  'It replaces automatic unlock with your Windows account.',
                )}
          </small>
          <label>
            {l('Nouveau PIN', 'New PIN')}
            <input name="code" {...pinInput} placeholder={l('6 à 12 chiffres', '6 to 12 digits')} />
          </label>
          <label>
            {l('Confirmer le PIN', 'Confirm PIN')}
            <input name="repeat" {...pinInput} />
          </label>
          <div className="actions">
            <button className="secondary" disabled={busy}>
              {l('Enregistrer le PIN', 'Save PIN')}
            </button>
            {pin && (
              <button type="button" className="link" disabled={busy} onClick={() => void save(null)}>
                {l('Retirer le PIN', 'Remove PIN')}
              </button>
            )}
          </div>
        </form>
      )}
      {error && <Notice error>{error}</Notice>}
    </div>
  )
}
