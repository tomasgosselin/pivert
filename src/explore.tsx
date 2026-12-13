import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useState, type DragEvent } from 'react'
import {
  Save,
  ArrowRight,
  Box,
  Cable,
  Check,
  ChevronRight,
  Clipboard,
  Download,
  FileJson,
  Globe,
  GripVertical,
  Layers,
  Monitor,
  Network,
  Pencil,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  Workflow,
} from 'lucide-react'
import { Heading, Notice, Shell, download, useUI } from './ui.tsx'
import {
  blank,
  describePort,
  example,
  limit,
  observed,
  parseReport,
  placements,
  relane,
  review,
  segmentKey,
  segmentTitle,
  summary,
  validBridge,
  validTag,
  withReport,
  type Board,
  type Lane,
  type Placement,
  type Report,
} from './exploration.ts'
import collector from '../scripts/releve.py?raw'

const colors = ['blue', 'violet', 'teal', 'amber', 'rose', 'indigo']
const origin = {
  get example() {
    return tr('Exemple fictif')
  },
  get drawing() {
    return tr('Dessin libre')
  },
  get report() {
    return tr('Relevé local')
  },
  get ssh() {
    return tr('Inventaire SSH')
  },
}
type Props = { board: Board; update: (b: Board) => void }
type Close = { close: () => void }
const counts = (n: number, one: string, more = one + 's') => n + ' ' + (n > 1 ? more : one)
const role = (b: Board) => b.report.guests.find((g) => g.id === b.gateway)
const ask = (b: Board) => b.report.guests.some((g) => g.kind === 'VM') && b.gateway === undefined

