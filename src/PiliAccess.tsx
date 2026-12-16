import { useState, useEffect, useRef, type FormEvent } from 'react'
import { CheckCircle2, Circle, LockKeyhole, RefreshCw } from 'lucide-react'
import { operations, privateRequest, sshMessage, sshRequest, type VaultInfo } from './ssh-client.ts'
import type { Host } from './useHost.tsx'
import { networkReason, NetworkSource } from './LiveNetworks.tsx'
import { l } from './locale.ts'
import { RouterFacts, type RouterReport } from './RouterFacts.tsx'
import { VaultPreference, vaultFields } from './VaultPreference.tsx'

type Choice = {
  sshOutput?: boolean
  enabled: boolean
  plans: boolean
  names: boolean
  addresses: boolean
  router?: string
  only?: number
}
type Preferences = { choice?: Choice; revision: string }
const initial: Choice = { enabled: false, plans: true, names: false, addresses: false }

// Keep unsaved edits separate. A profile change must never borrow the previous
// profile's grants, even for one render while the binding is being refreshed.
export function useSharing(version?: string, access?: string) {
  const [record, set] = useState<Preferences & { access: string; version: string }>()
  const [draft, edit] = useState<Choice>()
  const [saving, busy] = useState(false)
  const [error, fail] = useState('')
  const [retry, refresh] = useState(0)
  const serial = useRef(0)
  const active =
    version && access && record?.access === access && record.version === version ? record : undefined
  useEffect(() => {
    const id = ++serial.current
    edit(undefined)
    set(undefined)
    busy(false)
    fail('')
    if (!version || !access) return
    void privateRequest<Preferences>('assistant/sharing', { version, access })
      .then((result) => {
        if (id === serial.current) set({ ...result, access, version })
      })
      .catch((e) => {
        if (id === serial.current) fail((e as Error).message)
      })
    return () => {
      serial.current++
    }
  }, [version, access, retry])
  const choice = (active && draft) ?? active?.choice ?? initial
  function change(patch: Partial<Choice>) {
    edit({ ...choice, ...patch })
  }
  async function save() {
    if (!active || saving) return
    if (!draft && active.choice) return active.revision
    const id = serial.current
    busy(true)
    fail('')
    try {
      const result = await privateRequest<Preferences>('assistant/sharing', {
        access,
        version,
        revision: active.revision,
        choice,
      })
      if (id !== serial.current) return
      set({ ...active, ...result })
      edit(undefined)
      return result.revision
    } catch (e) {
      if (id === serial.current) fail((e as Error).message)
    } finally {
      if (id === serial.current) busy(false)
    }
  }
  return {
    choice,
    reviewed: !!active?.choice,
    revision: active?.revision,
    busy: saving || !!(version && access && !active && !error),
    error,
    save,
    change,
    clear: () => edit(undefined),
    reload: () => refresh((v) => v + 1),
  }
}

type Readiness = {
  vault: VaultInfo
  ssh: 'ready' | 'missing' | 'locked' | 'changed'
  opnsense: string
}

export function useReadiness(
  open: boolean,
  access: string | undefined,
  router: string,
  preview: boolean,
) {
  const [state, set] = useState<Readiness>()
  const [error, fail] = useState('')
  const [retry, refresh] = useState(0)
  useEffect(() => {
    if (!open) return
    let serial = 0
    let timer: number
    const read = async () => {
      const current = ++serial
      clearTimeout(timer)
      try {
        const value = await privateRequest<Readiness>('ssh/readiness', {
          access,
          router: router || undefined,
        })
        if (serial !== current) return
        set(value)
        fail('')
        const expires = value.vault.expires
        timer = window.setTimeout(
          read,
          typeof expires === 'number'
            ? Math.min(30000, Math.max(100, expires - Date.now() + 50))
            : 30000,
        )
      } catch (e) {
        if (serial !== current) return
        set(undefined)
        fail(sshMessage((e as Error).message))
      }
    }
    void read()
    window.addEventListener('focus', read)
    operations.addEventListener('access', read)
    return () => {
      serial++
      clearTimeout(timer)
      window.removeEventListener('focus', read)
      operations.removeEventListener('access', read)
    }
  }, [open, access, router, preview, retry])
  return { state, error, reload: () => refresh((v) => v + 1) }
}

function sourceText(code: string | undefined) {
  if (!code) return '…'
  if (code === 'session') return l('Session connectée', 'Connected session')
  if (code === 'selected_profile') return l('Profil choisi', 'Selected profile')
  if (code === 'single_profile') return l('Profil unique', 'Single profile')
  return networkReason(code)
}
export function accessTitle(state?: Readiness) {
  if (!state) return l('Vérifier les accès', 'Check access')
  if (state.ssh === 'locked') return l('Déverrouiller le coffre SSH', 'Unlock the SSH vault')
  if (state.ssh !== 'ready') return l('Connecter Proxmox par SSH', 'Connect Proxmox via SSH')
  return 'OPNsense · ' + sourceText(state.opnsense)
}

