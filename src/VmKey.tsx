import { useState } from 'react'
import { CheckCircle2, Plug, RefreshCw } from 'lucide-react'
import { GuestKey, Unlock, type KeyActions } from './GuestKey.tsx'
import { l } from './locale.ts'
import type { Vault } from './service.ts'
import { OpnAccessForm } from './OpnAccessForm.tsx'

export type AgentReading = {
  qga: {
    digest: string
    enabled: boolean
    status: 'disabled' | 'stopped' | 'pending' | 'unreachable' | 'ready' | 'unknown'
  }
  vault: Vault
  service?: 'running' | 'configured'
}

export function VmKey({
  binding,
  testing,
  appliance,
  running,
  reading,
  operation,
  refresh,
  change,
  clearFeedback,
}: KeyActions & {
  appliance: boolean
  running: boolean
  reading?: AgentReading
  operation: string
  refresh: () => void
  change: (action: string, data: object, description: string) => void
}) {
  const [setup, showSetup] = useState(false)
  const [choice, selectOpn] = useState<boolean>()
  const [router, selectRouter] = useState('')
  const { qga, vault } = reading ?? {}
  const profile =
    vault?.saved.find((v) => v.id === router) ??
    (!router && vault?.saved.length === 1 ? vault.saved[0] : undefined)
  const ready = qga?.enabled && qga.status === 'ready'
  const opn = choice ?? (appliance && (!!profile || !ready))
  const pending = qga?.status === 'pending'
  const progress =
    operation === 'agentStatus'
      ? l('Vérification de la configuration et de l’agent…', 'Checking configuration and agent…')
      : operation === 'enableAgent'
        ? l('Activation dans Proxmox…', 'Enabling in Proxmox…')
        : operation === 'opnAgent'
          ? l(
              'Vérification du pare-feu, installation et démarrage du service…',
              'Checking firewall, installing and starting the service…',
            )
          : ''
  function requirement() {
    if (progress) return progress
    if (!running) return l('Démarre la VM pour ajouter la clé.', 'Start the VM to add the key.')
    if (!qga || !vault)
      return l(
        'Actualise la fiche pour vérifier les méthodes disponibles.',
        'Refresh to check available methods.',
      )
    if (opn) {
      if (profile) return ''
      if (!vault.count)
        return l(
          'Aucun profil API OPNsense. Enregistre un accès ici pour ajouter la clé sans QEMU.',
          'No OPNsense API profile. Save API access here to add the key without QEMU.',
        )
      if (!vault.saved.length)
        return l(
          'Déverrouille le coffre pour utiliser l’API OPNsense.',
          'Unlock the vault to use the OPNsense API.',
        )
      return l('Choisis le profil API de ce pare-feu.', 'Choose the API profile for this firewall.')
    }
    if (!qga.enabled)
      return l(
        'Active QEMU Guest Agent dans Proxmox pour ajouter la clé.',
        'Enable QEMU Guest Agent in Proxmox to add the key.',
      )
    if (pending)
      return l(
        'Éteins puis démarre la VM pour appliquer la modification. Vérifie ensuite l’agent.',
        'Shut down and start the VM to apply the change, then check the agent.',
      )
    if (qga.status === 'unknown')
      return l(
        'Configuration active indisponible. Vérifie les droits de lecture du nœud puis actualise la fiche.',
        'Active configuration unavailable. Check node permissions and refresh.',
      )
    if (!ready)
      return l(
        'QEMU ne répond pas. Démarre son service dans la VM puis clique sur « Vérifier l’agent ».',
        'QEMU is not responding. Start its service in the VM, then click “Check agent”.',
      )
    return ''
  }
  const blocked = requirement()
  const alternative = opn ? ready : appliance && !!profile
  const apiStatus = !vault
    ? ''
    : !vault.count
      ? l(' · accès à enregistrer', ' · setup required')
      : !vault.saved.length
        ? l(' · coffre verrouillé', ' · vault locked')
        : ''
  const state = {
    disabled: l('Désactivé dans Proxmox', 'Disabled in Proxmox'),
    stopped: l(
      'Activé dans Proxmox · VM à l’arrêt ou en pause',
      'Enabled in Proxmox · VM stopped or paused',
    ),
    pending: l('Activé au prochain démarrage complet', 'Enabled at next cold start'),
    ready: l('L’agent répond', 'Agent responding'),
    unknown: l('Configuration active indisponible', 'Active configuration unavailable'),
    unreachable: l(
      'Activé dans Proxmox, aucune réponse de la VM',
      'Enabled in Proxmox, no response from the VM',
    ),
  }
  return (
    <>
      <section className="adm-stack guest-agent" aria-label="QEMU Guest Agent">
        <div className="split">
          <div className="adm-stack" role="status">
            <strong>QEMU Guest Agent</strong>
            <small className={ready ? 'agent-ready' : undefined}>
              {ready && <CheckCircle2 size={14} />}
              {progress ||
                (qga
                  ? !qga.enabled
                    ? state.disabled
                    : state[qga.status]
                  : l('État à vérifier', 'Status unknown'))}
            </small>
          </div>
          <div className="actions">
            {qga && !qga.enabled && (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  change(
                    'enableAgent',
                    { digest: qga.digest },
                    l(
                      'Activer QEMU Guest Agent dans Proxmox. PiVErt ne redémarrera pas la VM.',
                      'Enable QEMU Guest Agent in Proxmox. PiVErt will not restart the VM.',
                    ),
                  )
                }
              >
                <Plug size={15} />
                {l('Activer dans Proxmox', 'Enable in Proxmox')}
              </button>
            )}
            <button type="button" className="secondary" onClick={refresh}>
              <RefreshCw size={14} />
              {l('Vérifier l’agent', 'Check agent')}
            </button>
          </div>
        </div>
        {pending && appliance && (
          <small>
            {l(
              'Prévois un accès de secours avant d’éteindre puis de démarrer le pare-feu. Le réseau pourrait être coupé.',
              'Arrange backup access before shutting down and starting the firewall. Your network may be interrupted.',
            )}
          </small>
        )}
        {!appliance && !opn && qga?.status === 'unreachable' && (
          <small>
            {l(
              'Dans la VM Linux, vérifie que le paquet qemu-guest-agent est installé et son service démarré, puis vérifie à nouveau.',
              'Check that qemu-guest-agent is installed and running in the Linux VM, then check again.',
            )}
          </small>
        )}
        <div className="adm-grid">
          <label>
            {l('Méthode d’ajout de la clé', 'Key installation method')}
            <select
              value={opn ? 'opnsense' : 'vm'}
              onChange={(e) => {
                selectOpn(e.target.value === 'opnsense')
                clearFeedback()
              }}
            >
              <option value="vm">
                QEMU Guest Agent{qga && !ready && l(' · indisponible', ' · unavailable')}
              </option>
              <option value="opnsense">OPNsense · API{apiStatus}</option>
            </select>
          </label>
          {opn &&
            vault &&
            (vault.saved.length ? (
              <label>
                {l('Profil API OPNsense', 'OPNsense API profile')}
                <select
                  value={profile?.id ?? ''}
                  onChange={(e) => {
                    selectRouter(e.target.value)
                    clearFeedback()
                  }}
                >
                  <option value="" disabled>
                    {l('Choisir le pare-feu', 'Choose the firewall')}
                  </option>
                  {vault.saved.map((v) => (
                    <option value={v.id} key={v.id}>
                      {v.origin}
                    </option>
                  ))}
                </select>
              </label>
            ) : !vault.count ? (
              <button
                type="button"
                className="secondary"
                aria-expanded={setup}
                onClick={() => showSetup(!setup)}
              >
                {setup
                  ? l('Masquer la connexion', 'Hide connection')
                  : l('Enregistrer un accès API OPNsense', 'Save OPNsense API access')}
              </button>
            ) : (
              <Unlock done={refresh} />
            ))}
        </div>
        {!opn && appliance && ready && (
          <small>
            {l(
              'QEMU écrit dans le fichier de clés. Pour conserver la clé dans la configuration OPNsense, utilise son API.',
              'QEMU writes to the key file. Use the OPNsense API to store the key in the firewall configuration.',
            )}
          </small>
        )}
        {opn && setup && vault && !vault.count && (
          <OpnAccessForm
            saveOnly
            initial={vault}
            loading={operation === 'access'}
            setLoading={testing}
            done={(id) => {
              selectRouter(id)
              showSetup(false)
              refresh()
            }}
          />
        )}
        {opn && reading?.service === 'running' && !ready && (
          <small>
            {l(
              'OPNsense indique que son service est en marche. La réponse de la VM reste à vérifier côté Proxmox.',
              'OPNsense reports the service is running. Proxmox has not confirmed the agent response.',
            )}
          </small>
        )}
        {opn && reading?.service === 'configured' && !ready && (
          <small>
            {l(
              'Service activé dans OPNsense. Son démarrage n’a pas été confirmé.',
              'Service enabled in OPNsense. Startup was not confirmed.',
            )}
          </small>
        )}
        {opn && qga?.enabled && profile && running && !ready && !reading?.service && (
          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={() =>
                change(
                  'opnAgent',
                  { digest: qga.digest, router: profile.id },
                  profile.origin +
                    '\n' +
                    l(
                      'Installer os-qemu-guest-agent si nécessaire, activer et démarrer son service dans OPNsense. Le pare-feu ne sera pas redémarré.',
                      'Install os-qemu-guest-agent if needed, enable and start its service in OPNsense. The firewall will not restart.',
                    ),
                )
              }
            >
              <Plug size={15} />
              {l('Installer et activer dans OPNsense', 'Install and enable in OPNsense')}
            </button>
          </div>
        )}
      </section>
      <GuestKey
        binding={binding}
        testing={testing}
        clearFeedback={clearFeedback}
        suggestedHost={opn && profile ? new URL(profile.origin).hostname : undefined}
        canReadAddresses={!!ready}
        method={opn ? 'opnsense' : 'vm'}
        blocked={blocked}
        alternative={
          blocked &&
          alternative &&
          running &&
          !progress && (
            <button
              type="button"
              className="link"
              onClick={() => {
                selectOpn(!opn)
                clearFeedback()
              }}
            >
              {opn
                ? l('Utiliser QEMU Guest Agent', 'Use QEMU Guest Agent')
                : l('Utiliser l’API OPNsense', 'Use OPNsense API')}
            </button>
          )
        }
        submit={(account, publicKey, label) => {
          if (blocked) return
          change(
            opn ? 'opnKey' : 'authorize',
            { account, publicKey, ...(opn ? { router: profile?.id, digest: qga?.digest } : {}) },
            (opn ? profile?.origin + '\n' : '') +
              l('Autoriser cette clé SSH pour ', 'Authorize this SSH key for ') +
              account +
              '\n' +
              label,
          )
        }}
      />
    </>
  )
}