export function ImportReport({
  board,
  update,
  close,
}: { board: Board; update: (b: Board) => void } & Close) {
  const [input, setInput] = useState('')
  const [result, setResult] = useState<Report>()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<'file' | 'console'>('file')
  const command =
    "python3 -I -B - <<'PVE_REPORT'" +
    String.fromCharCode(10) +
    collector.trim() +
    String.fromCharCode(10) +
    'PVE_REPORT'
  const parse = (text: string) => {
    setError('')
    setResult(undefined)
    try {
      const data = parseReport(text)
      setResult(data)
      setInput('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function file(f?: File) {
    if (!f) return
    setResult(undefined)
    setError('')
    setInput('')
    if (f.size > limit) {
      setError(tr('La limite est de 2 Mio.'))
      return
    }
    try {
      parse(await f.text())
    } catch {
      setError(tr('Lecture du fichier impossible.'))
    }
  }
  return (
    <Shell
      wide
      onClose={close}
      title={tr('Importer un relevé')}
      kicker={tr('Traitement dans ton navigateur')}
      footer={
        <>
          <button className="secondary" onClick={close}>
            {tr('Annuler')}
          </button>
          <button
            className="primary"
            disabled={!result}
            onClick={() => {
              if (result) update(withReport(result, board))
              close()
            }}
          >
            {tr('Tracer la carte')} <ArrowRight size={15} />
          </button>
        </>
      }
    >
      <div className="segments how">
        <button aria-pressed={mode === 'file'} onClick={() => setMode('file')}>
          {tr('Depuis ton poste')}
        </button>
        <button aria-pressed={mode === 'console'} onClick={() => setMode('console')}>
          {tr('Dans le terminal Proxmox')}
        </button>
      </div>
      {mode === 'file' ? (
        <>
          <p>
            <b>Windows</b> · {l('Dans le dossier décompressé, ouvre', 'In the extracted folder, open')}{' '}
            <code>Inventory.cmd</code>
            {l(
              ', indique un alias SSH déjà vérifié, puis dépose le fichier JSON ci-dessous.',
              ', enter a trusted SSH alias, then drop the JSON file below.',
            )}
          </p>
          <p>
            {tr('Depuis le dossier du projet, remplace')} <b>admin@pve</b>{' '}
            {tr(
              'par ton alias SSH ou ton compte d’administration. La commande utilise ta clé locale, affiche les lectures et écrit un fichier JSON sur ton poste.',
            )}
          </p>
          <code className="sample-cmd">node scripts/releve.mjs admin@pve</code>
        </>
      ) : (
        <>
          <p>
            {tr(
              'Lis le script, puis exécute-le dans ta session d’administration sur l’hôte. Copie uniquement le JSON affiché. Aucune clé à confier à PiVErt.',
            )}
          </p>
          <div className="split">
            <button
              className="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(command)
                  setCopied(true)
                } catch {
                  setError(tr('Copie automatique indisponible. Sélectionne le script ci-dessous.'))
                }
              }}
            >
              {copied ? <Check size={15} /> : <Clipboard size={15} />}
              {copied ? tr('Script copié') : tr('Copier le script')}
            </button>
            <small>{tr('Python 3 · pvesh get · aucun agent')}</small>
          </div>
        </>
      )}
      <details className="script-details" key={mode} open={mode === 'console'}>
        <summary>{tr('Examiner le script exécuté sur Proxmox')}</summary>
        <pre>{command}</pre>
      </details>
      <p>
        {tr('Le script utilise')} <code>pvesh get</code>{' '}
        {tr(
          'avec les droits root. Il lit aussi les règles via iptables-save, ip6tables-save et nft -j list ruleset. Seuls les comptes de règles et les politiques par défaut sont exportés avec les options Proxmox, les noms, les cartes, les disques et les stockages. Utilise une session d’administration de confiance.',
        )}
      </p>
      <label
        className="report-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void file(e.dataTransfer.files[0])
        }}
      >
        <FileJson size={23} />
        <b>{tr('Déposer ou choisir le fichier JSON')}</b>
        <small>{tr('Relevé PiVErt ou liste /cluster/resources · 2 Mio max.')}</small>
        <input
          type="file"
          accept=".json,application/json"
          aria-label={tr('Fichier du relevé')}
          onChange={(e) => {
            void file(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      <label>
        {tr('Ou coller le JSON')}
        <textarea
          rows={2}
          placeholder={tr('Colle ici la sortie de la commande…')}
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
            setResult(undefined)
            setError('')
          }}
          onPaste={(e) => {
            e.preventDefault()
            parse(e.clipboardData.getData('text'))
          }}
        />
      </label>
      {input && (
        <button className="secondary" onClick={() => parse(input)}>
          {tr('Vérifier le JSON')}
        </button>
      )}
      {error && <Notice error>{error}</Notice>}
      {result && (
        <div className="report-accepted" role="status">
          <b>
            {result.name} · {counts(result.guests.length, 'instance')} ·{' '}
            {counts(observed(result).length, tr('réseau'), tr('réseaux'))}
          </b>
          <p>
            {board.origin === 'drawing' && board.lanes.length
              ? tr('La carte conserve tes zones. Le rapprochement utilise le bridge et le tag.')
              : tr('Le relevé remplacera la carte affichée et les affectations locales.')}{' '}
            {result.guests.some((g) => g.ports === null) &&
              tr('Certaines configurations ne sont pas disponibles.')}
          </p>
        </div>
      )}
    </Shell>
  )
}

