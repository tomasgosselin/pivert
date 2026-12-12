import { useEffect, useState, createContext, type ReactNode } from 'react'
import { l } from './locale.ts'
import { api } from './library.ts'
import { capabilities, offline } from './runtime.ts'
import { Notice, Wordmark } from './ui.tsx'

type Session = {
  locked?: boolean
  remaining?: number
  sso?: boolean
  server: boolean
  localAI?: boolean
  user: { name: string; role: string; proxy?: boolean } | null
}
export const UserContext = createContext<Session['user']>(null)
export const RuntimeContext = createContext(capabilities(true))
export function Gate({ children }: { children: ReactNode }) {
  const [session, set] = useState<Session>()
  const [error, warn] = useState(location.hash === '#sso-failed')
  const [busy, block] = useState(false)
  useEffect(() => {
    if (offline) return
    const check = () =>
      api<Session>('session')
        .then((s) => {
          set(s)
          if (s.user) warn(false)
        })
        .catch(() => warn(true))
    void check()
    const timer = setInterval(() => void check(), 60000)
    return () => clearInterval(timer)
  }, [])
  const runtime = capabilities(offline, !!session?.server, !!session?.localAI)
  if (session?.locked)
    return (
      <main className="pv-login">
        <section className="panel store">
          <h1>
            <Wordmark />
          </h1>
          <h2>{l('Ouvre le lien privé du lanceur', 'Open your private launch link')}</h2>
          <p>
            {l(
              'Utilise le lien affiché par Start.cmd ou pnpm start sur ce poste. Il change à chaque démarrage du serveur.',
              'Use the link printed by Start.cmd or pnpm start on this computer. It changes each time the server starts.',
            )}
          </p>
        </section>
      </main>
    )
  if (offline || (session && !session.server))
    return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>
  if (session?.user)
    return (
      <>
        <div className="pv-user">
          {session.remaining != null && session.remaining <= 10 * 60000 && (
            <strong role="alert" className="danger">
              {l('Enregistre ta carte. Fin de session dans ', 'Save your map. Session ends in ')}
              {Math.ceil(session.remaining / 60000)} min.
            </strong>
          )}
          <b>{session.user.name}</b> · {session.user.role}
          {!session.user.proxy && (
            <button
              className="link"
              onClick={async () => {
                await api('session/logout', 'POST')
                location.reload()
              }}
            >
              {l('Déconnexion', 'Sign out')}
            </button>
          )}
        </div>
        <UserContext.Provider key={session.user.name + '/' + session.user.role} value={session.user}>
          <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>
        </UserContext.Provider>
      </>
    )
  return (
    <main className="pv-login">
      <form
        className="panel pv-stack"
        onSubmit={async (e) => {
          e.preventDefault()
          warn(false)
          block(true)
          const data = Object.fromEntries(new FormData(e.currentTarget))
          try {
            set(await api<Session>('session/login', 'POST', data))
          } catch {
            warn(true)
          } finally {
            block(false)
          }
        }}
      >
        <h1>
          <Wordmark />
        </h1>
        {session?.sso && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={async () => {
              block(true)
              try {
                const response = await api<{ url: string }>('session/oidc/start', 'POST')
                location.assign(response.url)
              } catch {
                block(false)
                warn(true)
              }
            }}
          >
            {l('Connexion unique', 'Single sign-on')} · OpenID Connect
          </button>
        )}
        <label>
          {l('Compte', 'Account')}
          <input required name="name" autoComplete="username" />
        </label>
        <label>
          {l('Mot de passe', 'Password')}
          <input required type="password" name="password" autoComplete="current-password" />
        </label>
        <label>
          {l('Code à deux facteurs, si activé', 'Two-factor code, if enabled')}
          <input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" />
        </label>
        {error && (
          <Notice error>
            {l(
              'Connexion impossible. Vérifie le compte, le code et la disponibilité du serveur.',
              'Sign-in failed. Check account, code and server availability.',
            )}
          </Notice>
        )}
        <button type="submit" className="primary" disabled={!session || busy}>
          {l('Se connecter', 'Sign in')}
        </button>
      </form>
    </main>
  )
}
