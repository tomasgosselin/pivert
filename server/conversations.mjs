import { randomUUID } from 'node:crypto'
import { PublicError } from './openai.mjs'
import { compatibleSharing, excerpt } from '../src/assistant-data.ts'

// Only the 64-hex context is accepted from a client. Subkeys are resolved
// from its encrypted directory. SSH results stay bound to the same parent
// through every switch, including the original pre-directory thread.
export function conversations(store, key, root) {
  const directory = root + '/chats'
  const index = store.read(key, directory) ?? { active: 'original', archived: [] }
  const location = (id) => (id === 'original' ? root : root + '/' + id)
  const active = () => location(index.active)
  const blank = () => ({ turns: [], start: 0, revision: '' })
  const read = (id) => {
    const saved = store.read(key, location(id))
    if (!saved) throw new PublicError('Cette discussion n’est plus disponible.', 409)
    return saved
  }
  let current
  let thread = store.read(key, active()) ?? blank()
  thread.revision ??= thread.turns.length ? 'legacy-' + thread.turns.at(-1).at : ''
  function summary(id, { turns, legacy }) {
    return {
      id,
      ...(legacy && { legacy: true }),
      title: excerpt(turns[0]?.question ?? '', 120),
      at: turns.at(-1)?.at ?? Date.now(),
      count: turns.length,
    }
  }
  function write() {
    thread.revision = randomUUID()
    store.write(key, active(), thread)
  }
  function saveIndex() {
    store.write(key, directory, index)
  }
  // Older releases stored a single boundary. The prefix has no reliable
  // subdivisions. All surviving SSH rows belong to the still-active suffix.
  if (thread.start > 0) {
    store.transaction(() => {
      const id = randomUUID()
      const turns = thread.turns.splice(0, thread.start)
      const archive = { turns, start: 0, legacy: true, revision: randomUUID() }
      store.write(key, location(id), archive)
      index.archived.unshift(summary(id, archive))
      thread.start = 0
      write()
      saveIndex()
    })
  }
  function switchChat(id, remove = false) {
    const i = index.archived.findIndex((entry) => entry.id === id)
    if ((remove || id !== undefined) && i < 0)
      throw new PublicError('Cette discussion n’est plus disponible dans ce contexte.', 409)
    store.transaction(() => {
      if (i >= 0) index.archived.splice(i, 1)
      if (remove) {
        store.removeThread(key, location(id))
      } else {
        if (thread.turns.length || store.hasOutputs(key, active()))
          index.archived.unshift(summary(index.active, thread))
        else store.removeThread(key, active())
        index.active = id ?? randomUUID()
        thread = id ? read(id) : blank()
      }
      write()
      saveIndex()
    })
  }
  return {
    get location() {
      return active()
    },
    get revision() {
      return thread.revision
    },
    view() {
      return {
        ...thread,
        active: index.active,
        archived: index.archived,
        ...(!thread.turns.length && store.hasOutputs(key, active()) && { outputOnly: true }),
      }
    },
    switchChat,
    archivedTurns() {
      return index.archived.toReversed().flatMap(({ id }) => read(id).turns)
    },
    // One exchange per request. An operation is saved with its outcome, then
    // the final reply completes the same turn.
    save(turn) {
      thread.turns = [...thread.turns.filter((t) => t !== current), turn]
      current = turn
      write()
      return thread.revision
    },
    compatible(mode) {
      return thread.turns.filter((turn) => compatibleSharing(turn.sharing, mode))
    },
  }
}
