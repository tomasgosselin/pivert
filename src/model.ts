import { tr } from './messages.ts'
import { l } from './locale.ts'
import { recipe, type Engine } from './catalog.ts'

export type Zone = {
  id: string
  name: string
  vlan: number
  network: string
  color: string
  icon: string
}
export type Instance = {
  id: number
  name: string
  app: string
  zone: string
  ip: string
  active: boolean
  engine: Engine | 'VM'
  image: string
  cpu: number
  ram: number
  disk: number
  port: number
  volume: string
}
export type Rule = { source: string; target: number; port: number }
export type EventItem = { at: string; title: string; changes: string[] }
export type Lab = {
  version: 1
  zones: Zone[]
  instances: Instance[]
  rules: Rule[]
  events: EventItem[]
}
export type Draft = Instance & { sources: string[] }
export const palette = ['blue', 'violet', 'teal', 'amber', 'rose', 'indigo']
export const zoneIcons = ['globe', 'layers', 'database', 'shield', 'cloud', 'house']
export const guests = (lab: Lab) => lab.instances.filter((i) => i.app !== 'opnsense')
export const kind = (i: Instance) => (i.engine === 'CT' ? 'CT' : 'VM')
export const host = {
  name: 'pve-01',
  ip: '192.168.1.10',
  version: '9.1',
  bridge: 'vmbr0',
  ram: 65536,
  disk: 1024,
  cores: 16,
}
export const gateway = (z: Zone) => z.network.replace(/0\/24$/, '1')
export function initLab(): Lab {
  const zones: Zone[] = [
    { id: 'web', name: 'Web', vlan: 10, network: '10.0.10.0/24', color: 'blue', icon: 'globe' },
    {
      id: 'apps',
      name: 'Applications',
      vlan: 20,
      network: '10.0.20.0/24',
      color: 'violet',
      icon: 'layers',
    },
    {
      id: 'db',
      name: tr('Données'),
      vlan: 30,
      network: '10.0.30.0/24',
      color: 'teal',
      icon: 'database',
    },
    { id: 'ops', name: 'Management', vlan: 40, network: '10.0.40.0/24', color: 'amber', icon: 'shield' },
  ]
  function from(id: number, app: string, name: string, z: number, n: number, active = true): Instance {
    const { image, cpu, ram, disk, port, engine, volume } = recipe(app)
    return {
      id,
      app,
      name,
      zone: zones[z].id,
      ip: zones[z].network.replace(/0\/24$/, String(n)),
      active,
      image,
      cpu,
      ram,
      disk,
      port,
      engine,
      volume,
    }
  }
  return {
    version: 1,
    zones,
    instances: [
      {
        id: 100,
        app: 'opnsense',
        name: 'OPNsense',
        zone: '',
        ip: '192.168.1.1',
        active: true,
        engine: 'VM',
        image: '',
        cpu: 2,
        ram: 4096,
        disk: 32,
        port: 443,
        volume: '',
      },
      from(101, 'caddy', 'caddy-proxy', 0, 2),
      from(102, 'nginx', 'nginx-web', 0, 3),
      from(103, 'wordpress', 'wordpress', 0, 4),
      from(104, 'nextcloud', 'nextcloud', 1, 2),
      from(105, 'gitea', 'gitea', 1, 3),
      from(106, 'jellyfin', 'jellyfin', 1, 4, false),
      from(107, 'postgres', 'postgresql', 2, 2),
      from(108, 'redis', 'redis', 2, 3),
      from(109, 'grafana', 'grafana', 3, 2),
      from(110, 'prometheus', 'prometheus', 3, 3),
      from(111, 'uptime', 'uptime-kuma', 3, 4, false),
    ],
    rules: [
      { source: 'i101', target: 102, port: 80 },
      { source: 'i101', target: 103, port: 80 },
      { source: 'i101', target: 104, port: 80 },
      { source: 'i104', target: 107, port: 5432 },
      { source: 'i104', target: 108, port: 6379 },
      { source: 'i109', target: 110, port: 9090 },
      { source: 'zops', target: 109, port: 3000 },
    ],
    events: [],
  }
}

