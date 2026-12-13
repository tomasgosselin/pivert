import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  ArrowRight,
  LoaderCircle,
  SlidersHorizontal,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { Shell, Logo, Notice, useUI } from './ui.tsx'
import { l } from './locale.ts'
import { type Board, segmentKey, segmentTitle, observed } from './exploration.ts'
import type { Host } from './useHost.tsx'
import type { Recipe } from './catalog.ts'
import { size } from './FleetStats.tsx'
import { Unlock } from './GuestKey.tsx'
import { ServiceAccess } from './ServiceAccess.tsx'
import {
  service,
  problem,
  stepNames,
  type Options,
  type Job,
  type Scope,
  type RouterZone,
} from './service.ts'

type Props = { host: Host; board: Board; apps: Recipe[]; reason: (code: string) => string }
const num = (v: FormData, k: string) => Number(v.get(k))
const field = (v: FormData, k: string) => String(v.get(k) ?? '').trim()
function summary(job: Job, board: Board) {
  const p = job.plan
  const lane = board.lanes.find((z) => segmentKey(z) === segmentKey(p))
  const name = job.zone ?? lane?.name
  return (name && name !== p.bridge ? name + ' · ' : '') + segmentTitle(p)
}

export function ServiceDeploy({ host, board, apps, reason }: Props) {
  const { open, notify } = useUI()
  const profile = host.profile!
  const access = profile.access!
  const [options, setOptions] = useState<Options>()
  const [loading, setLoading] = useState(false)
  const [revision, reload] = useState(0)
  const [app, pick] = useState(apps[0])
  const [zone, selectZone] = useState('')
  const [fixed, setFixed] = useState(false)
  const [router, setRouter] = useState('')
  const [mapped, mapZones] = useState<RouterZone[]>([])
  const gateway = board.gateway === undefined ? profile.opnsenseVmid : board.gateway
  const [sources, allow] = useState<Scope[]>([])
  const [error, warn] = useState('')
  const [busy, work] = useState(false)
  const [job, show] = useState<Job>()
  const [last, remember] = useState<Job>()
  const [copied, mark] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const mounted = useRef(false)
  const explain = (code: string) => problem(code, reason)
  const targetStores = options?.targets.filter((v) => v.kind === 'rootdir') ?? []
  const bridges = options?.bridges ?? []
  const zones = [
    ...new Map(
      [
        ...bridges.map((bridge) => ({ bridge, tag: null, name: bridge })),
        ...observed(board.report),
        ...board.lanes,
        ...mapped,
      ]
        .filter((lane) => bridges.includes(lane.bridge))
        .map((lane) => [segmentKey(lane), lane]),
    ).values(),
  ]
  const selected =
    zones.find((z) => segmentKey(z) === zone) ?? (!zone && zones.length === 1 ? zones[0] : undefined)
  const custom = zone === 'custom'
  const running = job?.phase === 'running'
  const names = stepNames()
  const valid = !!options?.templates.length && !!targetStores.length && !!bridges.length
  const latest = () => service<{ job: Job | null }>(access, 'status')
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    let active = true
    if (job) return
    async function fetchOptions() {
      try {
        const { job: old } = await latest()
        if (!active) return
        if (old?.phase === 'running') {
          show(old)
          return
        }
        if (old && old.phase !== 'review') remember(old)
        const list = await service<Options>(access, 'options')
        if (active) setOptions(list)
      } catch (e) {
        if (active) warn((e as Error).message)
      }
    }
    warn('')
    setOptions(undefined)
    void fetchOptions()
    return () => {
      active = false
    }
  }, [access, revision])
  useEffect(() => {
    if (!running) return
    let active = true
    const timer = setInterval(() => {
      void latest()
        .then(({ job: progress }) => {
          if (!active || progress?.token !== job?.token) return
          if (progress.phase === 'running')
            show((current) => (current?.phase === 'running' ? progress : current))
          else if (!busy && progress.phase !== 'review') {
            show(progress)
            remember(progress)
            if (progress.created) void host.refresh(profile, notify, progress.plan.id)
          }
        })
        .catch(() => {})
    }, 850)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [running, job?.token, busy])
  async function review() {
    if (
      !form.current ||
      !options ||
      busy ||
      loading ||
      !form.current.reportValidity() ||
      (!custom && !selected)
    )
      return
    const values = new FormData(form.current)
    const plan = {
      name: field(values, 'name'),
      id: num(values, 'id'),
      storage: field(values, 'storage'),
      media: field(values, 'media'),
      bridge: custom ? field(values, 'bridge') : selected!.bridge,
      tag: custom ? (field(values, 'tag') ? num(values, 'tag') : null) : selected!.tag,
      ip: fixed ? field(values, 'ip') : 'dhcp',
      gw: fixed ? field(values, 'gw') : '',
      cores: num(values, 'cores'),
      memory: num(values, 'memory'),
      disk: num(values, 'disk'),
      app: {
        name: app.id,
        image: field(values, 'image'),
        port: num(values, 'port'),
        internal: num(values, 'internal'),
      },
    }
    work(true)
    warn('')
    mark(false)
    try {
      const rows = sources.map((s) => (s.source === 'zone' || router ? s : { ...s, iface: 'direct' }))
      const zoneMatch = !custom && mapped.find((z) => segmentKey(z) === segmentKey(plan))
      const next = await service<Job>(access, 'review', {
        plan,
        sources: rows,
        router: router || undefined,
        zone: zoneMatch ? { ...zoneMatch, gateway } : undefined,
      })
      show(next)
      remember(undefined)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      work(false)
    }
  }
  async function run(current: Job) {
    if (busy || running) return
    work(true)
    warn('')
    setUnlocked(false)
    show({ ...current, phase: 'running', finished: [], stage: 'checks', error: undefined })
    try {
      const data = await service<Job>(access, current.phase === 'failed' ? 'retry' : 'apply', {
        token: current.phase === 'failed' ? current.retryToken : current.token,
        confirmed: true,
      })
      if (!mounted.current) return
      show(data)
      remember(data)
    } catch (e) {
      const code = (e as Error).message
      const status = await latest().catch(() => null)
      show(status?.job ?? current)
      warn(code)
    } finally {
      work(false)
    }
  }
  function close() {
    if (busy || running) return
    if (job && job.phase !== 'review') {
      reload((v) => v + 1)
      allow([])
      selectZone('')
      setFixed(false)
    }
    show(undefined)
    warn('')
    mark(false)
    setUnlocked(false)
  }
  const hasCT =
    job &&
    board.report.guests.some((g) => g.id === job.plan.id && g.name === job.plan.name && g.kind === 'CT')
  const routed = job?.routes.filter((r) => !r.local) ?? []
  const state = job?.phase
  const serviceAddress = job?.ip ? job.ip + ':' + job.plan.app.port : ''
  const selectedApp = app.id === 'custom'
  return (
    <>
      <div className="split">
        <h2>{l('Application Docker', 'Docker application')}</h2>
        <button className="link" disabled={busy || loading} onClick={() => reload((v) => v + 1)}>
          <RefreshCw size={14} />
          {l('Actualiser', 'Refresh')}
        </button>
      </div>
      {last && (
        <button className="link svc-last" onClick={() => show(last)}>
          {l('Dernier déploiement', 'Last deployment')} · {last.plan.name} ·{' '}
          {last.phase === 'done' ? last.ip : l('À reprendre', 'Needs attention')}{' '}
          <ArrowRight size={14} />
        </button>
      )}
      {!options && !error && <small role="status">{l('Chargement du nœud…', 'Loading node…')}</small>}
      {options && (
        <>
          <div className="app-options">
            {apps.map((a) => (
              <button
                type="button"
                key={a.id}
                aria-pressed={a.id === app.id}
                onClick={() => {
                  pick(a)
                  warn('')
                }}
              >
                <Logo id={a.id} size={19} />
                {a.name}
              </button>
            ))}
          </div>
          {!valid && (
            <Notice error>
              {l(
                'Il faut un bridge, un stockage CT et un modèle standard Debian ou Ubuntu. Pour le téléchargement automatique de Debian, active les modèles sur un stockage et actualise la liste pveam.',
                'Provide a bridge, CT storage and a standard Debian or Ubuntu template. Enable templates on a storage and refresh pveam for automatic Debian downloads.',
              )}
            </Notice>
          )}
          <form
            className="adm-stack"
            ref={form}
            onSubmit={(e) => {
              e.preventDefault()
              void review()
            }}
            onChange={() => warn('')}
          >
            <div className="adm-grid">
              <label>
                {l('Nom du CT', 'CT name')}
                <input
                  name="name"
                  required
                  maxLength={63}
                  placeholder={app.id + '-01'}
                  autoComplete="off"
                />
              </label>
              <label>
                {l('Zone réseau', 'Network zone')}
                <select
                  required
                  disabled={loading}
                  value={custom ? 'custom' : selected ? segmentKey(selected) : ''}
                  onChange={(e) => selectZone(e.target.value)}
                >
                  <option disabled value="">
                    {l('Choisir la zone…', 'Choose zone…')}
                  </option>
                  {zones.map((z) => (
                    <option key={segmentKey(z)} value={segmentKey(z)}>
                      {z.name === z.bridge || z.name.startsWith('VLAN ')
                        ? segmentTitle(z)
                        : z.name + ' · ' + segmentTitle(z)}
                    </option>
                  ))}
                  <option value="custom">{l('Autre bridge ou VLAN…', 'Other bridge or VLAN…')}</option>
                </select>
              </label>
            </div>
            {custom && (
              <div className="adm-grid">
                <label>
                  Bridge
                  <select name="bridge" required>
                    {bridges.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                </label>
                <label>
                  VLAN
                  <input
                    name="tag"
                    type="number"
                    min="1"
                    max="4094"
                    placeholder={l('Sans tag', 'Untagged')}
                  />
                </label>
              </div>
            )}
            <details
              className="svc-settings"
              key={app.id}
              open={selectedApp || !options.next || undefined}
              onInvalid={(e) => {
                e.currentTarget.open = true
              }}
            >
              <summary>
                <SlidersHorizontal size={15} />{' '}
                {l('Réglages du CT, de l’image et des ports', 'CT, image and port settings')} ·{' '}
                {fixed ? l('IP fixe', 'Static IP') : 'DHCP'}
              </summary>
              <div className="adm-stack">
                <div className="adm-grid">
                  <label>
                    Image
                    <input
                      name="image"
                      required
                      defaultValue={app.image}
                      placeholder="nginx:stable-alpine"
                    />
                  </label>
                  <div className="adm-grid">
                    <label>
                      {l('Port du CT', 'CT port')}
                      <input
                        type="number"
                        required
                        name="port"
                        min={1}
                        max={65535}
                        defaultValue={app.port}
                      />
                    </label>
                    <label>
                      {l('Port Docker', 'Docker port')}
                      <input
                        type="number"
                        required
                        name="internal"
                        min={1}
                        max={65535}
                        defaultValue={app.port}
                      />
                    </label>
                  </div>
                  <label>
                    {l('Modèle LXC', 'LXC template')}
                    <select name="media" required>
                      {options.templates.map((m) => (
                        <option value={m} key={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {l('Stockage', 'Storage')}
                    <select name="storage" required>
                      {targetStores.map((s) => (
                        <option value={s.name} key={s.name}>
                          {s.name} · {size(s.avail)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="svc-limits">
                  <label>
                    VMID
                    <input
                      type="number"
                      name="id"
                      min="100"
                      max="999999999"
                      required
                      defaultValue={options.next ?? ''}
                    />
                  </label>
                  <label>
                    vCPU
                    <input
                      type="number"
                      name="cores"
                      min={1}
                      max={256}
                      required
                      defaultValue={app.cpu}
                    />
                  </label>
                  <label>
                    {l('RAM (Mio)', 'RAM (MiB)')}
                    <input
                      name="memory"
                      type="number"
                      min={128}
                      max={1048576}
                      required
                      defaultValue={Math.max(app.ram, 1024)}
                    />
                  </label>
                  <label>
                    {l('Disque (Gio)', 'Disk (GiB)')}
                    <input
                      name="disk"
                      type="number"
                      min={1}
                      max={16384}
                      required
                      defaultValue={Math.max(app.disk, 8)}
                    />
                  </label>
                </div>
                <label className="adm-check">
                  <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
                  {l('Utiliser une adresse IPv4 fixe', 'Use static IPv4')}
                </label>
                {fixed && (
                  <div className="adm-grid">
                    <label>
                      IPv4 / CIDR
                      <input name="ip" required placeholder="10.0.2.21/24" />
                    </label>
                    <label>
                      {l('Passerelle', 'Gateway')}
                      <input name="gw" placeholder="10.0.2.1" />
                    </label>
                  </div>
                )}
              </div>
            </details>
          </form>
          <ServiceAccess
            access={access}
            guests={board.report.guests}
            gateway={gateway}
            onZones={mapZones}
            rows={sources}
            change={(rows) => {
              allow(rows)
              warn('')
            }}
            router={router}
            useRouter={setRouter}
            reason={explain}
            loading={loading}
            setLoading={setLoading}
          />
          <div className="svc-foot split">
            <small>
              <ShieldCheck size={16} />{' '}
              {l(
                'Filtrage Proxmox et Docker. OPNsense pour les accès entre réseaux.',
                'Proxmox and Docker filtering. OPNsense for routed access.',
              )}
            </small>
            <button
              className="primary"
              disabled={!valid || busy || loading || !sources.length}
              onClick={() => void review()}
            >
              {busy
                ? l('Vérification…', 'Checking…')
                : l('Vérifier le déploiement', 'Review deployment')}
              <ArrowRight size={15} />
            </button>
          </div>
        </>
      )}
      {error && !job && <Notice error>{explain(error)}</Notice>}
      {error === 'locked' && !job && <Unlock done={() => reload((v) => v + 1)} />}
      {job && (
        <Shell
          wide
          title={
            state === 'done'
              ? names.done
              : state === 'failed'
                ? l('Déploiement interrompu', 'Deployment interrupted')
                : running
                  ? l('Déploiement en cours', 'Deploying')
                  : l('Vérifier le déploiement', 'Review deployment')
          }
          kicker={board.report.name + ' · CT ' + job.plan.id + ' · ' + job.plan.name}
          onClose={close}
          footer={
            <>
              <button className="secondary" disabled={busy || running} onClick={close}>
                {state === 'review'
                  ? l('Modifier', 'Edit')
                  : l('Retour au catalogue', 'Back to catalog')}
              </button>
              {state === 'review' && (
                <button className="primary" disabled={busy} onClick={() => void run(job)}>
                  {l('Appliquer', 'Apply')}
                </button>
              )}
              {state === 'failed' && job.canRetry && (
                <button className="primary" disabled={busy} onClick={() => void run(job)}>
                  {l('Appliquer', 'Apply')}
                </button>
              )}
              {job.created && hasCT && !running && (
                <button
                  className={state === 'done' ? 'primary' : 'secondary'}
                  disabled={busy}
                  onClick={() => {
                    close()
                    open({ type: 'guest', id: job.plan.id })
                  }}
                >
                  {l('Gérer l’instance', 'Manage guest')}
                </button>
              )}
            </>
          }
        >
          <div className="adm-stack svc-plan">
            <div className="split">
              <b>
                {job.plan.app.image} · TCP {job.plan.app.port} → {job.plan.app.internal}
              </b>
              <small>{summary(job, board)}</small>
            </div>
            {state === 'review' && (
              <>
                <p>
                  {job.plan.cores} vCPU · {job.plan.memory} MiB · {job.plan.storage} · {job.plan.disk}{' '}
                  GiB · {job.plan.ip} {job.plan.gw}
                </p>
                <small>
                  {job.download ? l('Télécharger le modèle', 'Download template') : 'LXC'} ·{' '}
                  {job.plan.media}
                </small>
                <small>
                  {l(
                    'CT non privilégié avec démarrage automatique, nesting et keyctl. PiVErt installe Docker et un filtre nftables persistant pour ce port.',
                    'Unprivileged CT with auto-start, nesting and keyctl. PiVErt installs Docker and a persistent nftables filter for this port.',
                  )}
                </small>
              </>
            )}
            {running && (
              <div role="status" className="adm-stack">
                {job.finished.map((k) => (
                  <span className="svc-ok" key={k}>
                    <CheckCircle2 size={16} />
                    {names[k]}
                  </span>
                ))}
                <b className="actions">
                  <LoaderCircle size={16} className="svc-spin" />
                  {names[job.stage ?? 'checks']}
                </b>
                <small>
                  {l('Garde PiVErt ouvert jusqu’au résultat.', 'Keep PiVErt open until it finishes.')}
                </small>
              </div>
            )}
            {state === 'done' && (
              <>
                <div className="adm-result">
                  <span className="svc-ok">
                    <CheckCircle2 size={17} />
                    {l('Port TCP vérifié depuis le CT', 'TCP port verified inside CT')}
                  </span>
                  <div className="split">
                    <code>{serviceAddress}</code>
                    <button
                      className="link"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(serviceAddress)
                          mark(true)
                        } catch {
                          notify(serviceAddress)
                        }
                      }}
                    >
                      <Copy size={14} />
                      {copied ? l('Copié', 'Copied') : l('Copier l’adresse', 'Copy address')}
                    </button>
                  </div>
                  <small>
                    Proxmox · {job.pve} {l('règle(s) vérifiée(s)', 'verified rule(s)')} · OPNsense ·{' '}
                    {job.rules.length} {l('appliquée(s)', 'applied')}
                  </small>
                </div>
              </>
            )}
            {state === 'failed' && (
              <>
                <Notice error>
                  {names[job.stage ?? 'checks']} · {explain(job.error ?? 'unverified')}
                </Notice>
                {job.canRetry && (
                  <Notice>
                    {l(
                      'Reprise sur ce CT · Appliquer vérifie le CT conservé et reprend le déploiement avec les accès affichés.',
                      'Resume on this CT · Apply verifies the existing CT and resumes deployment with the access shown.',
                    )}
                  </Notice>
                )}
                {job.created && (
                  <small>
                    {l('CT conservé', 'CT kept')} · {job.plan.id} {job.ip} · Proxmox · {job.pve ?? 0}{' '}
                    {l('règle(s) vérifiée(s)', 'verified rule(s)')}
                  </small>
                )}
                {job.cleanup === true && (
                  <small>
                    {l(
                      'Les autorisations OPNsense de cette tentative ont été retirées.',
                      'OPNsense rules from this attempt were withdrawn.',
                    )}
                  </small>
                )}
                {job.cleanup === false && (
                  <Notice error>
                    {l(
                      'Vérifie les règles et le rechargement dans OPNsense avant de continuer.',
                      'Check rules and reload in OPNsense before continuing.',
                    )}
                  </Notice>
                )}
                {job.stopFailed && (
                  <Notice error>
                    {l(
                      'Arrêt Docker non confirmé. Vérifie le conteneur dans le CT.',
                      'Docker stop unconfirmed. Verify the container in the CT.',
                    )}
                  </Notice>
                )}
              </>
            )}
            {error && <Notice error>{explain(error)}</Notice>}
            {!unlocked && (error === 'locked' || job.error === 'locked') && (
              <Unlock
                done={() => {
                  warn('')
                  setUnlocked(true)
                  notify(l('Coffre ouvert', 'Vault unlocked'))
                }}
              />
            )}
            {host.error && <Notice error>{host.error}</Notice>}
            {!running && (
              <>
                <h2>
                  {l('Accès au port TCP', 'TCP port access')} {job.plan.app.port}
                </h2>
                <div className="svc-grants">
                  {job.routes.map((row) => (
                    <div className="svc-grant" key={row.source}>
                      <b>
                        {row.guest && board.report.guests.find((g) => g.id === row.guest)?.name + ' · '}
                        {row.source === 'zone' ? l('Sous-réseau du CT', 'CT subnet') : row.source}
                      </b>
                      <small>
                        {row.local
                          ? 'Proxmox · ' + l('Même réseau', 'Same subnet')
                          : 'Proxmox + OPNsense · ' + row.label + ' (' + row.iface + ')'}
                      </small>
                    </div>
                  ))}
                </div>
                {!job.cluster && (
                  <Notice>
                    {l(
                      'Le pare-feu global Proxmox est désactivé. Les règles du CT sont enregistrées et le filtre local nftables protège le port. Le réglage global reste inchangé.',
                      'Datacenter firewall is off. CT rules are saved and nftables protects the port. The global setting stays unchanged.',
                    )}
                  </Notice>
                )}
                {job.plan.ip === 'dhcp' && (
                  <small>
                    {l(
                      'PiVErt utilise l’adresse attribuée par DHCP et évite les règles routées pour le même sous-réseau. Réserve cette adresse pour que les règles restent valides.',
                      'PiVErt uses the DHCP address and skips routed rules on the same subnet. Reserve that address to keep rules valid.',
                    )}
                  </small>
                )}
                {!!routed.length && <small>OPNsense · {job.router}</small>}
                {!!routed.length && state === 'review' && (
                  <Notice>
                    {l(
                      'Le rechargement d’OPNsense applique aussi les autres changements de filtrage en attente.',
                      'The OPNsense reload will also apply other pending firewall changes.',
                    )}
                  </Notice>
                )}
                {job.rules.length > 0 && (
                  <details>
                    <summary>{l('Règles OPNsense', 'OPNsense rules')}</summary>
                    {job.rules.map((r) => (
                      <p key={r.description}>
                        {r.description} · {r.uuid}
                      </p>
                    ))}
                  </details>
                )}
              </>
            )}
          </div>
        </Shell>
      )}
    </>
  )
}