type Props = {
  host: Host
  status: ReturnType<typeof useReadiness>
  model: string
  chat: boolean
  node?: string
  reads: boolean
  names: boolean
  addresses: boolean
  plans: boolean
  only?: number
  router: string
  selectRouter: (id: string) => void
  busy: boolean
  visit: (target: 'ssh' | 'opnsense') => void
}

export function AccessChecklist({
  host,
  status,
  model,
  chat,
  node,
  reads,
  names,
  addresses,
  plans,
  only,
  router,
  selectRouter,
  busy,
  visit,
}: Props) {
  const { state, error, reload } = status
  const [problem, warn] = useState('')
  const [pending, work] = useState(false)
  const [reading, show] = useState(false)
  const [checking, setChecking] = useState(false)
  const [report, setReport] = useState<RouterReport>()
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  const ready = state?.ssh === 'ready'
  const locked = state?.vault.exists && !state.vault.expires
  const source = state?.opnsense
  const checkId = useRef(0)
  useEffect(() => {
    setReport(undefined)
    setChecking(false)
    return () => {
      checkId.current++
    }
  }, [source, router, only, node, !!state?.vault.expires])
  const available = !!source && ['session', 'selected_profile', 'single_profile'].includes(source)
  const needed = [
    !ready && 'SSH',
    !available && 'OPNsense',
    !reads && l('lecture', 'reads'),
    !plans && l('plans', 'plans'),
    !names && l('noms', 'names'),
    !addresses && l('IP et MAC', 'IP and MAC'),
  ].filter(Boolean)
  const network =
    host.network.router === router && !host.network.data?.guest ? host.network.data : undefined
  const gaps =
    network &&
    (network.omitted ||
      network.unread?.length ||
      network.gaps?.length ||
      network.completeMembership === false ||
      Object.values(network.errors ?? {}).some((e) => e !== 'off'))
  const disabled = pending || busy || reading || checking
  async function checkApi() {
    const id = ++checkId.current
    warn('')
    setReport(undefined)
    setChecking(true)
    try {
      const result = await privateRequest<RouterReport>('ssh/router-check', {
        router: router || undefined,
      })
      if (id === checkId.current) setReport(result)
    } catch (e) {
      if (id === checkId.current) warn(sshMessage((e as Error).message))
    } finally {
      if (id === checkId.current) setChecking(false)
    }
  }
  async function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fields = vaultFields(new FormData(form))
    form.reset()
    warn('')
    work(true)
    try {
      await sshRequest('unlock', fields)
    } catch (e) {
      warn(sshMessage((e as Error).message))
    } finally {
      work(false)
    }
  }
  async function analyze() {
    if (current.current) return current.current.abort()
    const controller = new AbortController()
    current.current = controller
    show(true)
    warn('')
    try {
      await host.network.load(undefined, controller, router)
    } catch (e) {
      if (!controller.signal.aborted) warn(sshMessage((e as Error).message))
    } finally {
      current.current = null
      show(false)
    }
  }
  const item = (title: string, value: string, ok: boolean, action?: string, click?: () => void) => (
    <div className="pili-requirement" data-ok={ok}>
      {ok ? <CheckCircle2 size={15} /> : <Circle size={15} />}
      <div>
        <b>{title}</b>
        <small>{value}</small>
      </div>
      {action && (
        <button className="link" disabled={disabled} onClick={click}>
          {action}
        </button>
      )}
    </div>
  )
  return (
    <section className="pili-checklist" aria-label={l('Accès et analyse', 'Access and analysis')}>
      <div className="actions">
        <strong>{l('Accès dans cet onglet', 'Access in this tab')}</strong>
        <button
          className="icon-btn"
          type="button"
          aria-label={l('Revérifier les accès', 'Recheck access')}
          onClick={reload}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      {item(
        'ChatGPT',
        !chat
          ? l('Connexion ou autorisation requise dans Pili', 'Sign in or authorize in Pili')
          : model || l('Modèle en attente', 'Waiting for model'),
        !!model,
      )}
      {state && (
        <>
          {item(
            l('Coffre PiVErt', 'PiVErt vault'),
            locked
              ? l(
                  'Verrouillé · Un seul onglet peut ouvrir le coffre à la fois',
                  'Locked · Only one tab can unlock the vault at a time',
                )
              : state.vault.expires === 'session'
                ? l(
                    'Ouvert · Reprise avec ton compte Windows',
                    'Open · Resumes with your Windows account',
                  )
                : state.vault.expires
                  ? l('Ouvert jusqu’à ', 'Unlocked until ') +
                    new Date(state.vault.expires).toLocaleTimeString()
                  : l(
                      'Facultatif avec un agent SSH et une session API',
                      'Optional with SSH agent and API session',
                    ),
            !!state.vault.expires,
          )}
          {locked && (
            <form className="pili-unlock" onSubmit={unlock} autoComplete="off">
              <input
                aria-label={l('Phrase du coffre PiVErt', 'PiVErt vault passphrase')}
                placeholder={l('Phrase du coffre', 'Vault passphrase')}
                name="password"
                type="password"
                autoComplete="off"
                minLength={14}
                maxLength={512}
                required
                disabled={disabled}
              />
              <button className="secondary" disabled={disabled}>
                <LockKeyhole size={14} />
                {l('Déverrouiller', 'Unlock')}
              </button>
              <VaultPreference />
            </form>
          )}
          {item(
            'Proxmox · SSH',
            ready
              ? node + ' · ' + l('Inventaire actif', 'Active inventory')
              : host.busy
                ? l('Lecture en cours…', 'Reading…')
                : state.ssh === 'locked'
                  ? l('Clé verrouillée', 'Key locked')
                  : l('Ouvre puis active un inventaire SSH', 'Open and activate an SSH inventory'),
            ready,
            !ready && state.ssh !== 'locked' ? l('Connexion SSH', 'SSH connection') : undefined,
            () => visit('ssh'),
          )}
          {item(
            'OPNsense · API',
            only ? l('Exclu en mode CT seul', 'Excluded in CT-only mode') : sourceText(source),
            !only && available,
            !only && source === 'missing' ? l('Connecter', 'Connect') : undefined,
            () => visit('opnsense'),
          )}
          {only === undefined && (
            <NetworkSource
              key={state.vault.expires ? 'open' : 'locked'}
              value={router}
              disabled={disabled}
              choose={selectRouter}
            />
          )}
          {only === undefined && available && (
            <>
              <button type="button" className="secondary" disabled={disabled} onClick={checkApi}>
                <RefreshCw size={14} className={checking ? 'spin' : ''} />
                {checking
                  ? l('Vérification en cours…', 'Checking…')
                  : l('Vérifier l’API OPNsense', 'Check OPNsense API')}
              </button>
              {report ? (
                <RouterFacts report={report} />
              ) : (
                <small>
                  {l(
                    'Contrôle local du WAN, du LAN et de la passerelle, sans envoi à OpenAI.',
                    'Local check of WAN, LAN and gateway. Nothing is sent to OpenAI.',
                  )}
                </small>
              )}
            </>
          )}
          {item(
            l('Partage avec Pili', 'Sharing with Pili'),
            !reads
              ? l(
                  'Lecture à autoriser ci-dessous après connexion SSH',
                  'Enable reads below after connecting SSH',
                )
              : (only ? 'CT ' + only : l('Nœud', 'Node')) +
                  ' · ' +
                  (plans
                    ? l('Plans à approuver', 'Plans require approval')
                    : l('Lecture seule', 'Read only')),
            ready && reads,
          )}
          {only === undefined && (
            <>
              {item(
                l('Migration WAN/LAN', 'WAN/LAN migration'),
                report?.migration === 'blocked'
                  ? l(
                      'Prérequis réseau manquants · voir le diagnostic',
                      'Missing network prerequisites · see diagnostics',
                    )
                  : needed.length
                    ? l('À activer ou connecter · ', 'Enable or connect · ') + needed.join(', ')
                    : report?.migration === 'proxmox_only'
                      ? l(
                          'Cartes et CT seulement, après vérification des valeurs cibles.',
                          'NICs and CTs only, after checking target values.',
                        )
                      : report?.migration === 'review'
                        ? l(
                            'Lecture validée. Les valeurs cibles restent à contrôler.',
                            'Reads validated. Target values still need review.',
                          )
                        : l(
                            'Partage prêt. Vérification des API requise.',
                            'Sharing ready. API checks required.',
                          ),
                !needed.length && !!report && report.migration !== 'blocked',
              )}
              {item(
                l('Analyse réseau locale', 'Local network analysis'),
                reading
                  ? l('Lecture des réseaux…', 'Reading networks…')
                  : network
                    ? new Date(network.at).toLocaleTimeString() +
                      ' · ' +
                      (network.zones?.length ?? 0) +
                      ' zones' +
                      (gaps ? ' · ' + l('Partielle', 'Partial') : '') +
                      (network.errors?.opnsense
                        ? ' · OPNsense · ' + networkReason(network.errors.opnsense)
                        : '')
                    : l('Facultative, sans envoi à OpenAI', 'Optional, no data sent to OpenAI'),
                !!network && !gaps,
              )}
              {ready && (
                <button
                  type="button"
                  className="secondary"
                  disabled={pending || busy || checking}
                  onClick={analyze}
                >
                  <RefreshCw size={14} className={reading ? 'spin' : ''} />
                  {reading
                    ? l('Annuler l’analyse', 'Cancel analysis')
                    : l('Analyser les réseaux', 'Analyze networks')}
                </button>
              )}
            </>
          )}
        </>
      )}
      {(error || problem) && (
        <small className="danger" role="alert">
          {error || problem}
        </small>
      )}
      <small>
        {l(
          'Une source disponible reste à vérifier. Pili relit les données utiles à chaque demande autorisée.',
          'Available sources still need verification. Pili reads relevant data on each authorized request.',
        )}
      </small>
    </section>
  )
}
