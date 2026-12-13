import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { type Board, type Report, withReport } from './exploration.ts'
import { mergeReport } from './projects.ts'
import { sshMessage, sshRequest, sshReport, type ReadProfile } from './ssh-client.ts'
import type { Library } from './useLibrary.tsx'
import { l } from './locale.ts'
import { useUI } from './ui.tsx'

export type Reading = { report: Report; profile?: ReadProfile; gateway?: number }

export function losesNetwork(before: Report, after: Report) {
  return (
    after.guests.length > 0 &&
    before.guests.some((g) => g.ports !== null) &&
    after.guests.every((g) => g.ports === null)
  )
}

export function useHost(library: Library) {
  // A refresh is only possible for this exact reading in this tab. The profile never goes into a project.
  const [reading, remember] = useState<Reading>()
  const { board, update, refreshBoard } = library
  const activate = (next: Reading, merge = false) => {
    const { report, gateway } = next
    if (merge && (report.name !== board.report.name || library.busy)) return false
    const nextBoard: Board = merge
      ? { ...mergeReport({ board }, report), origin: 'ssh' }
      : withReport(report, board, 'ssh')
    if (gateway !== undefined && nextBoard.gateway === undefined) nextBoard.gateway = gateway
    if (merge) refreshBoard(nextBoard)
    else if (!update(nextBoard)) return false
    remember({ report, profile: next.profile })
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
    if (reading && reading.report !== board.report) remember(undefined)
  }, [board.report, reading])
  const profile = reading?.report === board.report ? reading.profile : undefined
  async function refresh(p: ReadProfile, notify: (message: string) => void) {
    const id = ++current.current
    setBusy(true)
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
      const { data, access } = await sshRequest('inventory', p)
      if (!data || current.current !== id) return
      const report = sshReport(data)
      if (report.name !== library.board.report.name) throw new Error('changed')
      if (losesNetwork(library.board.report, report)) throw new Error('report')
      activate({ report, profile: { ...p, access } }, true)
      notify(l('Relevé SSH actualisé', 'SSH inventory refreshed'))
    } catch (e) {
      if (current.current === id) fail(sshMessage((e as Error).message))
    } finally {
      if (current.current === id) setBusy(false)
    }
  }
  return { activate, profile, refresh, busy, error }
}
export type Host = ReturnType<typeof useHost>

export function RefreshHost({ host, library }: { host: Host; library: Library }) {
  const { notify } = useUI()
  const { profile, busy } = host
  if (!profile) return null
  return (
    <button
      className="secondary"
      disabled={busy || library.busy}
      onClick={() => void host.refresh(profile, notify)}
    >
      <RefreshCw size={15} />
      {busy ? l('Lecture…', 'Reading…') : l('Actualiser par SSH', 'Refresh over SSH')}
    </button>
  )
}
