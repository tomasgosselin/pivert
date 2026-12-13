import { useState } from 'react'
import { CheckCircle2, Plug, RefreshCw } from 'lucide-react'
import { GuestKey, Unlock } from './GuestKey.tsx'
import { l } from './locale.ts'
import type { Vault } from './service.ts'
import { useUI } from './ui.tsx'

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
  appliance,
  running,
  reading,
  operation,
  refresh,
  change,
  clearFeedback,
}: {
  appliance: boolean
  running: boolean
  reading?: AgentReading
  operation: string
  refresh: () => void
  change: (action: string, data: object, description: string) => void
  clearFeedback: () => void
}) {
  const { go } = useUI()
  const [opn, selectOpn] = useState(appliance)
  const [router, selectRouter] = useState('')
  const { qga, vault } = reading ?? {}
  const profile =
    vault?.saved.find((v) => v.id === router) ??
    (!router && vault?.saved.length === 1 ? vault.saved[0] : undefined)
  const ready = qga?.status === 'ready'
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
  const canWrite = running && (opn ? !!profile && !!qga : qga?.enabled !== false && !pending)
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
        {pending && (
          <small>
            {opn
              ? l(
                  'La clé peut être ajoutée par API dès maintenant. Pour l’agent, prévois un accès de secours avant d’éteindre puis de démarrer le pare-feu. Le réseau pourrait être coupé.',
                  'You can add the key via API now. Before shutting down and starting the firewall for the agent, arrange backup access. Your network may be interrupted.',
                )
              : l(
                  'Utilise Éteindre puis Démarrer en haut de cette fiche pour appliquer la modification.',
                  'Use Shut down, then Start at the top of this panel to apply the change.',
                )}
          </small>
        )}
        {!running && (
          <small>
            {l(
              'Démarre la VM pour vérifier son agent et ajouter une clé.',
              'Start the VM to check its agent and add a key.',
            )}
          </small>
        )}
        {!opn && qga?.status === 'unreachable' && (
          <small>
            {l(
              'Dans la VM Linux, vérifie que le paquet qemu-guest-agent est installé et son service démarré, puis vérifie à nouveau.',
              'Check that qemu-guest-agent is installed and running in the Linux VM, then check again.',
            )}
          </small>
        )}
        <div className="adm-grid">
          <label>
            {l('Ajout de la clé', 'Key installation')}
            <select
              value={opn ? 'opnsense' : 'vm'}
              onChange={(e) => {
                selectOpn(e.target.value === 'opnsense')
                clearFeedback()
              }}
            >
              <option value="vm">Linux · QEMU Guest Agent</option>
              <option value="opnsense">OPNsense · API</option>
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
              <button type="button" className="secondary" onClick={() => go('opnsense')}>
                {l('Enregistrer un accès API OPNsense', 'Save OPNsense API access')}
              </button>
            ) : (
              <Unlock done={refresh} />
            ))}
        </div>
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
        method={opn ? 'opnsense' : 'vm'}
        disabled={!canWrite}
        submit={(account, publicKey, label) => {
          if (!canWrite) return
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
