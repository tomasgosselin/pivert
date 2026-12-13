import { useEffect, useRef, useState } from 'react'
import { maxTurns, type MemoryTurn, type Proposal } from './assistant-data.ts'
import { failure, memory, memoryScope } from './chatgpt.ts'
import { l } from './locale.ts'

export type DisplayTurn = MemoryTurn & {
  plan?: Proposal | null
  legend?: string[]
  ct?: { id: number; name: string }
  observations?: import('./Astra.tsx').Observation[]
}
type LocalThread = { start: number; turns: DisplayTurn[] }
const empty: LocalThread = { start: 0, turns: [] }

export function useMemory(label: string, version?: string) {
  const [thread, set] = useState(empty)
  const [scope, select] = useState<string>()
  const [loading, load] = useState(false)
  const [error, fail] = useState('')
  const serial = useRef(0)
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
      fail('')
      return true
    } catch (e) {
      if (request === serial.current) fail(failure(e))
      return false
    } finally {
      if (request === serial.current) load(false)
    }
  }
  function append(turn: DisplayTurn, fresh: boolean) {
    set((prev) => {
      const turns = [...prev.turns, turn]
      const start = fresh ? prev.turns.length : prev.start
      return {
        turns: turns.slice(-maxTurns),
        start: Math.max(0, start - Math.max(0, turns.length - maxTurns)),
      }
    })
  }
  return { ...thread, scope, loading, error, change, append }
}
