import { useState, useRef, useEffect, type FormEvent } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  LockKeyhole,
  Network,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react'
import { operations, launched, privateRequest, sshMessage, sshRequest } from './ssh-client.ts'
import { Heading, Notice, pages, Shell } from './ui.tsx'
import { l } from './locale.ts'
import type { Vault } from './service.ts'
import { VaultPreference } from './VaultPreference.tsx'

type Plan = {
  token: string
  expires: number
  rule: {
    interface: string
    action: string
    protocol: string
    source_net: string
    destination_net: string
    destination_port: string
    description: string
  }
}
type Result = { description: string; uuid: string }
type SavedRule = Result & { enabled: boolean }
type Change = SavedRule & { token: string; fields: Plan['rule'] & { direction: string } }
type Listing = { rules: SavedRule[]; more: boolean }
const api = <T,>(action: string, body: object = {}) => privateRequest<T>('opnsense/' + action, body)
function message(code: string) {
  const errors: Record<string, string> = {
    ruleChanged: l(
      'La règle a changé ou ses champs ne sont pas reconnus. Recharge la liste et vérifie-la dans OPNsense.',
      'Rule changed or fields not recognized. Reload the list and check the rule in OPNsense.',
    ),
    apply: l(
      'Activation ou rechargement non confirmé. Vérifie la règle et les changements en attente dans OPNsense avant de réessayer.',
      'Rule change or reload unconfirmed. Verify the rule and pending changes in OPNsense before retrying.',
    ),
    url: l(
      'Utilise une adresse HTTPS sans chemin ni identifiants.',
      'Enter an HTTPS origin without a path or credentials.',
    ),
    credentials: l(
      'Vérifie la clé et le secret dans le fichier API OPNsense.',
      'Check the key and secret in the OPNsense API file.',
    ),
    ca: l('Choisis un certificat public PEM valide.', 'Select a valid public PEM certificate.'),
    tls: l(
      'Certificat refusé. Vérifie le nom du serveur et son autorité de certification.',
      'Certificate rejected. Check the hostname and certificate authority.',
    ),
    denied: l(
      'Accès refusé. Vérifie le compte API et ses droits sur les règles.',
      'Access denied. Check the API account and rule permissions.',
    ),
    remote: l(
      'API de filtrage inaccessible. Vérifie l’adresse et la version d’OPNsense.',
      'Filter API unavailable. Check the address and OPNsense version.',
    ),
    interface: l(
      'Interface indisponible ou modifiée. Vérifie les interfaces dans OPNsense et reconnecte-toi.',
      'Interface unavailable or changed. Check interfaces in OPNsense and reconnect.',
    ),
    duplicate: l(
      'Ce pare-feu est déjà enregistré. Ouvre le profil du coffre.',
      'Firewall already saved. Open the saved profile.',
    ),
    full: l('Le coffre contient déjà 16 pare-feu.', 'The vault already holds 16 firewalls.'),
    conflict: l(
      'Ce nom existe déjà dans OPNsense. Vérifie la règle existante.',
      'This name already exists in OPNsense. Review the existing rule.',
    ),
    address: l(
      'Indique une IPv4 ou une adresse réseau CIDR valide, par exemple 10.1.0.0/24.',
      'Enter an IPv4 address or a valid CIDR network address such as 10.1.0.0/24.',
    ),
    description: l(
      'Utilise un nom court composé de lettres, de chiffres, de tirets ou d’espaces.',
      'Use a short name with letters, digits, hyphens or spaces.',
    ),
    expired: l('La connexion a expiré. Reconnecte-toi.', 'Connection expired. Reconnect.'),
    plan: l(
      'Aperçu expiré ou déjà utilisé. Vérifie de nouveau la règle.',
      'Preview expired or already used. Review your rule again.',
    ),
    rejected: l(
      'OPNsense a refusé la règle. Vérifie les champs et tes droits.',
      'OPNsense rejected the rule. Check the fields and permissions.',
    ),
    search: l(
      'Impossible de vérifier les doublons. Aucune écriture.',
      'Could not check for duplicates. No write performed.',
    ),
    uncertain: l(
      'Création non confirmée. Vérifie les règles dans OPNsense avant de réessayer.',
      'Creation unconfirmed. Check the rules in OPNsense before trying again.',
    ),
    invalid: l('Vérifie les champs du formulaire.', 'Check the form fields.'),
  }
  return errors[code] ?? sshMessage(code)
}

