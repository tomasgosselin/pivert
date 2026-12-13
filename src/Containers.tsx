import { lazy, useEffect, useState } from 'react'
import {
  Box,
  CheckCircle2,
  KeyRound,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  SquareTerminal,
} from 'lucide-react'
import { Heading, Logo, Notice, pages, Shell, Status, useUI } from './ui.tsx'
import { l, locale } from './locale.ts'
import { size } from './FleetStats.tsx'
import type { Board, Guest } from './exploration.ts'
import type { Host } from './useHost.tsx'
import type { ReadProfile } from './ssh-client.ts'
import {
  ct,
  ctError,
  type Docker,
  type Document,
  type Operation,
  type ComposeProject,
} from './containers-client.ts'
import { ComposeEditor, type EditorFile } from './ComposeEditor.tsx'
import { DockerLists } from './DockerLists.tsx'
import { PowerFeedback } from './CtPower.tsx'
import './containers.css'

const TerminalWindow = lazy(() => import('./Terminal.tsx'))
type Question = { operation: Operation; label: string; resource: string }
type State = { state: 'running' | 'stopped' }

function effect(action: Operation['action']) {
  switch (action) {
    case 'pull':
    case 'compose-pull':
      return l(
        'Le pull télécharge les images dans le CT. Les conteneurs en cours gardent leur image jusqu’à leur recréation.',
        'Pull downloads images into this CT. Existing containers keep their image until recreated.',
      )
    case 'compose-up':
      return l(
        'Compose va créer ou recréer les services concernés à partir des fichiers enregistrés dans le CT. Une interruption est possible.',
        'Compose will create or recreate affected services from the saved files in this CT. Service may be interrupted.',
      )
    case 'compose-restart':
      return l(
        'Les services seront interrompus. Pour appliquer un nouveau fichier ou une nouvelle image, utilise « Up ».',
        'Services will be interrupted. Use “Up” to apply a new file or image.',
      )
    case 'start':
    case 'container-start':
      return l(
        'Les services configurés pour démarrer automatiquement pourront devenir accessibles.',
        'Services configured to start automatically may become available.',
      )
    case 'shutdown':
    case 'reboot':
      return l(
        'Tous les services de ce CT seront interrompus, y compris les conteneurs Docker.',
        'All services in this CT will be interrupted, including Docker containers.',
      )
    default:
      return l(
        'Cette opération interrompt les services sélectionnés.',
        'This operation interrupts the selected services.',
      )
  }
}

