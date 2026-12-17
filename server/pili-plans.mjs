import { SshError, requireValue as check } from './ssh-keys.mjs'
import { moveProposal, validMove } from './move.mjs'
import { firewallProposal, validFirewall } from './firewall-plan.mjs'
import { identifier, readError } from './inspection.mjs'
import { topologyTools, validTopology } from './topology.mjs'
import { configProposal, validConfigProposal } from './proxmox-config.mjs'
import { apiProposal, validApiPlan } from './proxmox-api.mjs'
import { routerProposal, validRouterPlan } from './opnsense-api.mjs'
import { interfaceProposal, validInterface } from './opnsense-interface.mjs'
import { sshProposal, validSshPlan } from './ssh-steps.mjs'

// The same closed definitions describe the tools and check their JSON arguments.
// The server supplies the family, binding, credentials, decision and token.
const target = {
  type: 'string',
  description:
    'VMID en chiffres, nom fourni même masqué, @selected pour le CT de la fiche ou @previous uniquement si previous est fourni. Jamais une VM.',
}
const choice = (...values) => ({ type: 'string', enum: values })
export const proposals = {
  prepare_ssh: sshProposal,
  prepare_proxmox_api: apiProposal,
  prepare_opnsense_api: routerProposal,
  prepare_opnsense_interface: interfaceProposal,
  prepare_proxmox: configProposal,
  ...topologyTools,
  prepare_firewall: firewallProposal,
  prepare_move: moveProposal,
  prepare_ct_update: [
    'Mettre à jour les paquets APT d’un CT Debian ou Ubuntu en marche',
    { target },
    'Simulation locale puis, après accord, actualisation des index et mise à niveau sans suppression ni redémarrage du CT. Si packages_changed, demander un nouveau plan car les versions ont changé. Ne concerne ni Docker ni une montée de version de distribution.',
  ],
  prepare_ct_power: [
    'Démarrer, arrêter proprement ou redémarrer un CT',
    { target, action: choice('start', 'shutdown', 'reboot') },
  ],
  prepare_ct_resource: [
    'Modifier la RAM, le swap ou les cœurs d’un CT',
    {
      target,
      field: choice('memory', 'swap', 'cores'),
      mode: choice('set', 'add'),
      value: { type: 'integer' },
    },
    'Une ressource par plan. set pour la valeur finale, add pour une variation signée sur la configuration relue. RAM et swap en Mio (1 Go = 1024 Mio), CPU en cœurs. Si le sens, la quantité ou l’unité reste ambigu, demande une précision.',
  ],
  prepare_ct_onboot: [
    'Activer ou désactiver le démarrage automatique d’un CT avec le nœud',
    { target, enabled: { type: 'boolean' } },
  ],
  prepare_ct_snapshot: [
    'Créer un snapshot de CT',
    { target, name: { type: ['string', 'null'] } },
    'Nom explicite ou null pour proposer un nom horodaté.',
  ],
  prepare_ct_clone: [
    'Cloner intégralement un CT',
    { target, name: { type: 'string' }, newId: { type: 'integer' } },
    'Le nouveau nom et le nouveau VMID sont des choix à demander si absents.',
  ],
}

export function validProposal(name, args) {
  if (!Object.hasOwn(proposals, name) || !args || typeof args !== 'object' || Array.isArray(args))
    return false
  if (name === 'prepare_move') return validMove(args)
  if (name === 'prepare_ssh') return validSshPlan(args)
  if (name === 'prepare_proxmox') return validConfigProposal(args)
  if (name === 'prepare_proxmox_api') return validApiPlan(args)
  if (name === 'prepare_opnsense_api') return validRouterPlan(args)
  if (name === 'prepare_opnsense_interface') return validInterface(args)
  if (Object.hasOwn(topologyTools, name)) return validTopology(name, args)
  if (name === 'prepare_firewall') return validFirewall(args)
  const fields = proposals[name][1]
  return (
    Object.keys(args).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, spec]) => {
      const v = args[key]
      const type = v === null ? 'null' : Number.isSafeInteger(v) ? 'integer' : typeof v
      return (
        Object.hasOwn(args, key) &&
        [spec.type].flat().includes(type) &&
        (!spec.enum || spec.enum.includes(v)) &&
        (type !== 'string' || (v.trim() && v.length <= 128))
      )
    })
  )
}