function EditLane({ board, update, close, lane }: Props & Close & { lane?: Lane }) {
  const [name, setName] = useState(lane?.name ?? '')
  const [bridge, setBridge] = useState(lane?.bridge ?? 'vmbr0')
  const [tag, setTag] = useState(lane ? String(lane.tag ?? '') : String((board.lanes.length + 1) * 10))
  const [remove, setRemove] = useState(false)
  const item: Lane = { name: name.trim(), bridge: bridge.trim(), tag: tag.trim() ? Number(tag) : null }
  const rest = board.lanes.filter((z) => z !== lane)
  const error = !item.name
    ? tr('Donne un nom à la zone.')
    : !validBridge(item.bridge)
      ? tr('Nom de bridge invalide.')
      : item.tag !== null && !validTag(item.tag)
        ? tr('VLAN attendu de 1 à 4094.')
        : rest.some((z) => segmentKey(z) === segmentKey(item))
          ? tr('Ce couple bridge et VLAN existe déjà.')
          : rest.some((z) => z.name.toLowerCase() === item.name.toLowerCase())
            ? tr('Nom de zone déjà utilisé.')
            : ''
  function apply() {
    update(lane ? relane(board, lane, remove ? null : item) : { ...board, lanes: [...rest, item] })
    close()
  }
  return (
    <Shell
      onClose={close}
      title={
        remove ? tr('Retirer cette zone ?') : lane ? tr('Modifier la zone') : tr('Ajouter une zone')
      }
      kicker={tr('Schéma cible')}
      footer={
        <>
          <button className="secondary" onClick={close}>
            {tr('Annuler')}
          </button>
          {lane && !remove && (
            <button
              className="icon-btn danger"
              aria-label={tr('Retirer la zone')}
              onClick={() => setRemove(true)}
            >
              <Trash2 size={16} />
            </button>
          )}
          <span className="spacer" />
          <button
            className={remove ? 'destructive' : 'primary'}
            disabled={!remove && !!error}
            onClick={apply}
          >
            {remove ? tr('Retirer du dessin') : tr('Enregistrer la zone')}
          </button>
        </>
      }
    >
      {remove ? (
        <p>
          {tr(
            'Les cartes rattachées à cette zone reviendront dans « À classer ». Le relevé d’origine est conservé.',
          )}
        </p>
      ) : (
        <>
          <label>
            {tr('Nom de la zone')}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={45}
              placeholder="Web"
            />
          </label>
          <div className="form-grid">
            <label>
              {tr('Bridge Proxmox')}
              <input value={bridge} onChange={(e) => setBridge(e.target.value)} maxLength={32} />
            </label>
            <label>
              {tr('Tag VLAN')}
              <input
                type="number"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                min="1"
                max="4094"
                placeholder={tr('Sans tag')}
              />
            </label>
          </div>
          <p>
            {tr(
              'Laisse le VLAN vide pour représenter une carte sans tag. Une correspondance exige le même bridge et le même tag dans le relevé.',
            )}
          </p>
          {error && name && <Notice error>{error}</Notice>}
        </>
      )}
    </Shell>
  )
}
function GuestCard({ p, choose }: { p: Placement; choose: () => void }) {
  const Device = p.guest.kind === 'CT' ? Box : Monitor
  return (
    <button
      className="guest-card"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-pve-port', p.key)
      }}
      onClick={choose}
      aria-label={tr('Classer ') + p.guest.name + ' ' + (p.port?.nic ?? '')}
    >
      <Device size={16} />
      <span>
        <b>{p.guest.name}</b>
        <small>
          {p.guest.kind} {p.guest.id}
          {p.port ? ' · ' + p.port.nic : ''}
        </small>
      </span>
      {p.state === 'Écart' || p.state === 'À vérifier' ? (
        <span className="diff-mark">{tr(p.state)}</span>
      ) : (
        <GripVertical size={14} />
      )}
    </button>
  )
}
function LaneView({
  lane,
  index,
  list,
  assign,
  edit,
  select,
}: {
  lane?: Lane
  index: number
  list: Placement[]
  assign: (key: string, to: string) => void
  edit: () => void
  select: (p: Placement) => void
}) {
  const [over, setOver] = useState(false)
  const Icon = lane ? [Globe, Layers, Network, Cable][index % 4] : Box
  function drop(e: DragEvent) {
    setOver(false)
    const key = e.dataTransfer.getData('application/x-pve-port')
    if (key) {
      e.preventDefault()
      assign(key, lane ? segmentKey(lane) : '')
    }
  }
  return (
    <section
      className={
        'lane ' + (lane ? colors[index % colors.length] : 'neutral unassigned') + (over ? ' hover' : '')
      }
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-pve-port')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={drop}
    >
      <div className="lane-title">
        <span className="zone-icon">
          <Icon size={17} />
        </span>
        <div>
          <h3>{lane?.name ?? tr('À classer')}</h3>
          <small>{lane ? segmentTitle(lane) : counts(list.length, tr('élément'))}</small>
        </div>
        {lane && (
          <button className="icon-btn" aria-label={tr('Modifier ') + lane.name} onClick={edit}>
            <Pencil size={14} />
          </button>
        )}
      </div>
      {list.map((p) => (
        <GuestCard key={p.key} p={p} choose={() => select(p)} />
      ))}
      {!list.length && (
        <div className="drop-cue">{lane ? tr('Déposer une carte') : tr('Tout est classé')}</div>
      )}
    </section>
  )
}

