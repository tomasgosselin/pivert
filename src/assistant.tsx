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
import { ask, failure, useChatGPT, type MemoryChange, type SavedTurn } from './chatgpt.ts'
import { Trace, CtReview, SavedOperations, type Observation } from './Pili.tsx'
import { launched, moved, type Plan } from './ssh-client.ts'
import { AccessChecklist, accessTitle, useReadiness, useSharing } from './PiliAccess.tsx'
import { NetworkSource } from './LiveNetworks.tsx'
import { useMemory } from './assistant-memory.ts'
import { language, l, locale } from './locale.ts'
import {
  maxContext,
  contextPayload,
  maxHistory,
  compatibleSharing,
  excerpt,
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
  host?: import('./useHost.tsx').Host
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
  host,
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
  const [pending, review] = useState<Plan>()
  const [sshOnly, setSshOnly] = useState(false)
  const [delegation, setDelegation] = useState<AbortController>()
  function delegate() {
    const current = request.current
    if (!current || current.signal.aborted) return
    const control = new AbortController()
    current.signal.addEventListener('abort', () => control.abort(), { once: true })
    setDelegation(control)
  }
  function takeBackControl() {
    delegation?.abort()
    setDelegation(undefined)
  }
  const revision = useRef<{
    prompt: string
    access?: string
    grant?: string
    token: string
    ready?: boolean
  }>(undefined)
  const settled = useRef(false)
  const [firstChoice, askChoice] = useState(false)
  const [sendPreset, setSendPreset] = useState(false)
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
  const [beforeConnection, offerQuestion] = useState('')
  const [submitted, setSubmitted] = useState('')
  const working = !!submitted
  const [recorded, hold] = useState<number>()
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
  const lastScope = useRef(scope)
  const active = session?.enabled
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
  const canRead = !!access && board?.origin === 'ssh' && !board.report.sample
  const refreshing = canRead && (host?.syncing || host?.busy)
  const permissions = useSharing(active ? session.version : undefined, canRead ? access : undefined)
  const { enabled, plans, names: guestNames, addresses, router = '', only } = permissions.choice
  const shareOutput = permissions.choice.sshOutput !== false
  const selectRouter = (id: string) => permissions.change({ router: id || undefined })
  // Keep the explicit CT restriction while navigating pages without a selection.
  const selectedGuest = board?.report.guests.find((g) => g.id === (selectedId ?? only))
  const checklist = host && launched && auth.chatGPT
  const readiness = useReadiness(!!checklist && open, access, router, preview)
  const blocked = canRead && !!readiness.state && readiness.state.ssh !== 'ready'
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
          sshOnly: plans && only === undefined && sshOnly ? true : undefined,
          sshOutput: plans && only === undefined && shareOutput ? true : undefined,
        }
      : undefined
  const sharing = sharingMode(context, shared, live)
  const thread = useMemory(
    scope,
    active ? session.version : undefined,
    !live && follow && recall && archives,
  )
  const turns = thread.turns
  const hasHistory = !!turns.length || thread.outputOnly
  const compatible = turns.filter((t) => compatibleSharing(t.sharing, sharing))
  const excluded = turns.at(-1) && turns.at(-1) !== compatible.at(-1)
  const limit = eco ? 6 : maxHistory / 2
  const recent = compatible.slice(-limit)
  const best =
    !live && follow && recall && question.trim()
      ? similarTurn(
          [...thread.past, ...turns].filter((t) => compatibleSharing(t.sharing, sharing)),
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
        { role: 'assistant', content: excerpt(t.answer, eco ? 1500 : 6000) },
      ])
    : []
  const lastCt = follow && !excluded && live?.plans ? recent.at(-1)?.ct : undefined
  const previous =
    lastCt &&
    board?.report.guests.some(
      (g) => g.kind === 'CT' && g.id === lastCt.id && (only === undefined || g.id === only),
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
    setSshOnly(false)
    takeBackControl()
    revision.current = undefined
    askChoice(false)
    permissions.clear()
    offerQuestion('')
    request.current?.abort()
    request.current = null
    review(undefined)
    setSubmitted('')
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
  const lastChat = useRef(thread.active)
  useEffect(() => {
    // A switch made in another window must also discard pending edits and
    // questions from the previous chat in this window.
    if (lastChat.current && thread.active && lastChat.current !== thread.active) reset()
    lastChat.current = thread.active
  }, [thread.active])
  async function manage(action: MemoryChange, id?: string) {
    if (working || busy || thread.loading) return
    if (
      action !== 'new' &&
      action !== 'resume' &&
      !confirm(
        action === 'delete'
          ? l('Effacer cette discussion et ses sorties SSH ?', 'Delete this chat and its SSH output?')
          : action === 'clear'
            ? l('Effacer toutes les discussions de ce contexte ?', 'Delete all chats for this context?')
            : l(
                'Effacer toutes les discussions de cette session PiVErt ?',
                'Delete all chats in this PiVErt session?',
              ),
      )
    )
      return
    if ((await thread.change(action, id)) && action !== 'delete') {
      reset()
    }
  }
  useEffect(() => {
    reset()
    // Let the user bring a plain question to the first live host. Never
    // silently transfer history, grants, or a request from another host.
    if (lastScope.current === 'general' && canRead && session?.version === lastVersion.current) {
      const last = turns.at(-1)
      offerQuestion(question.trim() || (last?.sharing === 'none' ? last.question : ''))
    }
    lastScope.current = scope
    askChoice(false)
    name(false)
    share(!personal)
    track(false)
    log([])
    showPreview(false)
    return () => request.current?.abort()
  }, [scope])
  const lastAccess = useRef(access)
  useEffect(() => {
    // Refreshing the inventory rotates access on this same host, even while a
    // plan is running. The scope above already covers a change of host.
    const refreshed = lastAccess.current && access
    lastAccess.current = access
    if (!refreshed && !settled.current) request.current?.abort()
  }, [access])
  useEffect(() => {
    if (restricted) {
      if (!settled.current) request.current?.abort()
      selectInspection(undefined)
    }
    if (inspection !== selectedId) selectInspection(undefined)
  }, [selectedId, restricted, inspection])
  useEffect(() => {
    if (!open) {
      request.current?.abort()
      askChoice(false)
      permissions.clear()
    }
  }, [open])
  useEffect(() => {
    if (lastVersion.current && lastVersion.current !== session?.version) {
      reset()
      askChoice(false)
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
    if (
      el &&
      (pending?.ssh ||
        pending?.api ||
        pending?.move ||
        pending?.action === 'router_migration' ||
        pending?.action === 'proxmox_config')
    ) {
      el.querySelector('.pili-plan')?.scrollIntoView({ block: 'start' })
    } else if (el && (turns.length || working || error || firstChoice)) el.scrollTop = el.scrollHeight
  }, [partial, thread.turns, working, error, open, observations, pending, firstChoice, enabled])
  useEffect(() => {
    const el = scroll.current
    if (
      !pending ||
      !el ||
      pending.ssh ||
      pending.api ||
      pending.move ||
      pending.action === 'router_migration' ||
      pending.action === 'proxmox_config'
    )
      return
    const resize = new ResizeObserver(() => {
      el.scrollTop = el.scrollHeight
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [pending])
  const pick = (prompt: string) => {
    write(prompt)
    selectInspection(undefined)
    if (!canRead && source && !attach) showPreview(true)
    else field.current?.focus()
  }
  useEffect(() => {
    if (working || !revision.current || refreshing || permissions.busy) return
    const next = revision.current
    revision.current = undefined
    // Cancelling a follow-up to revise it may release a deferred inventory
    // refresh. Only resume with this same profile's unchanged sharing grant.
    const sameGrant = next.grant && next.grant === permissions.revision
    if (open && next.ready && (access === next.access || sameGrant) && live?.plans) {
      write(next.prompt)
      if (!busy && !thread.loading && next.prompt.length <= maxQuestion)
        void send(undefined, next.prompt, false, true)
    }
  }, [working, refreshing, permissions.busy, permissions.revision])
  function dismissSharing() {
    showPreview(false)
    askChoice(false)
    permissions.clear()
    field.current?.focus()
  }
  async function confirmSharing(submit: boolean) {
    const saved = canRead && active ? await permissions.save() : undefined
    if (canRead && active && !saved) return
    showPreview(false)
    askChoice(false)
    if (submit) void send(undefined, undefined, true, false, saved)
  }
  // Render the explicitly chosen scope before selecting compatible history.
  useEffect(() => {
    if (!sendPreset) return
    setSendPreset(false)
    if (open && firstChoice && !preview && live?.plans && live.names && live.addresses && !blocked)
      void confirmSharing(true)
  }, [sendPreset])
  async function send(
    event?: FormEvent,
    direct?: string,
    fromPreview = false,
    revised = false,
    sharingRevision = permissions.revision,
  ) {
    event?.preventDefault()
    const prompt = direct ?? data.question
    const inspect =
      (!revised && !!direct) || (inspection !== undefined && inspection === selectedGuest?.id)
    if (
      !active ||
      busy ||
      refreshing ||
      permissions.busy ||
      thread.loading ||
      !model ||
      !prompt ||
      tooLarge ||
      request.current
    )
      return
    if (canRead && !fromPreview && (!permissions.reviewed || (inspect && !live))) {
      askChoice(true)
      return
    }
    if (restricted || (live && blocked)) {
      warn(
        restricted
          ? l('Lecture limitée au CT ', 'Reads limited to CT ') +
              only +
              l(
                '. Modifie le périmètre dans Accès et analyse.',
                '. Change the scope in Access and analysis.',
              )
          : accessTitle(readiness.state),
      )
      return
    }
    const controller = new AbortController()
    settled.current = false
    request.current = controller
    setSubmitted(prompt)
    write('')
    warn('')
    stream('')
    const trace: Observation[] = []
    let resumeRefresh: (() => void) | undefined
    let tokenSeen: string | undefined
    let saved: SavedTurn | undefined
    let view: Omit<Plan, 'token'> | undefined
    function append(answer: string, plan?: Proposal | null, legend?: string[]) {
      thread.append(
        {
          question: prompt,
          answer,
          plan,
          legend,
          at: saved?.at ?? Date.now(),
          sharing,
          activity: shared,
          ct: saved?.ct,
          observations: trace.filter(
            (o) => o.type === 'input' || o.type === 'result' || o.type === 'outcome',
          ),
        },
        saved?.revision,
      )
      observe([])
      selectInspection(undefined)
      remember(true)
      offerQuestion('')
    }

    observe([])
    let text = ''
    try {
      saved = await ask(
        {
          ...data,
          question: prompt,
          sharingRevision: live ? sharingRevision : undefined,
          live: live && {
            ...live,
            sshOnly: inspect ? undefined : live.sshOnly,
            sshOutput: inspect ? undefined : live.sshOutput,
            previous: inspect ? undefined : previous,
            previousRef: inspect || !previous ? undefined : lastCt?.ref,
            inspect: inspect ? true : undefined,
          },
          version: session.version,
          model,
          eco,
          language,
          scope: thread.scope,
          revision: thread.revision,
          includeHistory: follow,
        },
        controller.signal,
        (chunk) => {
          text += chunk
          if (!controller.signal.aborted) stream(text)
        },
        (item, turn) => {
          if (controller.signal.aborted) return
          if (item.type === 'reset') {
            text = ''
            stream('')
            return
          }
          if (item.type === 'plan') {
            if (item.plan.action === 'router_migration') setDelegation(undefined)
            if (item.plan.ssh?.shareOutput) resumeRefresh ??= host?.deferRefresh()
            const { token: _token, ...description } = item.plan
            view = description
            tokenSeen = item.plan.token
            review(item.plan)
            return
          }
          if (item.type === 'outcome') {
            if (item.value.status !== 'verified') setDelegation(undefined)
            if (
              revision.current &&
              revision.current.token === tokenSeen &&
              item.value.status === 'cancelled'
            )
              revision.current.ready = true
            if (view?.move && lastAccess.current && item.value.reports)
              moved(lastAccess.current, view.guest, router)
            settled.current = true
            // Already in memory. Keep the same exchange if the reply fails.
            saved = turn
            hold(turn?.at)
            review(undefined)
            item.view = view
            view = undefined
            tokenSeen = undefined
          }
          if (item.type === 'part' && trace.at(-1)?.type === 'part') trace.pop()
          trace.push(item)
          observe([...trace])
        },
      )
      controller.signal.throwIfAborted()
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
      if (saved.saved === false)
        warn(
          l(
            'Réponse reçue, mais la mémoire locale n’a pas pu être mise à jour.',
            'Reply received, but local memory could not be updated.',
          ),
        )
      else if (saved.outputSaveFailed)
        warn(
          l(
            'PiVErt n’a pas pu garder toutes les sorties SSH pour les prochaines questions.',
            'PiVErt could not save all SSH results for follow-up questions.',
          ),
        )
    } catch (e) {
      // The local verdict survives an interrupted final model response.
      // Do not leave an already submitted operation in the composer.
      if (request.current !== controller) return
      if (settled.current) {
        append(
          l(
            'Explication de Pili indisponible. Consulte le résultat de PiVErt ci-dessus.',
            'Pili’s explanation is unavailable. See the PiVErt result above.',
          ),
        )
      } else {
        write(direct ?? question)
        if (controller.signal.aborted) warn(tr('Réponse arrêtée. Ta question reste modifiable.'))
        else {
          warn(failure(e))
          if (live) permissions.reload()
          thread.refresh.current()
          void auth.sync().catch(() => {})
        }
      }
    } finally {
      resumeRefresh?.()
      if (request.current === controller) {
        request.current = null
        setDelegation(undefined)
        review(undefined)
        setSubmitted('')
        stream('')
      }
    }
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
    else askChoice(true)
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
      aria-label={tr('Pili, l’assistante de PiVErt')}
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
            <h2>Pili</h2>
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
          <button className="icon-btn" aria-label={tr('Fermer Pili')} onClick={close}>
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
              {sourceName} · {turns.length}
            </small>
            <ChevronRight size={14} />
          </button>
        )}
        {delegation && (
          <div className="pili-automatic">
            <span role="status">
              <ShieldCheck size={16} />
              {l('Approbation automatique', 'Automatic approval')}
            </span>
            <button type="button" className="secondary" onClick={takeBackControl}>
              {l('Reprendre la main', 'Take back control')}
            </button>
          </div>
        )}
        <div className="ai-thread" ref={scroll}>
          {!turns.length && !working && !firstChoice && (
            <>
              <div className="ai-intro">
                <h3>
                  {live?.plans
                    ? l('Que veux-tu faire ?', 'What would you like to do?')
                    : source
                      ? tr('Que veux-tu vérifier ?')
                      : tr('Comment puis-je t’aider ?')}
                </h3>
                <p>
                  {canRead
                    ? live?.plans
                      ? l(
                          'Décris le résultat voulu. Je vérifierai l’état actuel et te présenterai les changements à approuver ici.',
                          'Describe the outcome you want. I’ll check the current state and show the proposed changes here for approval.',
                        )
                      : live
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
                            : checklist
                              ? l(
                                  'Ouvre Accès et analyse pour connecter Proxmox, vérifier le coffre et choisir ce que tu partages.',
                                  'Open Access and analysis to connect Proxmox, check the vault and choose what to share.',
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
          {(working ? turns.filter((t) => t.at !== recorded) : turns).map((t, i) => (
            <div className="ai-turn" key={i}>
              <div className="ai-question">{t.question}</div>
              <div className="ai-reply">
                <Sparkles size={15} /> Pili
              </div>
              {t.observations ? (
                <Trace events={t.observations} />
              ) : (
                t.operations && <SavedOperations items={t.operations} />
              )}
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
              <div className="ai-question">{submitted}</div>
              <div className="ai-reply" role="status">
                {pending ? (
                  <>
                    <ShieldCheck size={15} />
                    {delegation
                      ? l('Plan en cours', 'Current plan')
                      : l('Plan à vérifier', 'Review plan')}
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
                  delegate={delegate}
                  delegation={delegation?.signal}
                  nodeWide={only === undefined}
                  revise={(value) => {
                    revision.current = {
                      prompt: submitted + '\n' + value,
                      access,
                      grant: permissions.revision,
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
          {firstChoice && !preview && active && canRead && (
            <div className="ai-turn">
              <div className="ai-question">{data.question}</div>
              <section
                className="pili-consent pili-first"
                aria-label={l('Choix de partage', 'Sharing options')}
              >
                <strong>
                  {l('Quel accès pour Pili sur ', 'Which access for Pili on ')}
                  {board?.report.name} ?
                </strong>
                <small>
                  {l(
                    'PiVErt retiendra ces accès pour ce profil. Tu peux les modifier dans Accès et analyse. Chaque demande de modification attend ton premier clic sur « Appliquer ».',
                    'PiVErt remembers these permissions for this profile. Change them in Access and analysis. Each request for changes waits for your first click on Apply.',
                  )}
                </small>
                {!enabled && (
                  <>
                    <p>
                      {l(
                        'OpenAI reçoit les données utiles de Proxmox et des sources connectées, y compris les noms, IP et MAC. Après ton accord sur un plan SSH, PiVErt garde les sorties filtrées pour cette discussion et Pili peut les relire.',
                        'OpenAI receives relevant Proxmox and connected source data, including names, IPs and MACs. After you approve an SSH plan, PiVErt saves filtered output for Pili to revisit in this chat.',
                      )}
                    </p>
                    <button
                      className="primary"
                      disabled={refreshing || permissions.busy || blocked || !!permissions.error}
                      onClick={() => {
                        permissions.change({ enabled: true, names: true, addresses: true, plans: true })
                        setSendPreset(true)
                      }}
                    >
                      {l('Autoriser et envoyer', 'Allow and send')}
                    </button>
                  </>
                )}
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={enabled}
                    disabled={permissions.busy}
                    onChange={(e) =>
                      permissions.change({
                        enabled: e.target.checked,
                        names: false,
                        addresses: false,
                        only: undefined,
                        router: undefined,
                      })
                    }
                  />
                  {l('Autoriser Pili à lire ', 'Allow Pili to read ')}
                  {board?.report.name}
                  {l(' avec mes réglages', ' with custom settings')}
                </label>
                {enabled ? (
                  <>
                    <small>
                      {l(
                        'OpenAI reçoit les données utiles sur les invités, services, réseaux et règles.',
                        'OpenAI receives relevant guest, service, network and rule details.',
                      )}
                    </small>
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        checked={plans}
                        onChange={(e) => permissions.change({ plans: e.target.checked })}
                      />
                      {l('Préparer des plans à approuver', 'Prepare plans for review')}
                    </label>
                    {plans && only === undefined && (
                      <label className="ai-check">
                        <input
                          type="checkbox"
                          checked={shareOutput}
                          onChange={(e) => permissions.change({ sshOutput: e.target.checked })}
                        />
                        {l(
                          'Partager les sorties SSH filtrées avec Pili',
                          'Share filtered SSH output with Pili',
                        )}
                      </label>
                    )}
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        checked={guestNames}
                        onChange={(e) => permissions.change({ names: e.target.checked })}
                      />
                      {l(
                        'Inclure les noms du nœud, des invités et des réseaux',
                        'Include node, guest and network names',
                      )}
                    </label>
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        checked={addresses}
                        onChange={(e) => permissions.change({ addresses: e.target.checked })}
                      />
                      {l(
                        'Partager les adresses IP et MAC avec OpenAI',
                        'Share IP and MAC addresses with OpenAI',
                      )}
                    </label>
                    <div className="pili-checklist">
                      <NetworkSource value={router} choose={selectRouter} disabled={permissions.busy} />
                    </div>
                  </>
                ) : null}
                <button className="link" onClick={() => showPreview(true)}>
                  {blocked ? accessTitle(readiness.state) : l('Accès et analyse', 'Access and analysis')}
                </button>
                {permissions.error && (
                  <Notice error>
                    {permissions.error}{' '}
                    <button className="link" onClick={permissions.reload}>
                      {tr('Actualiser la connexion')}
                    </button>
                  </Notice>
                )}
                <div className="actions">
                  <button className="link" disabled={permissions.busy} onClick={dismissSharing}>
                    {tr('Annuler')}
                  </button>
                  <button
                    className={enabled ? 'primary' : 'secondary'}
                    disabled={
                      refreshing ||
                      permissions.busy ||
                      (enabled && blocked) ||
                      (!enabled && inspection !== undefined)
                    }
                    onClick={() => void confirmSharing(true)}
                  >
                    {enabled
                      ? l('Envoyer avec lecture', 'Send with reads')
                      : l('Envoyer sans lecture', 'Send without reads')}
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
        <div className="ai-compose" hidden={!!pending || firstChoice}>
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
                      'Carte compacte, jusqu’à six échanges et réponse courte.',
                      'Compact map, up to six exchanges and a brief reply.',
                    )
                  : l(
                      'Carte détaillée et jusqu’à dix échanges précédents.',
                      'Detailed map and up to ten prior exchanges.',
                    )}
              </small>
            </div>
          )}
          {checklist && (
            <button
              type="button"
              className="pili-access"
              disabled={working}
              onClick={() => showPreview(true)}
            >
              <ShieldCheck size={15} />
              <span>
                {!canRead || blocked ? (
                  accessTitle(readiness.state)
                ) : (
                  <>
                    {live
                      ? l('Lecture active', 'Reads enabled')
                      : l('Autoriser les lectures', 'Enable reads')}{' '}
                    · {board?.report.name}
                    {selectedGuest ? ' / ' + selectedGuest.kind + ' ' + selectedGuest.id : ''}
                    <small>
                      {only ? l('Ce CT uniquement', 'This CT only') : accessTitle(readiness.state)}
                    </small>
                  </>
                )}
              </span>
              <small>{l('Accès et analyse', 'Access and analysis')} ›</small>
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
              disabled={working || refreshing || permissions.busy || thread.loading || !model}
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
          {beforeConnection && !question && !working && (
            <button
              className="ai-recall"
              onClick={() => {
                write(beforeConnection)
                offerQuestion('')
                field.current?.focus()
              }}
            >
              <History size={14} />
              <span>
                {l('Reprendre ma demande avant connexion', 'Reuse my pre-connection question')} ·{' '}
                {beforeConnection}
              </span>
            </button>
          )}
          {follow && excluded && !working && (
            <button className="ai-recall" onClick={() => showPreview(true)}>
              <ShieldCheck size={14} />
              <span>
                {l(
                  'Dernier échange exclu · Vérifier le partage',
                  'Last exchange excluded · Review sharing',
                )}
              </span>
            </button>
          )}
          {tooLarge && (
            <small className="danger">
              {tr('Carte trop grande. Désactive son partage ou importe un extrait.')}
            </small>
          )}
          {turns.length > 0 && !follow && (
            <small>{l('Prochain envoi sans historique.', 'Next message without history.')}</small>
          )}
          {auth.chatGPT && (
            <form onSubmit={send} className="ai-form">
              <textarea
                ref={field}
                disabled={working}
                rows={2}
                placeholder={tr('Pose une question à Pili…')}
                aria-label={tr('Question à Pili')}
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
                {active && refreshing && !working ? (
                  <small role="status">
                    <LoaderCircle size={14} className="spin" />
                    {l('Actualisation de l’inventaire…', 'Refreshing inventory…')}
                  </small>
                ) : active ? (
                  <small>
                    {live?.plans && inspection === undefined && only === undefined ? (
                      <label
                        className="ai-check pili-ssh-only"
                        title={l(
                          'Pour ce fil ouvert, proposer uniquement des commandes SSH sur le nœud. Les outils API seront retirés.',
                          'Only propose node SSH commands in this open chat. API tools will be unavailable.',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={sshOnly}
                          disabled={working}
                          onChange={(e) => setSshOnly(e.target.checked)}
                        />
                        {l('SSH uniquement', 'SSH only')}
                      </label>
                    ) : live?.plans && inspection === undefined ? (
                      l('Plans à approuver', 'Plans require approval')
                    ) : live ? (
                      l('Lecture seule', 'Read only')
                    ) : (
                      l('Sans lecture SSH', 'No SSH reads')
                    )}
                    {' · '}
                    {history.length / 2} {l('en contexte', 'in context')}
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
                    aria-label={tr('Envoyer à Pili')}
                    disabled={
                      !active ||
                      !model ||
                      busy ||
                      refreshing ||
                      permissions.busy ||
                      thread.loading ||
                      !data.question ||
                      tooLarge
                    }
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
                disabled={working || busy || thread.loading || (!hasHistory && !thread.archived.length)}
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
          {canRead && (
            <small>
              {l(
                'Chaque discussion garde ses sorties SSH filtrées. Pili peut les relire avec le même profil. Retirer le partage efface les sorties concernées.',
                'Each chat keeps its filtered SSH output. Pili can read it again with the same profile. Revoking sharing deletes the affected output.',
              )}
            </small>
          )}
          {thread.error && <Notice error>{thread.error}</Notice>}
          {!!thread.archived.length && (
            <section className="ai-chats">
              <h3>{l('Discussions précédentes', 'Previous chats')}</h3>
              {thread.archived.map((item) => {
                const title = item.title || l('Résultats SSH', 'SSH results')
                const disabled = working || busy || thread.loading
                return (
                  <div key={item.id}>
                    <button
                      className="ai-chat-open"
                      disabled={disabled}
                      onClick={() => void manage('resume', item.id)}
                    >
                      <strong>{title}</strong>
                      <small>
                        {new Date(item.at).toLocaleString(locale())}
                        {item.legacy && l(' · Anciennes archives', ' · Legacy archive')}
                        {item.count > 0 &&
                          ' · ' +
                            item.count +
                            (item.count === 1
                              ? l(' échange', ' exchange')
                              : l(' échanges', ' exchanges'))}
                      </small>
                      <span>
                        {l('Reprendre', 'Resume')} <ChevronRight size={14} />
                      </span>
                    </button>
                    <button
                      disabled={disabled}
                      className="icon"
                      aria-label={l('Effacer la discussion ', 'Delete chat ') + title}
                      onClick={() => void manage('delete', item.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )
              })}
            </section>
          )}
          <strong>{l('Discussion en cours', 'Current chat')}</strong>
          {!thread.turns.length && (
            <small>
              {thread.outputOnly
                ? l(
                    'Sorties SSH enregistrées sans réponse complète.',
                    'SSH output saved without a complete reply.',
                  )
                : l('Aucun échange enregistré ici.', 'No exchanges saved here.')}
            </small>
          )}
          {thread.turns
            .slice()
            .reverse()
            .map((t, i) => (
              <details className="ai-past" key={i}>
                <summary>{t.question}</summary>
                <small>{new Date(t.at).toLocaleString(locale())}</small>
                <Answer text={t.answer} />
                <button
                  className="link"
                  disabled={working || !!question.trim()}
                  onClick={() => {
                    showJournal(false)
                    selectInspection(undefined)
                    write(t.question)
                    field.current?.focus()
                  }}
                >
                  {l('Reprendre cette question', 'Reuse this question')}
                </button>
              </details>
            ))}
        </Shell>
      )}
      {open && preview && (
        <Shell
          title={
            checklist
              ? l('Accès, analyse et partage', 'Access, analysis and sharing')
              : tr('Données partagées')
          }
          kicker={tr('Aperçu local · Avant envoi')}
          onClose={dismissSharing}
          footer={
            <>
              <button
                className={live && data.question ? 'secondary' : 'primary'}
                disabled={permissions.busy}
                onClick={() => void confirmSharing(false)}
              >
                <Check size={16} />
                {tr('Terminé')}
              </button>
              {canRead && data.question && (live || inspection === undefined) && (
                <button
                  className="primary"
                  disabled={
                    !active ||
                    !model ||
                    working ||
                    busy ||
                    refreshing ||
                    permissions.busy ||
                    restricted ||
                    thread.loading ||
                    tooLarge ||
                    (!!live && blocked)
                  }
                  onClick={() => void confirmSharing(true)}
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
          {permissions.error && (
            <Notice error>
              {permissions.error}{' '}
              <button className="link" onClick={permissions.reload}>
                {tr('Actualiser la connexion')}
              </button>
            </Notice>
          )}
          {canRead && (
            <section className="pili-consent">
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={working || permissions.busy}
                  onChange={(e) => {
                    permissions.change(
                      e.target.checked
                        ? { enabled: true }
                        : {
                            enabled: false,
                            only: undefined,
                            names: false,
                            addresses: false,
                            router: undefined,
                          },
                    )
                    if (!e.target.checked) {
                      selectInspection(undefined)
                    }
                  }}
                />
                {l('Autoriser Pili à lire ', 'Allow Pili to read ')}
                {board?.report.name}
              </label>
              <p>
                {l(
                  'Choix mémorisé pour ce profil SSH et cette session ChatGPT. Sur demande, OpenAI reçoit la page, la sélection et les données filtrées du nœud, du datacenter et des sources connectées. Décoche puis valide pour retirer l’accès.',
                  'Saved for this SSH profile and ChatGPT session. On request, OpenAI receives the page, selection and filtered data from the node, datacenter and connected sources. Uncheck and save to revoke access.',
                )}
              </p>
              {enabled && (
                <>
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={plans}
                      disabled={working}
                      onChange={(e) => permissions.change({ plans: e.target.checked })}
                    />
                    {l(
                      'Préparer des plans CT, VM, nœud, réseau et pare-feu à ma demande',
                      'Prepare CT, VM, node, network and firewall plans on request',
                    )}
                  </label>
                  {plans && (
                    <p>
                      {l(
                        'Tu approuves chaque plan ou tu délègues la suite de la demande au moment d’appliquer un plan. Le mode CT seul exclut les commandes SSH sur le nœud.',
                        'Approve each plan or delegate the rest of the request when applying a plan. CT-only mode excludes node SSH commands.',
                      )}
                    </p>
                  )}
                  {(only !== undefined || selectedGuest?.kind === 'CT') && (
                    <label className="ai-check">
                      <input
                        type="checkbox"
                        disabled={working}
                        checked={only !== undefined}
                        onChange={(e) => {
                          permissions.change({
                            only: e.target.checked ? selectedGuest?.id : undefined,
                            router: e.target.checked ? undefined : 'off',
                          })
                          if (e.target.checked) {
                            share(false)
                            track(false)
                          }
                        }}
                      />
                      {l('Limiter à ce CT', 'Limit to this CT')} · {only ?? selectedGuest?.id}
                    </label>
                  )}
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      disabled={working}
                      checked={guestNames}
                      onChange={(e) => permissions.change({ names: e.target.checked })}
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
                      onChange={(e) => permissions.change({ addresses: e.target.checked })}
                    />
                    {l(
                      'Partager les adresses IP et MAC avec OpenAI',
                      'Share IP and MAC addresses with OpenAI',
                    )}
                  </label>
                  <p>
                    {l(
                      'Inclut les IP, préfixes et passerelles. Le diagnostic WAN/LAN peut inclure la version et les statuts HTTP des API.',
                      'Includes IPs, prefixes and gateways. WAN/LAN diagnostics may include the version and API HTTP statuses.',
                    )}
                  </p>
                  {plans && only === undefined && (
                    <>
                      <label className="ai-check">
                        <input
                          type="checkbox"
                          checked={shareOutput}
                          disabled={working}
                          onChange={(e) => permissions.change({ sshOutput: e.target.checked })}
                        />
                        {l(
                          'Partager les sorties SSH filtrées avec Pili',
                          'Share filtered SSH output with Pili',
                        )}
                      </label>
                      <p>
                        {l(
                          'OpenAI reçoit les extraits utiles. Pili peut relire les sorties filtrées dans cette discussion, même après redémarrage si tu gardes ta connexion. Décocher efface les sorties enregistrées pour ce profil. Des données sensibles peuvent subsister après filtrage.',
                          'OpenAI receives relevant excerpts. Pili can revisit filtered output in this chat, even after restarting if you stay signed in. Unchecking deletes saved output for this profile. Sensitive data may remain after filtering.',
                        )}
                      </p>
                    </>
                  )}
                  {only !== undefined && (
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
          {checklist && (
            <AccessChecklist
              host={host}
              status={readiness}
              chat={!!active}
              model={model}
              node={board?.report.name}
              reads={!!live}
              names={guestNames}
              addresses={addresses}
              plans={!!live?.plans && inspection === undefined}
              only={only}
              router={router}
              selectRouter={selectRouter}
              busy={working || busy || permissions.busy}
              visit={(page) => {
                dismissSharing()
                if (!matchMedia('(min-width: 1280px)').matches) close()
                go(page)
              }}
            />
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
                  onChange={(e) => share(e.target.checked)}
                />
                {tr('Joindre la carte ·')} {sourceName}
              </label>
              {attach && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={includeNames}
                    disabled={working}
                    onChange={(e) => name(e.target.checked)}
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
              onChange={(event) => track(event.target.checked)}
            />
            {l('Joindre l’activité récente de PiVErt', 'Include recent PiVErt activity')}
          </label>
          <small>
            {l(
              'Page ouverte, état de la machine sélectionnée et jusqu’à huit opérations. Aucun journal, nom de service ou contenu de console.',
              'Current page, selected machine status and up to eight operations. No logs, service names or console content.',
            )}
          </small>
          {(hasHistory || (!live && !!thread.archived.length)) && (
            <>
              <label className="ai-check">
                <input
                  type="checkbox"
                  disabled={working}
                  checked={follow}
                  onChange={(e) => remember(e.target.checked)}
                />
                {l('Joindre les échanges compatibles', 'Include compatible exchanges')} ·{' '}
                {history.length / 2} / {limit}
              </label>
              {live && follow && compatible.length > 0 && (
                <small>
                  {l(
                    'Pili peut retrouver les derniers résultats par outil et rechercher des passages dans les échanges compatibles de cette discussion. OpenAI reçoit les bilans et les passages consultés.',
                    'Pili can recall recent plan results by tool and search compatible messages in this chat. OpenAI receives the summaries and passages it reads.',
                  )}
                </small>
              )}
              {follow && excluded && (
                <small>
                  {l(
                    'Le dernier échange dépasse le partage actuel et reste sur ce poste. Tu peux reprendre sa question dans Mémoire locale.',
                    'The latest exchange exceeds current permissions and stays local. You can reuse its question from Local memory.',
                  )}
                </small>
              )}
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
              {!live && follow && recall && thread.archived.length > 0 && (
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
                  'Le fil reste visible dans les onglets du même contexte. Retirer un partage exclut les échanges concernés du prochain envoi. Un CT seul et chaque choix de source OPNsense restent séparés.',
                  'Tabs share the thread for this context. Removing a permission excludes affected exchanges from the next message. CT-only scopes and OPNsense source choices stay separate.',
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
                  sshOutput: inspection === undefined && !!live.sshOutput,
                  previousSshOutput: inspection === undefined && !!live.sshOutput && follow,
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
              'Les questions envoyées à Pili utilisent ton forfait ChatGPT ou les crédits que tu as autorisés. Tu peux fixer une limite dans ChatGPT.',
            )}
          </p>
          <Usage />
        </Shell>
      )}
    </dialog>
  )
}