export function sources(lab: Lab) {
  return [
    ...lab.zones.map((z) => ({ id: 'z' + z.id, name: 'Zone ' + z.name, zone: z.id, ip: z.network })),
    ...guests(lab).map((i) => ({ id: 'i' + i.id, name: i.name, zone: i.zone, ip: i.ip })),
  ]
}
export const sourceOf = (lab: Lab, key: string) => sources(lab).find((s) => s.id === key)
export function nextAddress(lab: Lab, id: string, except?: number) {
  const z = lab.zones.find((z) => z.id === id)
  if (!z) return ''
  const used = new Set(lab.instances.filter((i) => i.id !== except).map((i) => i.ip))
  for (let n = 2; n < 255; n++) {
    const ip = z.network.replace(/0\/24$/, String(n))
    if (!used.has(ip)) return ip
  }
  return ''
}
export function draftFor(lab: Lab, app: string, zone = lab.zones[0].id): Draft {
  const r = recipe(app)
  const base = app === 'custom' ? 'service' : app
  let seq = 1
  const name = () => base + '-' + String(seq).padStart(2, '0')
  while (lab.instances.some((i) => i.name.toLowerCase() === name())) seq++
  return {
    id: Math.max(...lab.instances.map((i) => i.id)) + 1,
    name: name(),
    app,
    zone,
    active: true,
    ip: nextAddress(lab, zone),
    engine: r.engine,
    cpu: r.cpu,
    ram: r.ram,
    disk: r.disk,
    image: r.image,
    volume: r.volume,
    port: r.port,
    sources: [],
  }
}
export const numeric = (n: number, min: number, max: number) =>
  Number.isInteger(n) && n >= min && n <= max
