import { placements, segmentKey, type Board } from './exploration.ts'
import { kind, type Lab } from './model.ts'

export type Source = Board | Lab | null
type Card = {
  ref: string
  bridge: string | null
  vlan: number | null | 'unknown'
  trunk: boolean
  filtre: boolean | null
  cible: string | null
  deplacable: boolean
}
type Node = {
  ref: string
  nom?: string
  type: 'CT' | 'VM'
  nonPrivilegie: boolean | null
  cartes: Card[] | null
}
export type Snapshot = {
  origine: Board['origin'] | 'simulation'
  opnsense: string | null
  zones: { ref: string; nom?: string; bridge: string; vlan: number | null }[]
  machines: Node[]
  acces?: { source: string; cible: string; tcp: number }[]
}
export const maxContext = 60000
export const maxHistory = 20
export const maxQuestion = 3000
const pages = [
  'projects',
  'home',
  'explore',
  'instances',
  'catalog',
  'map',
  'zones',
  'access',
  'history',
  'ssh',
  'opnsense',
  'terminal',
  'containers',
  'updates',
  'storage',
  'firewall',
] as const
const actions = [
  'proxmox_config',
  'proxmox_api',
  'opnsense_api',
  'ssh_commands',
  'start',
  'reboot',
  'shutdown',
  'settings',
  'network',
  'move',
  'firewall',
  'snapshot',
  'update',
  'clone',
  'docker',
  'container-start',
  'container-stop',
  'container-restart',
  'pull',
  'compose-up',
  'compose-pull',
  'compose-stop',
  'compose-restart',
  'simulate',
  'undo',
] as const
const reasons = [
  'timeout',
  'unverified',
  'power',
  'state',
  'pct',
  'locked',
  'auth',
  'connect',
  'changed',
  'busy',
  'docker',
] as const
export function activityAction(value: unknown) {
  return actions.find((action) => action === value)
}
export function activityReason(value: unknown): ActivityEvent['reason'] {
  return reasons.find((reason) => reason === value)
}
export type ActivityEvent = {
  action: (typeof actions)[number]
  outcome: 'pending' | 'succeeded' | 'failed' | 'unverified' | 'partial'
  at: number
  ref?: string
  reason?: (typeof reasons)[number]
}
export type Activity = {
  page: (typeof pages)[number]
  selected?: { ref: string; type: 'CT' | 'VM'; state: 'running' | 'stopped' | 'unknown' }
  events: ActivityEvent[]
}
export function validActivity(value: Activity) {
  const shape = (obj: object, fields: string[]) =>
    !!obj &&
    typeof obj === 'object' &&
    !Array.isArray(obj) &&
    Object.keys(obj).every((k) => fields.includes(k))
  const machineRef = (ref: string) => typeof ref === 'string' && /^M[1-9]\d{0,3}$/.test(ref)
  return (
    shape(value, ['page', 'selected', 'events']) &&
    pages.includes(value.page) &&
    (value.selected === undefined ||
      (shape(value.selected, ['ref', 'type', 'state']) &&
        machineRef(value.selected.ref) &&
        ['CT', 'VM'].includes(value.selected.type) &&
        ['running', 'stopped', 'unknown'].includes(value.selected.state))) &&
    Array.isArray(value.events) &&
    value.events.length <= 8 &&
    value.events.every(
      (e) =>
        shape(e, ['action', 'outcome', 'at', 'ref', 'reason']) &&
        actions.includes(e.action) &&
        (e.reason === undefined || reasons.includes(e.reason)) &&
        ['pending', 'succeeded', 'failed', 'unverified', 'partial'].includes(e.outcome) &&
        Number.isSafeInteger(e.at) &&
        e.at > 0 &&
        (e.ref === undefined || machineRef(e.ref)),
    )
  )
}

