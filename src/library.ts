import { sample, type Point } from './timeline.ts'
import { l } from './locale.ts'
import { advance, conflict, ensure, normalizeProject, type Project } from './projects.ts'

export const offline =
  location.protocol === 'file:' ||
  document.querySelector('meta[name="pivert-offline"]') !== null ||
  import.meta.env.DEV
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    headers: { 'X-PVE-Request': 'local', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 409) throw conflict()
  if (!res.ok)
    throw new Error(
      l('Opération refusée ou service indisponible.', 'Request denied or service unavailable.'),
    )
  return res.json()
}

// Each write compares and updates the head in a single transaction across tabs.
function local<T>(
  write: boolean,
  action: (heads: IDBObjectStore, history: IDBObjectStore) => Promise<T>,
) {
  return new Promise<T>((resolve, reject) => {
    const req = indexedDB.open('pivert-projects', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('heads', { keyPath: 'id' })
      req.result.createObjectStore('history', { keyPath: ['id', 'rev'] })
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['heads', 'history'], write ? 'readwrite' : 'readonly')
      db.close()
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error)
      action(tx.objectStore('heads'), tx.objectStore('history'))
        .then((value) => {
          result = value
        })
        .catch((e) => {
          reject(e)
          try {
            tx.abort()
          } catch {
            /* Already aborted by IndexedDB. */
          }
        })
    }
  })
}
function read<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  })
}
const range = (id: string, to = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound([id, 0], [id, to])
export async function insertDemo(fleet: Project[][]) {
  ensure(offline)
  return local(true, async (heads, history) => {
    ensure((await read(heads.count())) === 0)
    for (const revisions of fleet) {
      for (const row of revisions) history.add(row)
      heads.add(revisions.at(-1)!)
    }
  })
}
export const listProjects = async () =>
  offline
    ? local(false, async (heads) =>
        (await read(heads.getAll())).map(normalizeProject).sort((a, b) => b.saved - a.saved),
      )
    : api<Project[]>('projects')
export const versions = async (id: string) =>
  offline
    ? local(false, async (_, history) => (await read(history.getAll(range(id)))).reverse().map(sample))
    : api<Point[]>('projects/' + id)
export const loadVersion = async (id: string, rev: number) =>
  offline
    ? local(false, async (_, history) => normalizeProject(await read(history.get([id, rev]))))
    : api<Project>('projects/' + id + '/' + rev)
export async function saveProject(input: Project) {
  const p = normalizeProject(input)
  if (!offline) return api<Project>('projects', 'POST', p)
  return local(true, async (heads, history) => {
    const latest = await read(heads.get(p.id))
    const next = advance(p, latest?.rev ?? 0)
    heads.put(next)
    history.add(next)
    if (next.rev > next.keep) history.delete(range(p.id, next.rev - next.keep))
    return next
  })
}
export async function removeProject(p: Project) {
  if (!offline) return api('projects/' + p.id + '/' + p.rev, 'DELETE')
  return local(true, async (heads, history) => {
    ensure(p.rev > 0)
    if ((await read(heads.get(p.id)))?.rev !== p.rev) throw conflict()
    heads.delete(p.id)
    history.delete(range(p.id))
  })
}
