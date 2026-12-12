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
import { launched, privateRequest, sshMessage, sshRequest } from './ssh-client.ts'
import { Heading, Notice, pages } from './ui.tsx'
import { l } from './locale.ts'

type Vault = { exists: boolean; expires: number | null; saved: { id: string; origin: string }[] }
type Connection = { id: string; origin: string; interfaces: { id: string; label: string }[] }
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
const api = <T,>(action: string, body: object = {}) => privateRequest<T>('opnsense/' + action, body)
function message(code: string) {
  const errors: Record<string, string> = {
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

export default function Opnsense() {
  const [vault, update] = useState<Vault>()
  const [connection, select] = useState<Connection>()
  const [plan, preview] = useState<Plan>()
  const [result, created] = useState<Result>()
  const [error, warn] = useState('')
  const [busy, work] = useState(false)
  const [expired, expire] = useState(false)
  const [manual, enter] = useState(false)
  const review = useRef<HTMLDivElement>(null)
  const current = useRef<string>('')
  const mounted = useRef(true)
  const refresh = async () => update(await api<Vault>('profiles'))
  useEffect(() => {
    mounted.current = true
    if (launched) void refresh().catch(() => warn('launch'))
    return () => {
      mounted.current = false
      if (current.current) void api('disconnect', { id: current.current }).catch(() => {})
    }
  }, [])
  useEffect(() => {
    if (!vault?.expires || connection) return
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
    current.current = ''
    select(undefined)
    preview(undefined)
    created(undefined)
  }
  async function connect(data: object) {
    const next = await api<Connection>('connect', data)
    if (!mounted.current) {
      await api('disconnect', { id: next.id })
      return
    }
    current.current = next.id
    select(next)
  }
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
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
      await connect({
        origin: String(data.get('origin')).trim(),
        key,
        secret,
        ca,
        remember: data.has('remember'),
      })
    })
  }
  function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    e.currentTarget.reset()
    void perform(async () => {
      const password = data.get('password')
      if (!vault?.exists && data.get('confirm') !== password) throw Error('match')
      await sshRequest(vault?.exists ? 'unlock' : 'create', { password })
      await refresh()
    })
  }
  function propose(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    void perform(async () =>
      preview(await api<Plan>('preview', { ...data, id: connection?.id, port: Number(data.port) })),
    )
  }
  const outer = { target: '_blank', rel: 'noopener noreferrer' }
  const rule = plan?.rule
  return (
    <>
      <Heading
        title={pages.opnsense}
        subtitle={l(
          'Crée une règle désactivée sur ton pare-feu. Vérifie son ordre et active-la dans OPNsense.',
          'Create a disabled firewall rule. Check its order and enable it in OPNsense.',
        )}
      >
        <span className="tag neutral">
          <ShieldCheck size={15} />
          {l('Activation manuelle', 'Manual activation')}
        </span>
      </Heading>
      {!launched ? (
        <Notice>{sshMessage('launch')}</Notice>
      ) : (
        <fieldset className="adm-form" disabled={busy} aria-busy={busy}>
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
                {vault?.expires ? (
                  <label className="adm-check">
                    <input type="checkbox" name="remember" />
                    {l(
                      'Enregistrer cet accès dans le coffre chiffré',
                      'Save this connection in the encrypted vault',
                    )}
                  </label>
                ) : (
                  <small>
                    {l(
                      'Accès temporaire. Ouvre le coffre pour pouvoir le conserver.',
                      'Temporary access. Open the vault to save it.',
                    )}
                  </small>
                )}
                <div className="actions">
                  <button className="primary">
                    {l('Tester et se connecter', 'Test and connect')}
                    <ArrowRight size={16} />
                  </button>
                </div>
              </form>
              <div className="adm-panel adm-aside">
                <h2>
                  <KeyRound size={18} />
                  {l('Où trouver la clé API ?', 'Where do I find the API key?')}
                </h2>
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
                <div className="adm-result">
                  <h2>
                    <LockKeyhole size={17} />
                    {l('Coffre PiVErt', 'PiVErt vault')}
                  </h2>
                  {vault?.expires ? (
                    <>
                      {vault.saved.map((s) => (
                        <div className="split" key={s.id}>
                          <button
                            className="link"
                            onClick={() => void perform(() => connect({ id: s.id }))}
                          >
                            {s.origin}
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
                            await refresh()
                          })
                        }
                      >
                        {l('Verrouiller', 'Lock')}
                      </button>
                    </>
                  ) : (
                    vault && (
                      <form className="adm-stack" onSubmit={unlock}>
                        <small>
                          {l(
                            'Le coffre est commun aux accès SSH et OPNsense. Il se verrouille après 10 minutes d’inactivité.',
                            'SSH and OPNsense share one vault. It locks after 10 minutes of inactivity.',
                          )}
                        </small>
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
                </h2>
                <div className="actions">
                  <a className="link" {...outer} href={connection.origin}>
                    {l('Ouvrir OPNsense', 'Open OPNsense')}
                    <ExternalLink size={14} />
                  </a>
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
                      'Vérifie l’ordre et les autres changements en attente dans Pare-feu → Règles. Active cette règle et applique les changements dans OPNsense quand tu es prêt.',
                      'Review order and other pending changes under Firewall → Rules. Enable this rule and apply changes in OPNsense when ready.',
                    )}
                  </p>
                  <div className="actions">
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
                          <select name="action" required defaultValue="">
                            <option value="" disabled>
                              {l('Sélectionner', 'Select')}
                            </option>
                            <option value="pass">{l('Autoriser', 'Allow')}</option>
                            <option value="block">{l('Bloquer', 'Block')}</option>
                          </select>
                        </label>
                        <label>
                          Source · IPv4 / CIDR
                          <input name="source" placeholder="10.0.1.0/24" required maxLength={18} />
                        </label>
                        <label>
                          Destination · IPv4 / CIDR
                          <input name="destination" placeholder="10.0.2.10" required maxLength={18} />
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
                                }
                              })
                            }
                          >
                            {l('Créer la règle désactivée', 'Create disabled rule')}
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
          {error && <Notice error>{message(error)}</Notice>}
        </fieldset>
      )}
    </>
  )
}