export type MemoryOperation = {
  automatic?: boolean
  phase?: string
  status: 'partial' | 'verified' | 'failed' | 'unverified' | 'cancelled' | 'expired' | 'refused'
  at: number
  id?: number
  action?: string
  error?: string
  reason?: string
}
export type MemoryTurn = {
  operations?: MemoryOperation[]
  ct?: { id: number; ref: string }
  question: string
  answer: string
  at: number
  sharing: string
  activity?: Activity
}
export type ArchivedChat = { id: string; title: string; at: number; count: number; legacy?: boolean }
export type Thread = {
  turns: MemoryTurn[]
  revision?: string
  active?: string
  outputOnly?: boolean
  archived?: ArchivedChat[]
}
export type LiveRequest = {
  access: string
  page: Activity['page']
  selected?: number
  names: boolean
  addresses?: boolean
  router?: string
  only?: number
  inspect?: true
  plans?: boolean
  sshOnly?: true
  sshOutput?: true
  previous?: number
}
export function sharingMode(context: Snapshot | null, activity?: Activity, live?: LiveRequest) {
  const named =
    context && [...context.zones, ...context.machines].some((entry) => entry.nom !== undefined)
  return (
    (context ? (named ? 'names' : 'map') : 'none') +
    (activity ? '+activity' : '') +
    (live
      ? '+live/' +
        (live.only ?? 'node') +
        (live.names ? '/names' : '') +
        (live.plans ? '/plans' : '') +
        (live.sshOutput ? '/ssh-output' : '') +
        (live.addresses ? '/addresses' : '') +
        (live.router ? '/router/' + live.router : '')
      : '')
  )
}

// Only reuse information still covered by this request. A new read grant can
// continue a plain conversation. Never cross a CT boundary or a router choice.
export function compatibleSharing(previous: string, current: string) {
  const [before, from] = previous.split('+live/')
  const [after, to] = current.split('+live/')
  if (before.includes('+activity') && !after.includes('+activity')) return false
  const maps = ['none', 'map', 'names']
  const level = maps.indexOf(before.split('+')[0])
  if (level < 0 || level > maps.indexOf(after.split('+')[0])) return false
  if (!from) return !to || to.split('/')[0] === 'node'
  if (!to) return false
  const [scope, router] = from.split('/router/')
  const [next, selected] = to.split('/router/')
  const [target, ...grants] = scope.split('/')
  const [destination, ...allowed] = next.split('/')
  return (
    target === destination &&
    router === selected &&
    grants.every((grant) => grant === 'plans' || allowed.includes(grant))
  )
}

// Keep the conclusion of long answers, which often contains choices or a
// question that a short reply ("oui", ".251", "voilà") is referring to.
// Never leave half an emoji at a cut. OpenAI rejects the whole request.
export function excerpt(text: string, size: number) {
  if (text.length <= size) return text
  const tail = Math.floor(size / 2)
  const start = text.slice(0, size - tail - 5).replace(/[\uD800-\uDBFF]$/, '')
  const end = text.slice(-tail).replace(/^[\uDC00-\uDFFF]/, '')
  return start + '\n[…]\n' + end
}

