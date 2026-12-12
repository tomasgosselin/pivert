import { useEffect, useState, createContext, type ReactNode } from 'react'
import { l } from './locale.ts'
import { api, offline } from './library.ts'
import { Notice } from './ui.tsx'

type Session = { server: boolean; user: { name: string; role: string; proxy?: boolean } | null }
export const UserContext = createContext<Session['user']>(null)
export function Gate({ children }: { children: ReactNode }) {
  const [session, set] = useState<Session>()
  const [error, warn] = useState(false)
  const [busy, block] = useState(false)
  useEffect(() => {
    if (offline) return
    const check = () =>
      api<Session>('session')
        .then((s) => {
          set(s)
          warn(false)
        })
        .catch(() => warn(true))
    void check()
    const timer = setInterval(() => void check(), 60000)
    return () => clearInterval(timer)
  }, [])
  if (offline || (session && !session.server)) return children
  if (session?.user)
    return (
      <>
        <div className="pv-user">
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
        <UserContext.Provider key={session.user.name} value={session.user}>
          {children}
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
        <h1>Pivert</h1>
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
