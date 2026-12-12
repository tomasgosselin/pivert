import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { addRecipes, catalog, recipe, type Recipe, type Engine } from './catalog.ts'
import {
  draftFor,
  gateway,
  kind,
  nextAddress,
  plan,
  record,
  removeInstance,
  route,
  sources,
  validate,
  type Draft,
  type Instance,
} from './model.ts'
import {
  asDraft,
  download,
  Heading,
  Logo,
  Notice,
  PlanList,
  Shell,
  Status,
  useUI,
  ZoneTag,
} from './ui.tsx'

const categories = ['Tous', ...new Set(catalog.filter((r) => r.id !== 'custom').map((r) => r.category))]
const engines: Record<Engine, string> = {
  CT: 'CT · OCI',
  Docker: 'VM · Docker',
  Compose: 'VM · Compose',
}
function RecipeList({ choose, small = false }: { choose: (r: Recipe) => void; small?: boolean }) {
  const [filter, setFilter] = useState('Tous')
  const [query, setQuery] = useState('')
  const list = catalog.filter(
    (r) =>
      (filter === 'Tous' || (r.category === filter && r.id !== 'custom')) &&
      [r.name, r.description, r.image, r.engine].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <>
      <div className="catalog-tools">
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label={tr('Rechercher une application')}
            placeholder={tr('Rechercher une application…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select aria-label={tr('Catégorie')} value={filter} onChange={(e) => setFilter(e.target.value)}>
          {categories.map((c) => (
            <option value={c} key={c}>
              {tr(c)}
            </option>
          ))}
        </select>
      </div>
      <div className={small ? 'pick-grid' : 'catalog-grid'}>
        {list.map((r) => (
          <button
            key={r.id}
            className={'recipe ' + (small ? 'compact' : 'panel')}
            onClick={() => choose(r)}
          >
            <span className="recipe-title">
              <span className="product">
                <Logo id={r.id} size={small ? 24 : 29} />
              </span>
              <b>
                {r.name}
                {small && <small>{engines[r.engine]}</small>}
              </b>
              {small ? <ChevronRight size={16} /> : <span className="kind">{engines[r.engine]}</span>}
            </span>
            {!small && (
              <>
                <span className="description">{r.description}</span>
                <span className="recipe-bottom">
                  <span>TCP {r.port}</span>
                  <b>
                    {tr('Configurer')} <ArrowRight size={14} />
                  </b>
                </span>
              </>
            )}
          </button>
        ))}
      </div>
      {!list.length && <div className="empty">{tr('Aucune application trouvée.')}</div>}
    </>
  )
}
export function Catalog() {
  const { deploy, notify } = useUI()
  const file = useRef<HTMLInputElement>(null)
  const [updates, set] = useState(0)
  async function add(f?: File) {
    if (!f) return
    try {
      if (f.size > 100000) throw new Error()
      const n = addRecipes(await f.text())
      set((v) => v + 1)
      notify(n + l(' modèle(s) ajouté(s) pour cette session', ' template(s) added for this session'))
    } catch {
      notify(l('Catalogue invalide ou dupliqué.', 'Invalid or duplicate catalog.'))
    }
  }
  return (
    <>
      <Heading
        title={tr('Catalogue')}
        subtitle={tr('Modèles de déploiement pour un hôte Proxmox indépendant.')}
      >
        <input
          hidden
          ref={file}
          type="file"
          accept=".json"
          aria-label={l('Catalogue JSON', 'JSON catalog')}
          onChange={(e) => {
            void add(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button className="secondary" onClick={() => file.current?.click()}>
          {l('Importer un catalogue', 'Import catalog')}
        </button>
        <button className="primary" onClick={() => deploy('custom')}>
          <Plus size={16} />
          {tr('Image personnalisée')}
        </button>
      </Heading>
      <RecipeList key={updates} choose={(r) => deploy(r.id)} />
    </>
  )
}

function Num({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min: number
  max: number
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={value || ''}
        min={min}
        max={max}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}
export function SourcePicker({ draft, set }: { draft: Draft; set: (sources: string[]) => void }) {
  const { lab } = useUI()
  const [scope, setScope] = useState<'zone' | 'instance'>(
    draft.sources.some((key) => key.startsWith('i')) ? 'instance' : 'zone',
  )
  const all = sources(lab).filter((s) => s.id !== 'i' + draft.id)
  const list = all.filter((s) => s.id.startsWith(scope === 'zone' ? 'z' : 'i'))
  const toggle = (key: string) =>
    set(draft.sources.includes(key) ? draft.sources.filter((k) => k !== key) : [...draft.sources, key])
  return (
    <div className="access-picker">
      <div className="split">
        <div>
          <h3>{tr('Qui peut accéder au service ?')}</h3>
          <p>
            {tr('Entrées TCP sur le port')} {draft.port || '—'}
          </p>
        </div>
        <div className="segments">
          <button aria-pressed={scope === 'zone'} onClick={() => setScope('zone')}>
            Zones
          </button>
          <button aria-pressed={scope === 'instance'} onClick={() => setScope('instance')}>
            Instances
          </button>
        </div>
      </div>
      <div className="source-list">
        {list.map((s) => (
          <label key={s.id} className="source">
            <input
              type="checkbox"
              checked={draft.sources.includes(s.id)}
              onChange={() => toggle(s.id)}
            />
            <span>
              <b>{s.name}</b>
              <small>{s.ip}</small>
            </span>
            <span className="route">
              {s.zone === draft.zone ? tr('Proxmox · même VLAN') : route(lab, s.id, draft)}
            </span>
          </label>
        ))}
        {!list.length && <p>{tr('Aucune autre instance.')}</p>}
      </div>
      <div className="selected-sources">
        {draft.sources.map((key) => (
          <button key={key} onClick={() => toggle(key)}>
            {all.find((s) => s.id === key)?.name} ×
          </button>
        ))}
      </div>
      <p className="muted">
        {draft.sources.length
          ? tr('Autres sources refusées sur ce port. Chaque zone autorise tout son sous-réseau.')
          : tr('Aucune source autorisée sur ce port.')}{' '}
        {tr('Aucune exposition WAN.')}
      </p>
    </div>
  )
}
export function Deploy({ app, zone, edit }: { app?: string; zone?: string; edit?: Instance }) {
  const { open, lab, save } = useUI()
  const [d, setDraft] = useState<Draft | undefined>(() => {
    if (edit && zone) return { ...asDraft(lab, edit), zone, ip: nextAddress(lab, zone, edit.id) }
    return edit ? asDraft(lab, edit) : app ? draftFor(lab, app, zone) : undefined
  })
  const [step, setStep] = useState(edit && zone && d && !validate(lab, d) ? 3 : app || edit ? 1 : 0)
  const [advanced, setAdvanced] = useState(!!edit || app === 'custom')
  const titles = [
    tr('Choisir une application'),
    edit ? tr('Modifier l’instance') : tr('Configurer le service'),
    tr('Accès réseau'),
    edit && edit.zone !== d?.zone ? tr('Plan de déplacement') : tr('Plan de déploiement'),
  ]
  const error = d ? validate(lab, d) : ''
  const preview = d && step === 3 && !error ? plan(lab, d) : undefined
  const change = (diff: Partial<Draft>) => setDraft({ ...d!, ...diff })
  const z = lab.zones.find((z) => z.id === d?.zone)
  const footer = step > 0 && (
    <>
      <button
        className="secondary"
        onClick={() => (step === 1 && (edit || app) ? open(null) : setStep(step - 1))}
      >
        {step === 1 && (edit || app) ? (
          tr('Annuler')
        ) : (
          <>
            <ArrowLeft size={15} />
            {tr('Retour')}
          </>
        )}
      </button>
      <span className="spacer" />
      {preview && d && (
        <button
          className="secondary"
          onClick={() =>
            download('plan-' + d.name, {
              mode: 'simulation',
              zone: z,
              service: d,
              changes: preview.changes,
            })
          }
        >
          <Download size={15} />
          JSON
        </button>
      )}
      {preview ? (
        <button className="primary" onClick={() => save(preview.next)}>
          <Check size={17} />
          {tr('Appliquer à la démo')}
        </button>
      ) : (
        <button className="primary" disabled={!!error} onClick={() => setStep(step + 1)}>
          {step === 2 ? tr('Voir le plan') : tr('Accès réseau')}
          <ArrowRight size={16} />
        </button>
      )}
    </>
  )
  return (
    <Shell
      title={titles[step]}
      kicker={l(`Simulation · Étape ${step + 1} sur 4`, `Simulation · Step ${step + 1} of 4`)}
      footer={footer}
      wide
    >
      {step === 0 && (
        <RecipeList
          small
          choose={(r) => {
            setDraft(draftFor(lab, r.id, zone))
            setAdvanced(r.id === 'custom')
            setStep(1)
          }}
        />
      )}
      {d && step > 0 && (
        <>
          <div className="identity">
            <Logo id={d.app} size={30} />
            <div>
              <h3>{recipe(d.app).name}</h3>
              <p>
                pve-01 · {kind(d)} {d.id} · {step === 1 ? d.image : d.name + ' · ' + d.ip}
              </p>
            </div>
            <ZoneTag id={d.zone} />
          </div>
          {step === 1 && (
            <>
              <div className="form-grid">
                <label>
                  {tr('Nom du service')}
                  <input
                    value={d.name}
                    onChange={(e) => change({ name: e.target.value })}
                    spellCheck={false}
                  />
                </label>
                <label>
                  {tr('Zone réseau')}
                  <select
                    value={d.zone}
                    onChange={(e) =>
                      change({
                        zone: e.target.value,
                        ip:
                          e.target.value === edit?.zone
                            ? edit.ip
                            : nextAddress(lab, e.target.value, d.id),
                      })
                    }
                  >
                    {lab.zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} · VLAN {z.vlan}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {tr('Adresse IPv4')}
                  <input value={d.ip} onChange={(e) => change({ ip: e.target.value })} />
                  <small>
                    {z?.network} {tr('· Passerelle')} {z && gateway(z)}
                  </small>
                </label>
                <Num
                  label={tr('Port TCP')}
                  value={d.port}
                  min={1}
                  max={65535}
                  onChange={(port) => change({ port })}
                />
              </div>
              <button
                className="toggle-more"
                onClick={() => setAdvanced(!advanced)}
                aria-expanded={advanced}
              >
                <Settings2 size={16} />
                {advanced ? tr('Masquer les options avancées') : tr('Image, ressources et stockage')}
                <ChevronRight size={16} />
              </button>
              {advanced && (
                <div className="form-grid">
                  <label>
                    Image
                    <input
                      value={d.image}
                      placeholder={tr('mon-registre/service:1.0')}
                      onChange={(e) => change({ image: e.target.value })}
                    />
                  </label>
                  <label>
                    {tr('Exécution')}
                    <select
                      disabled={!!edit}
                      value={d.engine}
                      onChange={(e) => change({ engine: e.target.value as Engine })}
                    >
                      {Object.entries(engines).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="span">
                    {tr('Volume dans le conteneur')}
                    <input
                      value={d.volume}
                      onChange={(e) => change({ volume: e.target.value })}
                      placeholder="/data"
                    />
                  </label>
                  <div className="span triple">
                    <Num
                      label="vCPU"
                      value={d.cpu}
                      min={1}
                      max={16}
                      onChange={(cpu) => change({ cpu })}
                    />
                    <Num
                      label={tr('RAM (Mio)')}
                      value={d.ram}
                      min={256}
                      max={65536}
                      onChange={(ram) => change({ ram })}
                    />
                    <Num
                      label={tr('Disque (Gio)')}
                      value={d.disk}
                      min={2}
                      max={1024}
                      onChange={(disk) => change({ disk })}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          {step === 2 && <SourcePicker draft={d} set={(sources) => change({ sources })} />}
          {preview && (
            <>
              <Notice>
                {tr(
                  'Simulation dans ce navigateur. Ni commande SSH ni modification de l’hôte. La compatibilité de l’image et les dépendances restent à vérifier.',
                )}
              </Notice>
              <PlanList changes={preview.changes} />
            </>
          )}
          {error && <Notice error>{error}</Notice>}
        </>
      )}
    </Shell>
  )
}
export function Details({ item: i }: { item: Instance }) {
  const { lab, open, save } = useUI()
  const fw = i.app === 'opnsense'
  const entries = [
    ['Type', kind(i) + ' ' + i.id],
    [tr('Adresse IP'), i.ip],
    [tr('Processeur'), i.cpu + ' vCPU'],
    [tr('Mémoire'), i.ram + tr(' Mio')],
    [tr('Disque'), i.disk + tr(' Gio')],
    [tr('Réseau'), fw ? tr('Trunk VLAN') : lab.zones.find((z) => z.id === i.zone)?.name],
  ]
  const flip = () => {
    const title = (i.active ? tr('Arrêt de ') : tr('Démarrage de ')) + i.name
    save(
      record(
        {
          ...lab,
          instances: lab.instances.map((v) => (v.id === i.id ? { ...v, active: !v.active } : v)),
        },
        title,
        [title + ' · ' + kind(i) + ' ' + i.id],
      ),
    )
  }
  return (
    <Shell
      kicker="Simulation · pve-01"
      title={i.name}
      footer={
        fw ? (
          <button className="secondary" onClick={() => open(null)}>
            {tr('Fermer')}
          </button>
        ) : (
          <>
            <button
              className="icon-btn danger"
              aria-label={tr('Supprimer')}
              onClick={() => open({ type: 'remove', item: i })}
            >
              <Trash2 size={17} />
            </button>
            <span className="spacer" />
            <button className="secondary" onClick={flip}>
              {i.active ? tr('Arrêter') : tr('Démarrer')}
            </button>
            <button className="primary" onClick={() => open({ type: 'deploy', edit: i })}>
              {tr('Modifier')}
            </button>
          </>
        )
      }
    >
      <div className="identity">
        <Logo id={i.app} size={32} />
        <div>
          <h3>{fw ? 'OPNsense' : recipe(i.app).name}</h3>
          <p>{fw ? tr('Pare-feu virtuel') : i.image}</p>
        </div>
        <Status on={i.active} />
      </div>
      <div className="values">
        {entries.map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      {fw ? (
        <>
          <Notice>
            {tr(
              'VM système protégée. Toutes les zones utilisent ce pare-feu pour le routage inter-VLAN.',
            )}
          </Notice>
          {lab.zones.map((z) => (
            <div className="split" key={z.id}>
              <ZoneTag id={z.id} />
              <span>
                VLAN {z.vlan} · {gateway(z)}
              </span>
            </div>
          ))}
        </>
      ) : (
        <>
          <button className="option" onClick={() => open({ type: 'rules', item: i })}>
            <ShieldCheck size={18} />
            {tr('Accès TCP')} {i.port} · {lab.rules.filter((r) => r.target === i.id).length}{' '}
            {tr('source(s)')}
            <ChevronRight size={16} />
          </button>
          <p>
            {tr('Exécution')} {engines[i.engine as Engine]}
            {i.volume ? ' · Volume ' + i.volume : ''}
          </p>
        </>
      )}
    </Shell>
  )
}
export function Remove({ item }: { item: Instance }) {
  const { lab, save, open } = useUI()
  const next = removeInstance(lab, item)
  return (
    <Shell
      title={tr('Supprimer ') + item.name + ' ?'}
      kicker="Simulation"
      footer={
        <>
          <button className="secondary" onClick={() => open(null)}>
            {tr('Annuler')}
          </button>
          <button className="destructive" onClick={() => save(next)}>
            <Trash2 size={16} />
            {tr('Supprimer de la démo')}
          </button>
        </>
      }
    >
      <PlanList changes={next.events[0].changes} />
    </Shell>
  )
}
