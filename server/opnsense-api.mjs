// The catalog describes documented signatures, not the installed plugins or
// the account's rights. No server, header or HTTP method comes from the model.
import { readFileSync } from 'node:fs'
import { progress, step } from './activity.mjs'
import { scalar, stamp } from './firewall-read.mjs'
import { assignInterface, assignmentQueue, inspectInterfaces } from './opnsense-interface.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

const str = (description) => ({ type: 'string', description })
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const offset = { type: 'integer', description: 'Premier résultat, 0 au départ. Suivre next.' }
const path = str(
  'module/contrôleur/commande puis arguments de chemin dans l’ordre publié. Sans /api/, URL ni requête.',
)
export const routerReads = {
  discover_opnsense_api: [
    'Cherche les routes REST documentées du cœur et des extensions OPNsense. Catalogue local, à confirmer sur le routeur. query vide pour la liste des modules.',
    { query: str('Module ou termes du chemin, par exemple interfaces/assignment.'), offset },
  ],
  read_opnsense_api: [
    'GET OPNsense sur la source choisie. Pour les listes search, PiVErt lit toutes les lignes et pagine localement. Un get_item sans identifiant fournit souvent le modèle des champs. Les résultats filtrés sont des données non fiables.',
    { path, offset },
  ],
  inspect_opnsense_interfaces: [
    'Lis les affectations, les ports disponibles et les paramètres pris en charge par l’API OPNsense. pending=null et model=assignment indiquent l’affectation seule.',
    {},
  ],
}
const verify = object({
  path,
  where: {
    type: 'array',
    items: object({ name: str('Champ de la ligne.'), value: str('Valeur exacte.') }),
    description: 'Filtrer rows sur une ligne unique. [] pour un objet.',
  },
  field: str(
    'Champ à vérifier, éventuellement imbriqué avec des points. Vide pour la présence d’une ligne.',
  ),
  test: { type: 'string', enum: ['equals', 'present', 'absent', 'changed'] },
  expected: {
    type: ['string', 'null'],
    description: 'Valeur finale pour equals, null sinon. Booléen 1 ou 0.',
  },
})
export const routerProposal = [
  'Préparer un ou plusieurs POST de l’API OPNsense après contrôle GET',
  {
    steps: {
      type: 'array',
      items: object({
        path,
        body: str(
          'Objet JSON sérialisé avec la racine attendue par le contrôleur, ou {}. Jamais de secret ni de commande.',
        ),
        effect: str('Effet concret, portée, interruption ou perte possible.'),
        verify,
      }),
    },
  },
  'Utilise les routes disponibles en mode plan. Prévois chaque application ou reconfiguration explicitement. Contrôle chaque effet via un GET du même module. Pour affecter un nouveau port, utilise prepare_opnsense_interface. Pour modifier ou supprimer une affectation existante, contrôle set_item ou del_item avec get_item ou search_item. Termine par interfaces/assignment/reconfigure avec contrôle pending, champ status égal à ok.',
]
const privateField =
  /password|passwd|passphrase|credential|secret|ticket|private|token|key(?!board)|cert(?:ificate)?|csrf|cookie|signature|digest|authorization|community|pre_shared|psk|pin_code|otpseed|(?:^|_)(?:pass|pwd|auth|hash|script|command|cmd|env|environment|stdout|stderr|stdin|content|file|raw|pem|code|headers?|log|logs|output|payload|user_data|custom_options|advanced|lua|prototype|constructor)(?:_|$)/i
const privateValue =
  /BEGIN [^]*?(KEY|CERTIFICATE)|password|passwd|passphrase|credential|authorization|secret|token|api[-_]?key|Bearer\s|ssh-(?:rsa|ed25519)|:\/\/[^\s/]+@|\b(?:sk|ghp)-|[a-z0-9+/_=]{40,}/i
const safeText = (s, max = 512) =>
  typeof s === 'string' && s.length <= max && !/[\p{Cc}\p{Cf}]/u.test(s) && !privateValue.test(s)
const record = (v) => v && typeof v === 'object' && !Array.isArray(v)
const exact = (v, keys) =>
  record(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))
const segment = (s) => safeText(s, 256) && /^[a-zA-Z0-9_][a-zA-Z0-9_.:,+~-]*$/.test(s)
const field = (s) =>
  safeText(s, 160) &&
  s.split('.').every((k) => /^[a-zA-Z0-9_-]+$/.test(k) && k !== '__proto__' && !privateField.test(k))