// Never restore actionable plans, local names from the legend, or raw reports.
export function rememberedAnswer(text: string) {
  return text.split(/(?:^|\n)`{3}pveplan\s*/)[0].trim()
}

export function similarTurn(turns: MemoryTurn[], question: string, activity?: Activity) {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .match(/[a-z0-9_-]{4,}|\b\d{3}\b/g)
        ?.filter(
          (w) =>
            !/^(?:avec|pour|dans|cette|sont|plus|quels?|quelle|comment|pourquoi|faire|peux|what|with|this|that|from|when|please|could|should)$/.test(
              w,
            ),
        ),
    )
  const query = words(question)
  const incident = activity?.events.find((e) => e.ref === activity.selected?.ref)
  let best: MemoryTurn | undefined
  let score = 0
  for (const turn of turns) {
    const tokens = words(turn.question)
    const common = [...query].filter((w) => tokens.has(w))
    const repeated =
      incident &&
      (incident.outcome === 'failed' || incident.outcome === 'unverified') &&
      turn.activity?.events.some(
        (e) =>
          e.ref === incident.ref &&
          e.action === incident.action &&
          e.outcome === incident.outcome &&
          e.reason === incident.reason &&
          e.at < incident.at,
      )
    const match = repeated || common.length >= 2 || common.some((w) => w.length >= 7)
    const weight = common.length + (repeated ? 4 : 0)
    if (match && weight >= score) {
      score = weight
      best = turn
    }
  }
  return best
}

// Remove repeated JSON keys in large inventories while keeping all observations.
export function contextPayload(s: Snapshot | null, compact: boolean) {
  if (!compact || !s) return s
  const { machines, ...base } = s
  const data = {
    ...base,
    machineFields: ['ref', 'nom', 'type', 'nonPrivilegie', 'cartes'],
    cardFields: ['ref', 'bridge', 'vlan', 'trunk', 'filtre', 'cible', 'deplacable'],
    machines: machines.map((m) => [
      m.ref,
      m.nom ?? null,
      m.type,
      m.nonPrivilegie,
      m.cartes?.map((c) => [c.ref, c.bridge, c.vlan, c.trunk, c.filtre, c.cible, c.deplacable]) ?? null,
    ]),
  }
  return JSON.stringify(data).length < JSON.stringify(s).length ? data : s
}
const machine = (index: number) => 'M' + (index + 1)
const zone = (index: number) => 'Z' + (index + 1)
const label = (name: string, include: boolean) => (include ? { nom: name } : {})
export function snapshot(source: Source, includeNames = false): Snapshot | null {
  if (!source) return null
  if ('instances' in source) {
    const { zones, instances, rules } = source
    const machineRef = (id: number) => machine(instances.findIndex((i) => i.id === id))
    const zoneRef = (id: string) => zone(zones.findIndex((z) => z.id === id))
    return {
      origine: 'simulation',
      opnsense: machine(instances.findIndex((i) => i.app === 'opnsense')),
      zones: zones.map((z, i) => ({
        ref: zone(i),
        ...label(z.name, includeNames),
        bridge: 'B1',
        vlan: z.vlan,
      })),
      machines: instances.map((m, i) => ({
        ref: machine(i),
        ...label(m.name, includeNames),
        type: kind(m),
        nonPrivilegie: null,
        cartes: m.zone
          ? [
              {
                ref: machine(i) + '/net0',
                bridge: 'B1',
                vlan: zones.find((z) => z.id === m.zone)?.vlan ?? 'unknown',
                trunk: false,
                filtre: null,
                cible: zoneRef(m.zone),
                deplacable: false,
              },
            ]
          : null,
      })),
      acces: rules.map((r) => ({
        source: r.source.startsWith('i') ? machineRef(+r.source.slice(1)) : zoneRef(r.source.slice(1)),
        cible: machineRef(r.target),
        tcp: r.port,
      })),
    }
  }
  const { report, lanes, gateway } = source
  const bridges = new Map<string, string>()
  const bridge = (name: string) => {
    if (!bridges.has(name)) bridges.set(name, 'B' + (bridges.size + 1))
    return bridges.get(name)!
  }
  const byKey = new Map(placements(source).map((p) => [p.key, p]))
  return {
    origine: source.origin,
    opnsense:
      gateway === undefined
        ? 'non confirmé'
        : gateway === null
          ? null
          : machine(report.guests.findIndex((g) => g.id === gateway)),
    zones: lanes.map((l, i) => ({
      ref: zone(i),
      ...label(l.name, includeNames),
      bridge: bridge(l.bridge),
      vlan: l.tag,
    })),
    machines: report.guests.map((g, i) => ({
      ref: machine(i),
      ...label(g.name, includeNames),
      type: g.kind,
      nonPrivilegie: g.unprivileged,
      cartes:
        g.ports?.map((p) => {
          const row = byKey.get(g.id + '/' + p.nic)
          return {
            ref: machine(i) + '/' + p.nic,
            bridge: p.bridge ? bridge(p.bridge) : null,
            vlan: p.tag,
            trunk: p.trunk,
            filtre: p.firewall,
            cible: row?.lane ? zone(lanes.indexOf(row.lane)) : null,
            deplacable: !!row?.actual && (g.kind === 'CT' || gateway !== undefined),
          }
        }) ?? null,
    })),
  }
}

// Both the browser preview and the local HTTP endpoint use a closed schema.
// A raw Proxmox or SSH export can never be an attachment.
export function validSnapshot(s: Snapshot) {
  function shape(obj: object, keys: string) {
    return (
      !!obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => keys.split(' ').includes(k))
    )
  }
  const text = (x: unknown) => x === undefined || (typeof x === 'string' && x.length <= 100)
  const ref = (s: unknown, r: RegExp) => typeof s === 'string' && r.test(s)
  const vlan = (x: unknown) =>
    x === null || (typeof x === 'number' && Number.isInteger(x) && x > 0 && x < 4095)
  const flag = (x: unknown) => x === null || typeof x === 'boolean'
  return (
    shape(s, 'origine opnsense zones machines acces') &&
    ['simulation', 'ssh', 'drawing', 'report', 'example'].includes(s.origine) &&
    (s.opnsense === null || s.opnsense === 'non confirmé' || ref(s.opnsense, /^M\d+$/)) &&
    Array.isArray(s.zones) &&
    s.zones.every(
      (z, i) =>
        shape(z, 'ref nom bridge vlan') &&
        z.ref === zone(i) &&
        text(z.nom) &&
        ref(z.bridge, /^B\d+$/) &&
        vlan(z.vlan),
    ) &&
    Array.isArray(s.machines) &&
    s.machines.every(
      (m, i) =>
        shape(m, 'ref nom type nonPrivilegie cartes') &&
        m.ref === machine(i) &&
        text(m.nom) &&
        ['CT', 'VM'].includes(m.type) &&
        flag(m.nonPrivilegie) &&
        (m.cartes === null ||
          (Array.isArray(m.cartes) &&
            m.cartes.every(
              (p: Card) =>
                shape(p, 'ref bridge vlan trunk filtre cible deplacable') &&
                ref(p.ref, /^M\d+\/net\d{1,3}$/) &&
                (p.bridge === null || ref(p.bridge, /^B\d+$/)) &&
                (vlan(p.vlan) || p.vlan === 'unknown') &&
                typeof p.trunk === 'boolean' &&
                flag(p.filtre) &&
                (p.cible === null || ref(p.cible, /^Z\d+$/)) &&
                typeof p.deplacable === 'boolean',
            ))),
    ) &&
    (s.acces === undefined ||
      (Array.isArray(s.acces) &&
        s.acces.every(
          (a) =>
            shape(a, 'source cible tcp') &&
            ref(a.source, /^[MZ]\d+$/) &&
            ref(a.cible, /^M\d+$/) &&
            Number.isInteger(a.tcp) &&
            a.tcp > 0 &&
            a.tcp <= 65535,
        )))
  )
}

export type Proposal = { before: Board; after: Board; changes: string[] }
export function proposal(board: Board, raw: string): Proposal | null {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(data) || !data.length || data.length > 32) return null
  const snapshotData = snapshot(board)!
  const moves = { ...board.moves }
  const seen = new Set<string>()
  const changes = []
  for (const entry of data) {
    if (
      !entry ||
      typeof entry.carte !== 'string' ||
      typeof entry.zone !== 'string' ||
      Object.keys(entry).length !== 2 ||
      seen.has(entry.carte)
    )
      return null
    const i = snapshotData.machines.findIndex((m) =>
      m.cartes?.some((c) => c.ref === entry.carte && c.deplacable && c.cible !== entry.zone),
    )
    const dest = snapshotData.zones.findIndex((z) => z.ref === entry.zone)
    if (i === -1 || dest === -1) return null
    const guest = board.report.guests[i]
    const nic = entry.carte.split('/')[1]
    const lane = board.lanes[dest]
    moves[guest.id + '/' + nic] = segmentKey(lane)
    changes.push(guest.name + ' · ' + nic + ' → ' + lane.name)
    seen.add(entry.carte)
  }
  return { before: board, after: { ...board, moves }, changes }
}
