import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, CircleAlert, LoaderCircle, X } from 'lucide-react'
import { ctError } from './containers-client.ts'
import type { Guest } from './exploration.ts'
import { approve, privateRequest, type ReadProfile } from './ssh-client.ts'
import { l } from './locale.ts'
import './ct-power.css'

type Action = 'start' | 'reboot' | 'shutdown'
type State = 'running' | 'stopped'
export type PowerJob = {
  key: string
  hostKey: string
  node: string
  id: number
  name: string
  action: Action
  at: number
  state?: State
  error?: string
}
const pending = (job: PowerJob) => !job.state && !job.error
export function useCtPower(
  profile: ReadProfile | undefined,
  node: string,
  update: (id: number, state: State) => void,
) {
  const [jobs, setJobs] = useState<PowerJob[]>([])
  const running = useRef(new Set<string>())
  const matches = (job: PowerJob, guest: Guest) =>
    job.hostKey === profile?.hostKey &&
    job.node === node &&
    job.id === guest.id &&
    guest.kind === 'CT' &&
    job.name === guest.name
  const latest = (guest: Guest) => jobs.find((job) => matches(job, guest))
  const active = (guest: Guest) => jobs.some((job) => matches(job, guest) && pending(job))
  async function start(guest: Guest, action: Action) {
    if (!profile?.access || guest.kind !== 'CT') return
    const { hostKey, access } = profile
    const lock = hostKey + '/' + guest.id
    if (running.current.has(lock)) return
    running.current.add(lock)
    const job: PowerJob = {
      key: crypto.randomUUID(),
      hostKey,
      node,
      id: guest.id,
      name: guest.name,
      action,
      at: Date.now(),
    }
    let result: Pick<PowerJob, 'state' | 'error'>
    try {
      const token = await approve('ct', { access, id: guest.id, action })
      setJobs((prev) => [job, ...prev])
      const { state } = await privateRequest<{ state: State }>('ssh/apply', { token })
      if (state !== (action === 'shutdown' ? 'stopped' : 'running')) throw Error('unverified')
      result = { state }
      update(guest.id, state)
    } catch (e) {
      if (e instanceof Error && e.message === 'cancelled') return
      result = {
        error:
          e instanceof Error && !(e instanceof TypeError) ? e.message || 'unverified' : 'unverified',
      }
    } finally {
      running.current.delete(lock)
    }
    const done = { ...job, ...result, at: Date.now() }
    setJobs((prev) => {
      const rest = prev.filter((item) => item.key !== job.key)
      return [...rest.filter(pending), done, ...rest.filter((item) => !pending(item)).slice(0, 19)]
    })
  }
  return { jobs, active, latest, start, clear: () => setJobs((prev) => prev.filter(pending)) }
}

function description(job: PowerJob) {
  const action = {
    start: l('Démarrage', 'Start'),
    reboot: l('Redémarrage', 'Reboot'),
    shutdown: l('Arrêt', 'Shutdown'),
  }[job.action]
  if (pending(job)) return action + l(' en arrière-plan…', ' in background…')
  if (job.error) {
    const uncertain = ['unverified', 'timeout'].includes(job.error)
    return action + (uncertain ? l(' non confirmé', ' unconfirmed') : l(' en échec', ' failed'))
  }
  return job.state === 'stopped'
    ? l('CT arrêté', 'CT stopped')
    : job.action === 'reboot'
      ? l('CT redémarré', 'CT rebooted')
      : l('CT démarré', 'CT started')
}

export function PowerFeedback({ job, full = false }: { job: PowerJob; full?: boolean }) {
  const Icon = pending(job) ? LoaderCircle : job.error ? CircleAlert : CheckCircle2
  return (
    <div
      className={'power-feedback' + (job.error ? ' danger' : '')}
      role={job.error ? 'alert' : 'status'}
    >
      <Icon size={17} className={pending(job) ? 'spin' : ''} />
      <div>
        {full && (
          <b>
            {job.node} · CT {job.id} · {job.name}
          </b>
        )}
        <span>{description(job)}</span>
        {job.error && <small>{ctError(Error(job.error))}</small>}
      </div>
    </div>
  )
}

function PowerToast({ job }: { job: PowerJob }) {
  const [visible, show] = useState(true)
  useEffect(() => {
    const timer = window.setTimeout(() => show(false), job.error ? 11000 : 6000)
    return () => clearTimeout(timer)
  }, [job.error])
  if (!visible) return null
  return (
    <div className="power-toast">
      <PowerFeedback job={job} full />
      <button
        className="icon-btn"
        onClick={() => show(false)}
        aria-label={l('Masquer la notification', 'Dismiss notification')}
      >
        <X size={15} />
      </button>
    </div>
  )
}

export function PowerCenter({ power }: { power: ReturnType<typeof useCtPower> }) {
  const completed = power.jobs.filter((job) => !pending(job))
  return (
    <div className="power-toasts">
      {completed.slice(0, 4).map((job) => (
        <PowerToast key={job.key} job={job} />
      ))}
    </div>
  )
}
