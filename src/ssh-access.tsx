import { useEffect, useState, type FormEvent } from 'react'
import {
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Monitor,
  RefreshCw,
  Server,
  ShieldCheck,
  Timer,
  Vault,
} from 'lucide-react'
import { l } from './locale.ts'
import { inventoryCommand, reportCommand } from './host.ts'
import { InventoryProgress } from './InventoryProgress.tsx'
import { VaultPreference } from './VaultPreference.tsx'
import collector from '../scripts/releve.py?raw'
import { Notice, useUI } from './ui.tsx'
import {
  launched,
  sshMessage,
  sshRequest,
  watchVault,
  type Identity,
  type Method,
  type Profile,
  type ReadProfile,
  type VaultStatus,
} from './ssh-client.ts'
import type { ReceiveInventory } from './ssh-client.ts'
import './ssh.css'

function PrivateInput({ form }: { form?: string }) {
  return (
    <>
      <label>
        {l('Clé privée OpenSSH', 'OpenSSH private key')}
        <textarea
          form={form}
          name="input"
          required
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          rows={4}
          maxLength={32768}
          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
        />
      </label>
      <label>
        {l('Phrase de la clé, si chiffrée', 'Key passphrase, if encrypted')}
        <input form={form} type="password" name="passphrase" autoComplete="off" maxLength={1024} />
      </label>
    </>
  )
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const { notify } = useUI()
  return (
    <div className="ssh-copy">
      <code>{value}</code>
      <button
        className="icon-btn"
        type="button"
        aria-label={label}
        title={label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            notify(l('Copié', 'Copied'))
          } catch {
            notify(l('Sélectionne le texte pour le copier.', 'Select the text to copy it.'))
          }
        }}
      >
        <Copy size={15} />
      </button>
    </div>
  )
}

function Authorization({
  identity,
  account,
  expanded,
}: {
  identity: Identity
  account: string
  expanded: boolean
}) {
  const direct = account === 'root'
  const forced = (direct ? '' : '/usr/bin/sudo -n ') + inventoryCommand
  return (
    <details open={expanded}>
      <summary>
        {l('Installer la clé sur le nœud Proxmox', 'Install the key on your Proxmox node')}
      </summary>
      <small>
        {l(
          'Pour administrer cet hôte, utilise une clé autorisée à lancer pct, qm et pvesh. La ligne restreinte ci-dessous est réservée à la collecte.',
          'For management, use a key allowed to run pct, qm and pvesh. The restricted line below is for inventory only.',
        )}
      </small>
      <div>
        <small>{l('Clé publique seule', 'Public key only')}</small>
        <CopyValue value={identity.publicKey} label={l('Copier la clé publique', 'Copy public key')} />
      </div>
      {account ? (
        <>
          <small>
            {l(
              'Entrée restreinte pour le fichier authorized_keys de',
              'Restricted authorized_keys entry for',
            )}{' '}
            <b>{account}</b>.
            {!direct &&
              l(
                ' Nécessite une délégation sudo sans mot de passe limitée à cette commande exacte.',
                ' Requires a passwordless sudo rule limited to this exact command.',
              )}
          </small>
          <CopyValue
            value={'restrict,command="' + forced + '" ' + identity.publicKey}
            label={l('Copier la ligne restreinte', 'Copy restricted entry')}
          />
        </>
      ) : (
        <small>
          {l(
            'Indique le compte Linux pour afficher la ligne authorized_keys restreinte.',
            'Enter the Linux username to see the restricted authorized_keys entry.',
          )}
        </small>
      )}
    </details>
  )
}