// A name supplied in the question can be resolved locally even with names masked.
// Never select the first substring match, a VM, a template or an out-of-scope CT.
export function resolveCt(guests, { selected, previous, only }, target) {
  const ref = target.trim().toLowerCase()
  let id
  if (ref === '@selected') id = selected
  else if (ref === '@previous') id = previous
  else if (/^\d+$/.test(ref)) id = Number(ref)
  else {
    const matches = [...guests.values()].filter(
      (g) => (only === undefined || g.id === only) && g.name.toLowerCase().includes(ref),
    )
    const exact = matches.filter((g) => g.name.toLowerCase() === ref)
    const candidates = exact.length ? exact : matches
    check(candidates.length === 1, candidates.length ? 'ambiguous' : 'unknown_target')
    id = candidates[0].id
  }
  check(
    id !== undefined && (only === undefined || id === only) && guests.get(id)?.kind === 'CT',
    'unknown_target',
  )
  return id
}

export async function guestRequest(tool, args, identity, config) {
  switch (tool) {
    case 'prepare_ct_update':
      return { ...identity, action: 'update' }
    case 'prepare_ct_power':
      return { ...identity, action: args.action }
    case 'prepare_ct_snapshot': {
      const name = args.name ?? 'avant-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14)
      return { ...identity, action: 'snapshot', name }
    }
    case 'prepare_ct_clone':
      return { ...identity, action: 'clone', name: args.name, newId: args.newId }
    case 'prepare_ct_resource':
    case 'prepare_ct_onboot': {
      const cfg = await config()
      const field = tool === 'prepare_ct_onboot' ? 'onboot' : args.field
      let value = field === 'onboot' ? args.enabled : args.value
      if (args.mode === 'add') {
        check(Number.isSafeInteger(cfg[field]), 'unknown_base')
        value += cfg[field]
      }
      check(value !== cfg[field], 'unchanged')
      return { ...identity, action: 'settings', digest: cfg.digest, changes: { [field]: value } }
    }
    default:
      throw new SshError('invalid')
  }
}

export function planError(error) {
  if (!(error instanceof SshError)) return 'unavailable'
  const code = error.message
  return [
    'ssh_command',
    'ssh_target',
    'ssh_verify',
    'ssh_output_limit',
    'ssh_mismatch',
    'pve_option',
    'pve_path',
    'pve_schema',
    'pve_pending',
    'pve_reset',
    'pve_value',
    'pve_bridge',
    'pve_bridge_exists',
    'pve_api_method',
    'pve_api_required',
    'pve_api_private',
    'pve_api_read',
    'pve_api_write',
    'pve_api_ambiguous',
    'pve_api_check',
    'pve_api_task',
    'pve_api_no_task',
    'pve_api_already',
    'move_nic',
    'move_link',
    'move_zone',
    'move_read',
    'move_router',
    'move_overlap',
    'move_access',
    'move_limit',
    'move_dhcp',
    'move_gateway',
    'move_gateway4',
    'move_gateway6',
    'move_ipv4',
    'move_ipv6',
    'move_conflict',
    'move_manual',
    'move_mismatch',
    'firewall_value',
    'firewall_position',
    'firewall_alias',
    'firewall_read_first',
    'firewall_unavailable',
    'firewall_readonly',
    'firewall_duplicate',
    'alias_in_use',
    'ambiguous_address',
    'conflict',
    'interface',
    'ambiguous',
    'unknown_target',
    'unknown_base',
    'unchanged',
    'plan',
    'stale',
    'invalid',
    'busy',
    'taken',
    'snapName',
    'config',
    'management',
    'edit',
    'power',
    'snapshot',
    'clone',
    'packages',
    'packages_changed',
    'router_api',
    'router_device',
    'router_settings',
    'router_check',
    'router_ambiguous',
    'router_already',
    'rejected',
    'uncertain',
    'router_denied',
    'router_response',
    'router_endpoint',
    'router_interface',
    'router_overview',
    'router_disabled',
    'router_static',
    'router_routes',
    'router_gateway_missing',
    'router_readonly',
    'router_pending',
    'router_management',
    'router_gateway',
    'router_private',
    'router_address',
    'router_ct',
    'router_link',
    'router_apply',
    'router_read',
    'router_bridge',
    'router_connectivity',
  ].includes(code) && !error.detail
    ? code
    : readError(error)
}

