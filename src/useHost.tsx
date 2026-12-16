import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { InventoryProgress } from './InventoryProgress.tsx'
import { type Board, type Report, type Guest, withReport } from './exploration.ts'
import { mergeReport } from './projects.ts'
import {
  sshMessage,
  sshRequest,
  sshReport,
  privateRequest,
  operations,
  type Reply,
  type ReadProfile,
} from './ssh-client.ts'
import type { Library } from './useLibrary.tsx'
import { l } from './locale.ts'
import { useUI } from './ui.tsx'
import { useNetworkReading } from './LiveNetworks.tsx'
import { useCtPower } from './CtPower.tsx'
import type { Entry } from './Activity.tsx'

export type Reading = { report: Report; profile?: ReadProfile; gateway?: number }

export function losesNetwork(before: Report, after: Report) {
  return (
    after.guests.length > 0 &&
    before.guests.some((g) => g.ports !== null) &&
    after.guests.every((g) => g.ports === null)
  )
}

export function useHost(library: Library, ready: boolean) {
  // A refresh is only possible for this exact reading in this tab. The profile never goes into a project.
  const [reading, remember] = useState<Reading>()
  const activation = useRef<Promise<unknown>>(undefined)
  const { board, update, refreshBoard } = library
  const revision = library.active && library.active.id + ':' + library.active.rev
  const activate = (next: Reading, merge = false, resuming = false) => {
    const { report, gateway } = next
    if (merge && (report.name !== board.report.name || library.busy)) return false
    const nextBoard: Board = merge
      ? { ...mergeReport({ board }, report), origin: 'ssh' }
      : withReport(report, board, 'ssh')
    if (gateway !== undefined && nextBoard.gateway === undefined) nextBoard.gateway = gateway
    if (resuming) library.resumeBoard(nextBoard)
    else if (merge) refreshBoard(nextBoard)
    else if (!update(nextBoard)) return false
    remember({ report, profile: next.profile })
    if (next.profile?.access || reading?.profile?.access)
      activation.current = sshRequest('activate', {
        access: next.profile?.access,
        project: merge ? revision : undefined,
      }).catch((e) => fail(sshMessage(e.message)))
    return true
  }
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const current = useRef(0)
  useEffect(() => {
    setBusy(false)
    fail('')
    return () => {
      current.current++
    }
  }, [board, library.active, library.busy])
  useEffect(() => {
    if (reading && reading.report !== board.report) {
      remember(undefined)
      if (reading.profile?.access) void sshRequest('activate', {}).catch(() => {})
    }
  }, [board.report, reading])
  const profile = reading?.report === board.report ? reading.profile : undefined
  // Save the association only when this live reading itself is saved. A
  // different revision or imported project can never opt itself into SSH.
  const previousRevision = useRef(revision)
  useEffect(() => {
    if (
      revision &&
      revision !== previousRevision.current &&
      profile?.access &&
      library.active?.board === board
    )
      void sshRequest('activate', { access: profile.access, project: revision }).catch((e) =>
        fail(sshMessage(e.message)),
      )
    previousRevision.current = revision
  }, [revision, profile, board])
  useEffect(() => {
    if (!profile?.access) return
    const changed = (event: Event) => {
      const { path, result } = (event as CustomEvent).detail
      if (
        path === 'ssh/disconnect' ||
        (path === 'ssh/lock' && profile.method === 'vault') ||
        (path === 'ssh/forget' &&
          !result.profiles.some(
            (p: ReadProfile) => p.host === profile.host && p.port === profile.port,
          )) ||
        (path === 'ssh/remove' &&
          profile.method === 'vault' &&
          !result.keys.some((k: { fingerprint: string }) => k.fingerprint === profile.identity))
      ) {
        current.current++
        remember(undefined)
        setBusy(false)
        fail('')
      }
    }
    operations.addEventListener('access', changed)
    return () => operations.removeEventListener('access', changed)
  }, [profile])
  const restored = useRef(false)
  useEffect(() => {
    if (!ready || restored.current || library.restoring || library.busy) return
    restored.current = true
    if (!library.empty && (!revision || library.dirty || board.report.sample)) return
    const id = ++current.current
    setBusy(true)
    void privateRequest<Reply & { profile?: ReadProfile }>('ssh/resume', { project: revision })
      .then(({ data, profile, access }) => {
        if (!data || !profile || !access || id !== current.current) return
        const report = sshReport(data)
        if (revision && (report.name !== board.report.name || losesNetwork(board.report, report)))
          throw Error('changed')
        activate(
          {
            report,
            profile: { ...profile, access, live: data.live },
            gateway: data.guests.find((g) => g.firewall)?.id,
          },
          !!revision,
          true,
        )
      })
      .catch((e) => {
        if (id === current.current) fail(sshMessage(e.message))
      })
      .finally(() => {
        if (id === current.current) setBusy(false)
      })
  }, [ready, library.restoring, library.busy])
  async function refresh(
    p: ReadProfile,
    notify: (message: string) => void,
    createdId?: number | 'auto',
  ) {
    const id = ++current.current
    if (createdId !== 'auto') setBusy(true)
    fail('')
    try {
      const { profiles } = await sshRequest('status', {})
      if (current.current !== id) return
      const saved = profiles.find((v) => v.host === p.host && v.port === p.port)
      if (
        !saved ||
        saved.user !== p.user ||
        saved.hostKey !== p.hostKey ||
        saved.method !== p.method ||
        saved.identity !== p.identity
      )
        throw new Error('changed')
      const { live: _live, ...profile } = p
      const { data, access } = await sshRequest('inventory', profile)
      if (!data || current.current !== id) return
      const report = sshReport(data)
      if (report.name !== library.board.report.name) throw new Error('changed')
      if (createdId !== undefined && (!p.detailed || losesNetwork(board.report, report))) {
        // A short inventory knows about new guests but omits previously verified NICs.
        // Retain those only for unchanged guest identities on this same live node.
        const previous = new Map(board.report.guests.map((g) => [g.id, g]))
        for (const g of report.guests) {
          const before = previous.get(g.id)
          if (
            g.id !== createdId &&
            before &&
            before.kind === g.kind &&
            before.name === g.name &&
            g.ports === null
          ) {
            if (before.ports) {
              data.live ??= { bridges: null, ports: {} }
              data.live.stale ??= []
              data.live.stale.push(g.id)
            }
            g.ports = before.ports
            g.disks = before.disks
          }
        }
      }
      if (losesNetwork(library.board.report, report)) throw new Error('report')
      if (!activate({ report, profile: { ...p, access, live: data.live } }, true)) return
      await activation.current
      notify(l('Relevé SSH actualisé', 'SSH inventory refreshed'))
    } catch (e) {
      if (current.current === id) fail(sshMessage((e as Error).message))
    } finally {
      if (current.current === id) setBusy(false)
    }
  }
  // Reflect a verified change immediately without dropping the live SSH binding
  // or replacing another project opened while an operation was in flight.
  const project = library.active?.id
  const active = useRef({ board, profile, project })
  active.current = { board, profile, project }
  // Read once after bursts of concurrent changes. A delayed request reads the
  // latest active profile and can never replace a different project.
  const reload = useRef<ReturnType<typeof setTimeout>>(undefined)
  // The next Pili request must use the new binding. Include the debounce
  // window and activation, even if the previous reply has already finished.
  const [syncing, setSyncing] = useState(false)
  const generation = useRef(0)
  // A follow-up proposal still needs the same tab-bound access. Coalesce
  // background refreshes until the SSH conversation has finished its checks.
  const holds = useRef(new Set<symbol>())
  function deferRefresh() {
    const hold = Symbol()
    holds.current.add(hold)
    return () => holds.current.delete(hold)
  }
  const refreshLatest = useRef((_id: number) => {})
  refreshLatest.current = async (id) => {
    if (id !== generation.current) return
    if (profile?.access && (library.busy || holds.current.size)) {
      reload.current = setTimeout(() => refreshLatest.current(id), 300)
      return
    }
    if (profile?.access) await refresh({ ...profile, detailed: true }, () => {}, 'auto')
    if (id === generation.current) setSyncing(false)
  }
  useEffect(() => {
    const start = () => {
      clearTimeout(reload.current)
      setSyncing(true)
      return ++generation.current
    }
    const schedule = () => {
      const id = start()
      reload.current = setTimeout(() => refreshLatest.current(id), 180)
    }
    operations.addEventListener('started', start)
    operations.addEventListener('settled', schedule)
    operations.addEventListener('finished', schedule)
    return () => {
      generation.current++
      clearTimeout(reload.current)
      operations.removeEventListener('started', start)
      operations.removeEventListener('finished', schedule)
      operations.removeEventListener('settled', schedule)
    }
  }, [])
  function updateGuest(
    id: number,
    changes: Partial<Pick<Guest, 'metrics' | 'ports' | 'disks'>>,
    powerResult = false,
  ) {
    const { board: current, profile: live } = active.current
    if (!profile?.access || !live?.access) return
    if (live.access !== profile.access) {
      // A fresh inventory can arrive while a CT is shutting down. Only merge
      // a later status for the same CT on the same live host and project.
      if (
        !powerResult ||
        active.current.project !== project ||
        live.hostKey !== profile.hostKey ||
        current.report.name !== board.report.name
      )
        return
      const before = board.report.guests.find((g) => g.id === id)
      if (!current.report.guests.some((g) => g.id === id && g.kind === 'CT' && g.name === before?.name))
        return
    }
    const guests = current.report.guests.map((g) =>
      g.id === id ? { ...g, ...changes, metrics: { ...g.metrics, ...changes.metrics } } : g,
    )
    const report = { ...current.report, guests }
    const next: Board = changes.ports
      ? { ...mergeReport({ board: current }, report), origin: 'ssh' }
      : { ...current, report }
    // Two CTs can finish before React renders the first result.
    active.current = { board: next, profile: live, project: active.current.project }
    refreshBoard(next)
    remember({ profile: live, report })
  }
  const power = useCtPower(profile, board.report.name, (id, status) =>
    updateGuest(id, { metrics: { status } }, true),
  )
  const [activity, setActivity] = useState<Entry[]>([])
  const network = useNetworkReading(profile?.access, board.report, profile?.hostKey)
  return {
    network,
    activate,
    profile,
    refresh,
    deferRefresh,
    syncing,
    busy,
    error,
    updateGuest,
    power,
    activity,
    setActivity,
    project,
  }
}
export type Host = ReturnType<typeof useHost>

export function RefreshHost({ host, library }: { host: Host; library: Library }) {
  const { notify } = useUI()
  const { profile, busy } = host
  if (!profile) return null
  return (
    <>
      <button
        className="secondary"
        aria-busy={busy}
        disabled={busy || library.busy}
        onClick={() => void host.refresh(profile, notify)}
      >
        <RefreshCw size={15} />
        {busy ? l('Lecture…', 'Reading…') : l('Actualiser par SSH', 'Refresh over SSH')}
      </button>
      {busy && <InventoryProgress compact />}
    </>
  )
}
