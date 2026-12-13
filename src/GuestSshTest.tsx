import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, Plug } from 'lucide-react'
import type { KeyActions } from './GuestKey.tsx'
import { l } from './locale.ts'
import { privateRequest, sshMessage } from './ssh-client.ts'
import { Notice } from './ui.tsx'

type Endpoint = { host: string; port: number }
type Address = { ip: string; nic: string }
type Reply = { verify: string } | { authenticated: true; fingerprint: string }

function testError(code: string, manual: boolean) {
  if (manual && ['agent', 'missing'].includes(code))
    return l(
      'La clé publique seule ne permet pas de se connecter. Charge la clé correspondante dans ton agent SSH ou déverrouille le coffre.',
      'The matching key must be available in your SSH agent or unlocked vault.',
    )
  const messages: Record<string, string> = {
    nodeTarget: l(
      'Cette adresse et ce port appartiennent à un nœud Proxmox enregistré. Indique ceux de l’instance.',
      'This is a saved Proxmox node. Enter the guest address and port.',
    ),
    endpoint: l(
      'Vérifie l’adresse IPv4 ou le nom DNS et le port SSH.',
      'Check the IPv4 address or DNS name and SSH port.',
    ),
    publicKey: l('Clé publique OpenSSH invalide.', 'Invalid OpenSSH public key.'),
    auth: l(
      'Le serveur SSH a répondu. L’authentification avec ce compte et cette clé a échoué.',
      'The SSH server responded. Authentication failed for this account and key.',
    ),
    connect: l(
      'Connexion SSH impossible depuis ce PC. Vérifie l’adresse, le port, le service SSH et les règles réseau.',
      'Cannot reach SSH from this PC. Check the address, port, SSH service and network rules.',
    ),
    sourceGuest: l(
      'Adresses indisponibles. Saisis l’adresse de l’instance.',
      'Addresses unavailable. Enter the guest address.',
    ),
  }
  return messages[code] ?? sshMessage(code)
}

export function GuestSshTest({
  binding,
  testing,
  account,
  publicKey,
  source,
  suggestedHost,
  canReadAddresses,
}: Pick<KeyActions, 'binding' | 'testing'> & {
  account: string
  publicKey: string
  source: string
  suggestedHost?: string
  canReadAddresses: boolean
}) {
  const panel = useRef<HTMLFormElement>(null)
  const [host, setHost] = useState(suggestedHost ?? '')
  const [port, setPort] = useState('22')
  const [addresses, list] = useState<Address[]>([])
  const [progress, setProgress] = useState('')
  const [verify, challenge] = useState('')
  const [accepted, success] = useState('')
  const [error, warn] = useState('')
  const destination = account + '@' + host.trim() + ':' + port
  const edited = useRef(false)
  const { access, id, kind } = binding
  useEffect(() => {
    let active = true
    void privateRequest<{ endpoint?: Endpoint }>('ssh/guest-endpoint', { access, id, kind })
      .then(({ endpoint }) => {
        if (active && endpoint && !edited.current) {
          setHost(endpoint.host)
          setPort(String(endpoint.port))
        }
      })
      .catch(() => {}) // The user can always enter the endpoint directly.
    return () => {
      active = false
    }
  }, [access, id, kind])
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'nearest' })
  }, [error, verify, accepted, addresses])
  function clear() {
    edited.current = true
    success('')
    warn('')
    challenge('')
  }
  async function run(lookup: boolean) {
    clear()
    testing(true)
    setProgress(
      lookup
        ? l('Lecture des adresses…', 'Reading addresses…')
        : l('Connexion à ', 'Connecting to ') + destination + '…',
    )
    try {
      if (lookup) {
        const { addresses } = await privateRequest<{ addresses: Address[] }>('ssh/service', {
          ...binding,
          action: 'addresses',
        })
        list(addresses)
        if (!addresses.length) throw Error('sourceGuest')
        if (addresses.length === 1) setHost(addresses[0].ip)
        return
      }
      const result = await privateRequest<Reply>('ssh/guest-test', {
        ...binding,
        host: host.trim(),
        port: Number(port),
        account,
        publicKey,
        method: source,
        hostKey: verify || undefined,
      })
      if ('verify' in result) challenge(result.verify)
      else if (result.authenticated) success(result.fingerprint)
    } catch (e) {
      warn(testError((e as Error).message, source === 'manual'))
    } finally {
      setProgress('')
      testing(false)
    }
  }
  function connect(e: FormEvent) {
    e.preventDefault()
    if (!progress && !verify) void run(false)
  }
  return (
    <form className="adm-stack guest-agent" ref={panel} onSubmit={connect} autoComplete="off">
      <small>
        {l(
          'Depuis ce PC, avec la clé choisie. PiVErt se déconnecte dès l’authentification, sans lancer de commande.',
          'From this PC with the selected key. PiVErt disconnects immediately after authentication without running a command.',
        )}
      </small>
      <div className="actions guest-ssh-endpoint">
        <label>
          {l('Adresse de l’instance', 'Guest address')}
          <input
            required
            value={host}
            maxLength={253}
            spellCheck={false}
            placeholder={l('IPv4 ou nom DNS', 'IPv4 or DNS name')}
            onChange={(e) => {
              clear()
              setHost(e.target.value)
            }}
          />
        </label>
        <label>
          {l('Port SSH', 'SSH port')}
          <input
            required
            value={port}
            type="number"
            min={1}
            max={65535}
            onChange={(e) => {
              clear()
              setPort(e.target.value)
            }}
          />
        </label>
        {!verify && (
          <button className="secondary" type="submit">
            <Plug size={15} />
            {l('Se connecter', 'Connect')}
          </button>
        )}
      </div>
      {canReadAddresses && !verify && !accepted && (
        <div className="actions">
          <button className="link" type="button" onClick={() => void run(true)}>
            {l('Relever les adresses IP', 'Get IP addresses')}
          </button>
          {addresses.map(({ ip, nic }) => (
            <button
              type="button"
              key={nic + ip}
              className="secondary"
              onClick={() => {
                clear()
                setHost(ip)
              }}
            >
              {nic} · {ip}
            </button>
          ))}
        </div>
      )}
      {progress && <small role="status">{progress}</small>}
      {verify && (
        <div className="adm-stack">
          <strong>{destination}</strong>
          <span>
            {l(
              'Première connexion. Compare cette empreinte avec la clé hôte SSH dans la console de l’instance.',
              'First connection. Compare this fingerprint with the SSH host key in the guest console.',
            )}
          </span>
          <code>{verify}</code>
          <div className="actions">
            <button type="button" className="primary" onClick={() => void run(false)}>
              {l('Confirmer l’empreinte et tester', 'Confirm fingerprint and test')}
            </button>
            <button type="button" className="secondary" onClick={clear}>
              {l('Annuler', 'Cancel')}
            </button>
          </div>
        </div>
      )}
      {accepted && (
        <div className="adm-stack" role="status">
          <strong className="agent-ready">
            <CheckCircle2 size={16} />
            {l('Connexion SSH confirmée', 'SSH connection confirmed')} · {destination}
          </strong>
          <code>{accepted}</code>
        </div>
      )}
      {error && (
        <Notice error>
          {destination} · {error}
        </Notice>
      )}
    </form>
  )
}