// The guest operation has already verified its result. Only return the affected
// fields, never a full config, snapshot list, journal entry or local plan.
function outcome(body, reply, names, changes, addresses) {
  const { id, action } = body
  if (action === 'host_bridge') return { action, at: Date.now(), status: reply.status, pending: true }
  if (
    action === 'router_migration' ||
    action === 'proxmox_config' ||
    action === 'proxmox_api' ||
    action === 'opnsense_api' ||
    action === 'ssh_commands'
  )
    return {
      id,
      action,
      at: Date.now(),
      status: reply.status,
      reports: reply.reports,
      ...(['proxmox_api', 'opnsense_api'].includes(action) && { observations: reply.observations }),
      ...(action === 'ssh_commands' && reply.output && { output: reply.output }),
      cleanup: reply.cleanup,
      error: reply.error && planError(new SshError(reply.error)),
    }
  if (action === 'move')
    return {
      id,
      action,
      at: Date.now(),
      status: reply.status,
      reports: reply.reports,
      error: reply.error,
      live: reply.live,
      network: reply.network && {
        nic: reply.network.nic,
        vlan: reply.network.vlan,
        ...(names && { bridge: identifier(reply.network.bridge, 15) }),
        ...(addresses && {
          mac: reply.network.mac,
          configured: reply.network.configured,
          gateways: reply.network.gateways,
          active: reply.network.active,
          routes: reply.network.routes,
        }),
      },
      connectivity: reply.connectivity,
      cleanup: reply.cleanup,
    }
  if (action === 'firewall')
    return {
      id,
      action,
      at: Date.now(),
      status: reply.status,
      reports: reply.reports,
      error: reply.error,
      connectivity: 'not_tested',
    }
  const result = { id, action, status: 'verified', at: Date.now() }
  if (action === 'update') result.observed = { packages: reply.updated }
  else if (action === 'settings') {
    result.before = Object.fromEntries(changes.map(({ field, before }) => [field, before]))
    result.observed = Object.fromEntries(Object.keys(body.changes).map((key) => [key, reply[key]]))
  } else if (action === 'clone') {
    result.newId = reply.id
    if (names) result.name = identifier(body.name)
  } else if (action === 'snapshot') {
    result.snapshot = identifier(body.name)
  } else result.state = reply.state
  return result
}

// Pili can diagnose a failed command when its output is shared and every
// launched script returned an exit code. A lost connection, an interrupted
// capture or a denied access leaves the next decision to the user.
function diagnosable({ action, error, output, reports }) {
  return (
    action === 'ssh_commands' &&
    error !== 'denied' &&
    !!output?.length &&
    reports
      .filter(({ state }) => state !== 'skipped')
      .every(
        ({ exit, checkExit }) => Number.isInteger(exit) && (exit !== 0 || Number.isInteger(checkExit)),
      )
  )
}
const maxFailures = 3

// The pending promise belongs to this investigation. Only ssh/apply and
// ssh/cancel can consume the token held by the local UI. No SSH connection
// or resource lock is held while a user reviews the plan.
export async function awaitDecision({
  body,
  names,
  addresses,
  checkAccess,
  signal,
  review,
  discard,
  present,
  localOutput,
  approvals,
}) {
  const { promise, resolve } = Promise.withResolvers()
  let plan,
    approval,
    decided = false
  function finish(status, error, reason, observed, phase) {
    resolve({ id: body.id, action: body.action, at: Date.now(), status, error, reason, observed, phase })
  }
  function stopWaiting() {
    decided = true
    signal.removeEventListener('abort', abort)
  }
  function cancel(status = 'cancelled') {
    stopWaiting()
    finish(status)
  }
  function abort() {
    if (!decided) {
      discard(plan.token)
      cancel()
    }
  }
  const monitor = {
    check() {
      if (!decided) signal.throwIfAborted()
      checkAccess()
    },
    cancel,
    begin(mode) {
      stopWaiting()
      signal.throwIfAborted()
      checkAccess()
      // The window still has to submit this plan's one-use token. A message
      // or a tool call cannot opt in or confirm the migration checklist.
      check(
        mode === undefined ||
          mode === 'delegate' ||
          (mode === 'automatic' && approvals?.delegated && body.action !== 'router_migration'),
        'plan',
      )
      approval = mode
    },
    success(reply) {
      if (body.action === 'ssh_commands') localOutput?.(reply.transcript)
      resolve(outcome(body, reply, names, plan.changes, addresses))
    },
    failure(error, entry) {
      const observed = error.networkUnchanged
        ? { networkUnchanged: true }
        : error instanceof SshError && error.message === 'unverified'
          ? error.observed
          : undefined
      finish(
        entry?.state === 'unverified' ? 'unverified' : 'failed',
        planError(error),
        entry?.detail,
        observed,
        entry?.phase,
      )
    },
  }
  monitor.check()
  plan = await review(monitor)
  try {
    monitor.check()
    signal.addEventListener('abort', abort, { once: true })
    present(plan)
    const result = await promise
    if (approvals) {
      const verified = result.status === 'verified'
      // A new click on the option starts a new series.
      const before = approval === 'delegate' ? 0 : (approvals.failures ?? 0)
      approvals.failures = verified ? 0 : before + 1
      approvals.delegated =
        approval !== undefined && (verified || (approvals.failures < maxFailures && diagnosable(result)))
    }
    if (approval === 'automatic') result.automatic = true
    return result
  } finally {
    if (!decided) abort()
  }
}
