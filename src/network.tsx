import { tr } from './messages.ts'
import { l } from './locale.ts'
import { useState } from 'react'
import { ArrowRight, Check, ChevronRight, Download, Pencil, Plus, Shield, Trash2 } from 'lucide-react'
import {
  flow,
  gateway,
  guests,
  palette,
  plan,
  record,
  route,
  sourceOf,
  validateZone,
  zoneIcons,
  type Instance,
  type Zone,
} from './model.ts'
import {
  asDraft,
  Heading,
  Logo,
  Notice,
  PlanList,
  Shell,
  useUI,
  ZoneIcon,
  zoneSymbols,
  exportLab,
} from './ui.tsx'
import { MapCanvas } from './dashboard.tsx'
import { SourcePicker } from './deploy.tsx'

function NewZone() {
  const { open } = useUI()
  return (
    <button className="primary" onClick={() => open({ type: 'zone' })}>
      <Plus size={17} />
      {tr('Nouvelle zone')}
    </button>
  )
}
export function Topology() {
  const { lab, focusZone, open, go, deploy } = useUI()
  const z = lab.zones.find((z) => z.id === focusZone) || lab.zones[0]
  return (
    <>
      <Heading
        title={tr('Topologie')}
        subtitle={tr('Glisse une instance vers une autre zone ou ouvre sa fiche pour la déplacer.')}
      >
        <NewZone />
      </Heading>
      <section className="panel topology">
        <MapCanvas expanded />
      </section>
      <section className="panel zone-detail">
        <div className="split">
          <div className="row-name">
            <ZoneIcon z={z} />
            <h2>{z.name}</h2>
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => open({ type: 'zone', zone: z })}>
              <Pencil size={14} />
              {tr('Modifier')}
            </button>
            <button className="secondary" onClick={() => deploy(undefined, z.id)}>
              <Plus size={15} />
              {tr('Déployer ici')}
            </button>
          </div>
        </div>
        <div className="values">
          {[
            ['Bridge', 'vmbr0'],
            ['VLAN', z.vlan],
            [tr('Sous-réseau'), z.network],
            [tr('Passerelle'), gateway(z)],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{v}</b>
            </div>
          ))}
        </div>
        <button className="link" onClick={() => go('access')}>
          {tr('Consulter les flux autorisés')} <ArrowRight size={14} />
        </button>
      </section>
    </>
  )
}
export function Zones() {
  const { lab, focus, go, open } = useUI()
  return (
    <>
      <Heading title={tr('Zones réseau')} subtitle={tr('Réseaux privés en /24 sur le bridge vmbr0.')}>
        <NewZone />
      </Heading>
      <div className="zone-cards">
        {lab.zones.map((z) => (
          <div key={z.id} className="panel zone-detail">
            <div className="split">
              <div className="row-name">
                <ZoneIcon z={z} />
                <h2>{z.name}</h2>
              </div>
              <button
                className="icon-btn"
                aria-label={tr('Modifier ') + z.name}
                onClick={() => open({ type: 'zone', zone: z })}
              >
                <Pencil size={16} />
              </button>
            </div>
            <div className="values">
              {[
                ['VLAN', z.vlan],
                [tr('Sous-réseau'), z.network],
                [tr('Passerelle'), gateway(z)],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b>{v}</b>
                </div>
              ))}
            </div>
            <div className="split">
              <button
                className="link"
                onClick={() => {
                  focus(z.id)
                  go('instances')
                }}
              >
                {lab.instances.filter((i) => i.zone === z.id).length} instance(s)
                <ArrowRight size={14} />
              </button>
              <button
                className="link"
                onClick={() => {
                  focus(z.id)
                  go('map')
                }}
              >
                {tr('Topologie')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <Notice>
        {tr(
          'Le réseau de l’hôte (192.168.1.0/24) est réservé. La simulation suppose un bridge compatible VLAN et une liaison trunk vers la VM OPNsense.',
        )}
      </Notice>
    </>
  )
}
export function ZoneForm({ zone }: { zone?: Zone }) {
  const { lab, save, open, focus } = useUI()
  const n = lab.zones.length
  const [z, set] = useState<Zone>(() => {
    let vlan = 50
    while (
      vlan < 255 &&
      lab.zones.some((v) => v.vlan === vlan || v.network === '10.0.' + vlan + '.0/24')
    )
      vlan++
    return (
      zone ?? {
        id: 'zone-' + Date.now(),
        vlan,
        name: '',
        network: '10.0.' + vlan + '.0/24',
        color: palette[n % palette.length],
        icon: zoneIcons[n % zoneIcons.length],
      }
    )
  })
  const [confirm, setConfirm] = useState(false)
  const [remove, setRemove] = useState(false)
  const connected =
    lab.instances.some((i) => i.zone === z.id) || lab.rules.some((r) => r.source === 'z' + z.id)
  const error = validateZone(lab, z)
  const changes = remove
    ? [
        l(
          `Retirer le VLAN ${z.vlan} de la simulation et son interface OPNsense.`,
          `Remove VLAN ${z.vlan} and its OPNsense interface from the simulation.`,
        ),
      ]
    : [
        `${zone ? tr('Mettre à jour') : tr('Créer')} ${l('la zone', 'zone')} ${z.name.trim()} · ${z.network}`,
        l(
          `Vérifier le transport du VLAN ${z.vlan} sur vmbr0 et la liaison vers la VM 100`,
          `Check VLAN ${z.vlan} on vmbr0 and the link to VM 100`,
        ),
        `${l('Interface OPNsense', 'OPNsense interface')} · VLAN ${z.vlan} · ${gateway(z)}/24`,
        zone
          ? tr('Conserver les règles existantes')
          : tr('Ne créer aucune autorisation interzone par défaut'),
      ]
  function submit() {
    if (!confirm) {
      setConfirm(true)
      return
    }
    const updated = { ...z, name: z.name.trim() }
    const zones = remove
      ? lab.zones.filter((v) => v.id !== z.id)
      : zone
        ? lab.zones.map((v) => (v.id === z.id ? updated : v))
        : [...lab.zones, updated]
    focus(remove ? '' : z.id)
    save(
      record(
        { ...lab, zones },
        (remove ? tr('Suppression') : zone ? tr('Modification') : tr('Création')) +
          tr(' de la zone ') +
          updated.name,
        changes,
      ),
    )
  }
  return (
    <Shell
      title={confirm ? tr('Plan réseau') : zone ? tr('Modifier la zone') : tr('Nouvelle zone')}
      kicker="Simulation · OPNsense"
      footer={
        <>
          <button
            className="secondary"
            onClick={() => {
              if (!confirm) open(null)
              setConfirm(false)
              setRemove(false)
            }}
          >
            {confirm ? tr('Retour') : tr('Annuler')}
          </button>
          {zone && !connected && n > 1 && !confirm && (
            <button
              className="icon-btn danger"
              aria-label={tr('Supprimer la zone')}
              onClick={() => {
                set(zone)
                setRemove(true)
                setConfirm(true)
              }}
            >
              <Trash2 size={16} />
            </button>
          )}
          <span className="spacer" />
          <button className={remove ? 'destructive' : 'primary'} disabled={!!error} onClick={submit}>
            {confirm
              ? remove
                ? tr('Supprimer de la démo')
                : tr('Appliquer à la démo')
              : tr('Voir le plan')}
            <ArrowRight size={15} />
          </button>
        </>
      }
    >
      {confirm ? (
        <PlanList changes={changes} />
      ) : (
        <>
          <div className="form-grid">
            <label>
              {tr('Nom de la zone')}
              <input
                value={z.name}
                placeholder={tr('Labo')}
                onChange={(e) => set({ ...z, name: e.target.value })}
              />
            </label>
            <label>
              VLAN
              <input
                disabled={connected}
                type="number"
                value={z.vlan || ''}
                onChange={(e) => set({ ...z, vlan: Number(e.target.value) })}
              />
            </label>
            <label className="span">
              {tr('Sous-réseau IPv4')}
              <input
                disabled={connected}
                value={z.network}
                onChange={(e) => set({ ...z, network: e.target.value })}
              />
            </label>
          </div>
          <div>
            <h3>{tr('Symbole et couleur')}</h3>
            <div className="swatches">
              {palette.map((color, i) => {
                const Icon = zoneSymbols[zoneIcons[i]]
                return (
                  <button
                    key={color}
                    aria-pressed={z.color === color}
                    aria-label={'Style ' + (i + 1)}
                    className={'zone-icon ' + color}
                    onClick={() => set({ ...z, color, icon: zoneIcons[i] })}
                  >
                    <Icon size={18} />
                  </button>
                )
              })}
            </div>
          </div>
          {connected && (
            <Notice>
              {tr(
                'La zone est utilisée. Pour changer le VLAN, le sous-réseau ou la supprimer, déplace d’abord ses instances et retire les règles qui utilisent la zone comme source.',
              )}
            </Notice>
          )}
          {error && (z.name || zone) && <Notice error>{error}</Notice>}
        </>
      )}
    </Shell>
  )
}
export function Access() {
  const { lab, open } = useUI()
  const [filter, set] = useState('')
  const list = lab.rules.filter((r) => !filter || r.target === Number(filter))
  return (
    <>
      <Heading
        title={tr('Règles d’accès')}
        subtitle={tr('Autorisations TCP simulées vers les ports applicatifs.')}
      >
        <button
          className="primary"
          onClick={() =>
            open({ type: 'rules', item: lab.instances.find((i) => i.id === Number(filter)) })
          }
          disabled={!guests(lab).length}
        >
          <Pencil size={15} />
          {tr('Gérer les accès')}
        </button>
      </Heading>
      <section className="panel">
        <div className="panel-head">
          <h2>
            {tr('Flux autorisés')} <span className="count">{list.length}</span>
          </h2>
          <select
            aria-label={tr('Filtrer par destination')}
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            <option value="">{tr('Toutes les destinations')}</option>
            {guests(lab).map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Destination</th>
                <th>Port</th>
                <th>{tr('Filtrage')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const i = lab.instances.find((i) => i.id === r.target)!
                const src = sourceOf(lab, r.source)!
                return (
                  <tr
                    className="clickable"
                    key={r.source + '-' + r.target}
                    onClick={() => open({ type: 'rules', item: i })}
                  >
                    <td>
                      <button>{src.name}</button>
                      <small>{src.ip}</small>
                    </td>
                    <td>
                      <div className="row-name">
                        <Logo id={i.app} size={18} />
                        {i.name}
                      </div>
                    </td>
                    <td className="mono">TCP {r.port}</td>
                    <td>
                      <span className="system">
                        <Shield size={14} />
                        {route(lab, r.source, i)}
                      </span>
                      <small>
                        {src.zone === i.zone
                          ? tr('Même VLAN')
                          : tr('Entrée ') + lab.zones.find((z) => z.id === src.zone)?.name}
                      </small>
                    </td>
                    <td>
                      <Pencil size={15} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!list.length && <div className="empty">{tr('Aucun accès autorisé pour cette sélection.')}</div>}
      </section>
      <Notice>
        {tr(
          'Politique simulée de refus des autres sources sur le port déclaré. Les règles existantes du pare-feu réel, les flux sortants, le NAT et IPv6 ne sont pas analysés.',
        )}
      </Notice>
    </>
  )
}
export function Rules({ item }: { item?: Instance }) {
  const { lab, open, save } = useUI()
  const [d, set] = useState(() => asDraft(lab, item ?? guests(lab)[0]))
  const [preview, setPreview] = useState(false)
  const updated = plan(lab, d).next
  const changes = [
    ...lab.rules
      .filter((r) => r.target === d.id && !d.sources.includes(r.source))
      .map((r) => tr('Retirer · ') + flow(lab, r)),
    ...updated.rules
      .filter(
        (r) =>
          r.target === d.id && !lab.rules.some((v) => v.source === r.source && v.target === r.target),
      )
      .map((r) => tr('Autoriser · ') + flow(updated, r)),
  ]
  return (
    <Shell
      title={tr('Gérer les accès')}
      kicker={tr('Simulation · Filtrage entrant')}
      footer={
        <>
          <button className="secondary" onClick={() => (preview ? setPreview(false) : open(null))}>
            {preview ? tr('Retour') : tr('Annuler')}
          </button>
          <button
            className="primary"
            disabled={!changes.length}
            onClick={() =>
              preview
                ? save(record({ ...lab, rules: updated.rules }, tr('Accès à ') + d.name, changes))
                : setPreview(true)
            }
          >
            {preview ? (
              <>
                <Check size={16} />
                {tr('Appliquer à la démo')}
              </>
            ) : (
              tr('Voir les changements')
            )}
          </button>
        </>
      }
    >
      {preview ? (
        <PlanList changes={changes} />
      ) : (
        <>
          <label>
            Destination
            <select
              value={d.id}
              onChange={(e) =>
                set(
                  asDraft(
                    lab,
                    lab.instances.find((i) => i.id === Number(e.target.value))!,
                  ),
                )
              }
            >
              {guests(lab).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.ip}
                </option>
              ))}
            </select>
          </label>
          <SourcePicker draft={d} set={(sources) => set({ ...d, sources })} />
        </>
      )}
    </Shell>
  )
}
export function History() {
  const { lab, open } = useUI()
  return (
    <>
      <Heading title={tr('Historique')} subtitle={tr('Les 100 dernières opérations de ce navigateur.')}>
        <button className="secondary" onClick={() => exportLab(lab)}>
          <Download size={15} />
          {tr('Exporter la démo')}
        </button>
      </Heading>
      <div className="panel history">
        {lab.events.length ? (
          lab.events.map((e, i) => (
            <button className="option" key={i} onClick={() => open({ type: 'event', index: i })}>
              <Check size={17} />
              <span>
                <b>{e.title}</b>
                <small>{new Date(e.at).toLocaleString(tr('fr-BE'))}</small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))
        ) : (
          <div className="empty">{tr('Les modifications de la simulation apparaîtront ici.')}</div>
        )}
      </div>
      <button className="link danger" onClick={() => open({ type: 'reset' })}>
        {tr('Réinitialiser la simulation')}
      </button>
    </>
  )
}
