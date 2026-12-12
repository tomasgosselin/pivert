import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useState, useEffect } from 'react'
import { KeyRound, RefreshCw, ShieldCheck } from 'lucide-react'
import { Heading, Notice, Status, useUI } from './ui.tsx'
import { normalizeReport, type Report } from './exploration.ts'
type Config = { configured: boolean; host?: string; opnsenseVmid?: number }
type Metric = { cpu: number | null; mem: number | null; maxmem: number | null; name: string }
type Inventory = Metric & {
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
      if (sync && c.configured) setData(await request('inventory'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    if (!offline) void load()
  }, [offline])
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
      <Heading title={tr('Connexion SSH')} subtitle={tr('Inventaire réel séparé de la simulation.')}>
        <button className="primary" disabled={loading} onClick={() => load(config?.configured)}>
          <RefreshCw size={16} />
          {loading
            ? tr('Vérification…')
            : config?.configured
              ? tr('Lire l’inventaire')
              : tr('Relire la configuration')}
        </button>
      </Heading>
      {error && <Notice error>{error}</Notice>}
      {!data && (
        <button className="option panel" onClick={() => go('explore')}>
          {tr('Pas de clé dédiée ? Explorer un relevé sans connexion permanente →')}
        </button>
      )}
      <section className="panel ssh-config">
        <div className="identity">
          <KeyRound size={25} />
          <div>
            <h2>{config?.configured ? config.host : tr('Hôte indépendant')}</h2>
            <p>
              {config?.configured ? 'OPNsense · VM ' + config.opnsenseVmid : tr('Aucun accès SSH actif')}
            </p>
          </div>
          <span className="tag teal">
            <ShieldCheck size={14} />
            {tr('Lecture seule')}
          </span>
        </div>
        {!config?.configured && (
          <ol className="setup">
            <li>
              {tr(
                'Prépare une clé dédiée, autorisée uniquement à consulter l’inventaire, et vérifie l’empreinte de l’hôte. Le guide SSH du README décrit les droits nécessaires.',
              )}
            </li>
            <li>
              {tr('Copie')} <code>host.example.json</code> {tr('vers')} <code>host.local.json</code>{' '}
              {tr(
                'à la racine du projet. Renseigne l’adresse, le port, l’utilisateur, les chemins locaux de la clé et des empreintes, puis l’ID de la VM OPNsense.',
              )}
            </li>
            <li>
              {tr(
                'Relis la configuration ici, puis clique sur « Lire l’inventaire ». La clé reste côté serveur.',
              )}
            </li>
          </ol>
        )}
        <p>{tr('Seule commande distante prévue')}</p>
        <code>/usr/bin/pvesh get /cluster/resources --output-format json</code>
      </section>
      {data && (
        <>
          <section className="panel">
            <div className="panel-head">
              <h2>
                {data.name} · {data.guests.length} instances
              </h2>
              <button
                className="secondary"
                onClick={() =>
                  explore({ ...normalizeReport(data.name, data.guests), storage: data.storage })
                }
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
          {!data.guests.some((i) => i.firewall) && (
            <Notice>{tr('La VM OPNsense configurée n’a pas été trouvée.')}</Notice>
          )}
        </>
      )}
      <Notice>
        {tr(
          'Les paramètres réseau et le contenu d’OPNsense ne sont pas lus. En choisissant « Explorer ces instances », tu copies les noms, types, identifiants et capacités disponibles dans la carte en mémoire jusqu’au rechargement.',
        )}
      </Notice>
    </>
  )
}
