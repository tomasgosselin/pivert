import { useState } from 'react'
import { Database, Server, ShieldCheck, Upload, ChevronRight, HardDrive, Layers } from 'lucide-react'
import { Heading, Notice, useUI } from './ui.tsx'
import { ImportReport } from './explore.tsx'
import { type Board, type Report } from './exploration.ts'
import { gib, capacity, freeSpace, type Firewall } from './host.ts'
import { l, locale } from './locale.ts'
import { ProxmoxLink } from './ProxmoxLink.tsx'
import { RefreshHost, type Host } from './useHost.tsx'
import type { Library } from './useLibrary.tsx'

const space = (v: number | null) =>
  v == null ? '—' : (v / gib).toLocaleString(locale(), { maximumFractionDigits: 1 }) + l(' Gio', ' GiB')
function Availability({ value }: { value: boolean | null }) {
  return (
    <span className={'tag ' + (value === null ? 'neutral' : value ? 'teal' : 'amber')}>
      {value === null
        ? l('Inconnu', 'Unknown')
        : value
          ? l('Activé', 'Enabled')
          : l('Désactivé', 'Disabled')}
    </span>
  )
}

function Storage({ report }: { report: Report }) {
  const [kind, pick] = useState<'rootdir' | 'images'>('rootdir')
  const [size, edit] = useState('16')
  const labels = {
    fits: l('Capacité suffisante', 'Enough space'),
    offline: l('Indisponible', 'Unavailable'),
    incompatible: l('Contenu incompatible', 'Incompatible content'),
    full: l('Espace insuffisant', 'Not enough space'),
    unknown: l('À vérifier', 'Check manually'),
  }
  const valid = !!size && Number.isInteger(Number(size)) && Number(size) > 0
  const links = new Map<string, string[]>()
  for (const g of report.guests) {
    for (const d of g.disks ?? []) {
      const list = links.get(d.storage) ?? []
      list.push(g.kind + ' ' + g.id + ' · ' + g.name + ' · ' + d.slot)
      links.set(d.storage, list)
    }
  }
  if (!report.storage?.length)
    return (
      <Notice>
        {l(
          'Aucun stockage renseigné. Importe le relevé complet pour connaître les capacités, les types de contenu et les disques associés.',
          'No storage reported. Import a full report for capacity, content types and disk assignments.',
        )}
      </Notice>
    )
  return (
    <>
      <section className="panel host-filter">
        <HardDrive size={19} />
        <div>
          <h2>{l('Préparer un disque', 'Plan a disk')}</h2>
          <p>{l('Estimation locale, sans réservation.', 'Local estimate. No space is reserved.')}</p>
        </div>
        <label>
          {l('Destination', 'Target')}
          <select value={kind} onChange={(e) => pick(e.target.value as typeof kind)}>
            <option value="rootdir">CT · rootdir</option>
            <option value="images">VM · images</option>
          </select>
        </label>
        <label>
          {l('Taille (Gio)', 'Size (GiB)')}
          <input type="number" min={1} value={size} onChange={(e) => edit(e.target.value)} />
        </label>
      </section>
      {!valid && (
        <Notice error>
          {l('Choisis un nombre entier positif.', 'Choose a positive whole number.')}
        </Notice>
      )}
      <div className="store-grid">
        {report.storage.map((s) => {
          const pct = s.total && s.used != null ? Math.round((s.used / s.total) * 100) : null
          const attachments = links.get(s.storage) ?? []
          const fit = capacity(s, kind, Number(size))
          return (
            <section className="panel store" key={s.storage}>
              <div className="split">
                <h2>
                  <Database size={17} />
                  {s.storage}
                </h2>
                <span className={'tag ' + (s.active && s.enabled !== false ? 'teal' : 'neutral')}>
                  {s.enabled === false
                    ? l('Désactivé', 'Disabled')
                    : s.active == null
                      ? l('État inconnu', 'Unknown')
                      : s.active
                        ? s.cached
                          ? l('Dernier relevé', 'Last reported')
                          : l('Actif', 'Active')
                        : l('Hors ligne', 'Offline')}
                </span>
              </div>
              <small>
                {s.type} ·{' '}
                {s.shared == null
                  ? l('Partage inconnu', 'Sharing unknown')
                  : s.shared
                    ? l('Partagé', 'Shared')
                    : l('Local', 'Local')}
              </small>
              <div className="split">
                <b>
                  {space(s.used)} / {space(s.total)}
                </b>
                <span>{pct == null ? '—' : pct + ' %'}</span>
              </div>
              <div className="capacity">
                <div
                  style={{
                    width: Math.min(100, pct ?? 0) + '%',
                    background: pct != null && pct >= 90 ? 'var(--warning)' : 'var(--success)',
                  }}
                />
              </div>
              <div className="split">
                <small>
                  {s.cached ? l('Libre estimé', 'Estimated free') : l('Disponible', 'Available')}
                </small>
                <strong>{space(freeSpace(s))}</strong>
              </div>
              <div className="actions">
                {s.content.length ? (
                  s.content.map((c) => (
                    <span className="count" key={c}>
                      {c}
                    </span>
                  ))
                ) : (
                  <small>{l('Contenu non renseigné', 'Content types unknown')}</small>
                )}
              </div>
              <details>
                <summary>
                  {l('Disques identifiés', 'Identified disks')} · {attachments.length}
                </summary>
                {attachments.map((disk, i) => (
                  <p key={i}>{disk}</p>
                ))}
                {!attachments.length && (
                  <p>{l('Aucun lien connu dans ce relevé.', 'No links known in this report.')}</p>
                )}
              </details>
              <div className="store-foot">
                <span
                  className={
                    'tag ' +
                    (!valid ? 'neutral' : fit === 'fits' ? 'teal' : fit === 'unknown' ? 'amber' : 'rose')
                  }
                >
                  {valid
                    ? s.cached && fit === 'fits'
                      ? l('Capacité à confirmer', 'May fit · verify')
                      : labels[fit]
                    : '—'}
                </span>
              </div>
            </section>
          )
        })}
      </div>
      <p>
        {l(
          'Pour les relevés Proxmox, le libre estimé correspond au total moins l’espace utilisé lors de la dernière mesure. Vérifie les quotas, les réservations et le provisionnement fin avant toute allocation. Les stockages ne sont pas additionnés.',
          'For Proxmox reports, estimated free space is total minus used at the last measurement. Check quotas, reservations and thin provisioning before allocating space. Storage totals are kept separate.',
        )}
      </p>
    </>
  )
}
function Filtering({ fw }: { fw?: Firewall }) {
  if (!fw)
    return (
      <Notice>
        {l(
          'Filtrage non relevé. Importe le relevé complet depuis le terminal Proxmox pour inspecter les politiques de cet hôte.',
          'No firewall information. Import the full report from the Proxmox terminal to check this host’s policies.',
        )}
      </Notice>
    )
  return (
    <>
      <div className="store-grid">
        {(
          [
            [l('Centre de données', 'Datacenter'), fw.datacenter],
            [l('Hôte', 'Host'), fw.host],
            [l('Option nftables', 'nftables option'), fw.nftBackend],
          ] as const
        ).map(([title, value]) => (
          <section className="panel store" key={title}>
            <h2>
              <ShieldCheck size={17} />
              {title}
            </h2>
            <Availability value={value} />
          </section>
        ))}
      </div>
      <section className="panel">
        <div className="panel-head">
          <h2>{l('Politiques par défaut', 'Default policies')}</h2>
          <small>{l('Chaînes de filtrage de l’hôte', 'Host filter chains')}</small>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[l('Outil', 'Tool'), l('Règles', 'Rules'), 'INPUT', 'FORWARD', 'OUTPUT'].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(['ipv4', 'ipv6'] as const).map((k) => {
                const entry = fw[k]
                return (
                  <tr key={k}>
                    <td>
                      <b>{k === 'ipv4' ? 'iptables' : 'ip6tables'}</b>
                    </td>
                    <td>{entry?.rules ?? l('Non lu', 'Not read')}</td>
                    {(['INPUT', 'FORWARD', 'OUTPUT'] as const).map((chain) => (
                      <td key={chain}>{entry?.policies[chain] ?? '—'}</td>
                    ))}
                  </tr>
                )
              })}
              <tr>
                <td>
                  <b>nftables</b>
                </td>
                <td>{fw.nft?.rules ?? l('Non lu', 'Not read')}</td>
                {['input', 'forward', 'output'].map((hook) => (
                  <td key={hook}>
                    {fw.nft?.chains
                      .filter((c) => c.hook === hook)
                      .map((c) => c.family + ' · ' + c.policy.toUpperCase())
                      .join(', ') || '—'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel store">
        <h2>
          <Layers size={17} />
          {l('Points de contrôle', 'Checks')}
        </h2>
        {(fw.datacenter === false || fw.host === false) && (
          <p>
            {l(
              'Une option de pare-feu Proxmox est désactivée. Vérifie les autres niveaux de filtrage.',
              'A Proxmox firewall setting is off. Check the other filtering layers.',
            )}
          </p>
        )}
        {(!fw.ipv4 || !fw.ipv6 || !fw.nft) && (
          <p>
            {l(
              'Lecture partielle. Un outil absent ou des droits insuffisants peuvent expliquer les champs manquants.',
              'Partial report. A missing utility or insufficient permissions may explain missing fields.',
            )}
          </p>
        )}
        <p>
          {l(
            'ACCEPT est la politique de repli. Des règles peuvent déjà avoir filtré les paquets. Une politique absente reste inconnue.',
            'ACCEPT is a fallback policy. Rules may already have filtered packets. A missing policy remains unknown.',
          )}
        </p>
        <p>
          {l(
            'Les totaux comptent toutes les tables visibles par outil. Les vues peuvent se recouper. Les règles brutes, adresses et commentaires restent sur l’hôte.',
            'Counts include all visible tables per tool. Views may overlap. Raw rules, addresses and comments remain on the host.',
          )}
        </p>
      </section>
      <Notice>
        {l(
          'Cette synthèse ne prouve ni le passage ni le blocage d’un flux. OPNsense et les pare-feu internes des invités ne sont pas inspectés.',
          'This summary cannot confirm whether traffic is allowed or blocked. OPNsense and guest firewalls are outside this check.',
        )}
      </Notice>
    </>
  )
}
export function Diagnostics({
  host,
  library,
  board,
  update,
  storage,
}: {
  host: Host
  library: Library
  board: Board
  update: (b: Board) => void
  storage: boolean
}) {
  const { go } = useUI()
  const [show, toggle] = useState(false)
  const { report, origin } = board
  return (
    <>
      <Heading
        title={storage ? l('Stockages', 'Storage') : l('Pare-feu hôte', 'Host firewall')}
        subtitle={
          storage
            ? l(
                'Capacités et affectations du relevé d’Exploration.',
                'Capacity and disk assignments from Discovery.',
              )
            : l('Filtrage du nœud, iptables et nftables.', 'Node filtering, iptables and nftables.')
        }
      >
        {host.profile?.access && (
          <>
            <RefreshHost host={host} library={library} />
            <ProxmoxLink host={host} node={report.name} />
          </>
        )}
        <button className={host.profile?.access ? 'secondary' : 'primary'} onClick={() => toggle(true)}>
          <Upload size={16} />
          {l('Importer un relevé', 'Import report')}
        </button>
      </Heading>
      {host.error && <Notice error>{host.error}</Notice>}
      <div className="panel panel-head">
        <div className="actions">
          <Server size={17} />
          <b>{report.name}</b>
          <span className={'tag ' + (report.sample ? 'amber' : 'blue')}>
            {report.sample
              ? l('Exemple fictif', 'Example data')
              : origin === 'ssh'
                ? l('Inventaire SSH', 'SSH inventory')
                : origin === 'drawing'
                  ? l('Dessin libre', 'Blank canvas')
                  : l('Relevé local', 'Local report')}
          </span>
        </div>
        <button className="link" onClick={() => go('explore')}>
          {l('Voir la carte', 'View map')}
          <ChevronRight size={14} />
        </button>
      </div>
      {storage ? <Storage report={report} /> : <Filtering fw={report.firewall} />}
      {show && (
        <ImportReport
          board={board}
          update={(b) => {
            update(b)
            toggle(false)
          }}
          close={() => toggle(false)}
        />
      )}
    </>
  )
}
