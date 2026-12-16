import { tr } from './messages.ts'
import { language } from './locale.ts'
import { useCallback, useContext, useEffect, useState } from 'react'
import { RuntimeContext } from './Gate.tsx'
import { launchHeaders } from './ssh-client.ts'
import type { Thread } from './assistant-data.ts'

export type Session = {
  connected: boolean
  enabled: boolean
  registered: boolean
  email?: string
  version?: string
  pending: boolean
  welcome: boolean
  canRemember: boolean
  persisted: boolean
  error?: string
}
export type Model = { slug: string; label: string }
const modelKey = 'pve-manager.model'
export function preferredModel(models: Model[]) {
  let saved = null
  try {
    saved = localStorage.getItem(modelKey)
  } catch {}
  return (
    models.find((m) => m.slug === saved) ??
    models.find((m) => /\b(mini|nano)\b/i.test(m.label + ' ' + m.slug)) ??
    models[0]
  )
}
export const failure = (e: unknown) =>
  e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : tr('Impossible de joindre le serveur local. Vérifie que le manager est démarré.')

async function call(action: string, data?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/assistant/' + action, {
    method: data ? 'POST' : 'GET',
    headers: {
      'X-PVE-Request': 'local',
      'Content-Type': 'application/json',
      ...(action === 'connect' || action === 'investigate' ? launchHeaders() : {}),
    },
    body: JSON.stringify(data),
    signal,
    redirect: 'error',
  })
  if (!response.headers.get('content-type')?.includes('json'))
    throw Error(tr('Démarre le serveur local avec pnpm start pour activer ChatGPT.'))
  if (!response.ok) throw Error(tr((await response.json()).error || 'Action impossible.'))
  return response
}
async function request<T>(action: string, data?: unknown): Promise<T> {
  return (await call(action, data)).json()
}

export async function memoryScope(label: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(label))
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
export type MemoryChange = 'new' | 'resume' | 'delete' | 'clear' | 'clearAll'
export function memory(
  version: string,
  scope: string,
  action: 'read' | 'archives' | MemoryChange,
  id?: string,
  revision?: string,
) {
  return request<Thread>('memory', { version, scope, action, id, revision })
}

export type SavedTurn = {
  saved?: boolean
  outputSaveFailed?: boolean
  revision?: string
  at: number
  ct?: import('./assistant-data.ts').MemoryTurn['ct']
}
export async function ask(
  data: Record<string, unknown>,
  signal: AbortSignal,
  onText: (chunk: string) => void,
  observe?: (o: import('./Pili.tsx').Observation, turn?: SavedTurn) => void,
) {
  const response = await call(data.live ? 'investigate' : 'ask', data, signal)
  if (!response.body) throw Error(tr('Réponse vide.'))
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    const lines = (buffer + value).split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.observation) observe?.(event.observation, event.turn)
      if (event.error) throw Error(tr(event.error))
      if (event.done) return event as SavedTurn
      if (typeof event.delta === 'string') onText(event.delta)
    }
  }
  throw Error(tr('Réponse interrompue.'))
}

export function useChatGPT(open: boolean) {
  const { chatGPT, offline } = useContext(RuntimeContext)
  const [session, setSession] = useState<Session>()
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [persist, setPersist] = useState(true)
  const [models, setModels] = useState<Model[]>([])
  const [model, choose] = useState('')
  const [retry, refetch] = useState(0)
  const version = session?.version
  const active = chatGPT && session?.enabled
  const pending = session?.pending
  const sync = useCallback(async () => {
    if (!chatGPT) return
    const s = await request<Session>('session')
    setSession(s)
    if (!s.pending) setLink('')
  }, [chatGPT])
  useEffect(() => {
    if (!chatGPT || !open || busy) return
    let stopped = false
    let timeout: number
    let retries = 0
    let polling = false
    async function poll() {
      if (polling) return
      polling = true
      clearTimeout(timeout)
      try {
        const s = await request<Session>('session')
        if (stopped) return
        // A poll can cross the callback response that replaces the session cookie.
        if (link && !s.pending && !s.connected && !s.error && retries++ < 2) {
          timeout = window.setTimeout(poll, 500)
          return
        }
        setSession(s)
        if (!s.pending) setLink('')
        else timeout = window.setTimeout(poll, 600)
        if (s.persisted && !s.pending) timeout = window.setTimeout(poll, 30 * 60 * 1000)
      } catch (e) {
        if (!stopped) setError(failure(e))
      } finally {
        polling = false
      }
    }
    void poll()
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      void poll()
    }
    const channel =
      typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pivert.session') : null
    if (channel) channel.onmessage = () => void poll()
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      stopped = true
      channel?.close()
      window.removeEventListener('focus', resume)
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [open, busy, retry, link, chatGPT])

  useEffect(() => {
    if (!chatGPT || !version || typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('pivert.session')
    channel.postMessage('changed')
    return () => {
      channel.postMessage('changed')
      channel.close()
    }
  }, [version, chatGPT])

  useEffect(() => {
    setModels([])
    choose('')
    if (!active) return
    let stopped = false
    request<{ models: Model[] }>('models', { version, refresh: retry > 0 })
      .then(({ models }) => {
        if (!stopped) {
          setModels(models)
          choose(preferredModel(models).slug)
        }
      })
      .catch((e) => {
        if (!stopped) {
          setError(failure(e))
          void sync().catch(() => {})
        }
      })
    return () => {
      stopped = true
    }
  }, [version, active, sync, retry])

  async function act(action: 'connect' | 'logout' | 'cancel' | 'welcome', other = false) {
    if (!chatGPT || busy) return
    setBusy(true)
    setError('')
    setLink('')
    const desktop = !!(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview
    const tab = action === 'connect' && !desktop ? window.open('about:blank', '_blank') : null
    if (tab) tab.opener = null
    try {
      const result = await request<{ url?: string; revoked?: boolean }>(action, {
        version,
        other,
        remember: persist && !!session?.canRemember,
        language,
      })
      if (result.url) {
        if (new URL(result.url).origin !== 'https://auth.openai.com')
          throw Error(tr('Adresse de connexion invalide.'))
        setLink(result.url)
        if (tab) tab.location.replace(result.url)
        return
      }
      if (result.revoked === false)
        setError(
          tr(
            'Déconnexion locale terminée. Révocation non confirmée. Déconnecte aussi PiVErt dans les paramètres ChatGPT.',
          ),
        )
      if (action === 'logout') setSession(undefined)
      await sync()
    } catch (e) {
      tab?.close()
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return {
    session: chatGPT ? session : undefined,
    chatGPT,
    offline,
    models,
    model,
    choose: (slug: string) => {
      if (!models.some((m) => m.slug === slug)) return
      choose(slug)
      try {
        localStorage.setItem(modelKey, slug)
      } catch {}
    },
    busy,
    persist,
    setPersist,
    pending,
    act,
    link,
    error,
    sync,
    reload: () => {
      setError('')
      refetch((n) => n + 1)
    },
  }
}
