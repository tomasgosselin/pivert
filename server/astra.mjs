import { validActivity } from '../src/assistant-data.ts'
import { PublicError } from './openai.mjs'
import { readError } from './inspection.mjs'
import { validRouter } from './networks.mjs'
import { SshError } from './ssh-keys.mjs'
import { moveFields, validMove } from './move.mjs'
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
const namespace = {
  type: 'namespace',
  name: 'pivert',
  description: 'Lectures autorisées du seul nœud Proxmox actif, résultats horodatés. Aucune écriture.',
  tools: [
    tool(
      'list_guests',
      'Découvre les VM et CT accessibles, leur VMID, leur état et leurs ressources. Ne lit pas les applications.',
      {},
    ),
    tool(
      'list_networks',
      'Réseaux réels et références, VLAN, bridges libres, CT multi-cartes, couverture et lacunes. Inclut les zones vides et les interfaces OPNsense non rapprochées.',
      {},
    ),
    tool(
      'inspect_network',
      'Détaille une zone, ses sources, passerelles constatées et associations incertaines.',
      { network },
    ),
    tool(
      'get_guest_network',
      'Cartes d’un CT ou d’une VM par VMID, zones, VLAN, filtrage, configuration et adresses observées. Approfondit les routes par défaut d’un CT en marche.',
      { id: { type: 'integer' } },
    ),
    tool(
      'list_network_members',
      'Liste les invités et leurs cartes par référence réseau. Distingue les cartes du routeur.',
      { network },
    ),
    tool(
      'inspect_ct',
      'Relit un CT par VMID. Renvoie configuration, OS, services, conteneurs Docker, ports et projets Compose. Les erreurs sont propres à chaque source.',
      { id: { type: 'integer', description: 'VMID du CT Proxmox' } },
    ),
    tool(
      'inspect_move',
      'Après list_networks, simule une mutation de zone CT/VM et ses effets sur les accès. Aucun plan ni écriture. policy preserve, zone, selected (keep contient les références de règles) ou network (sans pare-feu).',
      moveFields,
    ),
    tool(
      'inspect_firewall',
      'Règles et activation du CT ou de la VM, du nœud, du datacenter et d’OPNsense. Groupes, alias, ensembles, correspondances par carte, ordre et limites. page commence à 1.',
      { id: { type: 'integer' }, page: { type: 'integer' } },
    ),
  ],
}

const withPlans = {
  ...namespace,
  description:
    'Lectures et préparation de plans CT, déplacements et pare-feu CT/VM pour le seul nœud actif. Seule l’interface de PiVErt peut approuver un plan.',
  tools: [
    ...namespace.tools,
    ...Object.entries(proposals).map(([name, [description, fields]]) => tool(name, description, fields)),
  ],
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
  const plans = live.plans && !live.inspect
  const source = reader(live.access, { names, only, previous, plans, addresses, router }, selected)
  let finished = false
  function prepare(name, args, count) {
    if (plans && Object.hasOwn(proposals, name)) {
      if (!validProposal(name, args)) throw new PublicError('Paramètres de préparation refusés.')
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
  const allowed = plans ? withPlans : namespace
  return {
    namespace:
      only === undefined
        ? allowed
        : {
            ...allowed,
            tools: allowed.tools.filter(
              (t) =>
                ![
                  'list_networks',
                  'inspect_network',
                  'list_network_members',
                  'inspect_move',
                  'prepare_move',
                ].includes(t.name),
            ),
          },
    plans,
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
