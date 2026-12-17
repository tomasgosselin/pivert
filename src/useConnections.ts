import { useEffect, useRef, useState } from 'react'
import { launched, operations, privateRequest, type VaultInfo } from './ssh-client.ts'

// One private launch owns the vault. Remote reads run independently so an
// unreachable firewall never holds up the Proxmox inventory (or vice versa).
export function useConnections(personal: boolean) {
  const enabled = launched && personal
  const [ready, setReady] = useState(false)
  const [canPersist, setCanPersist] = useState(false)
  const [pin, setPin] = useState(false)
  const [error, fail] = useState('')
  const [router, setRouter] = useState({ pending: false, error: '' })
  const generation = useRef(0)
  function resumeFirewall() {
    const request = ++generation.current
    setRouter({ pending: true, error: '' })
    void privateRequest('opnsense/resume', {}).then(
      () => {
        if (request === generation.current) setRouter({ pending: false, error: '' })
      },
      (e) => {
        if (request === generation.current) setRouter({ pending: false, error: e.message })
      },
    )
  }
  useEffect(() => {
    if (!enabled || ready) return
    let active = true
    void privateRequest<VaultInfo & { router: boolean }>('ssh/startup', {})
      .then((result) => {
        if (!active) return
        setCanPersist(!!result.canPersist)
        setPin(!!result.pin)
        if (result.protectionFailed) fail('protection')
        if (result.router) resumeFirewall()
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
      .finally(() => {
        if (active) setReady(true)
      })
    return () => {
      active = false
    }
  }, [enabled, ready])
  useEffect(() => {
    function changed(event: Event) {
      const { path, result } = (event as CustomEvent).detail
      if (['ssh/unlock', 'ssh/create', 'ssh/lock', 'ssh/pin'].includes(path)) setPin(!!result.pin)
      if (['ssh/unlock', 'ssh/create', 'ssh/lock'].includes(path))
        fail(result.protectionFailed ? 'protection' : '')
      if (path === 'ssh/unlock' && result.router) resumeFirewall()
      if (['opnsense/connect', 'opnsense/disconnect', 'opnsense/forget', 'ssh/lock'].includes(path)) {
        generation.current++
        setRouter({ pending: false, error: '' })
      }
    }
    const removed = () => setPin(false)
    operations.addEventListener('access', changed)
    operations.addEventListener('pin-removed', removed)
    return () => {
      operations.removeEventListener('access', changed)
      operations.removeEventListener('pin-removed', removed)
    }
  }, [])
  return { starting: enabled && !ready, ready: enabled && ready, error, router, canPersist, pin }
}