function Host({ profile, setAccount }: { profile?: Profile; setAccount: (user: string) => void }) {
  return (
    <>
      <div className="ssh-grid">
        <label>
          {l('Hôte Proxmox', 'Proxmox host')}
          <input
            required
            name="host"
            defaultValue={profile?.host}
            readOnly={!!profile}
            placeholder="pve.lan"
            maxLength={253}
          />
        </label>
        <label>
          {l('Port SSH', 'SSH port')}
          <input
            required
            name="port"
            type="number"
            defaultValue={profile?.port ?? 22}
            readOnly={!!profile}
            min={1}
            max={65535}
          />
        </label>
        <label>
          {l('Compte Linux', 'Linux username')}
          <input
            required
            name="user"
            defaultValue={profile?.user}
            onChange={(e) => setAccount(e.target.value.trim())}
            placeholder="pivert"
            maxLength={32}
          />
        </label>
        <label>
          {l('VM OPNsense', 'OPNsense VM')}
          <input
            name="vmid"
            type="number"
            defaultValue={profile?.opnsenseVmid ?? ''}
            min={100}
            max={999999999}
            placeholder={l('Facultatif', 'Optional')}
          />
        </label>
      </div>
      <div className="ssh-pin">
        <label>
          <span className="actions">
            <Fingerprint size={16} /> {l('Empreinte Ed25519 du serveur', 'Server Ed25519 fingerprint')}
          </span>
          {profile ? (
            <code>{profile.hostKey}</code>
          ) : (
            <input
              required
              name="pin"
              autoComplete="off"
              spellCheck={false}
              maxLength={500}
              placeholder="SHA256:…"
            />
          )}
        </label>
        {profile ? (
          <small>
            {l(
              'Empreinte enregistrée. Tout changement bloque la connexion.',
              'Saved fingerprint. Any change blocks the connection.',
            )}
          </small>
        ) : (
          <>
            <small>
              {l(
                'Dans la console de confiance de Proxmox, lance cette commande et colle le résultat ci-dessus.',
                'Run this in the trusted Proxmox console and paste the output above.',
              )}
            </small>
            <CopyValue
              value="ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256"
              label={l('Copier la commande', 'Copy command')}
            />
          </>
        )}
      </div>
    </>
  )
}

function takeForm(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const form = event.currentTarget
  const values = Object.fromEntries(new FormData(form)) as Record<string, string>
  for (const field of Array.from(form.elements))
    if (
      field instanceof HTMLTextAreaElement ||
      (field instanceof HTMLInputElement && field.type === 'password')
    )
      field.value = ''
  return values
}

