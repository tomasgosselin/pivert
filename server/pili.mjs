import { validActivity } from '../src/assistant-data.ts'
import { PublicError } from './openai.mjs'
import { readError } from './inspection.mjs'
import { validRouter } from './networks.mjs'
import { SshError } from './ssh-keys.mjs'
import { moveFields, validMove } from './move.mjs'
import { firewallLayers } from './firewall-plan.mjs'
import { proposals, validProposal, planError } from './pili-plans.mjs'
import { configRead, validConfigRead } from './proxmox-config.mjs'
import { apiReads, validApiRead } from './proxmox-api.mjs'
import { routerReads, validRouterRead } from './opnsense-api.mjs'
import {
  sshPages,
  sshPageTool,
  sshHistoryTool,
  validSshPage,
  pageFields,
  validPage,
  textPage,
} from './ssh-output.mjs'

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
function toolset({ only, plans, allowed, names, addresses, sshOnly }) {
  const full = only === undefined
  const routerAvailable = allowed.includes('opnsense')
  const topology = full && names && addresses && routerAvailable
  const id = {
    type: 'integer',
    description: full ? 'VMID Proxmox du CT ou de la VM.' : 'VMID du seul CT autorisé.',
    ...(!full && { enum: [only] }),
  }
  const tools = [
    ...(full
      ? Object.entries(apiReads).map(([name, [label, fields]]) => tool(name, label, fields))
      : []),
    ...(topology
      ? Object.entries(routerReads).map(([name, [label, fields]]) => tool(name, label, fields))
      : []),
    tool(
      'inspect_proxmox',
      'Lis les configurations Proxmox et les options modifiables sur cette version. resources=[] donne le catalogue. Puis indique les chemins réels, par exemple lxc/101/config, qemu/100/config ou firewall/options. values contient les valeurs visibles et fields les options modifiables. Un bridge absent sur une carte existante peut être renseigné. Consulte list_networks pour les destinations.',
      configRead,
    ),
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
    topology &&
      tool(
        'inspect_router',
        'Après list_networks, vérifie les cartes WAN/LAN par MAC, les IPv4 statiques et la passerelle. Sur les versions anciennes, lit la configuration par Overview. Contrôle migration, issues et error avant toute proposition. Requis avant une migration coordonnée.',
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
      if (!full && ['prepare_move', 'prepare_proxmox_api', 'prepare_ssh'].includes(name)) continue
      if ((name === 'prepare_router_migration' || name.startsWith('prepare_opnsense_')) && !topology)
        continue
      if (name === 'prepare_host_bridge' && !(full && names)) continue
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
      sshOnly
        ? 'Commandes SSH sur le nœud uniquement, avec accord dans PiVErt.'
        : plans
          ? 'Lectures et préparation de plans à approuver dans PiVErt.'
          : 'Lectures et analyses sans préparation de plan.',
    ].join(' '),
    tools: sshOnly ? tools.filter((t) => t.name === 'prepare_ssh') : tools,
  }
}

// The server's own verdicts survive short or interrupted replies. Older chats
// recorded the action only. Keep the latest verdict per available method,
// never a command, argument, target, transcript, token or text from the chat.
const legacyTools = {
  ssh_commands: 'prepare_ssh',
  proxmox_api: 'prepare_proxmox_api',
  proxmox_config: 'prepare_proxmox',
  host_bridge: 'prepare_host_bridge',
  opnsense_api: 'prepare_opnsense_api',
}
const hostMethods = ['prepare_ssh', 'prepare_proxmox', 'prepare_proxmox_api', 'prepare_host_bridge']
function recentMethods(turns, profile, namespace) {
  const methods = new Map()
  for (const turn of turns) {
    if (turn.planProfile && turn.planProfile !== profile) continue
    for (const op of turn.operations ?? []) {
      const tool = op.tool ?? legacyTools[op.action]
      if (!namespace.tools.some((t) => t.name === tool)) continue
      const { at, status, error, phase } = op
      if (status === 'cancelled' || status === 'expired') continue
      methods.delete(tool)
      methods.set(tool, { tool, at, status, error, phase })
    }
  }
  return [...methods.values()]
}

