import { tr } from './messages.ts'
import { language } from './locale.ts'
import { useCallback, useContext, useEffect, useState } from 'react'
import { RuntimeContext } from './Gate.tsx'
import { launchHeaders } from './ssh-client.ts'

export type Session = {
  connected: boolean
  enabled: boolean
  registered: boolean
  email?: string
  version?: string
  pending: boolean
  welcome: boolean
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
      ...(action === 'connect' ? launchHeaders() : {}),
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

export async function ask(data: unknown, signal: AbortSignal, onText: (chunk: string) => void) {
  const response = await call('ask', data, signal)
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
      if (event.error) throw Error(tr(event.error))
      if (event.done) return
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
    async function poll() {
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
        else timeout = window.setTimeout(poll, 1200)
      } catch (e) {
        if (!stopped) setError(failure(e))
      }
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timeout)
    }
  }, [open, busy, retry, link, chatGPT])

  useEffect(() => {
    setModels([])
    choose('')
    if (!active) return
    let stopped = false
    request<{ models: Model[] }>('models', { version })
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
