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
export default function Assistant({ open, close, source, update, project, hostKey, activity }: Props) {
  const auth = useChatGPT(open)
  const { session, busy, model, models, act } = auth
  const { go, notify } = useUI()
  const ref = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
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
    if (project) return 'project/' + project
    if (hostKey) return 'ssh/' + hostKey + '/' + board.report.name
    return JSON.stringify([
      board.origin,
      board.report.name,
      board.report.guests.map((g) => [g.kind, g.id, g.name]),
    ])
  }, [board?.report, !!source, project, hostKey])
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
  const sharing = sharingMode(context, shared)
  const compatible = turns.filter((t) => t.sharing === sharing)
  const limit = eco ? 1 : maxHistory / 2
  const recent = compatible.slice(-limit)
  const best =
    follow && recall && question.trim()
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
  const data = { context, history, question: question.trim(), activity: shared }
  const sourceName = source ? names[board?.origin ?? 'simulation'] : tr('Sans inventaire')
  const suggestions = source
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
    run(false)
    stream('')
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
    name(false)
    share(!personal)
    track(false)
    log([])
    showPreview(false)
    return () => request.current?.abort()
  }, [scope])
  useEffect(() => {
    if (lastVersion.current && lastVersion.current !== session?.version) {
      reset()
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
    if (el && (turns.length || working || error)) el.scrollTop = el.scrollHeight
  }, [partial, thread.turns, working, error, open])
  const pick = (prompt: string) => {
    write(prompt)
    if (source && !attach) showPreview(true)
    else field.current?.focus()
  }
  async function send(event: FormEvent) {
    event.preventDefault()
    if (!active || busy || thread.loading || !model || !data.question || tooLarge || request.current)
      return
    const controller = new AbortController()
    request.current = controller
    run(true)
    warn('')
    stream('')
    let text = ''
    try {
      const saved = await ask(
        { ...data, version: session.version, model, eco, language, scope: thread.scope, fresh: !follow },
        controller.signal,
        (chunk) => {
          text += chunk
          if (!controller.signal.aborted) stream(text)
        },
      )
      if (controller.signal.aborted) return
      const match = text.match(/(?:^|\n)`{3}pveplan\s*([\s\S]*?)\s*`{3}\s*$/)
      const plan = match && board && context ? proposal(board, match[1]) : undefined
      const answer = match
        ? text.slice(0, match.index).trim() +
          (plan ? '' : tr('\n\nProposition non applicable à cette carte. Aucune modification.'))
        : text
      // Resolve references for display only. Never feed these labels into conversation history.
      const legend: string[] = []
      if ((context || shared) && !(context && includeNames)) {
        for (const ref of new Set(answer.match(/\b[MZ]\d+\b/g))) {
          const item = (ref.startsWith('M') ? localNames : localZones)[Number(ref.slice(1)) - 1]
          if (item) legend.push(ref + ' · ' + item.name)
        }
      }
      thread.append(
        { question: data.question, answer, plan, legend, at: Date.now(), sharing, activity: shared },
        !follow,
      )
      if (!saved)
        warn(
          l(
            'Réponse reçue, mais la mémoire locale n’a pas pu être mise à jour.',
            'Reply received, but local memory could not be updated.',
          ),
        )
      remember(true)
      write('')
    } catch (e) {
      if (!controller.signal.aborted) {
        warn(failure(e))
        void auth.sync().catch(() => {})
      } else if (request.current === controller)
        warn(tr('Réponse arrêtée. Ta question reste modifiable.'))
    } finally {
      if (request.current === controller) {
        request.current = null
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
  const selected = activity.selected
  const selectedGuest = selected && board?.report.guests[Number(selected.ref.slice(1)) - 1]
  function reviewGuest() {
    // The preview can only recall exchanges that also included activity.
    track(true)
    if (!question.trim())
      write(
        l(
          'Que s’est-il passé sur le CT sélectionné ? Compare avec les incidents précédents et indique les vérifications utiles.',
          'What happened on the selected CT? Compare with past incidents and suggest useful checks.',
        ),
      )
    showPreview(true)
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
            <h2>Assistant</h2>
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
              disabled={busy}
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
                  {activity.page === 'containers' && selectedGuest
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
                <Sparkles size={15} /> Assistant
              </div>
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
                <LoaderCircle size={15} className="spin" /> {tr('Analyse en cours…')}
              </div>
              <Answer text={partial.split('```pveplan')[0]} />
            </div>
          )}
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
        <div className="ai-compose">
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
          <button className="ai-preview" onClick={() => showPreview(true)}>
            <Eye size={15} />
            {tr('Voir les données')}
            <span>
              {context ? (includeNames ? tr('Noms inclus') : tr('Noms masqués')) : tr('Sans carte')}
              {shared && l(' · activité', ' · activity')}
            </span>
            <ChevronRight size={14} />
          </button>
          {activity.page === 'containers' && selectedGuest?.kind === 'CT' && auth.chatGPT && (
            <button
              type="button"
              className="ai-recall"
              disabled={working || thread.loading}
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
                onChange={(e) => write(e.target.value)}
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
                    {l('Lecture seule', 'Read only')}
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
                    onClick={() => request.current?.abort()}
                    aria-label={tr('Arrêter la réponse')}
                  >
                    <Square size={14} />
                  </button>
                ) : (
                  <button
                    type="submit"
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
            <button className="primary" onClick={() => showPreview(false)}>
              <Check size={16} />
              {tr('Terminé')}
            </button>
          }
        >
          <p>
            {tr(
              'OpenAI reçoit ta question et les éléments sélectionnés à chaque envoi. Les noms saisis dans tes messages restent visibles. Ne colle aucun secret.',
            )}
          </p>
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
                  disabled={working}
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
              disabled={working}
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
              {follow && (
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
              {follow && recall && thread.start > 0 && (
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
            {JSON.stringify({ ...data, context: contextPayload(context, eco) }, null, 2)}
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