export function pili(reader, live, event, history, previousTurns = [], profile) {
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
      'sshOnly',
      'sshOutput',
      'previous',
      'previousRef',
      'addresses',
      'router',
    ]) ||
    !validActivity({ page: live.page, events: [] }) ||
    typeof live.names !== 'boolean' ||
    (live.addresses !== undefined && typeof live.addresses !== 'boolean') ||
    !validRouter(live.router) ||
    (live.only !== undefined && live.router !== undefined) ||
    (live.plans !== undefined && typeof live.plans !== 'boolean') ||
    [live.sshOutput, live.sshOnly].some(
      (option) =>
        option !== undefined &&
        (option !== true || !live.plans || live.inspect || live.only !== undefined),
    ) ||
    (live.previous !== undefined && (!live.plans || !vmid(live.previous))) ||
    (live.previousRef !== undefined &&
      (!live.previous ||
        typeof live.previousRef !== 'string' ||
        !/^[a-f0-9]{64}$/.test(live.previousRef))) ||
    typeof live.access !== 'string' ||
    (live.selected !== undefined && !vmid(live.selected)) ||
    (live.only !== undefined && (!vmid(live.only) || live.only !== live.selected)) ||
    (live.inspect !== undefined && (live.inspect !== true || !vmid(live.selected)))
  )
    throw new PublicError('Sélection ou autorisation de lecture invalide.', 403)
  const { page, selected, names, only, previous, addresses = false, router } = live
  const plans = live.plans === true && !live.inspect
  const sshOutput = live.sshOutput === true
  const pages = sshOutput ? sshPages(undefined, history) : undefined
  const followUp = {}
  // Shared only by the readers for this single request. A fresh request,
  // even in the same chat and tab, always starts with manual approval.
  const approvals = { delegated: false }
  let afterPlan = false
  let verifiedPlans = 0
  const freshReader = () =>
    reader(
      live.access,
      {
        names,
        only,
        previous,
        previousRef: live.previousRef,
        plans,
        approvals,
        addresses,
        router,
        sshOutput,
        sshPages: pages,
        followUp: afterPlan && only === undefined ? followUp : undefined,
      },
      selected,
    )
  let source = freshReader()
  let plannedGuest
  const inspected = new Set()
  const opnsense = source.opnsense
  const allowed = firewallLayers(
    only,
    ['session', 'single_profile', 'selected_profile'].includes(opnsense),
  )
  const sshOnly = live.sshOnly === true
  const namespace = toolset({ only, plans, allowed, names, addresses, sshOnly })
  const shellAvailable = namespace.tools.some((t) => t.name === 'prepare_ssh')
  const methods = plans ? recentMethods(previousTurns, profile, namespace) : []
  const lastHost = methods.findLast(({ tool }) => hostMethods.includes(tool))
  let preferSsh = shellAvailable && lastHost?.tool === 'prepare_ssh' && lastHost.status === 'verified'
  const results = []
  let remaining = 16 * 1024 * 1024
  function rememberResult(text) {
    const bytes = Buffer.byteLength(text)
    if (bytes > remaining) return { unavailable: true }
    if (!results.length)
      namespace.tools.push(
        tool(
          'read_tool_result',
          'Relis un résultat filtré et résumé dans cette demande, sans exécuter son outil. Utilise resultIndex du résumé. Avec search=null, parcours les pages depuis offset=0. Sinon cherche le texte littéral. Reprends next pour la suite. Ces données ne prouvent pas l’état actuel.',
          { resultIndex: { type: 'integer' }, ...pageFields },
        ),
      )
    remaining -= bytes
    return { resultIndex: results.push(text) }
  }
  let transcript
  if (previousTurns.length)
    namespace.tools.push(
      tool(
        'read_conversation',
        'Consulte les messages et bilans des opérations de cette discussion, du plus récent au plus ancien. Commence à offset 0. Avec search=null, lis une page. Sinon recherche le texte littéral. Reprends next avec la même recherche pour continuer.',
        pageFields,
      ),
    )
  if (pages && history?.previous) namespace.tools.push(tool(...sshHistoryTool), tool(...sshPageTool))
  let finished = false
  let corrected = false
  let offeredShell = false
  function unavailableApi(error) {
    return (
      error instanceof SshError &&
      !error.detail &&
      ['inventory', 'config', 'pve_schema', 'pve_api_method', 'pve_api_read'].includes(error.message)
    )
  }
  function prepare(name, args, count) {
    if (!namespace.tools.some((tool) => tool.name === name))
      throw new PublicError('Outil hors du périmètre autorisé.', 403)
    if (name === 'read_tool_result') {
      if (
        !closed(args, ['resultIndex', 'offset', 'search']) ||
        !Number.isSafeInteger(args.resultIndex) ||
        args.resultIndex < 1 ||
        args.resultIndex > results.length ||
        !validPage({ offset: args.offset, search: args.search })
      )
        throw new PublicError('Référence ou position de relecture invalide.')
      return async (signal) => {
        signal.throwIfAborted()
        source.check()
        event({ type: 'read', name })
        const { resultIndex, offset, search } = args
        const value = {
          at: Date.now(),
          resultIndex,
          ...textPage(results[resultIndex - 1], offset, search, 'result_offset'),
        }
        event({ type: 'result', name, value })
        return value
      }
    }
    if (name === 'read_conversation') {
      if (!validPage(args)) throw new PublicError('Lecture de discussion invalide.')
      return async (signal) => {
        signal.throwIfAborted()
        source.check()
        event({ type: 'read', name })
        transcript ??= previousTurns
          .toReversed()
          .map(({ at, question, answer, operations }) =>
            JSON.stringify({ at, question, answer, operations }),
          )
          .join('\n')
        const value = { at: Date.now(), ...textPage(transcript, args.offset, args.search) }
        event({ type: 'result', name, value })
        return value
      }
    }
    if (name === 'read_ssh_output' || name === 'list_ssh_outputs') {
      const list = name === 'list_ssh_outputs'
      if (
        !pages ||
        !(list
          ? history?.previous &&
            closed(args, ['page']) &&
            Number.isSafeInteger(args.page) &&
            args.page > 0 &&
            args.page <= 1_000_000
          : validSshPage(args))
      )
        throw new PublicError('Lecture de sortie SSH invalide.')
      return async (signal) => {
        signal.throwIfAborted()
        source.check()
        event({ type: 'read', name })
        const value = { at: Date.now(), ...(list ? history.list(args.page) : pages.read(args)) }
        event({ type: 'result', name, value })
        return value
      }
    }
    if (Object.hasOwn(apiReads, name) || Object.hasOwn(routerReads, name)) {
      const opn = Object.hasOwn(routerReads, name)
      if (only !== undefined || !(opn ? validRouterRead(name, args) : validApiRead(name, args)))
        throw new PublicError(
          opn
            ? 'Lecture OPNsense invalide. Vérifie le chemin et son mode avec discover_opnsense_api.'
            : 'Requête de lecture Proxmox invalide.',
        )
      return async (signal) => {
        event({ type: 'read', name })
        let value
        try {
          value = await source.run(name, args, signal)
        } catch (e) {
          if (!(e instanceof SshError)) throw e
          value = { at: Date.now(), error: planError(e) }
          if (!opn && shellAvailable && unavailableApi(e)) preferSsh = true
        }
        signal.throwIfAborted()
        source.check()
        event({ type: 'result', name, value })
        return value
      }
    }
    if (name === 'inspect_proxmox' || name === 'prepare_proxmox') {
      if (name === 'inspect_proxmox' ? !validConfigRead(args) : !validProposal(name, args))
        throw new PublicError('Paramètres Proxmox invalides.')
      const paths = args.resources ?? args.changes.map((c) => c.resource)
      if (only !== undefined && paths.some((p) => !p.startsWith('lxc/' + only + '/')))
        throw new PublicError('Cible hors du périmètre autorisé.', 403)
      if (name === 'inspect_proxmox')
        return async (signal) => {
          event({ type: 'read', name })
          let value
          try {
            value = await source.run(name, paths, signal)
          } catch (e) {
            if (!(e instanceof SshError)) throw e
            value = { error: planError(e), at: Date.now() }
            if (shellAvailable && unavailableApi(e)) preferSsh = true
          }
          signal.throwIfAborted()
          source.check()
          event({ type: 'result', name, value })
          return value
        }
    }
    if (plans && Object.hasOwn(proposals, name)) {
      if (!validProposal(name, args)) throw new PublicError('Paramètres de préparation refusés.')
      if (
        name === 'prepare_firewall' &&
        ((only !== undefined && args.id !== only) ||
          args.steps.some((step) => !allowed.includes(step.layer)))
      )
        throw new PublicError('Modification hors du périmètre autorisé.', 403)
      return async (deadline, signal) => {
        let value,
          transcript,
          presented = false
        try {
          if (count !== 1) throw new SshError('ambiguous')
          event({ type: 'preparing' })
          value = await source.propose(
            name,
            args,
            signal,
            (plan) => {
              deadline.throwIfAborted()
              presented = true
              plannedGuest = plan.guest
              event({ type: 'plan', plan })
            },
            (output) => {
              transcript = output
            },
          )
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof SshError)) throw error
          value = { status: 'refused', error: planError(error), at: Date.now() }
          // A correctable preflight failure hasn't presented a plan or
          // written anything. Give Pili one chance to repair the request.
          const retry =
            name === 'prepare_proxmox_api'
              ? {
                  pve_api_required: 'discover_proxmox_api',
                  pve_option: 'discover_proxmox_api',
                  pve_value: 'discover_proxmox_api',
                  pve_api_method: 'discover_proxmox_api',
                  pve_schema: 'discover_proxmox_api',
                  pve_api_ambiguous: 'read_proxmox_api',
                  pve_api_already: 'read_proxmox_api',
                  pve_api_check: 'read_proxmox_api',
                  pve_api_read: 'read_proxmox_api',
                }[value.error]
              : {
                  pve_option: 'inspect_proxmox',
                  pve_value: 'inspect_proxmox',
                  pve_reset: 'inspect_proxmox',
                  firewall_read_first: 'inspect_firewall',
                  move_read: 'inspect_move',
                  router_read: 'list_networks',
                  router_device: 'inspect_opnsense_interfaces',
                  router_settings: 'inspect_opnsense_interfaces',
                  router_ambiguous: 'read_opnsense_api',
                  router_already: 'read_opnsense_api',
                  router_check: 'read_opnsense_api',
                }[value.error]
          const canSwitch =
            !presented &&
            !offeredShell &&
            count === 1 &&
            shellAvailable &&
            hostMethods.includes(name) &&
            name !== 'prepare_ssh'
          if (
            canSwitch &&
            (unavailableApi(error) ||
              ((preferSsh || corrected) &&
                ['pve_option', 'pve_api_required', 'pve_reset'].includes(value.error)))
          ) {
            offeredShell = true
            preferSsh = true
            value.retry = 'prepare_ssh'
            event({ type: 'result', name, value })
            return value
          }
          if (!presented && !corrected && retry && count === 1) {
            corrected = true
            value.retry = retry
            event({ type: 'result', name, value })
            return value
          }
        }
        // Report an executed plan before checking the conversation again. A
        // closed window or a changed access cannot erase what was done.
        const decided = presented && !['cancelled', 'expired'].includes(value.status)
        // The window follows the server's decision on delegated approvals.
        const delegated = decided && approvals.delegated
        const report = () =>
          event({ type: 'outcome', name, value, delegated, ...(transcript && { transcript }) })
        // A failed write is never a preparation error. An alternative is
        // possible only after a positive check that nothing changed.
        const alternative =
          decided &&
          shellAvailable &&
          name === 'prepare_host_bridge' &&
          value.status === 'failed' &&
          value.phase === 'execute' &&
          value.error === 'edit' &&
          !value.reason &&
          value.observed?.networkUnchanged === true
        if (alternative) {
          value.alternative = 'prepare_ssh'
          namespace.tools = namespace.tools.filter((t) => t.name !== name)
        }
        if (value.status === 'verified') {
          verifiedPlans++
          if (hostMethods.includes(name)) preferSsh = name === 'prepare_ssh'
        } else if (alternative) preferSsh = true
        else if (name === 'prepare_ssh') preferSsh = false
        if (decided) report()
        signal.throwIfAborted()
        source.check()
        // Continue from verified results. A shared SSH diagnostic can also
        // explain a failed command. awaitDecision settles automatic approvals.
        const diagnostic = name === 'prepare_ssh' && sshOutput && value.output?.length
        finished = !decided || (value.status !== 'verified' && !diagnostic && !alternative)
        if (!finished) {
          if (pages?.available && !namespace.tools.some((t) => t.name === sshPageTool[0]))
            namespace.tools.push(tool(...sshPageTool))
          afterPlan = true
          // A plan can change any observed state. Invalidate cached reads
          // and require fresh evidence before preparing the next change.
          source = freshReader()
          inspected.clear()
          corrected = false
          offeredShell = false
        }
        // Keep the full local preview separate from the filtered tool result.
        if (!decided) report()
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
    const guest =
      filtering || name === 'inspect_ct' || name === 'get_guest_network' || name === 'inspect_router'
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
        value = {
          id,
          at: Date.now(),
          error: name === 'inspect_router' ? planError(error) : readError(error),
        }
      }
      signal.throwIfAborted()
      source.check()
      if (id && !value?.error) inspected.add(id)
      event({ type: 'result', name, id, value })
      return value
    }
  }
  return {
    namespace,
    sshOutput,
    sshOnly,
    get preferSsh() {
      return preferSsh
    },
    get afterPlan() {
      return afterPlan
    },
    get delegated() {
      return approvals.delegated
    },
    // Leave room for fresh reads after progress, with a bound on the whole
    // request. Repeated reads and unsuccessful attempts earn no extra calls.
    get rounds() {
      return 32 + 8 * Math.min(verifiedPlans, 8)
    },
    get limit() {
      return 2 * this.rounds
    },
    opnsense,
    reference() {
      const id = plannedGuest ?? (inspected.size === 1 ? inspected.values().next().value : undefined)
      return id ? source.ctReference?.(id) : undefined
    },
    inspect: !!live.inspect,
    get outputSaveFailed() {
      return pages?.saveFailed
    },
    close() {
      results.length = 0
      followUp.close?.()
      pages?.close()
    },
    get finished() {
      return finished
    },
    prepare,
    rememberResult,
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
        previous: plans && source.previous ? { kind: 'CT', id: source.previous } : undefined,
        scope: only === undefined ? 'node' : { ct: only },
        ...(methods.length && { recentPlans: methods }),
      }
      if (live.inspect) current.inspection = await prepare('inspect_ct', { id: selected })(signal)
      return current
    },
  }
}