export default function Containers({
  board,
  host,
  guestId,
  selectGuest,
}: {
  board: Board
  host: Host
  guestId?: number
  selectGuest: (id: number) => void
}) {
  const { go } = useUI()
  const guests = board.report.guests.filter((g) => g.kind === 'CT')
  const id = guestId ?? guests[0]?.id
  const [busy, work] = useState('')
  const guest = guests.find((g) => g.id === id)
  const profile = host.profile
  const access = profile?.access
  const connected = access && !board.report.sample && board.origin === 'ssh'
  return (
    <>
      <Heading
        title={pages.containers}
        subtitle={
          connected
            ? board.report.name + ' · ' + profile.user + '@' + profile.host + ':' + profile.port
            : l(
                'Pilote les conteneurs LXC et leurs services Docker par SSH.',
                'Manage LXC containers and their Docker services over SSH.',
              )
        }
      >
        {connected && guests.length > 0 && (
          <label className="ct-select">
            <Box size={17} />
            <select
              aria-label={l('Conteneur LXC', 'LXC container')}
              value={id}
              disabled={!!busy}
              onChange={(event) => selectGuest(Number(event.target.value))}
            >
              {!guest && <option value={id}>{l('Choisir un CT', 'Choose a CT')}</option>}
              {guests.map((g) => (
                <option key={g.id} value={g.id}>
                  CT {g.id} · {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </Heading>
      {!connected ? (
        <section className="panel adm-panel">
          <h2>
            <KeyRound size={18} />
            {l('Ouvre un inventaire SSH', 'Open a live SSH inventory')}
          </h2>
          <p>
            {l(
              'Dans Connexion SSH, utilise un profil mémorisé avec accès à pct, puis lis l’inventaire et ouvre-le. Un projet enregistré seul ne donne pas accès aux CT.',
              'In SSH connection, use a saved profile with pct access, then read and open the inventory. A saved project alone does not grant CT access.',
            )}
          </p>
          <div>
            <button className="primary" onClick={() => go('ssh')}>
              {pages.ssh}
            </button>
          </div>
        </section>
      ) : !guest ? (
        <Notice>
          {l('Aucun CT correspondant dans cet inventaire.', 'No matching CT in this inventory.')}
        </Notice>
      ) : (
        <Management
          key={guest.id}
          guest={guest}
          profile={profile}
          access={access}
          host={host}
          busy={busy}
          work={work}
        />
      )}
    </>
  )
}

function Management({
  host,
  guest,
  profile,
  access,
  busy,
  work,
}: {
  host: Host
  guest: Guest
  profile: ReadProfile
  access: string
  busy: string
  work: (message: string) => void
}) {
  const target = { access, id: guest.id }
  const { open, go } = useUI()
  const [checked, setChecked] = useState(false)
  const [docker, show] = useState<Docker>()
  const [readAt, stamp] = useState<number>()
  const [consoleOpen, connect] = useState(false)
  const [error, fail] = useState('')
  const [result, report] = useState('')
  const [question, ask] = useState<Question>()
  const [logs, display] = useState<{ name: string; logs: string }>()
  const [file, edit] = useState<EditorFile>()
  const job = host.power.latest(guest)
  const powering = host.power.active(guest)
  const [dismissed, dismiss] = useState<string>()
  const state = guest.metrics?.status
  useEffect(() => {
    if (job) show(undefined)
  }, [job?.key])
  const running = state === 'running'
  const title = 'CT ' + guest.id + ' · ' + guest.name
  const address = profile.user + '@' + profile.host + ':' + profile.port
  function confirm(operation: Operation, label: string, resource = '') {
    ask({ operation, label, resource })
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (busy || powering) return
    dismiss(job?.key)
    work(label + '…')
    fail('')
    report('')
    try {
      await fn()
    } catch (e) {
      fail(ctError(e))
    } finally {
      work('')
    }
  }
  function update(state: State) {
    setChecked(true)
    if (state.state !== guest.metrics?.status)
      host.updateGuest(guest.id, { metrics: { status: state.state } })
    if (state.state !== 'running') show(undefined)
  }
  async function detect() {
    const data = await ct<Docker>(target, { action: 'docker' }).catch((e) => {
      host.activity.record(guest, 'docker', 'failed')
      throw e
    })
    update({ state: 'running' })
    show(data)
    stamp(Date.now())
  }
  function apply({ operation, label, resource }: Question) {
    ask(undefined)
    const { action } = operation
    if (action === 'start' || action === 'shutdown' || action === 'reboot') {
      fail('')
      report('')
      void host.power.start(guest, action)
      return
    }
    void run(label, async () => {
      try {
        await ct(target, { ...operation, confirmed: true })
        host.activity.record(guest, action, 'succeeded')
      } catch (e) {
        host.activity.record(guest, action, (e as Error).message === 'timeout' ? 'unverified' : 'failed')
        throw e
      }
      report([label, resource, l('Terminé', 'Done')].filter(Boolean).join(' · '))
      work(l('Actualisation de Docker…', 'Refreshing Docker…'))
      await detect()
    })
  }
  function openFile(project: ComposeProject, file: number) {
    void run(l('Lecture du fichier', 'Reading file'), async () => {
      const ref = { project: project.key, file }
      const doc = await ct<Document>(target, { action: 'edit', ...ref })
      edit({ ...ref, ...doc, name: project.name, path: project.files[file] })
    })
  }
  function openLogs(container: string, name: string) {
    void run(l('Lecture des journaux', 'Reading logs'), async () => {
      const data = await ct<{ logs: string }>(target, { action: 'logs', container })
      display({ name, logs: data.logs })
    })
  }
  return (
    <>
      <fieldset
        className="adm-form ct-manager"
        disabled={!!busy || powering}
        aria-busy={!!busy || powering}
      >
        <section className="panel">
          <div className="ct-head">
            <div className="adm-stack">
              <h2>
                {guest.name} <span className="tag neutral">LXC · {guest.id}</span>
                <button className="link" onClick={() => open({ type: 'guest', id: guest.id })}>
                  {l('Gérer', 'Manage')}
                </button>
                <button
                  className="link"
                  onClick={() => open({ type: 'guest', id: guest.id, keys: true })}
                >
                  <KeyRound size={15} />
                  {l('Clé SSH', 'SSH key')}
                </button>
                <button className="link" onClick={() => go('catalog', guest.id)}>
                  {l('Installer une application', 'Install an app')}
                </button>
              </h2>
              <div className="actions">
                {state === 'stopped' || running ? (
                  <Status on={running} />
                ) : (
                  <small>{state || l('État inconnu', 'Unknown state')}</small>
                )}
                <small>
                  ·{' '}
                  {checked || (job?.state === state && !!job?.state)
                    ? l('Vérifié par SSH', 'Checked over SSH')
                    : l('Dernier relevé', 'Last inventory')}
                </small>
                <button
                  className="icon-btn"
                  title={l('Actualiser l’état', 'Refresh status')}
                  aria-label={l('Actualiser l’état', 'Refresh status')}
                  onClick={() =>
                    void run(l('Vérification', 'Checking'), async () =>
                      update(await ct<State>(target, { action: 'status' })),
                    )
                  }
                >
                  <RefreshCw size={15} />
                </button>
              </div>
            </div>
            <div className="ct-metrics">
              <div>
                <small>CPU</small>
                <b>{guest.metrics?.maxcpu ?? '—'} vCPU</b>
              </div>
              <div>
                <small>RAM</small>
                <b>{size(guest.metrics?.maxmem)}</b>
              </div>
              <div>
                <small>{l('Disque', 'Disk')}</small>
                <b>{size(guest.metrics?.maxdisk)}</b>
              </div>
            </div>
          </div>
          <div className="ct-tools split">
            <div className="actions">
              {state === 'stopped' ? (
                <button
                  className="secondary"
                  onClick={() => confirm({ action: 'start' }, l('Démarrer le CT', 'Start CT'))}
                >
                  <Play size={15} />
                  {l('Démarrer le CT', 'Start CT')}
                </button>
              ) : (
                <>
                  <button
                    className="secondary"
                    disabled={!running}
                    onClick={() => confirm({ action: 'reboot' }, l('Redémarrer le CT', 'Reboot CT'))}
                  >
                    <RotateCw size={15} />
                    {l('Redémarrer le CT', 'Reboot CT')}
                  </button>
                  <button
                    className="secondary"
                    disabled={!running}
                    onClick={() => confirm({ action: 'shutdown' }, l('Éteindre le CT', 'Shut down CT'))}
                  >
                    <Power size={15} />
                    {l('Éteindre le CT', 'Shut down CT')}
                  </button>
                </>
              )}
            </div>
            <button className="secondary" disabled={!running} onClick={() => connect(true)}>
              <SquareTerminal size={16} />
              {l('Console intégrée', 'Built-in console')}
            </button>
          </div>
        </section>
        {job && job.key !== dismissed && <PowerFeedback job={job} />}
        {busy && (
          <p role="status" className="ct-progress">
            <RefreshCw size={15} />
            {busy}
          </p>
        )}
        {result && (
          <p role="status" className="ct-result">
            <CheckCircle2 size={15} />
            {result}
          </p>
        )}
        {error && <Notice error>{error}</Notice>}
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Logo id="custom" size={23} />
              Docker
              {docker?.compose && <span className="tag blue">Compose {docker.compose}</span>}
            </h2>
            <div className="actions">
              {docker && readAt && <small>{new Date(readAt).toLocaleTimeString(locale())}</small>}
              <button
                className={docker ? 'secondary' : 'primary'}
                disabled={!running}
                onClick={() => void run(l('Détection de Docker', 'Detecting Docker'), detect)}
              >
                <RefreshCw size={15} />
                {docker
                  ? l('Actualiser Docker', 'Refresh Docker')
                  : l('Détecter Docker', 'Detect Docker')}
              </button>
            </div>
          </div>
          {docker ? (
            <DockerLists data={docker} confirm={confirm} edit={openFile} logs={openLogs} />
          ) : (
            <p className="ct-description">
              {running
                ? l(
                    'Liste les conteneurs actifs et arrêtés, les images locales et les projets Compose de ce CT.',
                    'List running and stopped containers, local images and Compose projects in this CT.',
                  )
                : l(
                    'Démarre ce CT ou actualise son état pour accéder à Docker.',
                    'Start this CT or refresh its status to access Docker.',
                  )}
            </p>
          )}
        </section>
      </fieldset>
      {question && (
        <Shell
          title={question.label}
          kicker={address}
          onClose={() => ask(undefined)}
          footer={
            <>
              <button className="secondary" onClick={() => ask(undefined)}>
                {l('Annuler', 'Cancel')}
              </button>
              <button className="primary" onClick={() => apply(question)}>
                {l('Confirmer', 'Confirm')}
              </button>
            </>
          }
        >
          <div className="adm-result">
            <b>{title}</b>
            {question.resource && <code>{question.resource}</code>}
          </div>
          <p>{effect(question.operation.action)}</p>
        </Shell>
      )}
      {logs && (
        <Shell
          wide
          title={logs.name}
          kicker={title + ' · ' + l('100 dernières lignes', 'Last 100 lines')}
          onClose={() => display(undefined)}
        >
          <pre className="ct-logs">{logs.logs || l('Aucun journal disponible.', 'No log entries.')}</pre>
        </Shell>
      )}
      {file && <ComposeEditor target={target} file={file} close={() => edit(undefined)} />}
      {consoleOpen && <TerminalWindow profile={profile} guest={guest} close={() => connect(false)} />}
    </>
  )
}
