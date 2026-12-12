import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useState, useEffect, useContext, useRef } from 'react'
import { UserContext } from './Gate.tsx'
import { SshAccess } from './ssh-access.tsx'
import { KeyRound, RefreshCw, ShieldCheck } from 'lucide-react'
import { Heading, Notice, Status, useUI } from './ui.tsx'
import { metrics, normalizeReport, type Report } from './exploration.ts'
type Config = { configured: boolean; host?: string; opnsenseVmid?: number }
type Metric = { cpu: number | null; mem: number | null; maxmem: number | null; name: string }
export type Inventory = Metric & {
  requestedVmid?: number | null
  storage?: Report['storage']
  guests: (Metric & { id: number; kind: string; firewall: boolean; active: boolean; status: string })[]
}
const memory = (v: number | null) =>
  v == null
    ? '—'
    : (v / 1024 / 1024 / 1024).toLocaleString(tr('fr-FR'), { maximumFractionDigits: 2 }) + tr(' Gio')
const cpu = (v: number | null) => (v == null ? '—' : Math.round(v * 100) + ' %')
async function request(path: string) {
  const res = await fetch('/api/' + path, {
    method: path === 'status' ? 'GET' : 'POST',
    headers: { 'X-PVE-Request': 'local' },
  })
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw new Error(tr('Le connecteur nécessite le serveur local de production (pnpm start).'))
  const json = await res.json()
  if (!res.ok) throw new Error(tr(json.error))
  return json
}
export function SSH({ explore }: { explore: (report: Report) => void }) {
  const { go } = useUI()
  const shared = !!useContext(UserContext)
  const result = useRef<HTMLElement>(null)
  const offline =
    location.protocol === 'file:' || document.querySelector('meta[name="pivert-offline"]') !== null
  const [config, setConfig] = useState<Config>()
  const [data, setData] = useState<Inventory>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const load = async (sync = false) => {
    setData(undefined)
    setError('')
    setLoading(true)
    try {
      const c = await request('status')
      setConfig(c)
      if (sync && c.configured)
        setData({ ...(await request('inventory')), requestedVmid: c.opnsenseVmid })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (!offline && !shared) void load()
  }, [offline, shared])
  useEffect(() => {
    if (data) result.current?.scrollIntoView({ block: 'nearest' })
  }, [data])
  if (shared)
    return (
      <>
        <Heading title={tr('Connexion SSH')} />
        <Notice>
          {l(
            'Les accès SSH personnels sont désactivés en mode équipe. Ouvre Pivert sur ton poste avec Start.cmd ou pnpm start.',
            'Personal SSH access is disabled in team mode. Start Pivert on your computer with Start.cmd or pnpm start.',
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
          'Consulte les VM, conteneurs et stockages d’un nœud Proxmox sans le modifier.',
          'Read VMs, containers and storage on a single Proxmox node without changing it.',
        )}
      >
        <span className="tag teal">
          <ShieldCheck size={14} />
          {tr('Lecture seule')}
        </span>
      </Heading>
      <SshAccess onRead={setData} />
      {error && <Notice error>{error}</Notice>}
      {config?.configured && (
        <div className="identity">
          <KeyRound size={22} />
          <div>
            <h2>{config.host}</h2>
            <p>host.local.json · OPNsense · VM {config.opnsenseVmid}</p>
          </div>
          <button className="secondary" disabled={loading} onClick={() => void load(true)}>
            <RefreshCw size={16} />
            {l('Lire via le fichier', 'Read via file')}
          </button>
        </div>
      )}
      {data && (
        <>
          <section ref={result} className="panel">
            <div className="panel-head">
              <h2>
                {data.name} · {data.guests.length} instances
              </h2>
              <button
                className="secondary"
                onClick={() => {
                  try {
                    const guests = data.guests.map((item) => ({ ...item, metrics: metrics(item) }))
                    explore({
                      ...normalizeReport(data.name, guests),
                      metrics: metrics(data),
                      storage: data.storage,
                    })
                  } catch (reason) {
                    setError((reason as Error).message)
                  }
                }}
              >
                {tr('Explorer ces instances')}
              </button>
              <span>
                CPU {cpu(data.cpu)} · RAM {memory(data.mem)} / {memory(data.maxmem)}
              </span>
            </div>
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
                        {i.name} {i.firewall && <span className="tag amber">OPNsense</span>}
                      </td>
                      <td>
                        {i.kind} {i.id}
                      </td>
                      <td>
                        {['running', 'stopped'].includes(i.status) ? <Status on={i.active} /> : i.status}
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
          {!config?.configured && <small>{tr('Aucun accès SSH actif')}</small>}
          <button disabled={loading} className="link" onClick={() => void load()}>
            {l('Relire host.local.json', 'Reload host.local.json')}
          </button>
        </div>
      )}
      {data && (
        <Notice>
          {tr(
            'Les paramètres réseau et le contenu d’OPNsense ne sont pas lus. En choisissant « Explorer ces instances », tu copies les noms, types, identifiants et capacités disponibles dans la carte en mémoire jusqu’au rechargement.',
          )}
        </Notice>
      )}
    </>
  )
}
