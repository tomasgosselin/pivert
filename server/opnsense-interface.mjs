import { flag, scalar, stamp } from './firewall-read.mjs'
import { cidr } from './guests.mjs'
import { requireValue as check, SshError } from './ssh-keys.mjs'

const base = 'interfaces/assignment/'
const grid = base + 'search_item?current=1&rowCount=-1'
const device = (s) => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,62}$/.test(s)
const identifier = (s) => typeof s === 'string' && /^[a-z][a-z0-9_]{0,62}$/.test(s)

export const interfaceProposal = [
  'Affecter un port libre à une nouvelle interface OPNsense et vérifier son identifiant',
  {
    device: {
      type: 'string',
      description: 'Valeur exacte de available[].device dans inspect_opnsense_interfaces.',
    },
    description: {
      type: 'string',
      description: 'Nom unique de l’interface, lettres ASCII, chiffres et souligné.',
    },
    enabled: {
      type: 'boolean',
      description: 'false pour une simple affectation. true pour activer sur le modèle complet.',
    },
    ipv4: {
      type: ['string', 'null'],
      description:
        'null sans IPv4, dhcp ou adresse statique avec préfixe. Nécessite le modèle complet et enabled=true pour une adresse.',
    },
  },
  'Le routeur attribue lui-même l’identifiant. PiVErt prépare la sauvegarde et, si nécessaire, son application dans un seul plan.',
]
export function validInterface(args) {
  return (
    Object.keys(args).length === 4 &&
    device(args.device) &&
    typeof args.description === 'string' &&
    /^[a-zA-Z0-9_]{1,63}$/.test(args.description) &&
    typeof args.enabled === 'boolean' &&
    (args.ipv4 === null || (args.enabled && (args.ipv4 === 'dhcp' || cidr(args.ipv4))))
  )
}

async function assignments(api) {
  const page = await api.request(grid)
  check(
    Array.isArray(page?.rows) &&
      page.rows.length <= 512 &&
      !(Number(page.total) > page.rows.length) &&
      page.rows.every((r) => identifier(r?.identifier)) &&
      new Set(page.rows.map((r) => r.identifier)).size === page.rows.length,
    'router_interface',
  )
  return page.rows
}
async function pending(api) {
  const reply = await api.request(base + 'pending')
  check(['ok', 'pending'].includes(reply?.status), 'router_response')
  return reply.status === 'pending'
}

// A reconfigure commits the whole queue. Check that the only pending
// updates and disappearing rows belong to the approved set_item/del_item.
export async function assignmentQueue(api) {
  check(!(await pending(api)), 'router_pending')
  const rows = await assignments(api)
  const changes = new Map()
  return {
    guard: stamp(rows),
    record(path) {
      const [, , action, ids] = path.split('/')
      for (const id of ids.split(',')) changes.set(id, action)
    },
    async verify(applied = false) {
      const live = await assignments(api)
      const original = rows.filter((r) => !changes.has(r.identifier))
      const unchanged = live.filter((r) => !changes.has(r.identifier))
      check(stamp(original) === stamp(unchanged), 'router_pending')
      for (const [id, action] of changes) {
        const row = live.find((r) => r.identifier === id)
        check(
          action === 'del_item'
            ? !row
            : row && (applied ? !row.pending_action : ['update', 'relink'].includes(row.pending_action)),
          'router_pending',
        )
      }
      check((await pending(api)) === (!applied && changes.size > 0), 'router_pending')
    },
  }
}
async function item(api, id) {
  const row = (await api.request(base + 'get_item/' + id))?.interface
  check(row?.identifier === id && device(scalar(row.if)), 'router_interface')
  return row
}

// Early 26.7 adds a disabled assignment directly. Since 26.7.6 the same
// controller stages settings. Never downgrade on a denied or partial read.
export async function inspectInterfaces(api) {
  const template = (await api.request(base + 'get_item'))?.interface
  check(template?.if && typeof template.if === 'object', 'router_interface')
  const modern =
    Object.hasOwn(template, 'enable') &&
    Object.hasOwn(template, 'type4') &&
    Object.hasOwn(template, 'ipaddr')
  let waiting
  try {
    waiting = await pending(api)
    check(modern, 'router_interface')
  } catch (e) {
    if (
      modern ||
      e.message !== 'router_endpoint' ||
      ![404, 405].includes(e.http) ||
      ['enable', 'type4', 'ipaddr'].some((k) => Object.hasOwn(template, k))
    )
      throw e
    waiting = null
  }
  const rows = await assignments(api)
  const assigned = []
  for (const row of rows) {
    // Grid display strings can include a hardware description or MAC.
    const raw = scalar(row.if)
    const port =
      device(raw) && Object.hasOwn(template.if, raw) ? raw : scalar((await item(api, row.identifier)).if)
    assigned.push({ identifier: row.identifier, device: port, description: row.descr })
  }
  const available = Object.entries(template.if)
    .filter(
      ([key, opt]) =>
        device(key) && opt && !flag(opt.disabled) && !assigned.some((r) => r.device === key),
    )
    .map(([device, opt]) => ({
      device,
      label: typeof opt.value === 'string' ? opt.value.slice(0, 200) : device,
    }))
  return { model: modern ? 'settings' : 'assignment', pending: waiting, assigned, available }
}

