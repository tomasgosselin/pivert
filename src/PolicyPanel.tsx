import { useState, useContext } from 'react'
import { ShieldCheck } from 'lucide-react'
import { UserContext } from './Gate.tsx'
import { Notice, Shell } from './ui.tsx'
import { defaults, normalizePolicy } from './compliance.ts'
import { audit } from './timeline.ts'
import type { Project } from './projects.ts'
import { l } from './locale.ts'
import { saveProject } from './library.ts'

export function Compliance({ p, refresh }: { p: Project; refresh: (p: Project) => void }) {
  const [show, toggle] = useState(false)
  const [policy, set] = useState(p.policy ?? defaults)
  const [error, warn] = useState('')
  const user = useContext(UserContext)
  const issues = audit(p.board, p)
  const submit = async () => {
    if (user?.role === 'reader') return
    try {
      refresh(await saveProject({ ...p, policy: normalizePolicy(policy) }))
      toggle(false)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <>
      <button
        className="link"
        onClick={() => {
          set(p.policy ?? defaults)
          warn('')
          toggle(true)
        }}
      >
        <ShieldCheck size={15} />
        Audit · {issues.length}
      </button>
      {show && (
        <Shell
          wide
          title={l('Audit de configuration', 'Configuration audit')}
          kicker={p.name + ' · r' + p.rev}
          onClose={() => toggle(false)}
        >
          <div className="pv-stack">
            <Notice>
              {l(
                'Les constats portent sur les données disponibles. Aucun résultat ne garantit à lui seul la conformité.',
                'Checks cover available data. Findings alone cannot guarantee compliance.',
              )}
            </Notice>
            <details>
              <summary>{l('Personnaliser les contrôles', 'Customize checks')}</summary>
              <form
                className="pv-stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  void submit()
                }}
              >
                <fieldset disabled={user?.role === 'reader'} className="pv-fields">
                  <label>
                    {l('VLAN autorisés, vide pour tous', 'Allowed VLANs, blank for all')}
                    <input
                      maxLength={500}
                      placeholder="10,20,30"
                      value={policy.allowedVlans}
                      onChange={(e) => set({ ...policy, allowedVlans: e.target.value })}
                    />
                  </label>
                  <label>
                    {l('Mises à jour en attente tolérées', 'Pending update limit')}
                    <input
                      required
                      type="number"
                      min={0}
                      max={10000}
                      value={policy.maxUpdates}
                      onChange={(e) => set({ ...policy, maxUpdates: Number(e.target.value) })}
                    />
                  </label>
                </fieldset>
                {(['checkAdmins', 'allowUntagged', 'requireFiltering'] as const).map((field, k) => (
                  <label className="pv-check" key={field}>
                    <input
                      disabled={user?.role === 'reader'}
                      type="checkbox"
                      checked={policy[field]}
                      onChange={(e) => set({ ...policy, [field]: e.target.checked })}
                    />
                    {
                      [
                        l(
                          'Revoir les rôles globaux et comptes désactivés',
                          'Review global roles and disabled accounts',
                        ),
                        l('Autoriser les réseaux non tagués', 'Allow untagged networks'),
                        l(
                          'Signaler les données de filtrage inconnues',
                          'Report missing filtering information',
                        ),
                      ][k]
                    }
                  </label>
                ))}
                {error && <Notice error>{error}</Notice>}
                {user?.role !== 'reader' && (
                  <button className="primary">{l('Enregistrer les contrôles', 'Save checks')}</button>
                )}
              </form>
            </details>
            <h3>
              {l('Points à vérifier', 'Review items')} · {issues.length}
            </h3>
            {issues.map((f, k) => (
              <div key={k}>
                <b>
                  {f.name} · {f.evidence}
                </b>
                <p>{f.action}</p>
              </div>
            ))}
          </div>
        </Shell>
      )}
    </>
  )
}
