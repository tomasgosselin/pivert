import { useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, RefreshCw, SquareTerminal, Unplug, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { l } from './locale.ts'
import { Notice } from './ui.tsx'
import { privateResponse, sshMessage, type ReadProfile } from './ssh-client.ts'
import type { Guest } from './exploration.ts'
import './terminal.css'

export default function TerminalWindow({
  profile,
  guest,
  close,
}: {
  profile: ReadProfile
  guest?: Guest
  close: () => void
}) {
  const view = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [max, maximize] = useState(false)
  const [attempt, retry] = useState(0)
  const [status, set] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [error, fail] = useState('')
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  useEffect(() => {
    const el = view.current!
    const ctrl = new AbortController()
    const { signal } = ctrl
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: 'Consolas, "Liberation Mono", monospace',
      fontSize: 15,
      scrollback: 3000,
      disableStdin: true,
      theme: {
        background: '#091216',
        foreground: '#e1f4ef',
        cursor: '#53efb8',
        selectionBackground: '#285d59',
      },
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(el)
    fit.fit()
    const observer = new ResizeObserver(() => fit.fit())
    observer.observe(el)
    let queue = Promise.resolve()
    function stopped(code?: string) {
      if (signal.aborted) return
      ctrl.abort()
      terminal.options.disableStdin = true
      set('closed')
      if (code) fail(code)
    }
    async function start() {
      fail('')
      set('connecting')
      const response = await privateResponse(
        'ssh/terminal/open',
        {
          access: profile.access,
          id: guest?.id ?? null,
          cols: terminal.cols,
          rows: terminal.rows,
          confirmed: true,
        },
        signal,
      )
      const token = response.headers.get('X-Pivert-Terminal')
      if (!token || !response.body) throw new Error('terminal')
      if (signal.aborted) return
      const send = (payload: object) => {
        queue = queue
          .then(async () => {
            if (signal.aborted) return
            const r = await privateResponse('ssh/terminal/input', { token, ...payload }, signal)
            await r.text()
          })
          .catch(() => stopped('terminal'))
      }
      terminal.onData((data) => {
        // Split large pastes on Unicode boundaries and preserve input order.
        while (data.length) {
          const n = /[\ud800-\udbff]/.test(data.charAt(8191)) ? 8191 : 8192
          send({ data: data.slice(0, n) })
          data = data.slice(n)
        }
      })
      terminal.onResize(send)
      send({ cols: terminal.cols, rows: terminal.rows })
      terminal.options.disableStdin = false
      set('open')
      terminal.focus()
      const reader = response.body.getReader()
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done) break
        await new Promise<void>((ok) => terminal.write(value, ok))
      }
      stopped()
    }
    void start().catch((e) => stopped(e.message || 'terminal'))
    return () => {
      ctrl.abort()
      observer.disconnect()
      terminal.dispose()
    }
  }, [attempt, guest, profile])
  return (
    <dialog
      className={'ssh-terminal' + (max ? ' expanded' : '')}
      ref={dialog}
      aria-labelledby="ssh-console-title"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => e.preventDefault()}
      onClose={() => {
        if (dialog.current?.isConnected && !dialog.current.open) close()
      }}
    >
      <header className="panel-head">
        <h2 id="ssh-console-title">
          <SquareTerminal size={18} />
          {guest ? 'CT ' + guest.id + ' · ' + guest.name : l('Shell du nœud', 'Node shell')}
        </h2>
        <div className="actions">
          <span role="status" className={'tag ' + (status === 'open' ? 'teal' : 'neutral')}>
            <i />
            {status === 'connecting'
              ? l('Connexion…', 'Connecting…')
              : status === 'open'
                ? l('Connecté', 'Connected')
                : l('Session terminée', 'Disconnected')}
          </span>
          <button
            className="icon-btn"
            aria-label={max ? l('Réduire', 'Restore') : l('Agrandir', 'Maximize')}
            onClick={() => maximize(!max)}
          >
            {max ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button
            className="icon-btn"
            aria-label={l('Fermer la console', 'Close console')}
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
      </header>
      {error && <Notice error>{sshMessage(error)}</Notice>}
      <div ref={view} className="ssh-screen" />
      <footer className="panel-head">
        <code>
          {profile.user}@{profile.host}:{profile.port}
        </code>
        {status === 'closed' ? (
          <button className="secondary" onClick={() => retry(attempt + 1)}>
            <RefreshCw size={15} />
            {l('Reconnecter', 'Reconnect')}
          </button>
        ) : (
          <button className="secondary" onClick={close}>
            <Unplug size={15} />
            {l('Déconnecter', 'Disconnect')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
