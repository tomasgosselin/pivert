import { tr } from './messages.ts'
import { useEffect, useRef, useState, useMemo, type FormEvent } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CloudOff,
  Eye,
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
  Undo2,
  X,
} from 'lucide-react'
import { Notice, Shell, useUI, Wordmark } from './ui.tsx'
import { ask, failure, useChatGPT } from './chatgpt.ts'
import { language, l } from './locale.ts'
import {
  maxContext,
  contextPayload,
  maxHistory,
  maxQuestion,
  proposal,
  snapshot,
  type Source,
  type Proposal,
} from './assistant-data.ts'
import { type Board } from './exploration.ts'

type Props = { open: boolean; close: () => void; source: Source; update: (b: Board) => void }
type Turn = { question: string; answer: string; plan?: Proposal | null; legend: string[] }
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
          {tr(
            'OpenAI vérifie ton identité. PiVErt affiche ton adresse vérifiée et garde les jetons en mémoire sur ce poste. Seuls l’identifiant d’installation, l’inscription du dernier compte, une empreinte de son identifiant et l’état de l’accueil sont conservés sur disque.',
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
export function Assistant({ open, close, source, update }: Props) {
  const auth = useChatGPT(open)
  const { session, busy, model, models, act } = auth
  const { go, notify } = useUI()
  const ref = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
  const [preview, showPreview] = useState(false)
  const [attach, share] = useState(true)
  const [eco, saveTokens] = useState(true)
  const [includeNames, name] = useState(false)
  const [follow, remember] = useState(true)
  const [question, write] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [working, run] = useState(false)
  const [partial, stream] = useState('')
  const [error, warn] = useState('')
  const [welcome, greet] = useState(false)
  const board = source && 'report' in source ? source : null
  const personal = board && board.origin !== 'example'
  const scope = board?.report ?? (source ? 'simulation' : 'aucun')
  const lastVersion = useRef<string | undefined>(undefined)
  const active = session?.enabled
  const context = useMemo(
    () => (open && source && attach ? snapshot(source, includeNames) : null),
    [open, source, attach, includeNames],
  )
  const size = useMemo(() => JSON.stringify(context).length, [context])
  const tooLarge = size > maxContext
  const history = follow
    ? turns.slice(eco ? -1 : -maxHistory / 2).flatMap((t) => [
        { role: 'user', content: t.question },
        { role: 'assistant', content: t.answer.slice(0, eco ? 1500 : 6000) },
      ])
    : []
  const data = { context, history, question: question.trim() }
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
    setTurns([])
    warn('')
    write('')
    remember(true)
  }
  useEffect(() => {
    reset()
    name(false)
    share(!personal)
    showPreview(false)
    return () => request.current?.abort()
  }, [scope])
  useEffect(() => {
    if (lastVersion.current && lastVersion.current !== session?.version) {
      reset()
      name(false)
      share(!personal)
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
      d.close()
      if (media.matches) d.show()
      else d.showModal()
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
  }, [partial, turns, working, error])
  const pick = (prompt: string) => {
    write(prompt)
    if (source && !attach) showPreview(true)
    else field.current?.focus()
  }
  async function send(event: FormEvent) {
    event.preventDefault()
    if (!active || busy || !model || !data.question || tooLarge || request.current) return
    const controller = new AbortController()
    request.current = controller
    run(true)
    warn('')
    stream('')
    let text = ''
    try {
      await ask(
        { ...data, version: session.version, model, eco, language },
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
      if (context && !includeNames) {
        for (const ref of new Set(answer.match(/\b[MZ]\d+\b/g))) {
          const item = (ref.startsWith('M') ? localNames : localZones)[Number(ref.slice(1)) - 1]
          if (item) legend.push(ref + ' · ' + item.name)
        }
      }
      setTurns((prev) =>
        [...(follow ? prev : []), { question: data.question, answer, plan, legend }].slice(-12),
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
    if (turns.length) remember(false)
  }
  const apply = (b: Board) => {
    update(b)
    notify(tr('Schéma mis à jour localement'))
    if (!matchMedia('(min-width: 1280px)').matches) close()
  }
  const localNames = source ? ('report' in source ? source.report.guests : source.instances) : []
  const localZones = source ? ('report' in source ? source.lanes : source.zones) : []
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
            onClick={reset}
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
        <div className="ai-thread" ref={scroll}>
          {!turns.length && !working && (
            <>
              <div className="ai-intro">
                <h3>{source ? tr('Que veux-tu vérifier ?') : tr('Comment puis-je t’aider ?')}</h3>
                <p>
                  {personal && !attach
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
              {!!t.legend.length && (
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
          {(auth.error || session?.error || error) && (
            <Notice error>
              {tr(auth.error || session?.error || error)}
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
                      'Carte compacte, un échange précédent et réponse courte.',
                      'Compact map, one previous exchange and a brief reply.',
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
            </span>
            <ChevronRight size={14} />
          </button>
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
                    disabled={!active || !model || busy || !data.question || tooLarge}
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
          {!!turns.length && (
            <label className="ai-check">
              <input
                type="checkbox"
                disabled={working}
                checked={follow}
                onChange={(e) => remember(e.target.checked)}
              />
              {eco
                ? l('Joindre le dernier échange', 'Include the last exchange')
                : l(
                    'Joindre les trois derniers échanges au maximum',
                    'Include up to three previous exchanges',
                  )}
            </label>
          )}
          {context && (
            <details className="ai-key">
              <summary>
                {tr('Correspondances locales')}
                {includeNames ? tr(' · noms inclus') : tr(' · non transmises')}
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
            {tr(
              'Les IP, noms de bridges, VMID et clés SSH ne figurent pas dans la carte filtrée. La discussion est effacée au rechargement.',
            )}
          </small>
        </Shell>
      )}
      {open && welcome && !preview && (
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
