import { useCallback, useEffect, useRef, useState } from 'react'
import { launched, privateRequest } from './ssh-client.ts'

type Release = {
  latest: string | null
  installed?: boolean
  available?: boolean
  desktop?: boolean
  installer?: boolean
  sha256?: string
}
type UpdateBridge = {
  postMessage: (message: string) => void
  addEventListener: (type: 'message', handler: (e: MessageEvent) => void) => void
  removeEventListener: (type: 'message', handler: (e: MessageEvent) => void) => void
}

const interval = 30 * 60 * 1000

// The navigation badge and the update page share the same release metadata.
// Only a user click on the update page can start the native installer.
export function useUpdates(enabled: boolean) {
  const bridge = (window as Window & { chrome?: { webview?: UpdateBridge } }).chrome?.webview
  const [busy, work] = useState(false)
  const [error, warn] = useState(false)
  const [release, set] = useState<Release>()
  const [stage, report] = useState('')
  const integrated = !!bridge && !!release?.installed
  const installing = stage === 'installing' || /^\d+$/.test(stage)
  const automatic = integrated && release?.installer && release?.sha256
  useEffect(() => {
    const progress = (event: MessageEvent) => {
      if (typeof event.data === 'string' && event.data.startsWith('update:')) report(event.data.slice(7))
    }
    bridge?.addEventListener('message', progress)
    return () => bridge?.removeEventListener('message', progress)
  }, [bridge])
  function install() {
    if (!bridge || !automatic || installing || busy) return
    report('0')
    try {
      bridge.postMessage('update:' + release.latest + ':' + release.sha256)
    } catch {
      report('failed')
    }
  }
  const checking = useRef(false)
  const nextCheck = useRef(0)
  const check = useCallback(
    async (silent = false) => {
      if (!launched || !enabled || installing || checking.current) return
      if (silent && Date.now() < nextCheck.current) return
      checking.current = true
      nextCheck.current = Date.now() + interval
      work(true)
      if (!silent) {
        report('')
        warn(false)
      }
      try {
        const current = await privateRequest<Release>('updates', {})
        set(current)
        warn(false)
      } catch {
        nextCheck.current = Date.now() + 5 * 60 * 1000
        if (!silent) {
          set(undefined)
          warn(true)
        }
      } finally {
        checking.current = false
        work(false)
      }
    },
    [enabled, installing],
  )
  useEffect(() => {
    if (!enabled || !bridge || !launched || installing) return
    const refresh = () => {
      if (!document.hidden && navigator.onLine) void check(true)
    }
    refresh()
    const timer = window.setInterval(refresh, 60 * 1000)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, bridge, installing, check])
  const available = enabled && release?.available && release.desktop ? release.latest : null
  return { available, release, busy, error, stage, automatic, installing, install, check: () => check() }
}
export type UpdatesState = ReturnType<typeof useUpdates>
