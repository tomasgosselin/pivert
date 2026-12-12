import { overview, sample, type Overview, type Point } from './timeline.ts'
import { l } from './locale.ts'
import { advance, conflict, ensure, normalizeProject, type Project } from './projects.ts'

import { offline } from './runtime.ts'
import { launchHeaders } from './ssh-client.ts'
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    redirect: 'error',
    headers: {
      'X-PVE-Request': 'local',
      'Content-Type': 'application/json',
      ...(path === 'session' ? launchHeaders() : {}),
    },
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
export type Head = Pick<Project, 'id' | 'rev' | 'saved' | 'name'>
export const projectIndex = async (): Promise<Head[]> =>
  offline ? listProjects() : api<Head[]>('projects/index')
export async function latestProject(id: string) {
  const heads = await projectIndex()
  const head = heads.find((p) => p.id === id)
  return head && loadDetail(head)
}
export async function listProjects(previous: Overview[] = []) {
  if (offline)
    return local(false, async (heads) =>
      (await read(heads.getAll()))
        .map(normalizeProject)
        .map(overview)
        .sort((a, b) => b.saved - a.saved),
    )
  if (previous.length) {
    const heads = await api<Head[]>('projects/index')
    const cache = new Map(previous.map((p) => [p.id, p]))
    const changed = heads.filter((h) => {
      const old = cache.get(h.id)
      return old?.rev !== h.rev || old.saved !== h.saved
    })
    if (changed.length <= 4) {
      const updates = await Promise.all(
        changed.map((p) => api<Overview>('projects/' + p.id + '/overview')),
      )
      for (const p of updates) cache.set(p.id, p)
      if (!changed.length && heads.length === previous.length) return previous
      return heads.map((h) => cache.get(h.id)!)
    }
  }
  return api<Overview[]>('projects/overview')
}
export const versions = async (id: string) =>
  offline
    ? local(false, async (_, history) => (await read(history.getAll(range(id)))).reverse().map(sample))
    : api<Point[]>('projects/' + id)
export const loadVersion = async (id: string, rev: number) =>
  offline
    ? local(false, async (_, history) => normalizeProject(await read(history.get([id, rev]))))
    : api<Project>('projects/' + id + '/' + rev)
export async function loadDetail(head: Head) {
  const p = await loadVersion(head.id, head.rev)
  if (p.saved !== head.saved) throw conflict()
  return p
}
export async function loadSelection(heads: Head[]) {
  const results: Project[] = []
  for (let i = 0; i < heads.length; i += 4)
    results.push(...(await Promise.all(heads.slice(i, i + 4).map(loadDetail))))
  return results
}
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
export async function removeProject(p: Pick<Project, 'id' | 'rev'>) {
  if (!offline) return api('projects/' + p.id + '/' + p.rev, 'DELETE')
  return local(true, async (heads, history) => {
    ensure(p.rev > 0)
    if ((await read(heads.get(p.id)))?.rev !== p.rev) throw conflict()
    heads.delete(p.id)
    history.delete(range(p.id))
  })
}