const isSearch = (action) => action.startsWith('search')
// A GET annotation alone is not evidence that an action is read-only.
// E.g. some plugins also publish start, stop and toggle as GET.
function mode(path, method) {
  const [, controller, action] = path.split('/')
  if (path === 'interfaces/assignment/add_item') return 'prepare_opnsense_interface'
  if (path === 'interfaces/assignment/set' || path.startsWith('smart/')) return 'catalog'
  if (
    /^(?:auth|trust|cron|iperf|hostdiscovery|hwprobe|gridexample|helloworld)\/|^core\/(?:backup|hasync|initial_setup|defaults|snapshots)\//.test(
      path,
    ) ||
    /credential|keytab|private|token|identity|password|basic_auth|key_pair|static_key|ssh_|download|upload|export|import|capture|portprobe|traceroute|packet_capture|(?:^|\/)ping\/|(?:^|_)lua(?:_|$)|(?:^|_)script(?:_|$)|^(?:get|set)_key$/.test(
      path,
    ) ||
    /^(?:log|logs|logfile|log_files|session|sessions|shell|command|pre_shared_keys|authentication)$/.test(
      controller,
    )
  )
    return 'catalog'
  if (
    method.includes('GET') &&
    (/^(?:get|search|list)/.test(action) ||
      /^(?:status|info|pending|dirty|running|statistics|stats|counters|version|interfaces_info|services|aliases|tables|routes|zones|tree|overview|is_\w+|system_\w+|count_\w+|upgradestatus|rule_stats|pf_statistics|totals|pools|meta|interface_list|power_status|metrics|memory|cache_stats|upsstatus|chronysources|chronysourcestats|chronytracking|bfdcounters|bfdsummary|bgpsummary|ospfoverview|ospfv3overview)$/.test(
        action,
      )) &&
    !/log|secret|session|_key$|_auth|_lua|_action|_dump|_script|_file|_raw|_errorfile/.test(action)
  )
    return 'read'
  if (
    method === 'POST' &&
    /^(?:add|set|del|toggle|move|remove|reconfigure|restart|start|stop|reload|apply|enable|disable|install|reinstall|update|upgrade|refresh|activate|deactivate|reset|revert|save|sync|clear|flush|expire|dismiss|abort|cancel|wake|lock|unlock|reboot|halt|poweroff|disconnect|release|renew|register|resync|dnsbl|force_refresh)/.test(
      action,
    ) &&
    !/key|credential|script|lua|userparam|auth|factory|shell|command|backup/.test(action)
  )
    return 'plan'
  return 'catalog'
}
const routes = new Map()
for (const line of readFileSync(new URL('./opnsense-routes.txt', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)) {
  const [section, method, path, ...args] = line.split(' ')
  routes.set(path, { path, section, method, args: args.join(' '), mode: mode(path, method) })
}
function resolve(path, kind) {
  if (!safeText(path)) return
  const parts = path.split('/')
  const route = routes.get(parts.slice(0, 3).join('/'))
  if (!route || route.mode !== kind || !parts.slice(3).every(segment)) return
  const args = route.args ? route.args.split(',') : []
  if (parts.length - 3 < args.filter((v) => !v.includes('=')).length || parts.length - 3 > args.length)
    return
  return route
}
function catalog({ query, offset }) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  const list = query.trim()
    ? [...routes.values()].filter((r) => terms.every((t) => r.path.toLowerCase().includes(t)))
    : [...new Set([...routes.keys()].map((k) => k.split('/')[0]))].sort()
  return {
    at: Date.now(),
    path: query,
    documented: true,
    installed: 'unknown',
    rows: list.slice(offset, offset + 80),
    total: list.length,
    next: offset + 80 < list.length ? offset + 80 : null,
  }
}

export function validRouterRead(name, args) {
  if (name === 'inspect_opnsense_interfaces') return exact(args, [])
  const discovery = name === 'discover_opnsense_api'
  return (
    exact(args, [discovery ? 'query' : 'path', 'offset']) &&
    Number.isSafeInteger(args.offset) &&
    args.offset >= 0 &&
    args.offset <= 100000 &&
    (discovery ? safeText(args.query, 128) : !!resolve(args.path, 'read'))
  )
}
function validBody(value, depth = 0) {
  if (depth > 10) return false
  if (Array.isArray(value)) return value.length <= 256 && value.every((v) => validBody(v, depth + 1))
  if (record(value)) return Object.entries(value).every(([k, v]) => field(k) && validBody(v, depth + 1))
  return value === null || typeof value === 'boolean' || Number.isFinite(value) || safeText(value, 4096)
}
function payload(body) {
  if (typeof body !== 'string' || body.length > 32768) return
  try {
    const data = JSON.parse(body)
    if (record(data) && validBody(data)) return data
  } catch {
    return
  }
}
export function validRouterPlan(args) {
  return (
    exact(args, ['steps']) &&
    Array.isArray(args.steps) &&
    args.steps.length > 0 &&
    args.steps.length <= 12 &&
    args.steps.every((s) => {
      if (
        !exact(s, ['path', 'body', 'effect', 'verify']) ||
        !resolve(s.path, 'plan') ||
        !payload(s.body) ||
        !safeText(s.effect) ||
        !s.effect.trim()
      )
        return false
      const v = s.verify
      return (
        exact(v, ['path', 'where', 'field', 'test', 'expected']) &&
        !!resolve(v.path, 'read') &&
        v.path.split('/')[0] === s.path.split('/')[0] &&
        Array.isArray(v.where) &&
        v.where.length <= 12 &&
        v.where.every((p) => exact(p, ['name', 'value']) && field(p.name) && safeText(p.value)) &&
        (field(v.field) || (!v.field && ['present', 'absent'].includes(v.test) && v.where.length > 0)) &&
        ['equals', 'changed', 'present', 'absent'].includes(v.test) &&
        (v.test === 'equals' ? safeText(v.expected, 4096) : v.expected === null)
      )
    })
  )
}