type Mode =
  | { name: 'import' | 'reset' | 'role' }
  | { name: 'lane'; lane?: Lane }
  | { name: 'assign'; item: Placement }
export function Exploration({
  board,
  update,
  library,
  live,
}: Props & { library: import('./useLibrary.tsx').Library; live: boolean }) {
  const { notify, open } = useUI()
  const [mode, setMode] = useState<Mode>()
  const [tab, setTab] = useState<'map' | 'compare' | 'checks'>('map')
  const [picked, setPicked] = useState<string>('')
  const [newHost, setNewHost] = useState('')
  const { origin: source, report, lanes } = board
  const rows = placements(board)
  const checks = review(report)
  const vms = report.guests.filter((g) => g.kind === 'VM')
  const candidate = vms.filter((g) => /opnsense/i.test(g.name))
  const options = observed(report)
  const pending = rows.filter((r) => !r.lane)
  const unverified = rows.filter((r) => r.state === 'À vérifier')
  const changes = rows.filter((r) => r.state === 'Écart')
  const incomplete = report.guests.filter((g) => !g.ports)
  const missingFirewall = report.guests
    .flatMap((g) => g.ports ?? [])
    .filter((p) => p.firewall === null).length
  const missingPrivilege = report.guests.filter((g) => g.kind === 'CT' && g.unprivileged === null).length
  const firewall = role(board)
  const close = () => setMode(undefined)
  function replace(next: Board) {
    update(next)
    setTab('map')
    close()
  }
  function assign(key: string, to: string) {
    if (!rows.some((p) => p.key === key) || (to && !lanes.some((l) => segmentKey(l) === to))) return
    update({ ...board, moves: { ...board.moves, [key]: to } })
    close()
    notify(
      live
        ? l(
            'Cible enregistrée sur la carte. Ouvre la comparaison pour l’appliquer.',
            'Map target set. Open comparison to apply it.',
          )
        : tr('Schéma mis à jour localement'),
    )
  }
  function chooseRole() {
    setPicked(
      board.gateway === null
        ? 'none'
        : String(board.gateway ?? (candidate.length === 1 ? candidate[0].id : '')),
    )
    setMode({ name: 'role' })
  }
  const pickedItem = mode?.name === 'assign' ? mode.item : null
  const showGuide = ask(board) || !lanes.length || pending.length > 0
  return (
    <>
      <Heading
        title={tr('Exploration')}
        subtitle={tr('Dessine ta cible et compare-la au relevé de Proxmox.')}
      >
        <button
          className="secondary"
          onClick={() => {
            setNewHost('')
            setMode({ name: 'reset' })
          }}
        >
          <Workflow size={16} />
          {tr('Nouvelle carte')}
        </button>
        <button
          className="secondary"
          disabled={library.busy || !library.writable}
          onClick={() => library.showSave()}
        >
          <Save size={16} />
          {l('Enregistrer', 'Save')}
          {library.dirty && library.active ? ' *' : ''}
        </button>
        <button className="primary" onClick={() => setMode({ name: 'import' })}>
          <Upload size={16} />
          {tr('Importer un relevé')}
        </button>
      </Heading>
      <section className="panel explorer">
        <div className="board-tools">
          <div className="report-id">
            <Server size={19} />
            <b>{library.active ? library.active.name + ' · r' + library.active.rev : report.name}</b>
            <span className={'tag ' + (report.sample ? 'amber' : 'blue')}>
              {report.sample ? origin.example : origin[source]}
            </span>
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => download('pivert-comparaison', summary(board))}>
              <Download size={15} />
              {tr('Exporter')}
            </button>
            <button className="secondary" onClick={() => setMode({ name: 'lane' })}>
              <Plus size={16} />
              Zone
            </button>
          </div>
        </div>
        <div className="explore-tabs">
          <button aria-pressed={tab === 'map'} onClick={() => setTab('map')}>
            {tr('Schéma cible')}
          </button>
          <button aria-pressed={tab === 'compare'} onClick={() => setTab('compare')}>
            {tr('Comparaison')} <span>{changes.length}</span>
          </button>
          <button aria-pressed={tab === 'checks'} onClick={() => setTab('checks')}>
            {tr('Points à vérifier')} <span>{checks.length}</span>
          </button>
        </div>
        {tab === 'map' && (
          <>
            {showGuide && (
              <div className="ask-row">
                {ask(board) ? (
                  <>
                    <span className="hint-icon">
                      <ShieldCheck size={20} />
                    </span>
                    <div>
                      <b>{tr('Quelle VM héberge OPNsense ?')}</b>
                      <p>
                        {candidate.length === 1
                          ? tr('Le nom de la VM ') +
                            candidate[0].id +
                            tr(' suggère ce rôle. Confirme-le pour la placer à part.')
                          : tr('PiVErt ne se connecte à aucun système invité.')}
                      </p>
                    </div>
                    <button className="secondary" onClick={chooseRole}>
                      {tr('Identifier la VM')} <ArrowRight size={14} />
                    </button>
                  </>
                ) : !lanes.length ? (
                  <>
                    <span className="hint-icon">
                      <Network size={20} />
                    </span>
                    <div>
                      <b>{tr('Par quel réseau veux-tu commencer ?')}</b>
                      <p>
                        {tr(
                          'Ajoute une zone pour chaque couple bridge et VLAN, puis importe ton relevé.',
                        )}
                      </p>
                    </div>
                    <button className="secondary" onClick={() => setMode({ name: 'lane' })}>
                      {tr('Ajouter une zone')}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="hint-icon">
                      <Cable size={20} />
                    </span>
                    <div>
                      <b>
                        {tr('Où placer')} {pending[0].guest.name} ?
                      </b>
                      <p>
                        {describePort(pending[0])}{' '}
                        {tr('· Glisse une carte ou ouvre sa fiche pour choisir sa zone.')}
                      </p>
                    </div>
                    <button
                      className="secondary"
                      onClick={() => setMode({ name: 'assign', item: pending[0] })}
                    >
                      {tr('Choisir la zone')} <ArrowRight size={14} />
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="draft-canvas">
              <div className="draft-root">
                <Server size={19} />
                <span>
                  <b>{report.name}</b>
                  <small>
                    {source === 'drawing'
                      ? tr('Schéma manuel')
                      : counts(report.guests.length, 'instance')}
                  </small>
                </span>
                {vms.length > 0 && (
                  <button onClick={chooseRole}>
                    <ShieldCheck size={15} />
                    {firewall
                      ? 'OPNsense · VM ' + firewall.id
                      : board.gateway === null
                        ? tr('Sans OPNsense')
                        : tr('Pare-feu à confirmer')}
                    <ChevronRight size={13} />
                  </button>
                )}
              </div>
              <div className="lanes">
                {lanes.map((l, i) => (
                  <LaneView
                    lane={l}
                    key={segmentKey(l)}
                    index={i}
                    list={rows.filter((p) => p.lane === l)}
                    edit={() => setMode({ name: 'lane', lane: l })}
                    assign={assign}
                    select={(item) => setMode({ name: 'assign', item })}
                  />
                ))}
                {(pending.length > 0 || rows.length > 0) && (
                  <LaneView
                    index={0}
                    list={pending}
                    edit={() => {}}
                    assign={assign}
                    select={(item) => setMode({ name: 'assign', item })}
                  />
                )}
                {!lanes.length && !rows.length && (
                  <button className="draw-first" onClick={() => setMode({ name: 'lane' })}>
                    <Plus size={17} />
                    {tr('Dessiner la première zone')}
                  </button>
                )}
              </div>
            </div>
            <div className="board-foot">
              <span>
                {counts(lanes.length, 'zone')} · {pending.length} {tr('à classer ·')} {unverified.length}{' '}
                {tr('à vérifier')}
              </span>
              <button className="link" onClick={() => setTab('compare')}>
                {tr('Comparer les cartes')} <ArrowRight size={15} />
              </button>
            </div>
          </>
        )}
        {tab === 'compare' && (
          <>
            <div className="board-foot">
              <b>
                {counts(changes.length, tr('écart confirmé'), tr('écarts confirmés'))} ·{' '}
                {pending.length + unverified.length} {tr('sans correspondance vérifiée')}
              </b>
              <button className="link" onClick={() => setTab('map')}>
                {tr('Retour au schéma')}
              </button>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Instance</th>
                    <th>{tr('Relevé Proxmox')}</th>
                    <th>{tr('Zone cible')}</th>
                    <th>{tr('Résultat')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr
                      key={p.key}
                      className="clickable"
                      onClick={() => setMode({ name: 'assign', item: p })}
                    >
                      <td>
                        <button>{p.guest.name}</button>
                        <small>
                          {p.guest.kind} {p.guest.id} · {p.port?.nic ?? tr('Carte inconnue')}
                        </small>
                      </td>
                      <td>{describePort(p)}</td>
                      <td>
                        {p.lane?.name ?? '—'}
                        <small>{p.lane && segmentTitle(p.lane)}</small>
                      </td>
                      <td>
                        <span
                          className={
                            'tag ' +
                            (p.state === 'Concordant' ? 'teal' : p.state === 'Écart' ? 'rose' : 'amber')
                          }
                        >
                          {tr(p.state)}
                        </span>
                        {live && p.port && (
                          <button
                            className="link"
                            onClick={(e) => {
                              e.stopPropagation()
                              open({ type: 'guest', id: p.guest.id, nic: p.port!.nic })
                            }}
                          >
                            {p.state === 'Écart'
                              ? l('Vérifier et appliquer', 'Review and apply')
                              : l('Gérer le réseau', 'Manage network')}
                            <ChevronRight size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!rows.length && <div className="empty">{tr('Aucune instance à comparer.')}</div>}
            <div className="board-note">
              <p>
                {tr(
                  'Comparaison par bridge et tag déclaré, carte par carte. Les trunks restent à vérifier.',
                )}{' '}
                {firewall ? tr('La VM OPNsense confirmée est exclue du classement. ') : ''}
                {tr('Aucune conclusion sur les flux autorisés.')}
              </p>
              {options.length > 0 && (
                <p>
                  {tr('Réseaux présents dans le relevé ·')} {options.map(segmentTitle).join(' / ')}
                </p>
              )}
            </div>
          </>
        )}
        {tab === 'checks' && (
          <div className="analysis-list">
            <div className="analysis-meta">
              <b>{tr('Périmètre du relevé')}</b>
              <p>
                {counts(
                  report.guests.length - incomplete.length,
                  tr('configuration lue'),
                  tr('configurations lues'),
                )}{' '}
                {l('sur', 'of')} {report.guests.length}. {missingPrivilege}{' '}
                {tr('CT au statut de privilèges inconnu.')}{' '}
                {counts(missingFirewall, l('carte', 'interface'))}{' '}
                {tr('sans indicateur explicite de filtrage.')}
              </p>
              {!!incomplete.length && (
                <p>
                  {tr('Configurations indisponibles ·')} {incomplete.map((g) => g.name).join(', ')}
                </p>
              )}
              {report.firewall?.datacenter === false && (
                <p>
                  {l(
                    'Pare-feu du datacenter désactivé. Les alertes de filtrage par carte sont regroupées ici.',
                    'Datacenter firewall disabled. Individual interface filtering warnings are grouped here.',
                  )}
                </p>
              )}
            </div>
            {checks.map((check, i) => (
              <div className="finding" key={i}>
                <span className="hint-icon">
                  <ShieldCheck size={19} />
                </span>
                <div>
                  <h3>{check.name}</h3>
                  <b>{check.evidence}</b>
                  <p>{check.action}</p>
                </div>
              </div>
            ))}
            {!checks.length && (
              <p>
                {tr(
                  'Aucun des deux réglages recherchés n’est explicitement signalé. Les informations manquantes restent inconnues.',
                )}
              </p>
            )}
            <Notice>
              {tr(
                'Ces constats ne mesurent pas l’exposition réseau. Ils ne tiennent pas compte des politiques effectives, des règles OPNsense ni des services des invités. Aucun correctif n’est appliqué.',
              )}
            </Notice>
          </div>
        )}
      </section>
      <div className="explore-hint">
        <ShieldCheck size={16} />
        <span>
          {tr(
            'Carte en mémoire jusqu’au rechargement. Aucun changement sur l’hôte ni dans la simulation.',
          )}
        </span>
      </div>
      {mode?.name === 'import' && <ImportReport board={board} update={replace} close={close} />}
      {mode?.name === 'lane' && (
        <EditLane board={board} update={replace} lane={mode.lane} close={close} />
      )}
      {mode?.name === 'reset' && (
        <Shell
          title={tr('Nouvelle carte')}
          onClose={close}
          footer={
            <>
              <button className="secondary" onClick={() => replace(example())}>
                {tr('Reprendre l’exemple')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  const b = blank()
                  b.report.name = newHost.trim() || 'Proxmox'
                  replace(b)
                }}
              >
                {tr('Partir de zéro')}
              </button>
            </>
          }
        >
          <label>
            {tr('Nom de l’hôte')}
            <input
              maxLength={64}
              value={newHost}
              onChange={(e) => setNewHost(e.target.value)}
              placeholder="pve-maison"
            />
          </label>
          <p>
            {tr(
              'Tu peux dessiner les zones avant d’importer un relevé. La carte et les affectations actuelles seront remplacées.',
            )}
          </p>
        </Shell>
      )}
      {mode?.name === 'role' && (
        <Shell
          title={tr('Identifier OPNsense')}
          onClose={close}
          footer={
            <>
              <button className="secondary" onClick={close}>
                {tr('Annuler')}
              </button>
              <button
                className="primary"
                disabled={!picked}
                onClick={() => {
                  update({ ...board, gateway: picked === 'none' ? null : Number(picked) })
                  close()
                }}
              >
                <Check size={15} />
                {tr('Confirmer le rôle')}
              </button>
            </>
          }
        >
          <label>
            {tr('Machine virtuelle')}
            <select value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{tr('Choisir…')}</option>
              {vms.map((g) => (
                <option key={g.id} value={g.id}>
                  VM {g.id} · {g.name}
                </option>
              ))}
              <option value="none">{tr('Aucune VM OPNsense identifiée')}</option>
            </select>
          </label>
          <p>
            {tr(
              'Ce choix indique le rôle sur le schéma. Les interfaces de cette VM seront exclues du classement des applications. PiVErt ne lit aucune règle OPNsense.',
            )}
          </p>
        </Shell>
      )}
      {pickedItem && (
        <Shell
          title={pickedItem.guest.name}
          kicker={
            pickedItem.guest.kind +
            ' ' +
            pickedItem.guest.id +
            ' · ' +
            (pickedItem.port?.nic ?? tr('Raccordement inconnu'))
          }
          onClose={close}
        >
          <div className="identity">
            <Cable size={21} />
            <div>
              <small>{tr('Raccordement relevé')}</small>
              <b>{describePort(pickedItem)}</b>
            </div>
          </div>
          <p>{tr('Choisis la zone souhaitée. Le relevé reste intact.')}</p>
          {lanes.map((l) => (
            <button
              key={segmentKey(l)}
              className="option"
              onClick={() => assign(pickedItem.key, segmentKey(l))}
            >
              {l.name}
              <small>{segmentTitle(l)}</small>
              {pickedItem.lane === l ? <Check size={16} /> : <ChevronRight size={16} />}
            </button>
          ))}
          <button className="link" onClick={() => assign(pickedItem.key, '')}>
            {tr('Laisser à classer')}
          </button>
          {live && (
            <button
              className="secondary"
              onClick={() => {
                close()
                open({ type: 'guest', id: pickedItem.guest.id, nic: pickedItem.port?.nic })
              }}
            >
              {l('Gérer cette instance', 'Manage this guest')}
              <ChevronRight size={14} />
            </button>
          )}
        </Shell>
      )}
    </>
  )
}
