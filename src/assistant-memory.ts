import { useEffect, useRef, useState } from 'react'
import { maxTurns, type MemoryTurn, type Proposal } from './assistant-data.ts'
import { failure, memory, memoryScope } from './chatgpt.ts'
import { l } from './locale.ts'

export type DisplayTurn = MemoryTurn & {
  plan?: Proposal | null
  legend?: string[]
  observations?: import('./Astra.tsx').Observation[]
}
type LocalThread = { start: number; turns: DisplayTurn[]; revision?: string }
const empty: LocalThread = { start: 0, turns: [] }

export function useMemory(label: string, version?: string) {
  const [thread, set] = useState(empty)
  const [scope, select] = useState<string>()
  const [loading, load] = useState(false)
  const [error, fail] = useState('')
  const serial = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)
  const refresh = useRef(() => {})
  useEffect(() => {
    const request = ++serial.current
    set(empty)
    select(undefined)
    fail('')
    load(!!version)
    if (!version) return
    void memoryScope(label)
      .then(async (key) => {
        const current = await memory(version, key, 'read')
        if (request === serial.current) {
          set(current)
          select(key)
        }
      })
      .catch(() => {
        if (request === serial.current)
          fail(
            l(
              'Mémoire indisponible. Les prochains échanges resteront dans cette fenêtre.',
              'Memory unavailable. New messages will stay in this window.',
            ),
          )
      })
      .finally(() => {
        if (request === serial.current) load(false)
      })
    return () => {
      serial.current++
    }
  }, [label, version])

  useEffect(() => {
    if (!scope || !version) return
    // Send invalidations only. Each window must read its own scope with the
    // current HttpOnly session. No chat, grants or plan tokens on the channel.
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pivert.memory') : null
    channel.current = bus
    let generation = 0
    const reload = async () => {
      const request = ++generation
      const before = serial.current
      try {
        const next = await memory(version, scope, 'read')
        if (request !== generation || before !== serial.current) return
        set((prev) => {
          if (prev.revision === next.revision) return prev
          const turns = next.turns.map(
            (t) =>
              prev.turns.find(
                (p) => p.at === t.at && p.question === t.question && p.sharing === t.sharing,
              ) ?? t,
          )
          return { ...next, turns }
        })
      } catch (e) {
        if (request === generation && before === serial.current) fail(failure(e))
      }
    }
    refresh.current = reload
    if (bus) bus.onmessage = reload
    window.addEventListener('focus', reload)
    return () => {
      generation++
      refresh.current = () => {}
      channel.current = null
      bus?.close()
      window.removeEventListener('focus', reload)
    }
  }, [scope, version])

  async function change(action: 'new' | 'clear' | 'clearAll') {
    if (loading) return false
    if (!scope || !version) {
      set(empty)
      return true
    }
    const request = ++serial.current
    load(true)
    try {
      const next = await memory(version, scope, action)
      if (request !== serial.current) return false
      set(next)
      channel.current?.postMessage('changed')
      fail('')
      return true
    } catch (e) {
      if (request === serial.current) fail(failure(e))
      return false
    } finally {
      if (request === serial.current) load(false)
    }
  }
  function append(turn: DisplayTurn, revision?: string) {
    serial.current++
    set((prev) => {
      const turns = [...prev.turns, turn]
      if (turn.at === prev.turns.at(-1)?.at && revision && prev.revision === revision) return prev
      return {
        revision: revision ?? prev.revision,
        turns: turns.slice(-maxTurns),
        start: Math.max(0, prev.start - Math.max(0, turns.length - maxTurns)),
      }
    })
    if (revision) {
      channel.current?.postMessage('changed')
      // Another tab may already have cleared or advanced this thread
      // between the server saving the reply and the end of our stream.
      void refresh.current()
    }
  }
  return { ...thread, scope, loading, error, change, append, refresh }
}