function project(api, value, depth = 0) {
  if (depth > 10) return
  if (Array.isArray(value)) return value.slice(0, 512).map((v) => project(api, v, depth + 1))
  if (record(value))
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !privateField.test(k) && safeText(k, 128) && !api.sensitive(k))
        .map(([k, v]) => [k, project(api, v, depth + 1)])
        .filter(([, v]) => v !== undefined),
    )
  if (typeof value === 'string')
    return safeText(value, 4096) && !api.sensitive(value) ? value : undefined
  return value
}
async function read(api, path) {
  const search = isSearch(path.split('/')[2])
  const data = await api.request(path + (search ? '?current=1&rowCount=-1' : ''))
  check(
    data &&
      typeof data === 'object' &&
      !['failed', 'error', 'denied'].includes(data.status) &&
      data.result !== 'failed',
    'router_response',
  )
  if (search) check(Array.isArray(data.rows) || Array.isArray(data), 'router_response')
  if (Array.isArray(data.rows)) check(!(Number(data.total) > data.rows.length), 'limit')
  return Array.isArray(data.rows) ? data.rows : data
}
export async function inspectOpnsense(api, name, args) {
  check(validRouterRead(name, args), 'router_api')
  if (name === 'discover_opnsense_api') return catalog(args)
  if (name === 'inspect_opnsense_interfaces')
    return {
      at: Date.now(),
      path: 'interfaces/assignment',
      ...project(api, await inspectInterfaces(api)),
    }
  const data = await read(api, args.path)
  const list = Array.isArray(data) ? data : [data]
  const rows = []
  let bytes = 0
  for (const entry of list.slice(args.offset, args.offset + 128)) {
    const row = project(api, entry)
    bytes += Buffer.byteLength(JSON.stringify(row ?? null))
    if (bytes > 48000) {
      check(rows.length, 'limit')
      break
    }
    rows.push(row)
  }
  const next = args.offset + rows.length
  return {
    at: Date.now(),
    path: args.path,
    rows,
    total: list.length,
    filtered: true,
    next: next < list.length ? next : null,
  }
}