export type RuleSeed = { name: string; destination?: string; port?: number; source?: string }
export default function Opnsense({
  seed,
  resume,
}: {
  seed?: RuleSeed
  resume: { pending: boolean; error: string }
}) {
  const [vault, update] = useState<Vault>()
  const connection = vault?.connection
  const [plan, preview] = useState<Plan>()
  const [result, created] = useState<Result>()
  const [change, reviewChange] = useState<Change>()
  const [applied, setApplied] = useState<SavedRule>()
  const [listing, list] = useState<Listing>()
  const [error, warn] = useState('')
  const [busy, work] = useState(false)
  const [expired, expire] = useState(false)
  const [manual, enter] = useState(false)
  const [remember, keep] = useState(true)
  const [saved, receipt] = useState('')
  const unlockForm = useRef<HTMLFormElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const review = useRef<HTMLDivElement>(null)
  const current = useRef(0)
  async function refresh() {
    const request = ++current.current
    const status = await api<Vault>('profiles')
    if (request === current.current) update(status)
  }
  useEffect(() => {
    if (error || saved) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error, saved])
  useEffect(() => {
    if (!launched) return
    const reload = () => void refresh().catch((e) => warn(e.message))
    reload()
    operations.addEventListener('access', reload)
    return () => {
      current.current++
      operations.removeEventListener('access', reload)
    }
  }, [])
  useEffect(() => {
    if (!vault?.expires) {
      receipt('')
      return
    }
    if (vault.expires === 'session') return
    const timeout = setTimeout(
      () => void refresh().catch(() => warn('launch')),
      Math.max(100, vault.expires - Date.now() + 100),
    )
    return () => clearTimeout(timeout)
  }, [vault, connection])
  useEffect(() => {
    expire(false)
    if (!plan) return
    review.current?.scrollIntoView({ block: 'nearest' })
    const timeout = setTimeout(() => expire(true), Math.max(0, plan.expires - Date.now()))
    return () => clearTimeout(timeout)
  }, [plan])
  async function perform(task: () => Promise<void>) {
    if (busy) return
    warn('')
    work(true)
    try {
      await task()
    } catch (e) {
      const code = (e as Error).message
      if (['locked', 'expired', 'missing'].includes(code)) {
        reset()
        void refresh().catch(() => {})
      }
      warn(code || 'invalid')
    } finally {
      work(false)
    }
  }
  function reset() {
    update((v) => v && { ...v, connection: undefined })
    preview(undefined)
    created(undefined)
    reviewChange(undefined)
    setApplied(undefined)
    list(undefined)
    receipt('')
  }
  async function connect(data: object) {
    await api('connect', data)
  }
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const saveOnly = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'save'
    receipt('')
    if (remember && !vault?.expires && !unlockForm.current?.reportValidity()) return
    const vaultData = unlockForm.current ? new FormData(unlockForm.current) : undefined
    void perform(async () => {
      let key = String(data.get('key') ?? '').trim(),
        secret = String(data.get('secret') ?? '').trim()
      if (!manual) {
        const file = data.get('api') as File
        if (!file?.size || file.size > 4096) throw Error('credentials')
        const text = (await file.text()).trim()
        key = /^key\s*=\s*(\S+)\s*$/m.exec(text)?.[1] ?? ''
        secret = /^secret\s*=\s*(\S+)\s*$/m.exec(text)?.[1] ?? ''
      }
      const certificate = data.get('ca') as File
      if (certificate?.size > 24000) throw Error('ca')
      const ca = certificate?.size ? (await certificate.text()).trim() : ''
      const origin = String(data.get('origin')).trim()
      const profile = { origin, key, secret, ca }
      if (!remember) return connect(profile)
      if (!vault?.expires) await openVault(vaultData)
      const status = await api<Vault>('profiles')
      let normalized
      try {
        normalized = new URL(origin).origin
      } catch {
        throw Error('url')
      }
      const previous = status.saved.find((p) => p.origin === normalized)
      if (
        previous &&
        !confirm(
          l(
            'Remplacer la clé, le secret et le certificat de ',
            'Replace the key, secret and certificate for ',
          ) +
            normalized +
            ' ?',
        )
      )
        return
      const entry = await api<{ id: string; origin: string }>('save', {
        ...profile,
        replace: previous?.id,
      })
      receipt(entry.origin)
      form.reset()
      await refresh()
      if (!saveOnly) await connect({ id: entry.id })
    })
  }
  async function openVault(captured?: FormData) {
    const form = unlockForm.current
    if (!form) throw Error('locked')
    const data = captured ?? new FormData(form)
    const password = data.get('password')
    if (!vault?.exists && data.get('confirm') !== password) throw Error('match')
    form.reset()
    await sshRequest(vault?.exists ? 'unlock' : 'create', { password, persist: data.has('persist') })
  }
  function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void perform(openVault)
  }
  function propose(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    void perform(async () =>
      preview(await api<Plan>('preview', { ...data, id: connection?.id, port: Number(data.port) })),
    )
  }
  function examine(item: Result) {
    void perform(async () =>
      reviewChange(
        await api<Change>('reviewChange', {
          id: connection?.id,
          uuid: item.uuid,
          description: item.description,
        }),
      ),
    )
  }
  useEffect(() => {
    if (!connection || !listing || busy) return
    const refreshVisible = () => {
      reviewChange(undefined)
      void refreshRules()
    }
    operations.addEventListener('finished', refreshVisible)
    return () => operations.removeEventListener('finished', refreshVisible)
  }, [connection, listing, busy])
  async function refreshRules() {
    if (!connection) return
    try {
      list(await api<Listing>('rules', { id: connection.id }))
    } catch {
      list(undefined)
      warn('search')
    }
  }
  function apply(item: Change) {
    void perform(async () => {
      try {
        const reply = await api<SavedRule>('applyChange', {
          id: connection?.id,
          token: item.token,
          confirm: true,
          reload: true,
        })
        setApplied(reply)
        created(undefined)
      } catch (e) {
        if (e instanceof TypeError) throw Error('apply')
        throw e
      } finally {
        reviewChange(undefined)
        await refreshRules()
      }
    })
  }
  const outer = { target: '_blank', rel: 'noopener noreferrer' }
  const rule = plan?.rule
  return (
    <>
      <Heading
        title={pages.opnsense}
        subtitle={
          connection
            ? l(
                'La connexion reste active sur toutes les pages de PiVErt.',
                'This connection stays active across PiVErt pages.',
              )
            : l(
                'Enregistre ton pare-feu puis gère les accès à tes services.',
                'Save your firewall and manage access to your services.',
              )
        }
      >
        {seed && (
          <span className="tag neutral">
            <ShieldCheck size={15} />
            {seed.name}
          </span>
        )}
      </Heading>
      {!launched ? (
        <Notice>{sshMessage('launch')}</Notice>
      ) : resume.pending || (!vault && !error) ? (
        <p role="status">{l('Connexion à OPNsense…', 'Connecting to OPNsense…')}</p>
      ) : (
        <fieldset className="adm-form" disabled={busy} aria-busy={busy}>
          <div className="adm-feedback" ref={feedback}>
            {saved && !connection && (
              <div role="status" className="actions">
                <CheckCircle2 size={16} />
                {l(
                  'Accès enregistré dans le coffre chiffré',
                  'Connection saved in the encrypted vault',
                )}{' '}
                · {saved}
              </div>
            )}
            {error && <Notice error>{message(error)}</Notice>}
            {!error && !connection && resume.error && <Notice error>{message(resume.error)}</Notice>}
          </div>
          {!connection ? (
            <section className="panel adm-split">
              <form onSubmit={login} className="adm-panel" autoComplete="off">
                <h2>
                  <Network size={18} />
                  {l('Connexion au pare-feu', 'Firewall connection')}
                </h2>
                <label>
                  {l('Adresse HTTPS d’OPNsense', 'OPNsense HTTPS address')}
                  <input
                    type="url"
                    required
                    name="origin"
                    placeholder="https://opnsense.example.net"
                    spellCheck={false}
                  />
                </label>
                <div className="adm-tabs">
                  <button type="button" aria-pressed={!manual} onClick={() => enter(false)}>
                    {l('Fichier API', 'API file')}
                  </button>
                  <button type="button" aria-pressed={manual} onClick={() => enter(true)}>
                    {l('Saisie manuelle', 'Manual entry')}
                  </button>
                </div>
                {manual ? (
                  <div className="adm-grid">
                    <label>
                      {l('Clé API', 'API key')}
                      <input required type="password" autoComplete="off" name="key" maxLength={512} />
                    </label>
                    <label>
                      {l('Secret API', 'API secret')}
                      <input required type="password" autoComplete="off" name="secret" maxLength={512} />
                    </label>
                  </div>
                ) : (
                  <label>
                    {l('Fichier téléchargé depuis OPNsense', 'File downloaded from OPNsense')}
                    <input required type="file" name="api" accept=".txt,.ini,text/plain" />
                  </label>
                )}
                <details>
                  <summary>
                    {l('Certificat privé ou autosigné', 'Private CA or self-signed certificate')}
                  </summary>
                  <label>
                    {l('Certificat public de confiance au format PEM', 'Trusted public PEM certificate')}
                    <input type="file" name="ca" accept=".pem,.crt,.cer" />
                  </label>
                  <small>
                    {l(
                      'Le nom du serveur doit correspondre au certificat. Utilise uniquement le certificat public.',
                      'The server name must match the certificate. Use the public certificate only.',
                    )}
                  </small>
                </details>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    name="remember"
                    checked={remember}
                    onChange={(e) => keep(e.target.checked)}
                  />
                  {l(
                    'Enregistrer cet accès dans le coffre chiffré',
                    'Save this connection in the encrypted vault',
                  )}
                </label>
                <small>
                  {!remember
                    ? l(
                        'Connexion temporaire. Les identifiants seront oubliés à la déconnexion.',
                        'Temporary session. Credentials will be forgotten on disconnect.',
                      )
                    : !vault?.expires
                      ? l(
                          'Renseigne la phrase du coffre pour enregistrer. Les champs saisis restent en place.',
                          'Enter your vault passphrase to save. Your input will be preserved.',
                        )
                      : l(
                          'Sauvegarde avant le test, même si le pare-feu est hors ligne.',
                          'Save before testing, even when the firewall is offline.',
                        )}
                </small>
                <div className="actions">
                  {remember && (
                    <button className="primary" value="save" disabled={!vault}>
                      <LockKeyhole size={15} />
                      {l('Enregistrer', 'Save')}
                    </button>
                  )}
                  <button className={remember ? 'secondary' : 'primary'} disabled={!vault}>
                    {l('Tester et se connecter', 'Test and connect')}
                    <ArrowRight size={16} />
                  </button>
                </div>
              </form>
              <div className="adm-panel adm-aside">
                <details>
                  <summary>
                    <KeyRound size={18} />
                    {l('Où trouver la clé API ?', 'Where do I find the API key?')}
                  </summary>
                  <p>
                    {l(
                      'Dans OPNsense, ouvre Système → Accès → Utilisateurs. Choisis un compte dédié disposant des droits de filtrage. Dans Clés API, clique sur + et conserve le fichier téléchargé.',
                      'In OPNsense, open System → Access → Users. Select a dedicated account with firewall rule permissions. Under API keys, click + and keep the downloaded file.',
                    )}
                  </p>
                  <a
                    className="link"
                    {...outer}
                    href="https://docs.opnsense.org/development/how-tos/api.html#creating-keys"
                  >
                    {l('Guide OPNsense', 'OPNsense guide')}
                    <ExternalLink size={14} />
                  </a>
                </details>
                <div className="adm-result">
                  <h2>
                    <LockKeyhole size={17} />
                    {l('Coffre PiVErt', 'PiVErt vault')}
                    {vault && <span className="count">{vault.count}</span>}
                  </h2>
                  {vault?.expires ? (
                    <>
                      {vault.saved.map((s) => (
                        <div className="split" key={s.id}>
                          <button
                            className="link"
                            aria-label={s.origin}
                            onClick={() => void perform(() => connect({ id: s.id }))}
                          >
                            {s.origin}
                            {' · '}
                            {l('Se connecter', 'Connect')}
                            <ArrowRight size={14} />
                          </button>
                          <button
                            className="icon-btn"
                            aria-label={l('Oublier', 'Forget') + ' ' + s.origin}
                            onClick={() => {
                              if (
                                confirm(
                                  l(
                                    'Supprimer cet accès du coffre ?',
                                    'Remove this connection from the vault?',
                                  ),
                                )
                              )
                                void perform(async () => {
                                  await api('forget', { id: s.id })
                                  receipt('')
                                  await refresh()
                                })
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      ))}
                      {!vault.saved.length && (
                        <small>{l('Aucun pare-feu enregistré.', 'No saved firewall.')}</small>
                      )}
                      <button
                        className="secondary"
                        onClick={() =>
                          void perform(async () => {
                            await sshRequest('lock', {})
                            receipt('')
                            await refresh()
                          })
                        }
                      >
                        {l('Verrouiller', 'Lock')}
                      </button>
                    </>
                  ) : (
                    vault && (
                      <form ref={unlockForm} className="adm-stack" onSubmit={unlock}>
                        {!!vault.count && (
                          <b>
                            {vault.count}{' '}
                            {vault.count === 1
                              ? l(
                                  'accès enregistré · déverrouille le coffre pour le retrouver.',
                                  'saved connection · unlock the vault to use it.',
                                )
                              : l(
                                  'accès enregistrés · déverrouille le coffre pour les retrouver.',
                                  'saved connections · unlock the vault to use them.',
                                )}
                          </b>
                        )}
                        <VaultPreference hint />
                        <label>
                          {l('Phrase du coffre', 'Vault passphrase')}
                          <input
                            required
                            type="password"
                            autoComplete="off"
                            name="password"
                            minLength={14}
                            maxLength={512}
                            placeholder={l('14 caractères minimum', '14 characters minimum')}
                          />
                        </label>
                        {!vault.exists && (
                          <label>
                            {l('Confirmer la phrase', 'Confirm passphrase')}
                            <input
                              required
                              type="password"
                              name="confirm"
                              autoComplete="off"
                              minLength={14}
                              maxLength={512}
                            />
                          </label>
                        )}
                        <button className="secondary">
                          {vault.exists
                            ? l('Déverrouiller', 'Unlock')
                            : l('Créer le coffre', 'Create vault')}
                        </button>
                      </form>
                    )
                  )}
                </div>
              </div>
            </section>
          ) : (
            <>
              <div className="panel panel-head">
                <h2>
                  <CheckCircle2 size={17} />
                  {connection.origin}
                  <small>
                    {connection.saved && vault?.expires === 'session'
                      ? l('Reconnexion automatique', 'Automatic reconnect')
                      : connection.saved
                        ? l('Enregistré dans le coffre', 'Saved in vault')
                        : l('Temporaire', 'Temporary')}
                  </small>
                </h2>
                <div className="actions">
                  <button
                    className="secondary"
                    onClick={() =>
                      void perform(async () => list(await api<Listing>('rules', { id: connection.id })))
                    }
                  >
                    {l('Règles PiVErt', 'PiVErt rules')}
                  </button>
                  <a className="link" {...outer} href={connection.origin}>
                    {l('Ouvrir OPNsense', 'Open OPNsense')}
                    <ExternalLink size={14} />
                  </a>
                  {connection.saved && (
                    <button
                      className="secondary"
                      title={l(
                        'Fermer le coffre et désactiver sa réouverture automatique',
                        'Lock the vault and disable automatic unlock',
                      )}
                      onClick={() =>
                        void perform(async () => {
                          await sshRequest('lock', {})
                          reset()
                        })
                      }
                    >
                      <LockKeyhole size={15} />
                      {l('Verrouiller', 'Lock')}
                    </button>
                  )}
                  <button
                    className="secondary"
                    onClick={() =>
                      void perform(async () => {
                        try {
                          await api('disconnect', { id: connection.id })
                        } finally {
                          reset()
                          await refresh()
                        }
                      })
                    }
                  >
                    <Unplug size={15} />
                    {l('Déconnecter', 'Disconnect')}
                  </button>
                </div>
              </div>
              {applied && (
                <section role="status" className="panel adm-panel">
                  <h2>
                    <CheckCircle2 size={17} />
                    {applied.description}
                  </h2>
                  <p>
                    {applied.enabled
                      ? l('Règle activée et pare-feu rechargé.', 'Rule enabled and firewall reloaded.')
                      : l(
                          'Règle désactivée et pare-feu rechargé.',
                          'Rule disabled and firewall reloaded.',
                        )}
                  </p>
                  <div>
                    <button className="secondary" onClick={() => examine(applied)}>
                      {applied.enabled ? l('Désactiver', 'Disable') : l('Activer', 'Enable')}
                    </button>
                  </div>
                </section>
              )}
              {listing && (
                <section className="panel adm-panel">
                  <div className="split">
                    <h2>{l('Règles PiVErt', 'PiVErt rules')}</h2>
                    <button className="link" onClick={() => list(undefined)}>
                      {l('Masquer', 'Hide')}
                    </button>
                  </div>
                  {!listing.rules.length && (
                    <p>{l('Aucune règle PiVErt trouvée.', 'No PiVErt rules found.')}</p>
                  )}
                  {listing.rules.map((item) => (
                    <div className="split" key={item.uuid}>
                      <b>{item.description}</b>
                      <span>{item.enabled ? l('Activée', 'Enabled') : l('Désactivée', 'Disabled')}</span>
                      <button className="secondary" onClick={() => examine(item)}>
                        {l('Examiner', 'Review')}
                      </button>
                    </div>
                  ))}
                  {listing.more && <small>{l('100 premiers résultats.', 'First 100 results.')}</small>}
                </section>
              )}
              {change && (
                <Shell
                  title={
                    change.enabled
                      ? l('Activer la règle', 'Enable rule')
                      : l('Désactiver la règle', 'Disable rule')
                  }
                  kicker={connection.origin}
                  onClose={() => {
                    if (!busy) reviewChange(undefined)
                  }}
                  footer={
                    <>
                      <button
                        disabled={busy}
                        className="secondary"
                        onClick={() => reviewChange(undefined)}
                      >
                        {l('Annuler', 'Cancel')}
                      </button>
                      <button disabled={busy} className="primary" onClick={() => apply(change)}>
                        {l('Appliquer', 'Apply')}
                      </button>
                    </>
                  }
                >
                  <b>{change.description}</b>
                  <p>
                    {change.fields.interface} · {change.fields.direction} · {change.fields.action} ·{' '}
                    {change.fields.protocol} · {change.fields.source_net} →{' '}
                    {change.fields.destination_net} · {change.fields.destination_port}
                  </p>
                  <Notice>
                    {l(
                      'OPNsense appliquera aussi les autres changements de filtrage en attente. Vérifie leur ordre et ton accès d’administration avant de recharger.',
                      'OPNsense will also apply other pending firewall changes. Check their order and your management access before reloading.',
                    )}
                  </Notice>
                </Shell>
              )}
              {result ? (
                <section className="panel adm-panel" role="status">
                  <h2>
                    <CheckCircle2 size={18} />
                    {l('Règle créée et désactivée', 'Disabled rule created')}
                  </h2>
                  <b>{result.description}</b>
                  <code>{result.uuid}</code>
                  <p>
                    {l(
                      'Vérifie l’ordre des règles avant de l’activer. Tu peux aussi la retrouver dans Règles PiVErt.',
                      'Check rule order before enabling. You can also find this rule under PiVErt rules.',
                    )}
                  </p>
                  <div className="actions">
                    <button className="primary" onClick={() => examine(result)}>
                      {l('Activer la règle', 'Enable rule')}
                    </button>
                    <button className="secondary" onClick={() => created(undefined)}>
                      {l('Autre règle', 'Another rule')}
                    </button>
                  </div>
                </section>
              ) : (
                <section className="panel adm-split">
                  <form onSubmit={propose} className="adm-panel">
                    <h2>
                      <Network size={18} />
                      {l('Nouvelle règle entrante', 'New inbound rule')}
                    </h2>
                    <fieldset className="adm-form" disabled={!!plan}>
                      <label>
                        {l('Nom de la règle', 'Rule name')}
                        <input
                          name="description"
                          defaultValue={seed?.name}
                          placeholder={l('Accès au portail', 'Portal access')}
                          required
                          maxLength={90}
                        />
                      </label>
                      <div className="adm-grid">
                        <label>
                          {l('Interface d’entrée', 'Incoming interface')}
                          <select name="iface" required defaultValue="">
                            <option value="" disabled>
                              {l('Sélectionner', 'Select')}
                            </option>
                            {connection.interfaces.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.label} · {x.id}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Action
                          <select name="action" required defaultValue={seed?.source ? 'pass' : ''}>
                            <option value="" disabled>
                              {l('Sélectionner', 'Select')}
                            </option>
                            <option value="pass">{l('Autoriser', 'Allow')}</option>
                            <option value="block">{l('Bloquer', 'Block')}</option>
                          </select>
                        </label>
                        <label>
                          Source · IPv4 / CIDR
                          <input
                            name="source"
                            defaultValue={seed?.source}
                            placeholder="10.0.1.0/24"
                            required
                            maxLength={18}
                          />
                        </label>
                        <label>
                          Destination · IPv4 / CIDR
                          <input
                            name="destination"
                            defaultValue={seed?.destination}
                            placeholder="10.0.2.10"
                            required
                            maxLength={18}
                          />
                        </label>
                        <label>
                          {l('Protocole', 'Protocol')}
                          <select name="protocol">
                            <option>TCP</option>
                            <option>UDP</option>
                          </select>
                        </label>
                        <label>
                          {l('Port de destination', 'Destination port')}
                          <input
                            name="port"
                            defaultValue={seed?.port}
                            type="number"
                            min={1}
                            max={65535}
                            required
                            placeholder="443"
                          />
                        </label>
                      </div>
                      <div className="actions">
                        <button className="primary">
                          {l('Vérifier la règle', 'Review rule')}
                          <ArrowRight size={15} />
                        </button>
                      </div>
                    </fieldset>
                  </form>
                  <div className="adm-panel adm-aside" ref={review}>
                    <h2>
                      <ShieldCheck size={18} />
                      {l('Avant la création', 'Before creation')}
                    </h2>
                    {!plan || !rule ? (
                      <p>
                        {l(
                          'Sélectionne l’interface par laquelle arrive le trafic. PiVErt vérifiera le nom de la règle et présentera un aperçu avant toute écriture.',
                          'Select the interface that receives the traffic. PiVErt will check the rule name and display a preview before any write.',
                        )}
                      </p>
                    ) : (
                      <>
                        <div className="adm-result">
                          <b>{rule.description}</b>
                          <span>
                            {rule.action === 'pass' ? l('Autoriser', 'Allow') : l('Bloquer', 'Block')} ·{' '}
                            {connection.interfaces.find((item) => item.id === rule.interface)?.label} (
                            {rule.interface}) · {rule.protocol} · {rule.destination_port}
                          </span>
                          <div className="actions">
                            <code>{rule.source_net}</code>
                            <ArrowRight size={15} />
                            <code>{rule.destination_net}</code>
                          </div>
                          <small>{connection.origin} · IPv4 · In · Quick</small>
                        </div>
                        <p>
                          {expired
                            ? message('plan')
                            : l(
                                'La règle sera écrite désactivée. Aucun rechargement du pare-feu. Aperçu valable deux minutes.',
                                'The disabled rule will be saved without reloading the firewall. Preview valid for two minutes.',
                              )}
                        </p>
                        <div className="actions">
                          <button
                            className="secondary"
                            onClick={() => {
                              preview(undefined)
                              warn('')
                            }}
                          >
                            {l('Modifier', 'Edit')}
                          </button>
                          <button
                            className="primary"
                            disabled={expired}
                            onClick={() =>
                              void perform(async () => {
                                try {
                                  created(
                                    await api<Result>('create', {
                                      id: connection.id,
                                      token: plan.token,
                                      confirm: true,
                                    }),
                                  )
                                } catch (e) {
                                  if (e instanceof TypeError) throw Error('uncertain')
                                  throw e
                                } finally {
                                  preview(undefined)
                                  await refreshRules()
                                }
                              })
                            }
                          >
                            {l('Appliquer', 'Apply')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
          {busy && <p role="status">{l('Vérification en cours…', 'Checking…')}</p>}
        </fieldset>
      )}
    </>
  )
}