export function validateZone(lab: Lab, z: Zone) {
  const other = lab.zones.filter((v) => v.id !== z.id)
  if (!/^[\p{L}\d][\p{L}\d _-]{0,20}$/u.test(z.name.trim()))
    return tr('Nom de zone invalide (1 à 21 caractères).')
  if (other.some((v) => v.name.toLowerCase() === z.name.trim().toLowerCase()))
    return tr('Ce nom de zone existe déjà.')
  if (!numeric(z.vlan, 1, 4094) || other.some((v) => v.vlan === z.vlan))
    return tr('Choisis un VLAN libre de 1 à 4094.')
  const [a, b, c, ...rest] = z.network.split('.')
  if (
    ![a, b, c].every((x) => numeric(Number(x), 0, 255) && String(Number(x)) === x) ||
    rest.length !== 1 ||
    rest[0] !== '0/24' ||
    !(a === '10' || (a === '192' && b === '168') || (a === '172' && numeric(+b, 16, 31)))
  )
    return tr('Sous-réseau privé attendu, par exemple 10.0.50.0/24.')
  if (z.network === '192.168.1.0/24' || other.some((v) => v.network === z.network))
    return tr('Réseau déjà utilisé ou réservé à l’hôte.')
  return ''
}
export function validate(lab: Lab, d: Draft) {
  const others = lab.instances.filter((i) => i.id !== d.id)
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(d.name))
    return tr('Nom DNS attendu en minuscules, chiffres et tirets internes.')
  if (others.some((i) => i.name.toLowerCase() === d.name)) return tr('Ce nom est déjà utilisé.')
  const z = lab.zones.find((v) => v.id === d.zone)
  const ipEnd = d.ip.split('.').at(-1)
  if (
    !z ||
    !numeric(Number(ipEnd), 2, 254) ||
    d.ip !== z.network.replace(/0\/24$/, String(Number(ipEnd)))
  )
    return tr('Adresse attendue dans la zone, entre .2 et .254.')
  if (others.some((i) => i.ip === d.ip)) return tr('Cette adresse IP est déjà réservée.')
  if (
    !/^[\w][\w./:@-]{0,180}$/.test(d.image) ||
    d.image.includes('://') ||
    d.image.includes('..') ||
    (d.image.includes('@') && !/@sha256:[a-f0-9]{64}$/.test(d.image))
  )
    return tr('Vérifie la référence de l’image, sans URL ni identifiants.')
  if (!numeric(d.port, 1, 65535)) return tr('Port TCP attendu de 1 à 65535.')
  if (!numeric(d.cpu, 1, host.cores) || !numeric(d.ram, 256, host.ram) || !numeric(d.disk, 2, host.disk))
    return tr('Ressources hors limites (1–16 vCPU, 256–65536 Mio, 2–1024 Gio).')
  if (
    d.ram + others.reduce((a, i) => a + i.ram, 0) > host.ram ||
    d.disk + others.reduce((a, i) => a + i.disk, 0) > host.disk
  )
    return tr('Capacité de la maquette dépassée (RAM ou disque alloué).')
  if (d.volume && (!/^\/[a-zA-Z0-9._/-]+$/.test(d.volume) || d.volume.includes('..')))
    return tr('Chemin de volume absolu attendu.')
  if (d.sources.some((key) => !sourceOf(lab, key) || key === 'i' + d.id))
    return tr('Source inconnue ou identique à la destination.')
  return ''
}
export function route(lab: Lab, source: string, dest: Instance) {
  const src = sourceOf(lab, source)
  if (!src) throw new Error(tr('Source inconnue'))
  return src.zone === dest.zone ? 'Proxmox' : 'OPNsense + Proxmox'
}
export function flow(lab: Lab, r: Rule, to?: Instance) {
  const src = sourceOf(lab, r.source)!
  const dest = to ?? lab.instances.find((i) => i.id === r.target)!
  const ingress = lab.zones.find((z) => z.id === src.zone)!
  const via =
    src.zone === dest.zone
      ? 'Proxmox · net0'
      : `OPNsense · ${l('entrée', 'inbound')} ${ingress.name} + Proxmox · net0`
  return `${src.name} (${src.ip}) → ${dest.name} (${dest.ip}) · TCP ${r.port} · ${via}`
}
export function record(lab: Lab, title: string, changes: string[]): Lab {
  return {
    ...lab,
    events: [{ at: new Date().toISOString(), title, changes }, ...lab.events].slice(0, 100),
  }
}
export function plan(lab: Lab, d: Draft) {
  const error = validate(lab, d)
  if (error) throw new Error(error)
  const { sources: allowed, ...instance } = d
  const zone = lab.zones.find((z) => z.id === d.zone)!
  const previous = lab.instances.find((i) => i.id === d.id)
  if (previous?.app === 'opnsense') throw new Error(tr('VM système protégée'))
  const rules = Array.from(new Set(allowed), (source) => ({ source, target: d.id, port: d.port }))
  const next = {
    ...lab,
    instances: previous
      ? lab.instances.map((i) => (i.id === d.id ? instance : i))
      : [instance, ...lab.instances],
    rules: [...lab.rules.filter((r) => r.target !== d.id), ...rules],
  }
  const affected = (r: Rule) => r.target === d.id || r.source === 'i' + d.id
  const oldFlows = new Set(lab.rules.filter(affected).map((r) => flow(lab, r)))
  const newFlows = new Set(next.rules.filter(affected).map((r) => flow(next, r)))
  // A zone-wide allow also affects a guest joining or leaving that subnet.
  const inherited = (id: string) => next.rules.filter((r) => r.source === 'z' + id && r.target !== d.id)
  const changes = [
    `${previous ? tr('Modifier') : tr('Créer')} ${kind(d)} ${d.id} · ${d.name} ${l('sur', 'on')} ${host.name} · ${d.cpu} vCPU, ${d.ram} ${tr('Mio')}, ${d.disk} ${tr('Gio')}`,
    `${d.engine === 'CT' ? tr('LXC depuis OCI') : d.engine} · ${d.image}${d.volume ? ' · ' + d.volume : ''}`,
    `net0 → ${host.bridge} · VLAN ${zone.vlan} · ${previous && previous.ip !== d.ip ? previous.ip + ' → ' : ''}${d.ip}/24 · ${l('passerelle', 'gateway')} ${gateway(zone)}`,
    ...[...oldFlows].filter((f) => !newFlows.has(f)).map((f) => tr('Retirer · ') + f),
    ...[...newFlows].filter((f) => !oldFlows.has(f)).map((f) => tr('Autoriser · ') + f),
    ...(previous && previous.zone !== d.zone
      ? inherited(previous.zone).map(
          (r) => tr('Fin de l’appartenance au groupe source · ') + flow(next, r),
        )
      : []),
    ...(previous?.zone !== d.zone
      ? inherited(d.zone).map((r) => tr('Accès hérité de la nouvelle zone · ') + flow(next, r))
      : []),
    l(
      `Refuser les autres sources sur TCP ${d.port} · aucune publication WAN`,
      `Deny other sources on TCP ${d.port} · no WAN exposure`,
    ),
  ]
  const action = !previous
    ? tr('Déploiement de ')
    : previous.zone !== d.zone
      ? tr('Déplacement de ')
      : tr('Modification de ')
  return { changes, next: record(next, action + d.name, changes) }
}
export function removeInstance(lab: Lab, i: Instance) {
  if (i.app === 'opnsense') throw new Error(tr('VM système protégée'))
  const affects = (r: Rule) => r.source === 'i' + i.id || r.target === i.id
  const changes = [
    l(`Libérer ${i.ip} et retirer ${kind(i)} ${i.id}`, `Release ${i.ip} and remove ${kind(i)} ${i.id}`),
    ...lab.rules.filter(affects).map((r) => tr('Retirer · ') + flow(lab, r)),
  ]
  return record(
    {
      ...lab,
      instances: lab.instances.filter((v) => v.id !== i.id),
      rules: lab.rules.filter((r) => !affects(r)),
    },
    tr('Suppression de ') + i.name,
    changes,
  )
}
