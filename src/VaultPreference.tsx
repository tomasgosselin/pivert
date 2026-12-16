import { l } from './locale.ts'
import { useUI } from './ui.tsx'

export function VaultPreference({ hint = false }: { hint?: boolean }) {
  const { canPersist } = useUI()
  if (!canPersist && !hint) return null
  if (!canPersist)
    return (
      <small>
        {l(
          'Le coffre commun à SSH et OPNsense se verrouille après 10 minutes d’inactivité.',
          'The shared SSH and OPNsense vault locks after 10 minutes of inactivity.',
        )}
      </small>
    )
  return (
    <label className="adm-check">
      <input type="checkbox" name="persist" defaultChecked />
      {l(
        'Rouvrir le coffre SSH et OPNsense avec mon compte Windows',
        'Reopen the SSH and OPNsense vault with my Windows account',
      )}
    </label>
  )
}

export function vaultFields(data: FormData) {
  return { password: data.get('password'), persist: data.has('persist') }
}