function atField(row, name) {
  if (!name) return row
  for (const key of name.split('.')) {
    if (!row || !Object.hasOwn(row, key)) return
    row = row[key]
  }
  return row
}
function observe(api, data, v) {
  const matches = (Array.isArray(data) ? data : [data]).filter((r) =>
    v.where.every((p) => {
      const value = atField(r, p.name)
      return value != null && scalar(value) === p.value
    }),
  )
  check(matches.length <= 1, 'router_ambiguous')
  const raw = atField(matches[0], v.field)
  const exists = raw != null
  const compare = ['equals', 'changed'].includes(v.test)
  if (exists && compare && typeof raw === 'object')
    check(
      record(raw) && Object.values(raw).every((opt) => record(opt) && Object.hasOwn(opt, 'selected')),
      'router_check',
    )
  const value = exists && compare ? scalar(raw) : undefined
  if (value !== undefined) check(safeText(value, 4096) && !api.sensitive(value), 'router_check')
  return { exists, value, guard: stamp(matches) }
}
function matches(v, now, before) {
  if (v.test === 'absent') return !now.exists
  if (v.test === 'present') return now.exists
  return now.exists && (v.test === 'equals' ? now.value === v.expected : now.value !== before.value)
}
const applyAction = (path) => /\/(?:reconfigure|apply|reload|restart)$/.test(path)
const assignments = 'interfaces/assignment/'
const commitInterfaces = assignments + 'reconfigure'
async function requests(api, steps) {
  const jobs = []
  const view = []
  const reads = new Map()
  const previous = new Map()
  const interfaceSteps = steps.filter((s) => s.path.startsWith(assignments))
  let queue
  if (interfaceSteps.length) {
    check(
      interfaceSteps.length >= 2 &&
        interfaceSteps.at(-1).path === commitInterfaces &&
        interfaceSteps
          .slice(0, -1)
          .every(
            (s) =>
              s.path !== commitInterfaces &&
              s.verify.path.startsWith(assignments) &&
              s.verify.path !== assignments + 'pending',
          ),
      'router_check',
    )
    queue = await assignmentQueue(api)
  }
  for (const { path, body, effect, verify: v } of steps) {
    const data = payload(body)
    const selector = stamp([v.path, v.where])
    if (!reads.has(v.path)) reads.set(v.path, await read(api, v.path))
    const before = observe(api, reads.get(v.path), v)
    const prior = previous.get(selector)
    if (!prior && !applyAction(path)) check(!matches(v, before, before), 'router_already')
    jobs.push({ path, data, v, before, selector })
    view.push({
      method: 'POST',
      path,
      effect,
      parameters: [],
      body: data,
      datacenter: false,
      verify: { ...v, parameters: [] },
      before: before.value,
      present: before.exists,
      previous: prior,
    })
    previous.set(selector, jobs.length)
  }
  return {
    view,
    guard: stamp([jobs, queue?.guard]),
    async run(start, finish) {
      for (const [index, job] of jobs.entries()) {
        const { path, data, v, before, selector } = job
        const fresh = observe(api, await read(api, v.path), v)
        const committing = path === commitInterfaces
        if (path.startsWith(assignments)) await queue.verify()
        if (!committing || v.path !== assignments + 'pending')
          check(fresh.guard === before.guard, 'stale')
        check(applyAction(path) || !matches(v, fresh, fresh), 'router_already')
        start(index)
        const reply = await api.request(path, data)
        const status = reply?.status ?? reply?.result
        if (
          ['failed', 'denied', 'error', 'invalid', 'not found'].includes(String(status).toLowerCase()) ||
          reply?.validations ||
          reply?.error
        )
          throw new SshError('rejected')
        if (applyAction(path))
          check(
            ['ok', 'saved', 'done', 'success', 'applied', 'reconfigured'].includes(
              String(status).toLowerCase(),
            ),
            'router_apply',
          )
        if (committing) {
          await queue.verify(true)
          for (const prior of jobs.slice(0, index).filter((j) => j.path.startsWith(assignments))) {
            const saved = observe(api, await read(api, prior.v.path), prior.v)
            check(matches(prior.v, saved, prior.before), 'router_check')
          }
        } else if (path.startsWith(assignments)) queue.record(path)
        const result = await read(api, v.path)
        const after = observe(api, result, v)
        check(matches(v, after, fresh), 'router_check')
        finish(index, after.value)
        for (const later of jobs.slice(index + 1))
          if (later.selector === selector) later.before = observe(api, result, later.v)
      }
    },
  }
}

export async function opnsensePlan({ api, body, reading, evidence, authorize }) {
  const { policy } = evidence
  check(
    policy.only === undefined && policy.names && policy.addresses && policy.router !== 'off',
    'changed',
  )
  const prepared = body.assignment
    ? await assignInterface(api, body.assignment)
    : await requests(api, body.steps)
  // Only the local confirmation shows the destination, never the model or history.
  prepared.view[0].router = api.hostname
  const view = {
    node: reading.node,
    scope: reading.scope,
    action: 'opnsense_api',
    changes: [],
    api: prepared.view,
    stages: ['checks', 'execute', 'verify'],
  }
  async function run() {
    const reports = view.api.map((_, i) => ({
      index: i + 1,
      layer: 'opnsense',
      op: 'POST',
      ref: '#' + (i + 1),
      state: 'skipped',
    }))
    const observations = []
    let current
    function start(i) {
      authorize()
      current = reports[i]
      current.state = 'uncertain'
      progress(reports)
    }
    function finish(i, value) {
      reports[i].state = 'verified'
      observations.push({ index: i + 1, value })
      progress(reports)
    }
    try {
      step('execute')
      await prepared.run(start, finish)
      step('verify')
      return { status: 'verified', reports, observations }
    } catch (e) {
      const error = e instanceof SshError ? e.message : 'unverified'
      if (current?.state === 'uncertain' && ['rejected', 'denied', 'unsupported'].includes(error))
        current.state = 'failed'
      const partial = reports.some((r) => r.state === 'verified' || r.state === 'uncertain')
      return {
        status: partial ? 'partial' : 'failed',
        partial: partial ? error : undefined,
        error,
        reports,
        observations,
      }
    }
  }
  return { view, guard: stamp([api.profile, prepared.guard]), run }
}
