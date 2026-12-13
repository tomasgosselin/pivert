import { validActivity } from '../src/assistant-data.ts'
import { PublicError } from './openai.mjs'
import { readError } from './inspection.mjs'
import { validRouter } from './networks.mjs'
import { SshError } from './ssh-keys.mjs'
import { moveFields, validMove } from './move.mjs'
import { firewallLayers } from './firewall-plan.mjs'
import { proposals, validProposal, planError } from './astra-plans.mjs'

const closed = (value, keys) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => keys.includes(key))
const vmid = (n) => Number.isSafeInteger(n) && n >= 100 && n <= 999999999
const tool = (name, description, properties) => ({
  type: 'function',
  name,
  description,
  strict: true,
  parameters: {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
})
const network = {
  type: 'string',
  description: 'Référence N… renvoyée par list_networks dans cette question.',
}
// Build the actual schemas and their guidance together. No second list of
// enabled functions is sent to the model. The reader still enforces the scope.
function toolset({ only, plans, allowed }) {
  const full = only === undefined
  const routerAvailable = allowed.includes('opnsense')
  const id = {
    type: 'integer',
    description: full ? 'VMID Proxmox du CT ou de la VM.' : 'VMID du seul CT autorisé.',
    ...(!full && { enum: [only] }),
  }
  const tools = [
    tool(
      'list_guests',
      full
        ? 'Identifie les CT et VM du nœud, leurs VMID, états et ressources. Contrôle total et truncated (512 maximum). Pour les applications, enchaîne avec inspect_ct sur les CT en marche.'
        : 'Relis l’état et les ressources du seul CT autorisé. Le total est limité à ce CT.',
      {},
    ),
    full &&
      tool(
        'list_networks',
        'Découvre zones réelles, références N, VLAN, bridges libres et CT multi-cartes, y compris les zones sans membre connu. Vérifie gaps, errors, unread et omitted. Approfondis avec inspect_network ou list_network_members. Une zone sans membre visible peut être incomplète.',
        {},
      ),
    full &&
      tool(
        'inspect_network',
        'Détaille une zone de list_networks, ses sources, sous-réseaux, passerelles, membres et associations incertaines. Croise avec les cartes des invités concernés.',
        { network },
      ),
    tool(
      'get_guest_network',
      'Pour une cible connue, relève cartes, zones associées, VLAN, filtrage, configuration et adresses observées selon le partage. Approfondit les routes par défaut d’un CT en marche. Ne couvre pas tout le réseau.',
      { id },
    ),
    full &&
      tool(
        'list_network_members',
        'À partir de list_networks, retrouve les invités et leurs cartes par zone, distingue le routeur des autres membres. Vérifie completeMembership, les associations incertaines et routeCoverage avant de conclure.',
        { network },
      ),
    tool(
      'inspect_ct',
      'Relis la configuration d’un CT par VMID. En marche, examine aussi OS, services système, moteur et conteneurs Docker, images, ports et projets Compose. Vérifie errors par source et distingue service inactif, échec et absence de relevé. Un port exposé ne prouve ni publication ni accès. Aucune inspection interne des VM.',
      { id: { ...id, description: 'VMID du CT Proxmox.' } },
    ),
    full &&
      tool(
        'inspect_move',
        [
          'Simule sans écriture le changement de zone d’une carte CT/VM. Examine ses cartes avec get_guest_network, puis la destination via list_networks dans cette demande et les accès utiles via inspect_firewall. Si plusieurs cartes restent plausibles, fais préciser.',
          'Champs facultatifs non précisés à null. preserve par défaut adapte les accès dédiés, zone désactive les exceptions dédiées, selected conserve les références d’inspect_firewall citées dans keep, network ne modifie aucun filtre. Les règles collectives peuvent subsister.',
          'Vérifie gaps, incomplete, dhcpGaps et omitted. Une IP candidate ne garantit pas sa disponibilité. gain/loss potentiels, retain inchangée, adapt dédiée, indirect via alias, copy restreinte, review à examiner.',
          'move_ipv4/6 demande le CIDR manquant, move_gateway4/6 la passerelle ou son absence explicite, move_dhcp la confirmation du mode, move_conflict une autre IP.',
        ].join(' '),
        moveFields,
      ),
    tool(
      'inspect_firewall',
      [
        full
          ? 'Examine le filtrage d’un CT ou d’une VM, du nœud et du datacenter.'
          : 'Examine uniquement le filtrage du CT sélectionné.',
        routerAvailable &&
          'Inclut les règles et alias OPNsense accessibles par API REST. Vérifie limits, règles historiques, ordre, quick, horaires, NAT et routes si pertinents. runtime.pfRules compte les règles PF chargées pour ce repère, sans prouver leur correspondance avec la configuration. Les compteurs ne prouvent aucun flux individuel.',
        'Commence par page 1, puis consulte les autres pages utiles indiquées par pages. Recoupe politiques, activation, cartes, groupes et alias avec les règles et le sens des flux. match indique des candidats par adresse. Aucun test de flux, aucune garantie d’exhaustivité ou d’exclusivité.',
      ]
        .filter(Boolean)
        .join(' '),
      { id, page: { type: 'integer', description: 'Numéro de page de 1 à 1000.' } },
    ),
  ].filter(Boolean)
  if (plans) {
    for (const [name, [purpose, fields, usage]] of Object.entries(proposals)) {
      if (!full && name === 'prepare_move') continue
      const label =
        name === 'prepare_firewall' && !routerAvailable
          ? 'Modifier les règles de pare-feu Proxmox dans le périmètre autorisé'
          : purpose
      const parameters = typeof fields === 'function' ? fields({ only, allowed }) : fields
      tools.push(tool(name, [label + '.', usage].filter(Boolean).join(' '), parameters))
    }
  }
  return {
    type: 'namespace',
    name: 'pivert',
    description: [
      full
        ? 'Un seul nœud Proxmox actif.'
        : 'Seulement le CT sélectionné, sans autre invité ni couche partagée.',
      plans
        ? 'Lectures et préparation de plans soumis au clic humain.'
        : 'Lectures et analyses sans préparation de plan.',
    ].join(' '),
    tools,
  }
}

export function astra(reader, live, event) {
  if (
    !reader ||
    !closed(live, [
      'page',
      'selected',
      'names',
      'only',
      'access',
      'inspect',
      'plans',
      'previous',
      'addresses',
      'router',
    ]) ||
    !validActivity({ page: live.page, events: [] }) ||
    typeof live.names !== 'boolean' ||
    (live.addresses !== undefined && typeof live.addresses !== 'boolean') ||
    !validRouter(live.router) ||
    (live.only !== undefined && live.router !== undefined) ||
    (live.plans !== undefined && typeof live.plans !== 'boolean') ||
    (live.previous !== undefined && (!live.plans || !vmid(live.previous))) ||
    typeof live.access !== 'string' ||
    (live.selected !== undefined && !vmid(live.selected)) ||
    (live.only !== undefined && (!vmid(live.only) || live.only !== live.selected)) ||
    (live.inspect !== undefined && (live.inspect !== true || !vmid(live.selected)))
  )
    throw new PublicError('Sélection ou autorisation de lecture invalide.', 403)
  const { page, selected, names, only, previous, addresses = false, router } = live
  const plans = live.plans === true && !live.inspect
  const source = reader(live.access, { names, only, previous, plans, addresses, router }, selected)
  const opnsense = source.opnsense
  const allowed = firewallLayers(
    only,
    ['session', 'single_profile', 'selected_profile'].includes(opnsense),
  )
  const namespace = toolset({ only, plans, allowed })
  let finished = false
  function prepare(name, args, count) {
    if (plans && Object.hasOwn(proposals, name)) {
      if (!validProposal(name, args)) throw new PublicError('Paramètres de préparation refusés.')
      if (
        name === 'prepare_firewall' &&
        ((only !== undefined && args.id !== only) ||
          args.steps.some((step) => !allowed.includes(step.layer)))
      )
        throw new PublicError('Modification hors du périmètre autorisé.', 403)
      return async (deadline, signal) => {
        let value
        try {
          if (count !== 1) throw new SshError('ambiguous')
          event({ type: 'preparing' })
          value = await source.propose(name, args, signal, (plan) => {
            deadline.throwIfAborted()
            event({ type: 'plan', plan })
          })
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof SshError)) throw error
          value = { status: 'refused', error: planError(error), at: Date.now() }
        }
        signal.throwIfAborted()
        source.check()
        finished = true
        event({ type: 'outcome', value })
        return value
      }
    }
    if (name === 'inspect_move') {
      if (only !== undefined || !validMove(args))
        throw new PublicError('Paramètres de déplacement refusés.')
      return async (signal) => {
        event({ type: 'read', name, id: args.id })
        let value
        try {
          value = await source.preview(args, signal)
        } catch (error) {
          if (!(error instanceof SshError)) throw error
          value = { id: args.id, at: Date.now(), error: planError(error) }
        }
        signal.throwIfAborted()
        source.check()
        event({ type: 'result', name, id: args.id, value })
        return value
      }
    }
    const list = name === 'list_guests' || name === 'list_networks'
    const zone = name === 'inspect_network' || name === 'list_network_members'
    const filtering = name === 'inspect_firewall'
    const guest = filtering || name === 'inspect_ct' || name === 'get_guest_network'
    if (
      !closed(args, list ? [] : zone ? ['network'] : filtering ? ['id', 'page'] : ['id']) ||
      (filtering && !(Number.isSafeInteger(args.page) && args.page >= 1 && args.page <= 1000)) ||
      (zone && (typeof args.network !== 'string' || !/^N[1-9]\d{0,5}$/.test(args.network))) ||
      (guest && !vmid(args.id)) ||
      (!zone && !list && !guest)
    )
      throw new PublicError('Paramètres de lecture refusés.')
    const id = guest ? args.id : undefined
    if (only !== undefined && name !== 'list_guests' && only !== id)
      throw new PublicError('Lecture hors du périmètre autorisé.', 403)
    return async (signal) => {
      event({ type: 'read', name, id })
      let value
      try {
        value = await source.run(
          name,
          zone ? args.network : id,
          signal,
          (part) => event({ type: 'part', id, part }),
          args.page,
        )
      } catch (error) {
        signal.throwIfAborted()
        source.check()
        if (!(error instanceof SshError)) throw error
        value = { id, at: Date.now(), error: readError(error) }
      }
      signal.throwIfAborted()
      source.check()
      event({ type: 'result', name, id, value })
      return value
    }
  }
  return {
    namespace,
    opnsense,
    inspect: !!live.inspect,
    get finished() {
      return finished
    },
    prepare,
    event,
    check() {
      if (!finished) source.check()
    },
    async start(signal) {
      const current = {
        page,
        node: source.node,
        networkSharing: { names, addresses },
        selected: source.selected,
        previous: plans && previous ? { kind: 'CT', id: previous } : undefined,
        scope: only === undefined ? 'node' : { ct: only },
      }
      if (live.inspect) current.inspection = await prepare('inspect_ct', { id: selected })(signal)
      return current
    },
  }
}
