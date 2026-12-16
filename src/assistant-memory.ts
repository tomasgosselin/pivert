import { useEffect, useRef, useState } from 'react'
import type { MemoryTurn, Proposal, Thread } from './assistant-data.ts'
import { failure, memory, memoryScope, type MemoryChange } from './chatgpt.ts'
import { l } from './locale.ts'

export type DisplayTurn = MemoryTurn & {
  plan?: Proposal | null
  legend?: string[]
  observations?: import('./Pili.tsx').Observation[]
}
type LocalThread = Omit<Thread, 'turns'> & { turns: DisplayTurn[] }
const empty: LocalThread = { turns: [] }

function reconcile(prev: LocalThread, next: Thread): LocalThread {
  if (prev.active !== next.active) return next
  if (prev.revision === next.revision && !!prev.outputOnly === !!next.outputOnly) return prev
  // Keep the local, non-persistent details only for the matching chat.
  const byTime = new Map(prev.turns.map((t) => [t.at, t]))
  const turns = next.turns.map((t) => {
    const saved = byTime.get(t.at)
    // Only this window's own exchanges carry those details. Elsewhere, the final
    // reply must replace the one saved with the operation outcome.
    return saved?.observations && saved.question === t.question && saved.sharing === t.sharing
      ? saved
      : t
  })
  return { ...next, turns }
}

export function useMemory(label: string, version?: string, searchArchives = false) {
  const [thread, set] = useState(empty)
  const [past, setPast] = useState<{ scope: string; revision?: string; turns: MemoryTurn[] }>()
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

  // Only load the text of other chats for the explicit local similarity search.
  useEffect(() => {
    setPast(undefined)
    if (!searchArchives || !scope || !version || !thread.archived?.length) return
    let cancelled = false
    const revision = thread.revision
    void memory(version, scope, 'archives', undefined, revision)
      .then(({ turns }) => {
        if (!cancelled) setPast({ scope, revision, turns })
      })
      .catch((e) => {
        if (!cancelled) fail(failure(e))
      })
    return () => {
      cancelled = true
    }
  }, [scope, version, searchArchives, thread.revision, thread.archived?.length])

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
        set((prev) => reconcile(prev, next))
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

  async function change(action: MemoryChange, id?: string) {
    if (loading) return false
    if (!scope || !version) {
      set(empty)
      return true
    }
    const request = ++serial.current
    load(true)
    try {
      const next = await memory(version, scope, action, id, thread.revision)
      if (request !== serial.current) return false
      set((prev) => (action === 'delete' ? reconcile(prev, next) : next))
      channel.current?.postMessage('changed')
      fail('')
      return true
    } catch (e) {
      if (request === serial.current) {
        fail(failure(e))
        void refresh.current()
      }
      return false
    } finally {
      if (request === serial.current) load(false)
    }
  }
  function append(turn: DisplayTurn, revision?: string) {
    serial.current++
    set((prev) => {
      // A reload may already have read the exchange saved with its outcome.
      // Keep one copy, with the details only this window has.
      const turns = [...prev.turns.filter((t) => t.at !== turn.at), turn]
      return { ...prev, outputOnly: false, revision: revision ?? prev.revision, turns }
    })
    if (revision) {
      channel.current?.postMessage('changed')
      // Another tab may already have cleared or advanced this thread
      // between the server saving the reply and the end of our stream.
      void refresh.current()
    }
  }
  return {
    ...thread,
    archived: thread.archived ?? [],
    past:
      searchArchives && past && past.scope === scope && past.revision === thread.revision
        ? past.turns
        : [],
    scope,
    loading,
    error,
    change,
    append,
    refresh,
  }
}
