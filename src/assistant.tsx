import { tr } from './messages.ts'
import { useEffect, useRef, useState, useMemo, type FormEvent } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CloudOff,
  Eye,
  History,
  Layers,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  MessageCirclePlus,
  Network,
  ScanEye,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { Notice, Shell, useUI, Wordmark } from './ui.tsx'
import { ask, failure, useChatGPT } from './chatgpt.ts'
import { NetworkSource } from './LiveNetworks.tsx'
import { Trace, CtReview, type Observation } from './Astra.tsx'
import { moved, type Plan } from './ssh-client.ts'
import { useMemory } from './assistant-memory.ts'
import { language, l, locale } from './locale.ts'
import {
  maxContext,
  contextPayload,
  maxHistory,
  maxQuestion,
  proposal,
  snapshot,
  sharingMode,
  similarTurn,
  type Activity,
  type LiveRequest,
  type ActivityEvent,
  type Source,
  type Proposal,
} from './assistant-data.ts'
import { type Board } from './exploration.ts'

type Props = {
  open: boolean
  close: () => void
  source: Source
  project?: string
  hostKey?: string
  access?: string
  selectedId?: number
  activity: Activity
  update: (b: Board) => void
}
const names = {
  get example() {
    return tr('Exemple fictif')
  },
  get drawing() {
    return tr('Dessin local')
  },
  get report() {
    return tr('Relevé importé')
  },
  get ssh() {
    return tr('Inventaire SSH')
  },
  simulation: 'Simulation',
}
const usage = 'https://chatgpt.com/settings/usage'
function Usage() {
  return (
    <a className="usage-link" href={usage} target="_blank" rel="noreferrer">
      {tr('Gérer l’utilisation')} <ArrowUpRight size={13} />
    </a>
  )
}
function SignIn({ auth }: { auth: ReturnType<typeof useChatGPT> }) {
  const { act, busy, pending, session, link } = auth
  if (auth.offline)
    return (
      <div className="ai-login">
        <CloudOff size={21} />
        <h3>{tr('Version hors ligne')}</h3>
        <p>
          {tr('Tu peux examiner la carte et les données filtrées ici. Pour discuter, lance')}{' '}
          <code>Start.cmd</code> {l('sous Windows ou', 'on Windows or')} <code>pnpm start</code>{' '}
          {tr('sur ton poste et ouvre PiVErt dans ton navigateur.')}
        </p>
      </div>
    )
  if (!auth.chatGPT)
    return (
      <div className="ai-login">
        <CloudOff size={21} />
        <h3>{l('IA locale uniquement', 'Local AI only')}</h3>
        <p>
          {l(
            'ChatGPT est désactivé sur ce serveur. Les modèles locaux sont disponibles dans Mon parc si tu en as configuré.',
            'ChatGPT is disabled on this server. Configured local models are available in My fleet.',
          )}
        </p>
      </div>
    )
  if (pending || link)
    return (
      <div className="ai-login">
        <LoaderCircle className="spin" size={20} />
        <h3>{tr('Connexion en cours')}</h3>
        <p>{tr('Termine la connexion dans l’onglet ChatGPT, puis reviens ici.')}</p>
        {link && (
          <a href={link} target="_blank" rel="noreferrer">
            {tr('Rouvrir la connexion')} <ArrowUpRight size={14} />
          </a>
        )}
        <button className="link" disabled={busy} onClick={() => act('cancel')}>
          {tr('Annuler')}
        </button>
      </div>
    )
  return (
    <div className="ai-login">
      <h3>
        {session?.connected ? tr('Autorise ton forfait ChatGPT') : tr('Connecte ton compte ChatGPT')}
      </h3>
      <p>
        {session?.connected
          ? tr('Ton compte est connecté. Autorise l’utilisation de ton forfait pour poser une question.')
          : tr(
              'Utilise ton forfait ChatGPT si ton compte est éligible. La connexion seule ne transmet aucune carte.',
            )}
      </p>
      {session?.canRemember && (
        <label className="ai-check">
          <input
            type="checkbox"
            checked={auth.persist}
            onChange={(event) => auth.setPersist(event.target.checked)}
            disabled={busy}
          />
          {l(
            'Garder ma connexion et mes discussions sur ce poste',
            'Keep me signed in and save chats on this computer',
          )}
        </label>
      )}
      <button
        data-oai-siwc-button=""
        className="chatgpt-button"
        disabled={busy || !session}
        onClick={() => act('connect')}
      >
        {tr('Continuer avec ChatGPT')}
      </button>
      {session?.registered && !session.connected && (
        <button className="link" disabled={busy} onClick={() => act('connect', true)}>
          {tr('Utiliser un autre compte')}
        </button>
      )}
      <details>
        <summary>{tr('Confidentialité et connexion')}</summary>
        <p>
          {l(
            'Avec la connexion persistante, PiVErt chiffre la session et les échanges sur ce poste. Utilise le même profil de navigateur. La déconnexion efface la session et sa mémoire.',
            'When you stay signed in, PiVErt encrypts the session and chats on this computer. Use the same browser profile. Signing out clears this session and its memory.',
          )}
        </p>
        <p>
          {tr(
            'Chaque envoi à OpenAI consomme ton forfait ou tes crédits autorisés. Tu peux te déconnecter ici et gérer l’accès dans ChatGPT.',
          )}
        </p>
        <Usage />
      </details>
    </div>
  )
}
function Answer({ text }: { text: string }) {
  // Render text only. Never load links, HTML or images from a model response.
  return (
    <div className="ai-text">
      {text
        .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)
        .map((part, i) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={i}>{part.slice(2, -2)}</strong>
          ) : part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
            <code key={i}>{part.slice(1, -1)}</code>
          ) : (
            part
          ),
        )}
    </div>
  )
}
function Suggestion({
  plan,
  source,
  update,
}: {
  plan: Proposal
  source: Source
  update: Props['update']
}) {
  const ready = source === plan.before,
    applied = source === plan.after
  return (
    <div className="ai-plan">
      <h3>
        <Network size={16} />
        {tr('Proposition de schéma')}
      </h3>
      {plan.changes.map((c) => (
        <div key={c}>{c}</div>
      ))}
      {ready ? (
        <button className="secondary" onClick={() => update(plan.after)}>
          {tr('Simuler sur la carte')} <ChevronRight size={14} />
        </button>
      ) : applied ? (
        <button className="secondary" onClick={() => update(plan.before)}>
          <Undo2 size={14} />
          {tr('Annuler la simulation')}
        </button>
      ) : (
        <small>{tr('Carte modifiée. Demande une nouvelle proposition.')}</small>
      )}
      <small>{tr('Le relevé initial reste intact.')}</small>
    </div>
  )
}
export default function Assistant({
  open,
  close,
  source,
  update,
  project,
  hostKey,
  activity,
  access,
  selectedId,
}: Props) {
  const auth = useChatGPT(open)
  const { session, busy, model, models, act } = auth
  const { go, notify } = useUI()
  const ref = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
  const [observations, observe] = useState<Observation[]>([])
  const [enabled, enable] = useState(false)
  const [plans, allowPlans] = useState(true)
  const [pending, review] = useState<Plan>()
  const revision = useRef<{ prompt: string; access?: string; token: string; ready?: boolean }>(undefined)
  const settled = useRef(false)
  const [reviewed, markReviewed] = useState(false)
  const [only, restrict] = useState<number>()
  const [guestNames, includeGuestNames] = useState(false)
  const [addresses, shareAddresses] = useState(false)
  const [router, selectRouter] = useState('')
  const [inspection, selectInspection] = useState<number>()
  const [preview, showPreview] = useState(false)
  const [attach, share] = useState(false)
  const [eco, saveTokens] = useState(true)
  const [includeNames, name] = useState(false)
  const [follow, remember] = useState(true)
  const [recall, setRecall] = useState(true)
  const [archives, includeArchives] = useState(false)
  const [journal, showJournal] = useState(false)
  const [shareActivity, track] = useState(false)
  const [simulations, log] = useState<ActivityEvent[]>([])
  const [question, write] = useState('')
  const [working, run] = useState(false)
  const [partial, stream] = useState('')
  const [error, warn] = useState('')
  const [welcome, greet] = useState(false)
  const board = source && 'report' in source ? source : null
  const personal = board && board.origin !== 'example'
  const scope = useMemo(() => {
    if (!board) return source ? 'simulation' : 'general'
    if (board.origin === 'example') return 'example'
    if (hostKey && access) return 'ssh/' + hostKey + '/' + board.report.name
    if (project) return 'project/' + project
    if (hostKey) return 'ssh/' + hostKey + '/' + board.report.name
    return JSON.stringify([
      board.origin,
      board.report.name,
      board.report.guests.map((g) => [g.kind, g.id, g.name]),
    ])
  }, [board?.report, !!source, project, hostKey, !!access])
  const lastVersion = useRef<string | undefined>(undefined)
  const active = session?.enabled
  const thread = useMemory(scope, active ? session.version : undefined)
  const turns = thread.turns.slice(thread.start)
  const context = useMemo(
    () => (open && source && attach ? snapshot(source, includeNames) : null),
    [open, source, attach, includeNames],
  )
  const size = useMemo(() => JSON.stringify(context).length, [context])
  const tooLarge = size > maxContext
  const shared = shareActivity
    ? {
        ...activity,
        events: [...activity.events, ...simulations].sort((a, b) => b.at - a.at).slice(0, 8),
      }
    : undefined
  const selectedGuest = board?.report.guests.find((g) => g.id === selectedId)
  const canRead = !!access && board?.origin === 'ssh' && !board.report.sample
  const restricted = only !== undefined && only !== selectedGuest?.id
  const live: LiveRequest | undefined =
    canRead && access && enabled && !restricted
      ? {
          access,
          page: activity.page,
          selected: selectedGuest?.id,
          names: guestNames,
          addresses,
          router: only === undefined ? router || undefined : undefined,
          only,
          plans,
        }
      : undefined
  const sharing = sharingMode(context, shared, live)
  const compatible = turns.filter((t) => t.sharing === sharing)
  const limit = eco ? 1 : maxHistory / 2
  const recent = compatible.slice(-limit)
  const best =
    !live && follow && recall && question.trim()
      ? similarTurn(
          thread.turns.slice(archives ? 0 : thread.start).filter((t) => t.sharing === sharing),
          question,
          shared,
        )
      : undefined
  const similar = best && !recent.includes(best) ? best : undefined
  const selectedTurns = similar
    ? [similar, ...recent.slice(Math.max(0, recent.length + 1 - limit))]
    : recent
  const history = follow
    ? selectedTurns.flatMap((t) => [
        {
          role: 'user',
          content: t.activity
            ? 'Past PiVErt activity (JSON)\n' + JSON.stringify(t.activity) + '\n' + t.question
            : t.question,
        },
        { role: 'assistant', content: t.answer.slice(0, eco ? 1500 : 6000) },
      ])
    : []
  const lastCt = follow && live?.plans ? recent.at(-1)?.ct : undefined
  const previous =
    lastCt &&
    board?.report.guests.some(
      (g) =>
        g.kind === 'CT' &&
        g.id === lastCt.id &&
        g.name === lastCt.name &&
        (only === undefined || g.id === only),
    )
      ? lastCt.id
      : undefined
  // Without a read grant, disclose only whether this view offers SSH access.
  // The page and pseudonymous selection stay behind the activity opt-in.
  const data = {
    context,
    history,
    question: question.trim(),
    activity: shared,
    proxmox: live ? undefined : canRead,
  }
  const sourceName = source ? names[board?.origin ?? 'simulation'] : tr('Sans inventaire')
  const suggestions = canRead
    ? [
        [
          l('Faire l’inventaire des CT', 'Inventory CTs'),
          l(
            'Fais-moi l’inventaire de mon Proxmox et explique-moi ce qu’il y a dans mes CT.',
            'Inventory my Proxmox host and explain what is in my CTs.',
          ),
        ],
        [
          l('Comprendre mon réseau', 'Understand my network'),
          l(
            'Comment sont organisés mes réseaux, VLAN et invités ? Quelles données te manquent ?',
            'How are my networks, VLANs and guests organized? What information is missing?',
          ),
        ],
        [
          l('Identifier les applications', 'Identify applications'),
          l(
            'Quelles applications tournent dans mes CT ? Distingue ce qui est actif et ce qui est arrêté.',
            'Which applications run in my CTs? Distinguish running and stopped services.',
          ),
        ],
      ]
    : source
      ? [
          [
            tr('Quels points vérifier en priorité ?'),
            tr(
              'Quels sont les trois points à vérifier en priorité sur cette carte ? Distingue faits et inconnues.',
            ),
          ],
          board
            ? [
                tr('Comment réorganiser ces zones ?'),
                tr(
                  'Propose une meilleure répartition des cartes entre les zones existantes. Justifie chaque déplacement.',
                ),
              ]
            : [
                tr('Quels accès revoir ?'),
                tr('Quels accès simulés méritent une vérification avant un déploiement ?'),
              ],
        ]
      : [
          [
            tr('Comment commencer ?'),
            tr('Comment réaliser un inventaire de mon hôte Proxmox sans donner de clé SSH à PiVErt ?'),
          ],
        ]

  function reset() {
    request.current?.abort()
    request.current = null
    review(undefined)
    run(false)
    stream('')
    observe([])
    selectInspection(undefined)
    warn('')
    write('')
    remember(true)
    setRecall(true)
    includeArchives(false)
    showJournal(false)
  }
  async function manage(action: 'new' | 'clear' | 'clearAll') {
    if (working || busy || thread.loading) return
    if (
      action !== 'new' &&
      !confirm(
        action === 'clear'
          ? l('Effacer toutes les discussions de ce contexte ?', 'Delete all chats for this context?')
          : l(
              'Effacer toutes les discussions de cette session PiVErt ?',
              'Delete all chats in this PiVErt session?',
            ),
      )
    )
      return
    if (await thread.change(action)) reset()
  }
  useEffect(() => {
    reset()
    markReviewed(false)
    enable(false)
    allowPlans(true)
    restrict(undefined)
    includeGuestNames(false)
    shareAddresses(false)
    selectRouter('')
    name(false)
    share(!personal)
    track(false)
    log([])
    showPreview(false)
    return () => request.current?.abort()
  }, [scope])
  useEffect(
    () => () => {
      // A verified operation refreshes the inventory and rotates access
      // while the final explanation is still streaming on this same host.
      if (!settled.current) request.current?.abort()
    },
    [access, selectedId],
  )
  useEffect(() => {
    if (restricted) {
      markReviewed(false)
      enable(false)
      shareAddresses(false)
      restrict(undefined)
      selectInspection(undefined)
    }
    if (inspection !== selectedId) selectInspection(undefined)
  }, [selectedId, restricted, inspection])
  useEffect(() => {
    if (!open) {
      request.current?.abort()
      shareAddresses(false)
    }
  }, [open])
  useEffect(() => {
    if (lastVersion.current && lastVersion.current !== session?.version) {
      reset()
      markReviewed(false)
      enable(false)
      restrict(undefined)
      includeGuestNames(false)
      shareAddresses(false)
      selectRouter('')
      name(false)
      share(!personal)
      track(false)
      log([])
      showPreview(false)
    }
    lastVersion.current = session?.version
    greet(!!session?.welcome)
  }, [session?.version, session?.welcome])
  useEffect(() => {
    const d = ref.current!
    if (!open) {
      showPreview(false)
      return
    }
    const media = matchMedia('(min-width: 1280px)')
    const display = () => {
      // Reopening the assistant as a modal on narrow screens must not cover
      // an already open preview, memory panel or welcome dialog.
      const overlay = d.querySelector<HTMLDialogElement>('dialog:modal')
      overlay?.close()
      d.close()
      if (media.matches) d.show()
      else d.showModal()
      overlay?.showModal()
    }
    display()
    media.addEventListener('change', display)
    return () => {
      media.removeEventListener('change', display)
      d.close()
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog:modal')) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, close])
  useEffect(() => {
    const el = scroll.current
    if (el && pending?.move) {
      el.querySelector('.astra-plan')?.scrollIntoView({ block: 'start' })
    } else if (el && (turns.length || working || error)) el.scrollTop = el.scrollHeight
  }, [partial, thread.turns, working, error, open, observations, pending])
  useEffect(() => {
    const el = scroll.current
    if (!pending || !el || pending.move) return
    const resize = new ResizeObserver(() => {
      el.scrollTop = el.scrollHeight
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [pending])
  const pick = (prompt: string) => {
    write(prompt)
    selectInspection(undefined)
    if (canRead ? !live : source && !attach) showPreview(true)
    else field.current?.focus()
  }
  useEffect(() => {
    if (working || !revision.current) return
    const next = revision.current
    revision.current = undefined
    if (open && next.ready && access === next.access && live?.plans) {
      write(next.prompt)
      if (!busy && !thread.loading && next.prompt.length <= maxQuestion)
        void send(undefined, next.prompt, false, true)
    }
  }, [working])
  async function send(event?: FormEvent, direct?: string, fromPreview = false, revised = false) {
    event?.preventDefault()
    const prompt = direct ?? data.question
    const inspect =
      (!revised && !!direct) || (inspection !== undefined && inspection === selectedGuest?.id)
    if (!active || busy || thread.loading || !model || !prompt || tooLarge || request.current) return
    if (canRead && !live && (inspect || (!reviewed && !fromPreview))) {
      showPreview(true)
      return
    }
    const controller = new AbortController()
    settled.current = false
    request.current = controller
    run(true)
    warn('')
    stream('')
    const trace: Observation[] = []
    let tokenSeen: string | undefined
    let view: Omit<Plan, 'token'> | undefined
    function append(answer: string, plan?: Proposal | null, legend?: string[]) {
      const inspected = trace.filter((o) => o.type === 'result' && o.id !== undefined && !o.value.error)
      const target =
        view?.guest ??
        (inspected.length === 1 && inspected[0].type === 'result' ? inspected[0].id : undefined)
      const ct = board?.report.guests.find((g) => g.kind === 'CT' && g.id === target)
      thread.append(
        {
          question: prompt,
          answer,
          plan,
          legend,
          at: Date.now(),
          sharing,
          activity: shared,
          ct: ct && { id: ct.id, name: ct.name },
          observations: trace.filter(
            (o) => o.type === 'input' || o.type === 'result' || o.type === 'outcome',
          ),
        },
        !follow,
      )
      observe([])
      selectInspection(undefined)
      remember(true)
      write('')
    }

    observe([])
    let text = ''
    try {
      const saved = await ask(
        {
          ...data,
          question: prompt,
          live: live && {
            ...live,
            previous: inspect ? undefined : previous,
            inspect: inspect ? true : undefined,
          },
          version: session.version,
          model,
          eco,
          language,
          scope: thread.scope,
          fresh: !follow,
        },
        controller.signal,
        (chunk) => {
          text += chunk
          if (!controller.signal.aborted) stream(text)
        },
        (item) => {
          if (controller.signal.aborted) return
          if (item.type === 'reset') {
            text = ''
            stream('')
            return
          }
          if (item.type === 'plan') {
            const { token: _token, ...description } = item.plan
            view = description
            tokenSeen = item.plan.token
            review(item.plan)
            return
          }
          if (item.type === 'outcome') {
            if (
              revision.current &&
              revision.current.token === tokenSeen &&
              item.value.status === 'cancelled'
            )
              revision.current.ready = true
            if (view?.move && access && item.value.reports) moved(access, view.guest, router)
            settled.current = true
            review(undefined)
            item.view = view
          }
          if (item.type === 'part' && trace.at(-1)?.type === 'part') trace.pop()
          trace.push(item)
          observe([...trace])
        },
      )
      if (controller.signal.aborted) return
      const match = text.match(/(?:^|\n)`{3}pveplan\s*([\s\S]*?)\s*`{3}\s*$/)
      const plan = !live && match && board && context ? proposal(board, match[1]) : undefined
      const answer = match
        ? text.slice(0, match.index).trim() +
          (plan || live ? '' : tr('\n\nProposition non applicable à cette carte. Aucune modification.'))
        : text
      // Resolve references for display only. Never feed these labels into conversation history.
      const legend: string[] = []
      if ((context || shared) && !(context && includeNames)) {
        for (const ref of new Set(answer.match(/\b[MZ]\d+\b/g))) {
          const item = (ref.startsWith('M') ? localNames : localZones)[Number(ref.slice(1)) - 1]
          if (item) legend.push(ref + ' · ' + item.name)
        }
      }
      append(answer, plan, legend)
      if (!saved)
        warn(
          l(
            'Réponse reçue, mais la mémoire locale n’a pas pu être mise à jour.',
            'Reply received, but local memory could not be updated.',
          ),
        )
    } catch (e) {
      // The local verdict survives an interrupted final model response.
      // Do not leave an already submitted operation in the composer.
      if (request.current === controller && settled.current) {
        append(
          l(
            'Explication d’Astra indisponible. Consulte le résultat de PiVErt ci-dessus.',
            'Astra’s explanation is unavailable. See the PiVErt result above.',
          ),
        )
      } else if (!controller.signal.aborted) {
        warn(failure(e))
        void auth.sync().catch(() => {})
      } else if (request.current === controller)
        warn(tr('Réponse arrêtée. Ta question reste modifiable.'))
    } finally {
      if (request.current === controller) {
        request.current = null
        review(undefined)
        run(false)
        stream('')
      }
    }
  }
  const change = (value: boolean, f: (v: boolean) => void) => {
    f(value)
    if (thread.turns.length) remember(false)
  }
  const apply = (b: Board) => {
    const event: ActivityEvent = {
      action: turns.some((t) => t.plan?.after === b) ? 'simulate' : 'undo',
      outcome: 'succeeded',
      at: Date.now(),
    }
    log((prev) => [event, ...prev].slice(0, 8))
    update(b)
    notify(tr('Schéma mis à jour localement'))
    if (!matchMedia('(min-width: 1280px)').matches) close()
  }
  const localNames = source ? ('report' in source ? source.report.guests : source.instances) : []
  const localZones = source ? ('report' in source ? source.lanes : source.zones) : []
  function reviewGuest() {
    if (selectedGuest?.kind !== 'CT') return
    const prompt = l(
      'Examine le CT sélectionné et explique-moi à quoi il sert.',
      'Inspect the selected CT and explain its purpose.',
    )
    write(prompt)
    selectInspection(selectedGuest.id)
    if (live) void send(undefined, prompt)
    else showPreview(true)
  }
  const dismiss = () => {
    greet(false)
    void act('welcome')
  }
  return (
    <dialog
      ref={ref}
      id="assistant"
      className="assistant"
      aria-label={tr('Assistant PiVErt')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="ai-layout">
        <div className="ai-head">
          <div className="ai-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <h2>Astra</h2>
            <small>
              <Wordmark />
            </small>
          </div>
          <span className="spacer" />
          <button
            className="icon-btn"
            title={tr('Nouvelle discussion')}
            aria-label={tr('Nouvelle discussion')}
            disabled={working || busy || thread.loading}
            onClick={() => void manage('new')}
          >
            <MessageCirclePlus size={18} />
          </button>
          <button className="icon-btn" aria-label={tr('Fermer l’assistant')} onClick={close}>
            <X size={19} />
          </button>
        </div>
        {session?.connected && (
          <div className="ai-account">
            <span className="green-dot" />
            <span>{session.email ?? tr('Compte ChatGPT connecté')}</span>
            <button
              className="link"
              aria-label={tr('Déconnecter ChatGPT')}
              title={tr('Déconnecter ChatGPT')}
              disabled={busy || !!pending}
              onClick={() => {
                reset()
                void act('logout')
              }}
            >
              <LogOut size={15} />
              {tr('Déconnexion')}
            </button>
          </div>
        )}
        {active && (
          <button className="ai-memory" disabled={thread.loading} onClick={() => showJournal(true)}>
            <History size={15} />
            {thread.loading
              ? l('Ouverture du fil…', 'Opening chat…')
              : l('Mémoire locale', 'Local memory')}
            <small>
              {sourceName} · {thread.turns.length}
            </small>
            <ChevronRight size={14} />
          </button>
        )}
        <div className="ai-thread" ref={scroll}>
          {!turns.length && !working && (
            <>
              <div className="ai-intro">
                <h3>{source ? tr('Que veux-tu vérifier ?') : tr('Comment puis-je t’aider ?')}</h3>
                <p>
                  {canRead
                    ? live
                      ? l(
                          'Je peux relire les réseaux, les invités, les pare-feu, les ressources et les services sur le nœud connecté.',
                          'I can read networks, guests, firewalls, resources and services on this node.',
                        )
                      : l(
                          'Pour examiner tes CT, autorise la lecture du nœud. Tu peux choisir les données partagées.',
                          'Enable node reads to inspect CTs. Choose what to share.',
                        )
                    : activity.page === 'containers' && selectedGuest
                      ? l(
                          'Je peux examiner les dernières opérations du CT. Vérifie les données proposées avant d’envoyer ta question.',
                          'I can review recent CT operations. Check the proposed data before sending your question.',
                        )
                      : personal && !attach
                        ? tr(
                            'Ta carte reste sur ce poste. Choisis « Voir les données » pour la joindre à ta question.',
                          )
                        : board
                          ? tr(
                              'Je peux t’aider à lire le relevé et proposer une autre répartition des machines.',
                            )
                          : source
                            ? tr(
                                'Je peux examiner les zones et les accès de la simulation. Pour un relevé réel, ouvre Exploration.',
                              )
                            : tr(
                                'Aucun accès SSH depuis la discussion. Ouvre Exploration pour choisir un relevé à partager.',
                              )}
                </p>
              </div>
              {source ? (
                <div className="ai-summary">
                  <span>
                    <Layers size={17} />
                    {sourceName}
                  </span>
                  <small>
                    {localNames.length} instances · {localZones.length} zones
                  </small>
                </div>
              ) : (
                <button className="secondary" onClick={() => go('explore')}>
                  {tr('Ouvrir Exploration')} <ChevronRight size={15} />
                </button>
              )}
              {!active && <SignIn auth={auth} />}
              {auth.chatGPT && !auth.pending && (
                <div className="ai-prompts">
                  {suggestions.map(([title, prompt], i) => (
                    <button key={title} onClick={() => pick(prompt)}>
                      {i ? <Network size={16} /> : <ScanEye size={16} />}
                      {title}
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {turns.map((t, i) => (
            <div className="ai-turn" key={i}>
              <div className="ai-question">{t.question}</div>
              <div className="ai-reply">
                <Sparkles size={15} /> Astra
              </div>
              {t.observations && <Trace events={t.observations} />}
              <Answer text={t.answer} />
              {!!t.legend?.length && (
                <div className="ai-legend">
                  <small>{tr('Repères locaux · non transmis')}</small>
                  {t.legend.map((entry) => (
                    <span key={entry}>{entry}</span>
                  ))}
                </div>
              )}
              {t.plan && <Suggestion plan={t.plan} source={source} update={apply} />}
            </div>
          ))}
          {working && (
            <div className="ai-turn">
              <div className="ai-question">{data.question}</div>
              <div className="ai-reply" role="status">
                {pending ? (
                  <>
                    <ShieldCheck size={15} />
                    {l('Plan à vérifier', 'Review plan')}
                  </>
                ) : (
                  <>
                    <LoaderCircle size={15} className="spin" /> {tr('Analyse en cours…')}
                  </>
                )}
              </div>
              <Trace events={observations} busy pending={!!pending} />
              {pending && (
                <CtReview
                  key={pending.token}
                  plan={pending}
                  revise={(value) => {
                    revision.current = {
                      prompt: data.question + '\n' + value,
                      access,
                      token: pending.token,
                    }
                  }}
                />
              )}
              <Answer text={partial.split('```pveplan')[0]} />
            </div>
          )}
          {!working && observations.length > 0 && <Trace events={observations} />}
          {(auth.error || session?.error || error || thread.error) && (
            <Notice error>
              {tr(auth.error || session?.error || error || thread.error)}
              {auth.error && (
                <button className="link" onClick={auth.reload}>
                  {tr('Actualiser la connexion')}
                </button>
              )}
            </Notice>
          )}
        </div>
        <div className="ai-compose" hidden={!!pending}>
          {auth.chatGPT && (
            <div className="ai-settings">
              <label>
                {l('Modèle', 'Model')}
                <select
                  aria-label={l('Modèle ChatGPT', 'ChatGPT model')}
                  disabled={working || !models.length}
                  value={model}
                  onChange={(e) => auth.choose(e.target.value)}
                >
                  {!models.length && (
                    <option>
                      {!active
                        ? l('Après connexion', 'After sign-in')
                        : auth.error
                          ? l('Indisponible', 'Unavailable')
                          : l('Chargement…', 'Loading…')}
                    </option>
                  )}
                  {models.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={eco}
                  disabled={working}
                  onChange={(e) => saveTokens(e.target.checked)}
                />
                {l('Mode éco', 'Eco mode')}
              </label>
              <small>
                {eco
                  ? l(
                      'Carte compacte, un échange en contexte et réponse courte.',
                      'Compact map, one past exchange and a brief reply.',
                    )
                  : l(
                      'Carte détaillée et jusqu’à trois échanges précédents.',
                      'Detailed map and up to three prior exchanges.',
                    )}
              </small>
            </div>
          )}
          {canRead && active && (
            <button
              type="button"
              className="astra-access"
              disabled={working}
              onClick={() => showPreview(true)}
            >
              <ShieldCheck size={15} />
              <span>
                {live
                  ? l('Lecture active', 'Reads enabled')
                  : l('Autoriser les lectures', 'Enable reads')}{' '}
                · {board?.report.name}
                {selectedGuest ? ' / ' + selectedGuest.kind + ' ' + selectedGuest.id : ''}
              </span>
              <small>
                {live
                  ? only !== undefined
                    ? l('Ce CT', 'This CT')
                    : l('Nœud', 'Node')
                  : l('Configurer', 'Set up')}{' '}
                ›
              </small>
            </button>
          )}
          <button className="ai-preview" onClick={() => showPreview(true)}>
            <Eye size={15} />
            {tr('Voir les données')}
            <span>
              {context ? (includeNames ? tr('Noms inclus') : tr('Noms masqués')) : tr('Sans carte')}
              {shared && l(' · activité', ' · activity')}
              {live?.addresses && l(' · IP et MAC', ' · IP and MAC')}
            </span>
            <ChevronRight size={14} />
          </button>
          {canRead && selectedGuest?.kind === 'CT' && active && (
            <button
              type="button"
              className="ai-recall"
              disabled={working || thread.loading || !model}
              onClick={reviewGuest}
            >
              <ScanEye size={15} />
              <span>
                {l('Examiner le CT ', 'Review CT ')}
                {selectedGuest.id} · {selectedGuest.name}
              </span>
              <ChevronRight size={14} />
            </button>
          )}
          {similar && (
            <button type="button" className="ai-recall" onClick={() => showPreview(true)}>
              <History size={14} />
              <span>
                {l('Échange similaire joint', 'Similar exchange included')} · {similar.question}
              </span>
            </button>
          )}
          {tooLarge && (
            <small className="danger">
              {tr('Carte trop grande. Désactive son partage ou importe un extrait.')}
            </small>
          )}
          {turns.length > 0 && !follow && (
            <small>{tr('Le prochain message ouvrira une nouvelle discussion.')}</small>
          )}
          {auth.chatGPT && (
            <form onSubmit={send} className="ai-form">
              <textarea
                ref={field}
                disabled={working}
                rows={2}
                placeholder={tr('Pose une question à l’assistant…')}
                aria-label={tr('Question à l’assistant')}
                value={question}
                maxLength={maxQuestion}
                onChange={(e) => {
                  selectInspection(undefined)
                  write(e.target.value)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              <div>
                {active ? (
                  <small>
                    <ShieldCheck size={14} />
                    {live?.plans
                      ? l(
                          'Plans CT, déplacements et pare-feu à approuver',
                          'CT, move and firewall plans require approval',
                        )
                      : l('Lecture seule', 'Read only')}
                  </small>
                ) : (
                  <small>
                    <LockKeyhole size={13} />
                    {tr('Connexion requise')}
                  </small>
                )}
                {working ? (
                  <button
                    type="button"
                    className="ai-send"
                    key="stop"
                    onClick={(event) => {
                      event.preventDefault()
                      request.current?.abort()
                    }}
                    aria-label={tr('Arrêter la réponse')}
                  >
                    <Square size={14} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    key="send"
                    className="ai-send"
                    aria-label={tr('Envoyer à l’assistant')}
                    disabled={!active || !model || busy || thread.loading || !data.question || tooLarge}
                  >
                    <ArrowUp size={18} />
                  </button>
                )}
              </div>
            </form>
          )}
          {active ? (
            <small className="ai-note">
              {tr('Forfait ChatGPT')} <Usage />
            </small>
          ) : (
            <small className="ai-note">
              <ShieldCheck size={14} />
              {tr('Lecture seule · Aucun accès au serveur')}
            </small>
          )}
        </div>
      </div>
      {open && journal && active && (
        <Shell
          title={l('Mémoire locale', 'Local memory')}
          kicker={sourceName}
          onClose={() => showJournal(false)}
          footer={
            <>
              <button
                className="secondary"
                disabled={working || busy || thread.loading}
                onClick={() => void manage('clearAll')}
              >
                <Trash2 size={14} />
                {l('Tout effacer', 'Clear all chats')}
              </button>
              <button
                className="secondary"
                disabled={working || busy || thread.loading || !thread.turns.length}
                onClick={() => void manage('clear')}
              >
                {l('Effacer ce contexte', 'Clear this context')}
              </button>
            </>
          }
        >
          <p>
            {session.persisted
              ? l(
                  'La connexion et les discussions sont chiffrées sur ce poste. La déconnexion les efface.',
                  'Your session and chats are encrypted on this computer. Signing out clears them.',
                )
              : l(
                  'Session temporaire. Tes discussions restent en mémoire jusqu’à la fin de la session.',
                  'Temporary session. Chats stay in memory until the session ends.',
                )}
          </p>
          <small>
            {l(
              'PiVErt garde les 24 derniers échanges par contexte, dont 6 000 caractères par réponse. Une nouvelle discussion met les échanges précédents de côté. Consulte « Voir les données » pour décider quoi reprendre.',
              'PiVErt keeps the last 24 exchanges per context, up to 6,000 characters per reply. Starting a new chat archives older exchanges. Use Preview data to choose what to include.',
            )}
          </small>
          {thread.error && <Notice error>{thread.error}</Notice>}
          {!thread.turns.length && (
            <small>{l('Aucun échange enregistré ici.', 'No exchanges saved here.')}</small>
          )}
          {thread.turns
            .slice()
            .reverse()
            .map((t, i) => (
              <details className="ai-past" key={i}>
                <summary>{t.question}</summary>
                <small>
                  {new Date(t.at).toLocaleString(locale())}
                  {i >= turns.length && l(' · Archivé', ' · Archived')}
                </small>
                <Answer text={t.answer} />
              </details>
            ))}
        </Shell>
      )}
      {open && preview && (
        <Shell
          title={tr('Données partagées')}
          kicker={tr('Aperçu local · Avant envoi')}
          onClose={() => showPreview(false)}
          footer={
            <>
              <button
                className={live && data.question ? 'secondary' : 'primary'}
                onClick={() => {
                  markReviewed(true)
                  showPreview(false)
                }}
              >
                <Check size={16} />
                {tr('Terminé')}
              </button>
              {canRead && data.question && (live || inspection === undefined) && (
                <button
                  className="primary"
                  disabled={!active || !model || working || busy || thread.loading || tooLarge}
                  onClick={() => {
                    markReviewed(true)
                    showPreview(false)
                    void send(undefined, undefined, true)
                  }}
                >
                  <ArrowUp size={16} />
                  {live
                    ? l('Envoyer avec lecture', 'Send with reads')
                    : l('Envoyer sans lecture', 'Send without reads')}
                </button>
              )}
            </>
          }
        >
          <p>
            {l(
              'OpenAI reçoit ta question, la version de PiVErt, la disponibilité de la lecture Proxmox dans cette vue et les éléments sélectionnés. Les noms saisis dans tes messages restent visibles. Ne colle aucun secret.',
              'OpenAI receives your question, the PiVErt version, whether this view offers Proxmox reads and the items you select. Names you type remain visible. Never paste secrets.',
            )}
          </p>
          {canRead && (
            <section className="astra-consent">
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={!!live}
                  disabled={working}
                  onChange={(e) => {
                    change(e.target.checked, enable)
                    if (!e.target.checked) {
                      restrict(undefined)
                      includeGuestNames(false)
                      shareAddresses(false)
                      selectRouter('')
                      selectInspection(undefined)
                    }
                  }}
                />
                {l('Autoriser Astra à lire ', 'Allow Astra to read ')}
                {board?.report.name}
              </label>
              <p>
                {l(
                  'Sur demande uniquement. OpenAI recevra la page, la sélection, l’état de la source OPNsense autorisée, les VMID, états, ressources, réseaux et VLAN, règles de pare-feu, groupes et alias sans adresses par défaut, systèmes, services, images, ports et noms Docker/Compose. Aucun terminal, journal brut ni fichier Compose.',
                  'Only on request. OpenAI receives the page, selection, status of the permitted OPNsense source, VMIDs, states, resources, networks and VLANs, firewall rules, groups and aliases without addresses by default, OS, services, images, ports and Docker/Compose names. No shell, raw logs or Compose files.',
                )}
              </p>
              {live && (
                <>
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={plans}
                      disabled={working}
                      onChange={(e) => change(e.target.checked, allowPlans)}
                    />
                    {l(
                      'Préparer des plans CT, déplacements et pare-feu à ma demande',
                      'Prepare CT, move and firewall plans on request',
                    )}
                  </label>
                  {plans && (
                    <p>
                      {l(
                        'Alimentation, RAM, cœurs, swap, démarrage automatique, snapshot, clone, déplacement entre zones, règles de pare-feu CT/VM et alias OPNsense. Seul ton clic sur « Appliquer » autorise le plan affiché. OpenAI reçoit le résultat filtré et, pour une relance, le VMID du CT précédent.',
                        'Power, RAM, cores, swap, start at boot, snapshots, clones, network moves, CT/VM firewall rules or OPNsense aliases. Only clicking Apply authorizes the displayed plan. OpenAI receives the filtered result and the previous CT ID for follow-ups.',
                      )}
                    </p>
                  )}
                  {selectedGuest?.kind === 'CT' && (
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        disabled={working}
                        checked={only !== undefined}
                        onChange={(e) => {
                          restrict(e.target.checked ? selectedGuest.id : undefined)
                          if (e.target.checked) {
                            share(false)
                            track(false)
                          }
                        }}
                      />
                      {l('Limiter à ce CT', 'Limit to this CT')} · {selectedGuest.id}
                    </label>
                  )}
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      disabled={working}
                      checked={guestNames}
                      onChange={(e) => change(e.target.checked, includeGuestNames)}
                    />
                    {l(
                      'Inclure les noms du nœud, des invités, des bridges, des interfaces et des zones',
                      'Include node, guest, bridge, interface and zone names',
                    )}
                  </label>
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={addresses}
                      disabled={working}
                      onChange={(e) => change(e.target.checked, shareAddresses)}
                    />
                    {l(
                      'Partager les adresses IP et MAC avec OpenAI',
                      'Share IP and MAC addresses with OpenAI',
                    )}
                  </label>
                  <p>
                    {l(
                      'Inclut les IP configurées et actives, les préfixes et les passerelles. Le choix reste actif jusqu’à la fermeture du panneau. Les messages saisis et les réponses peuvent contenir ces adresses.',
                      'Includes configured and live IPs, prefixes and gateways. This setting stays on until you close the panel. Messages and replies may contain addresses.',
                    )}
                  </p>
                  {only === undefined ? (
                    <NetworkSource
                      value={router}
                      disabled={working}
                      choose={(v) => {
                        selectRouter(v)
                        if (thread.turns.length) remember(false)
                      }}
                    />
                  ) : (
                    <p>
                      {l(
                        'Le CT seul exclut les autres invités et la lecture OPNsense.',
                        'CT-only scope excludes other guests and OPNsense reads.',
                      )}
                    </p>
                  )}
                  <p>
                    {l(
                      'Chaque résultat sera consultable dans la réponse. Les observations détaillées restent dans cette fenêtre.',
                      'Each result can be reviewed in the reply. Detailed observations stay in this window.',
                    )}
                  </p>
                </>
              )}
            </section>
          )}
          {board && (
            <small>
              {l(
                'Les stockages et le résumé du pare-feu hôte restent sur ton poste.',
                'Storage and host firewall summaries stay on this computer.',
              )}
            </small>
          )}
          {source && (
            <>
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={attach}
                  disabled={working || only !== undefined}
                  onChange={(e) => change(e.target.checked, share)}
                />
                {tr('Joindre la carte ·')} {sourceName}
              </label>
              {attach && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={includeNames}
                    disabled={working}
                    onChange={(e) => change(e.target.checked, name)}
                  />
                  {tr('Inclure les noms des machines et des zones')}
                </label>
              )}
            </>
          )}
          <label className="ai-check">
            <input
              type="checkbox"
              checked={shareActivity}
              disabled={working || only !== undefined}
              onChange={(event) => change(event.target.checked, track)}
            />
            {l('Joindre l’activité récente de PiVErt', 'Include recent PiVErt activity')}
          </label>
          <small>
            {l(
              'Page ouverte, état de la machine sélectionnée et jusqu’à huit opérations. Aucun journal, nom de service ou contenu de console.',
              'Current page, selected machine status and up to eight operations. No logs, service names or console content.',
            )}
          </small>
          {!!thread.turns.length && (
            <>
              <label className="ai-check">
                <input
                  type="checkbox"
                  disabled={working}
                  checked={follow}
                  onChange={(e) => remember(e.target.checked)}
                />
                {eco
                  ? l('Joindre un échange précédent', 'Include one past exchange')
                  : l(
                      'Joindre jusqu’à trois échanges précédents',
                      'Include up to three previous exchanges',
                    )}
              </label>
              {!live && follow && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    disabled={working}
                    checked={recall}
                    onChange={(event) => setRecall(event.target.checked)}
                  />
                  {l('Privilégier une question similaire', 'Prioritize a similar question')}
                </label>
              )}
              {!live && follow && recall && thread.start > 0 && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    disabled={working}
                    checked={archives}
                    onChange={(event) => includeArchives(event.target.checked)}
                  />
                  {l('Chercher aussi dans les discussions archivées', 'Search archived chats too')}
                </label>
              )}
              <small>
                {l(
                  'Seuls les échanges avec les mêmes choix de partage sont repris.',
                  'Only exchanges with matching sharing settings are included.',
                )}
              </small>
            </>
          )}
          {(context || (shared && board)) && (
            <details className="ai-key">
              <summary>
                {tr('Correspondances locales')}
                {context && includeNames ? tr(' · noms inclus') : tr(' · non transmises')}
              </summary>
              <div>
                {localZones.map((z, i) => (
                  <p key={i}>
                    Z{i + 1} · {z.name}
                  </p>
                ))}
                {localNames.map((m, i) => (
                  <p key={i}>
                    M{i + 1} · {m.name}
                  </p>
                ))}
              </div>
            </details>
          )}
          <pre className="ai-json">
            {JSON.stringify(
              {
                ...data,
                context: contextPayload(context, eco),
                lecture: live && {
                  page: live.page,
                  selected: live.selected,
                  previous: inspection === undefined ? previous : undefined,
                  plans: inspection === undefined && live.plans,
                  scope: only ?? 'node',
                  names: guestNames,
                  addresses,
                  opnsense: only === undefined && router !== 'off',
                },
              },
              null,
              2,
            )}
          </pre>
          <small>
            {tr('Les IP, noms de bridges, VMID et clés SSH ne figurent pas dans la carte filtrée.')}
          </small>
        </Shell>
      )}
      {open && welcome && !preview && !journal && (
        <Shell
          title={tr('Ton forfait ChatGPT est activé')}
          onClose={dismiss}
          footer={
            <button className="primary" onClick={dismiss}>
              {tr('Compris')}
            </button>
          }
        >
          <p>
            {tr(
              'Les questions envoyées à l’assistant utilisent ton forfait ChatGPT ou les crédits que tu as autorisés. Tu peux fixer une limite dans ChatGPT.',
            )}
          </p>
          <Usage />
        </Shell>
      )}
    </dialog>
  )
}
