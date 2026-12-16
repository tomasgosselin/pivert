import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useState, useEffect, useContext, useRef } from 'react'
import { RuntimeContext } from './Gate.tsx'
import { SshAccess } from './ssh-access.tsx'
import { KeyRound, RefreshCw, ShieldCheck } from 'lucide-react'
import { Heading, Notice, Status, useUI } from './ui.tsx'
import { observed } from './exploration.ts'
import {
  launched,
  launchHeaders,
  sshReport,
  type Inventory,
  type ReceiveInventory,
} from './ssh-client.ts'
import { losesNetwork, type Host, type Reading } from './useHost.tsx'
import type { Library } from './useLibrary.tsx'
type Config = { configured: boolean; host?: string; opnsenseVmid?: number }
const memory = (v: number | null) =>
  v == null
    ? '—'
    : (v / 1024 / 1024 / 1024).toLocaleString(tr('fr-FR'), { maximumFractionDigits: 2 }) + tr(' Gio')
const cpu = (v: number | null) => (v == null ? '—' : Math.round(v * 100) + ' %')
async function request(path: string) {
  const res = await fetch('/api/' + path, {
    method: path === 'status' ? 'GET' : 'POST',
    redirect: 'error',
    headers: { 'X-PVE-Request': 'local', ...(path === 'inventory' ? launchHeaders() : {}) },
  })
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Error(tr('Le connecteur nécessite le serveur local de production (pnpm start).'))
  const json = await res.json()
  if (!res.ok) throw new Error(tr(json.error))
  return json
}
export default function SSH({ host, library }: { host: Host; library: Library }) {
  const { go, open } = useUI()
  const { team, ssh, offline } = useContext(RuntimeContext)
  const result = useRef<HTMLElement>(null)
  const [config, setConfig] = useState<Config>()
  const [reading, setReading] = useState<Reading & { data: Inventory }>()
  const data = reading?.data
  const attached = !!reading && library.board.report === reading.report
  const same =
    !!reading &&
    !attached &&
    library.board.report.name === reading.report.name &&
    (library.board.origin === 'report' || library.board.origin === 'ssh')
  const limited = same && losesNetwork(library.board.report, reading.report)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const receive: ReceiveInventory = (data, profile) => {
    setError('')
    if (!data) return setReading(undefined)
    try {
      setReading({
        data,
        profile,
        report: sshReport(data),
        gateway: data.guests.find((g) => g.firewall)?.id,
      })
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  const load = async (sync = false) => {
    setReading(undefined)
    setError('')
    setLoading(true)
    try {
      const c = await request('status')
      setConfig(c)
      if (sync && c.configured)
        receive({ ...(await request('inventory')), requestedVmid: c.opnsenseVmid })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (ssh) void load()
  }, [ssh])
  useEffect(() => {
    if (!reading) return
    // Never discard edits or replace a linked project implicitly.
    if (
      !library.dirty &&
      !library.active &&
      !library.busy &&
      host.activate(reading) &&
      reading.profile?.access
    ) {
      go('instances')
      return
    }
    result.current?.scrollIntoView({ block: 'nearest' })
  }, [reading])
  if (team)
    return (
      <>
        <Heading title={tr('Connexion SSH')} />
        <Notice>
          {l(
            'Les accès SSH personnels sont désactivés en mode équipe. Ouvre PiVErt sur ton poste avec Start.cmd ou pnpm start.',
            'Personal SSH access is disabled in team mode. Start PiVErt on your computer with Start.cmd or pnpm start.',
          )}
        </Notice>
      </>
    )
  if (offline)
    return (
      <>
        <Heading title={tr('Connexion SSH')} />
        <button className="secondary" onClick={() => go('explore')}>
          {tr('Explorer un relevé hors ligne')}
        </button>
        <Notice>
          {tr(
            'Cette démo autonome fonctionne entièrement hors ligne. Pour lire l’inventaire réel, démarre le serveur local du projet avec',
          )}{' '}
          <code>Start.cmd</code> {l('sous Windows ou', 'on Windows or')} <code>pnpm start</code>{' '}
          {tr('après la compilation, puis ouvre la rubrique Connexion SSH sur le serveur.')}
        </Notice>
      </>
    )
  return (
    <>
      <Heading
        title={tr('Connexion SSH')}
        subtitle={l(
          'Connecte ton nœud avec une clé d’administration puis ouvre une instance pour la gérer.',
          'Connect your node with an admin key, then open an instance to manage it.',
        )}
      >
        <span className="tag teal">
          <ShieldCheck size={14} />
          {l('Clé SSH', 'SSH key')}
        </span>
      </Heading>
      <SshAccess onRead={receive} active={host.profile} />
      {host.error && <Notice error>{host.error}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {config?.configured && (
        <div className="identity">
          <KeyRound size={22} />
          <div>
            <h2>{config.host}</h2>
            <p>host.local.json · OPNsense · VM {config.opnsenseVmid}</p>
          </div>
          <button className="secondary" disabled={loading || !launched} onClick={() => void load(true)}>
            <RefreshCw size={16} />
            {l('Lire via le fichier', 'Read via file')}
          </button>
        </div>
      )}
      {data && reading && (
        <>
          <section ref={result} className="panel">
            <div className="panel-head">
              <h2>
                {data.name} · {data.guests.length} instances
              </h2>
              <div className="actions">
                {attached && host.profile?.access && (
                  <button className="primary" onClick={() => go('instances')}>
                    {l('Gérer les instances', 'Manage instances')}
                  </button>
                )}
                {same && !limited && (
                  <button
                    disabled={library.busy}
                    className="primary"
                    onClick={() => {
                      if (
                        confirm(
                          l(
                            'Actualiser la carte active avec ce relevé ? Vérifie qu’il s’agit du même hôte. Les zones et affectations compatibles seront conservées.',
                            'Update the active map with this report? Make sure it is the same host. Compatible zones and assignments will be retained.',
                          ),
                        ) &&
                        host.activate(reading, true)
                      )
                        go('home')
                    }}
                  >
                    {l('Actualiser la carte active', 'Update active map')}
                  </button>
                )}
                <button
                  className={(same && !limited) || attached ? 'secondary' : 'primary'}
                  disabled={library.busy}
                  onClick={() => {
                    if (attached || host.activate(reading)) go('home')
                  }}
                >
                  {attached
                    ? l('Voir la vue d’ensemble', 'View overview')
                    : l('Ouvrir séparément', 'Open separately')}
                </button>
                <button
                  className="secondary"
                  disabled={library.busy}
                  onClick={() => {
                    if (attached || host.activate(reading)) go('explore')
                  }}
                >
                  {tr('Explorer ces instances')}
                </button>
              </div>
              <span>
                CPU {cpu(data.cpu)} · RAM {memory(data.mem)} / {memory(data.maxmem)}
              </span>
            </div>
            <div className="panel-head">
              <b>
                {attached ? l('Hôte actif', 'Active host') : l('Aperçu du relevé', 'Inventory preview')}
              </b>
              <span>
                {l('Configurations lues', 'Configurations read')} ·{' '}
                {data.guests.filter((g) => g.ports !== null).length}/{data.guests.length} ·{' '}
                {l('Réseaux observés', 'Observed networks')} · {observed(reading.report).length}
              </span>
            </div>
            {same && !limited && (
              <Notice>
                {l(
                  'Le nouveau relevé est en aperçu. Clique sur « Actualiser la carte active » pour mettre à jour la topologie, puis enregistre la carte.',
                  'This inventory is a preview. Choose “Update active map” to refresh the topology, then save the map.',
                )}
              </Notice>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{tr('Nom')}</th>
                    <th>Type / ID</th>
                    <th>{tr('État')}</th>
                    <th>CPU</th>
                    <th>{tr('Mémoire')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.guests.map((i) => (
                    <tr key={i.id}>
                      <td>
                        {attached ? (
                          <button className="link" onClick={() => open({ type: 'guest', id: i.id })}>
                            {i.name}
                          </button>
                        ) : (
                          i.name
                        )}{' '}
                        {i.firewall && <span className="tag amber">OPNsense</span>}
                      </td>
                      <td>
                        {i.kind} {i.id}
                      </td>
                      <td>
                        {['running', 'stopped'].includes(i.status) ? (
                          <Status on={i.active} />
                        ) : (
                          i.status || '—'
                        )}
                      </td>
                      <td>{cpu(i.cpu)}</td>
                      <td>
                        {memory(i.mem)} / {memory(i.maxmem)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {limited && (
            <Notice>
              {l(
                'Ce relevé ne contient aucune configuration réseau. La carte détaillée reste active. Tu peux examiner ce relevé séparément.',
                'This inventory contains no network configurations. Your detailed map remains active. You can open this inventory separately.',
              )}
            </Notice>
          )}
          {data.requestedVmid != null && !data.guests.some((item) => item.firewall) && (
            <Notice>{tr('La VM OPNsense configurée n’a pas été trouvée.')}</Notice>
          )}
        </>
      )}
      {!data && (
        <div className="split">
          <button className="link" onClick={() => go('explore')}>
            {tr('Pas de clé dédiée ? Explorer un relevé sans connexion permanente →')}
          </button>
          {!config?.configured && (
            <small>
              {l('Le fichier host.local.json est facultatif.', 'The host.local.json file is optional.')}
            </small>
          )}
          <button disabled={loading} className="link" onClick={() => void load()}>
            {l('Relire host.local.json', 'Reload host.local.json')}
          </button>
        </div>
      )}
      {data && data.guests.some((g) => g.ports === null) && (
        <Notice>
          {l(
            'Certaines interfaces restent inconnues. Essaie le relevé détaillé par SSH avec un accès administrateur existant ou importe un relevé dans Exploration. Une clé limitée à /cluster/resources ne peut pas lire les configurations.',
            'Some interfaces are unknown. Try detailed SSH inventory with an existing admin connection or import a report in Discovery. A key restricted to /cluster/resources cannot read configurations.',
          )}
        </Notice>
      )}
    </>
  )
}