export function SshAccess({ onRead, active }: { onRead: ReceiveInventory; active?: ReadProfile }) {
  const { notify } = useUI()
  const [state, setState] = useState<VaultStatus>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [profile, setProfile] = useState<Profile>()
  const [account, setAccount] = useState('')
  const [detailed, detail] = useState(true)
  const [method, setMethod] = useState<Method>('agent')
  const [agents, setAgents] = useState<Identity[]>()
  const [identity, select] = useState('')
  const [adding, add] = useState<'generate' | 'import'>()
  const unlocked = !!state?.expires
  const identities = (method === 'agent' ? agents : state?.keys) ?? []
  const selected = identities.find((key) => key.fingerprint === identity)
  const ready = method === 'once' || !!selected || (method === 'agent' && !agents && !!identity)

  function change(next: Method, saved?: Profile) {
    setMethod(next)
    select(next === saved?.method ? saved.identity : '')
    add(undefined)
    setError('')
    onRead()
  }
  function choose(saved?: Profile) {
    detail(true)
    setProfile(saved)
    setAccount(saved?.user ?? '')
    change(saved?.method ?? 'agent', saved)
  }
  function expire() {
    setState((old) => old && { ...old, expires: null, keys: [] })
    add(undefined)
  }
  useEffect(() => {
    if (typeof state?.expires !== 'number') return
    const handle = window.setTimeout(expire, Math.max(0, state.expires - Date.now()))
    return () => window.clearTimeout(handle)
  }, [state?.expires])
  async function run(action: string, fields: object = {}) {
    setError('')
    setBusy(action)
    try {
      const result = await sshRequest(action, fields)
      if (action === 'disconnect') {
        onRead()
        return
      }
      const { keys, profiles, added, agents: listed, data } = result
      setState(result)
      if (action === 'status') {
        const current = profiles.find((p) => p.host === active?.host && p.port === active.port)
        if (current || profiles.length === 1) choose(current ?? profiles[0])
      }
      if (action === 'forget') choose()
      if (action === 'lock' || action === 'remove') {
        add(undefined)
        if (method === 'vault') select('')
      }
      if (listed) {
        setAgents(listed)
        if (!identity && listed.length === 1) select(listed[0].fingerprint)
      }
      if (action === 'unlock' && !identity && keys.length === 1) select(keys[0].fingerprint)
      if (added) {
        add(undefined)
        select(added.fingerprint)
        notify(l('Clé enregistrée dans le coffre.', 'Key saved in the vault.'))
      }
      if (data) {
        const { host, port, remember, opnsenseVmid } = fields as Pick<
          Profile,
          'host' | 'port' | 'opnsenseVmid'
        > & { remember: boolean }
        const saved =
          remember || result.access
            ? profiles.find((p) => p.host === host.toLowerCase().replace(/\.$/, '') && p.port === port)
            : undefined
        if (saved) setProfile(saved)
        onRead(
          { ...data, requestedVmid: opnsenseVmid },
          saved && {
            ...saved,
            detailed,
            access: result.access,
            live: data.live,
            ...(!remember && { remember: false }),
          },
        )
      }
    } catch (reason) {
      const code = (reason as Error).message
      if (code === 'locked' || code === 'unlock') expire()
      if (action === 'agent') setAgents(undefined)
      setError(code)
    } finally {
      setBusy('')
    }
  }
  useEffect(() => {
    if (launched) void run('status')
    return watchVault(setState)
  }, [])
  if (!launched) return <p>{sshMessage('launch')}</p>
  if (!state)
    return error ? <Notice error>{sshMessage(error)}</Notice> : <p>{l('Vérification…', 'Checking…')}</p>

  function read(event: FormEvent<HTMLFormElement>) {
    const { host, port, user, vmid, pin, remember, input, passphrase } = takeForm(event)
    onRead()
    const hostKey =
      profile?.hostKey ?? pin?.trim().match(/^(?:256\s+)?(SHA256:[a-zA-Z0-9+/]{43})(?:\s+.*)?$/)?.[1]
    if (!hostKey || (pin && /[(](?:RSA|ECDSA)[)]/.test(pin))) return setError('fingerprint')
    void run('inventory', {
      host: host.trim(),
      port: Number(port),
      user: user.trim(),
      opnsenseVmid: vmid ? Number(vmid) : null,
      hostKey,
      method,
      identity,
      detailed,
      remember: method !== 'once' && !!remember,
      ...(method === 'once' ? { input, passphrase } : {}),
    })
  }

  return (
    <fieldset className="ssh-access panel" disabled={!!busy} aria-busy={!!busy}>
      {active?.access && (
        <div className="ssh-top split">
          <strong>
            {l('Hôte connecté', 'Connected host')} · {active.user}@{active.host}:{active.port}
          </strong>
          <button
            className="secondary"
            onClick={() => void run('disconnect', { access: active.access })}
          >
            {l('Déconnecter SSH', 'Disconnect SSH')}
          </button>
        </div>
      )}
      {(!!state.profiles.length || unlocked) && (
        <div className="ssh-top split">
          {!!state.profiles.length && (
            <div className="actions">
              <select
                aria-label={l('Hôtes enregistrés', 'Saved hosts')}
                value={profile ? profile.host + ':' + profile.port : ''}
                onChange={(e) =>
                  choose(state.profiles.find((p) => p.host + ':' + p.port === e.target.value))
                }
              >
                <option value="">{l('Nouvel hôte', 'New host')}</option>
                {state.profiles.map((p) => (
                  <option key={p.host + ':' + p.port} value={p.host + ':' + p.port}>
                    {p.user}@{p.host}:{p.port}
                  </option>
                ))}
              </select>
              {profile && (
                <button
                  className="link"
                  onClick={() => {
                    if (
                      confirm(
                        l(
                          'Oublier cet hôte et son empreinte enregistrée ? La clé reste disponible.',
                          'Forget this host and its saved fingerprint? The key stays available.',
                        ),
                      )
                    )
                      void run('forget', profile)
                  }}
                >
                  {l('Oublier cet hôte', 'Forget this host')}
                </button>
              )}
            </div>
          )}
          {unlocked && (
            <div className="actions">
              <small>
                {state.expires === 'session'
                  ? l('Reprise avec ton compte Windows', 'Resumes with your Windows account')
                  : l(
                      'Verrouillage après 10 min d’inactivité du coffre',
                      'Locks after 10 min of vault inactivity',
                    )}
              </small>
              <button
                className="secondary"
                title={l(
                  'Fermer le coffre et désactiver sa réouverture automatique',
                  'Lock the vault and disable automatic unlock',
                )}
                onClick={() => void run('lock')}
              >
                <LockKeyhole size={15} />
                {l('Verrouiller', 'Lock vault')}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="ssh-columns">
        <div className="ssh-column">
          <h2>
            <Server size={18} />
            {l('Serveur Proxmox', 'Proxmox server')}
          </h2>
          <form
            key={profile ? profile.host + ':' + profile.port : 'new'}
            className="ssh-fields"
            id="ssh-connect"
            autoComplete="off"
            onSubmit={read}
          >
            <Host profile={profile} setAccount={setAccount} />
            <label className="ssh-check">
              <input type="checkbox" checked={detailed} onChange={(e) => detail(e.target.checked)} />
              {l('Relevé détaillé par SSH', 'Detailed inventory over SSH')}
            </label>
            <small>
              {l(
                'Lit les bridges, cartes, VLAN, disques et le pare-feu. Les IP actives proviennent de Proxmox et de l’agent QEMU. Une clé limitée aux ressources garde son périmètre.',
                'Reads bridges, interfaces, VLANs, disks and firewall summary. Live addresses come from Proxmox and QEMU Guest Agent. A key restricted to resources keeps its existing scope.',
              )}
            </small>
            {detailed && (
              <small>
                {l(
                  'Exécute le script PiVErt avec Python 3 dans ta session d’administration existante.',
                  'Runs the PiVErt script with Python 3 in your existing admin session.',
                )}
              </small>
            )}
            {detailed && (
              <details className="script-details">
                <summary>{l('Examiner le script de lecture', 'Review collection script')}</summary>
                <p>
                  {l(
                    'PiVErt envoie ce script à Python 3 dans ta session SSH. Utilise un accès administrateur existant. Ne délègue jamais un interpréteur Python privilégié à une clé dédiée. Délai maximal de trois minutes.',
                    'PiVErt sends this script to Python 3 in your SSH session. Use an existing admin connection. Never grant a dedicated key access to a privileged Python interpreter. Timeout is three minutes.',
                  )}
                </p>
                <pre>{collector}</pre>
              </details>
            )}
            {method !== 'once' && (
              <label className="ssh-check">
                <input type="checkbox" name="remember" defaultChecked />
                {l(
                  'Mémoriser ce profil et reconnecter le nœud au démarrage',
                  'Save this profile and reconnect the node on startup',
                )}
              </label>
            )}
          </form>
        </div>
        <div className="ssh-column">
          <h2>
            <KeyRound size={18} />
            {l('Identité SSH', 'SSH identity')}
          </h2>
          <div className="ssh-methods">
            {(
              [
                ['agent', Monitor, l('Agent SSH', 'SSH agent')],
                ['vault', Vault, l('Coffre', 'Vault')],
                ['once', Timer, l('Usage unique', 'One-time')],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={id === method}
                onClick={() => {
                  if (id !== method) change(id, profile)
                }}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
          {method === 'agent' && (
            <>
              <p>
                {l(
                  'L’agent OpenSSH de ce poste signe la connexion. PiVErt utilise uniquement la clé choisie et ne reçoit jamais sa partie privée.',
                  'The OpenSSH agent on this computer signs the connection. PiVErt uses only the chosen key and never receives its private part.',
                )}
              </p>
              <button type="button" className="secondary" onClick={() => void run('agent')}>
                <RefreshCw size={15} />
                {agents
                  ? l('Actualiser les clés', 'Refresh keys')
                  : l('Lister les clés de l’agent', 'List agent keys')}
              </button>
              {agents?.length === 0 && (
                <p>
                  {l(
                    'Aucune clé compatible. Vérifie ton agent ou génère une clé dans le coffre.',
                    'No compatible keys. Check your agent or generate a key in the vault.',
                  )}
                </p>
              )}
              {identity && !selected && (
                <small>
                  {l('Clé enregistrée', 'Saved key')} <code>{identity}</code>
                </small>
              )}
            </>
          )}
          {method === 'vault' && !unlocked && (
            <form
              className="ssh-fields"
              autoComplete="off"
              onSubmit={(event) => {
                const { password, confirmation, persist } = takeForm(event)
                if (!state.exists && password !== confirmation) return setError('match')
                void run(state.exists ? 'unlock' : 'create', { password, persist: !!persist })
              }}
            >
              <p>
                {state.exists
                  ? l(
                      'Le coffre est verrouillé. La phrase secrète reste sur ce poste.',
                      'The vault is locked. The passphrase stays on this computer.',
                    )
                  : l(
                      'Crée ton coffre local chiffré, puis génère ou importe une clé. Garde ta phrase secrète en lieu sûr. PiVErt ne peut pas la récupérer.',
                      'Create an encrypted local vault, then generate or import a key. Keep your passphrase safe. PiVErt cannot recover it.',
                    )}
              </p>
              <label>
                {l('Phrase secrète du coffre', 'Vault passphrase')}
                <input
                  type="password"
                  required
                  name="password"
                  autoComplete="off"
                  minLength={14}
                  maxLength={512}
                  placeholder={l('14 caractères minimum', 'At least 14 characters')}
                />
              </label>
              {!state.exists && (
                <label>
                  {l('Confirmer la phrase', 'Confirm passphrase')}
                  <input
                    type="password"
                    required
                    name="confirmation"
                    autoComplete="off"
                    minLength={14}
                    maxLength={512}
                  />
                </label>
              )}
              <VaultPreference hint />
              <button className="primary">
                <LockKeyhole size={16} />
                {state.exists ? l('Déverrouiller', 'Unlock') : l('Créer le coffre', 'Create vault')}
              </button>
            </form>
          )}
          {method === 'once' && (
            <>
              <p>
                {l(
                  'La clé est utilisée pour une seule lecture. PiVErt ne sauvegarde ni la clé ni le profil.',
                  'Use a key for a single read. PiVErt saves neither the key nor the profile.',
                )}
              </p>
              <PrivateInput form="ssh-connect" />
            </>
          )}
          {method !== 'once' && identities.length > 0 && !adding && (
            <>
              <label>
                {l('Clé à utiliser', 'Key to use')}
                <select
                  value={selected?.fingerprint ?? ''}
                  onChange={(e) => {
                    select(e.target.value)
                    setError('')
                    onRead()
                  }}
                >
                  <option value="">{l('Choisir une clé', 'Choose a key')}</option>
                  {identities.map((k) => (
                    <option key={k.fingerprint} value={k.fingerprint}>
                      {k.name || k.type} · {k.fingerprint.slice(0, 19)}…
                    </option>
                  ))}
                </select>
              </label>
              {selected && (
                <div className="ssh-pin">
                  <small>
                    {selected.type} · {l('Empreinte de la clé', 'Key fingerprint')}
                  </small>
                  <code>{selected.fingerprint}</code>
                  <Authorization identity={selected} account={account} expanded={method === 'vault'} />
                  {method === 'vault' && (
                    <button
                      type="button"
                      className="link ssh-remove"
                      onClick={() => {
                        if (
                          confirm(
                            l(
                              'Supprimer définitivement cette clé du coffre ? Vérifie que tu disposes d’un autre accès au serveur.',
                              'Permanently remove this key from the vault? Make sure you have another way to access the host.',
                            ),
                          )
                        )
                          void run('remove', { identity })
                      }}
                    >
                      {l('Supprimer du coffre', 'Remove from vault')}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {method === 'vault' &&
            unlocked &&
            (adding ? (
              <form
                className="ssh-fields"
                autoComplete="off"
                onSubmit={(event) => void run(adding, takeForm(event))}
              >
                <label>
                  {l('Nom de la clé', 'Key name')}
                  <input name="name" required maxLength={64} placeholder="PiVErt LAN" />
                </label>
                {adding === 'import' ? (
                  <PrivateInput />
                ) : (
                  <p>
                    {l(
                      'La clé privée est générée dans le serveur local et chiffrée avant son enregistrement. Seule la clé publique sera affichée.',
                      'The local server generates the private key and encrypts it before saving. Only the public key is shown.',
                    )}
                  </p>
                )}
                <div className="actions">
                  <button className="primary">
                    {adding === 'generate'
                      ? l('Générer la clé', 'Generate key')
                      : l('Enregistrer la clé', 'Save key')}
                  </button>
                  <button
                    className="link"
                    type="button"
                    onClick={() => {
                      add(undefined)
                      setError('')
                    }}
                  >
                    {l('Annuler', 'Cancel')}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {!state.keys.length && (
                  <p>
                    {l(
                      'Le coffre est vide. Génère une clé dédiée pour éviter toute copie de clé privée.',
                      'The vault is empty. Generate a dedicated key to avoid copying private key material.',
                    )}
                  </p>
                )}
                <div className="actions">
                  <button
                    className="secondary"
                    onClick={() => {
                      add('generate')
                      setError('')
                    }}
                  >
                    {l('Générer une clé Ed25519', 'Generate Ed25519 key')}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => {
                      add('import')
                      setError('')
                    }}
                  >
                    {l('Importer une clé', 'Import key')}
                  </button>
                </div>
              </>
            ))}
        </div>
      </div>
      {error && <Notice error>{sshMessage(error)}</Notice>}
      <div className="ssh-bottom split">
        <div>
          <small className="actions">
            <ShieldCheck size={16} />
            {l('Commande de connexion', 'Connection command')}
          </small>
          <code>{detailed ? reportCommand : inventoryCommand}</code>
        </div>
        <button form="ssh-connect" className="primary" type="submit" disabled={!ready || !!adding}>
          {busy ? <RefreshCw className="spin" size={16} /> : <Check size={16} />}
          {busy
            ? busy === 'inventory'
              ? l('Lecture des CT et VM…', 'Reading CTs and VMs…')
              : l('Vérification…', 'Checking…')
            : method === 'once'
              ? l('Lire l’inventaire', 'Read inventory')
              : l('Connecter le nœud', 'Connect node')}
        </button>
      </div>
      {busy === 'inventory' && <InventoryProgress />}
    </fieldset>
  )
}