export async function assignInterface(api, args) {
  const info = await inspectInterfaces(api)
  const modern = info.model === 'settings'
  check(!info.pending, 'router_pending')
  check(modern || (!args.enabled && args.ipv4 === null), 'router_settings')
  check(
    info.available.some((r) => r.device === args.device) &&
      !info.assigned.some((r) => String(r.description).toLowerCase() === args.description.toLowerCase()),
    'router_device',
  )
  const fields = { if: args.device, descr: args.description, lock: '1' }
  if (modern) {
    fields.enable = args.enabled ? '1' : '0'
    fields.type4 = args.ipv4 === null ? '' : args.ipv4 === 'dhcp' ? 'dhcp' : 'staticv4'
    if (fields.type4 === 'staticv4') fields.ipaddr = args.ipv4
  }
  const path = base + 'add_item'
  const view = [
    {
      method: 'POST',
      path,
      effect:
        'Affecter ' +
        args.device +
        ' à ' +
        args.description +
        (args.enabled ? ' et activer l’interface' : ' sans activer l’interface') +
        (args.ipv4 ? ' avec ' + (args.ipv4 === 'dhcp' ? 'DHCP' : args.ipv4) : '') +
        '. Protéger l’interface contre la suppression.',
      parameters: [],
      body: { interface: fields },
      verify: {
        path: base + 'search_item',
        parameters: [],
        where: [
          { name: 'descr', value: args.description },
          { name: 'if', value: args.device },
        ],
        field: 'identifier',
        test: 'present',
        expected: null,
      },
      present: false,
      datacenter: false,
    },
  ]
  if (modern)
    view.push({
      method: 'POST',
      path: base + 'reconfigure',
      effect:
        'Appliquer les réglages de la nouvelle interface et les relire. Le réseau peut être interrompu.',
      parameters: [],
      previous: 1,
      datacenter: false,
      verify: {
        path: base + 'pending',
        parameters: [],
        where: [],
        field: 'status',
        test: 'equals',
        expected: 'ok',
      },
    })
  async function confirm(id, staged) {
    const rows = await assignments(api)
    const added = rows.filter((r) => !info.assigned.some((a) => a.identifier === r.identifier))
    const row = added[0]
    check(
      added.length === 1 &&
        rows.length === info.assigned.length + 1 &&
        row.descr === args.description &&
        /^opt[1-9]\d*$/.test(row.identifier) &&
        (!id || id === row.identifier),
      'router_apply',
    )
    if (modern) {
      const changes = rows.filter((r) => r.pending_action)
      check(
        staged
          ? changes.length === 1 && changes[0] === row && row.pending_action === 'update'
          : !changes.length,
        'router_pending',
      )
    }
    const saved = await item(api, row.identifier)
    check(
      Object.entries(fields).every(([k, v]) => Object.hasOwn(saved, k) && scalar(saved[k]) === v),
      'router_apply',
    )
    if (modern) check((await pending(api)) === staged, 'router_pending')
    return row.identifier
  }
  return {
    view,
    guard: stamp(info),
    async run(start, finish) {
      // Preparation is rebuilt under the OPNsense lock on Apply.
      start(0)
      const reply = await api.request(path, { interface: fields })
      if (reply?.result !== 'saved')
        throw new SshError(reply?.result === 'failed' ? 'rejected' : 'uncertain')
      const id = await confirm(modern && /^opt\d+$/.test(reply.uuid) ? reply.uuid : null, modern)
      finish(0, id)
      if (modern) {
        start(1)
        check((await api.request(base + 'reconfigure', {}))?.status === 'ok', 'router_apply')
        await confirm(id, false)
        finish(1, 'ok')
      }
    },
  }
}
