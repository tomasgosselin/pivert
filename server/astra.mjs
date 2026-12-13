import { validActivity } from '../src/assistant-data.ts'
import { PublicError } from './openai.mjs'
import { readError } from './inspection.mjs'
import { SshError } from './ssh-keys.mjs'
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
      'inspect_ct',
      'Relit un CT par VMID. Renvoie configuration, OS, services, conteneurs Docker, ports et projets Compose. Les erreurs sont propres à chaque source.',
      { id: { type: 'integer', description: 'VMID du CT Proxmox' } },
    ),
  ],
}

const withPlans = {
  ...namespace,
  description:
    'Lectures et préparation de plans CT pour le seul nœud actif. Seule l’interface de PiVErt peut approuver un plan.',
  tools: [
    ...namespace.tools,
    ...Object.entries(proposals).map(([name, [description, fields]]) => tool(name, description, fields)),
  ],
}

export function astra(reader, live, event) {
  if (
    !reader ||
    !closed(live, ['page', 'selected', 'names', 'only', 'access', 'inspect', 'plans', 'previous']) ||
    !validActivity({ page: live.page, events: [] }) ||
    typeof live.names !== 'boolean' ||
    (live.plans !== undefined && typeof live.plans !== 'boolean') ||
    (live.previous !== undefined && (!live.plans || !vmid(live.previous))) ||
    typeof live.access !== 'string' ||
    (live.selected !== undefined && !vmid(live.selected)) ||
    (live.only !== undefined && (!vmid(live.only) || live.only !== live.selected)) ||
    (live.inspect !== undefined && (live.inspect !== true || !vmid(live.selected)))
  )
    throw new PublicError('Sélection ou autorisation de lecture invalide.', 403)
  const { page, selected, names, only, previous } = live
  const plans = live.plans && !live.inspect
  const source = reader(live.access, { names, only, previous, plans }, selected)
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
    const list = name === 'list_guests'
    if (!closed(args, list ? [] : ['id']) || (!list && (name !== 'inspect_ct' || !vmid(args.id))))
      throw new PublicError('Paramètres de lecture refusés.')
    const id = list ? undefined : args.id
    if (only !== undefined && !list && only !== id)
      throw new PublicError('Ce CT est hors du périmètre autorisé.', 403)
    return async (signal) => {
      event({ type: 'read', name, id })
      let value
      try {
        value = await source.run(name, id, signal, (part) => event({ type: 'part', id, part }))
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
    namespace: plans ? withPlans : namespace,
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
        selected: source.selected,
        previous: plans && previous ? { kind: 'CT', id: previous } : undefined,
        scope: only === undefined ? 'node' : { ct: only },
      }
      if (live.inspect) current.inspection = await prepare('inspect_ct', { id: selected })(signal)
      return current
    },
  }
}
