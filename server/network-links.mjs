// Normalise only fields used to establish a link. Never pass a raw PVE
// configuration or an OPNsense response to a consumer of the topology.
import { isIP } from 'node:net'
import { bridgeName, numberIn } from './guests.mjs'

export function mac(value) {
  if (
    typeof value !== 'string' ||
    !/^(?:[\da-f]{12}|(?:[\da-f]{2}:){5}[\da-f]{2}|(?:[\da-f]{2}-){5}[\da-f]{2}|(?:[\da-f]{4}\.){2}[\da-f]{4})$/i.test(
      value,
    )
  )
    return null
  const digits = value.replace(/[:.-]/g, '').toLowerCase()
  if (/^(?:0{12}|f{12})$/.test(digits)) return null
  return digits.match(/../g).join(':')
}
export const vlan = (s) =>
  s == null
    ? null
    : (typeof s === 'string' || typeof s === 'number') &&
        /^\d{1,4}$/.test(String(s)) &&
        numberIn(Number(s), 1, 4094)
      ? Number(s)
      : 'unknown'
const fields = (s) =>
  Object.fromEntries(
    String(s ?? '')
      .split(',')
      .filter((p) => p.includes('='))
      .map((p) => p.split(/=(.*)/s, 2)),
  )
export const unique = (values) => [...new Set(values.filter(Boolean))]
export function address(value, family) {
  if (typeof value !== 'string' || value.includes('%')) return null
  const [ip, bits, ...extra] = value.split('/')
  const version = isIP(ip)
  if (!version || (family && version !== family) || extra.length) return null
  if (bits !== undefined && (!/^\d{1,3}$/.test(bits) || Number(bits) > (version === 4 ? 32 : 128)))
    return null
  return value
}

// Only compute a prefix from a complete, validated CIDR. No default mask.
export function subnet(value) {
  if (!address(value) || !value.includes('/')) return null
  const [ip, bits] = value.split('/')
  const prefix = Number(bits)
  if (isIP(ip) === 4) {
    const n = ip.split('.').reduce((n, octet) => n * 256 + Number(octet), 0)
    const size = 2 ** (32 - prefix)
    const first = Math.floor(n / size) * size
    return [24, 16, 8, 0].map((shift) => (first >>> shift) & 255).join('.') + '/' + prefix
  }
  const normalized = new URL('http://[' + ip + ']/').hostname.slice(1, -1)
  const [a, b] = normalized.split('::').map((part) => (part ? part.split(':') : []))
  const words = b ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a
  const network = words
    .map((w, i) => {
      const shift = Math.min(16, Math.max(0, 16 * (i + 1) - prefix))
      return ((parseInt(w, 16) >> shift) << shift).toString(16)
    })
    .join(':')
  return new URL('http://[' + network + ']/').hostname.slice(1, -1) + '/' + prefix
}

export function networkCards(cfg, kind) {
  const cards = []
  for (const [nic, spec] of Object.entries(cfg)) {
    if (!/^net\d{1,3}$/.test(nic) || typeof spec !== 'string') continue
    const f = fields(spec)
    const ct = kind === 'CT'
    const ip = ct ? f : fields(cfg['ipconfig' + nic.slice(3)])
    const macs = unique(
      Object.entries(f)
        .filter(([k]) =>
          /^(?:hwaddr|macaddr|virtio|e1000e?|e1000-8254[04]em|i8255[179][a-z]*|ne2k_(?:isa|pci)|pcnet|rtl8139|vmxnet3)$/i.test(
            k,
          ),
        )
        .map(([, value]) => mac(value)),
    )
    const trunks = f.trunks ? [...new Set(f.trunks.split(';').map(vlan))] : []
    const mode = (s, version) =>
      ['dhcp', 'manual', 'auto'].includes(s) ? s : address(s, version) ? 'static' : 'unknown'
    cards.push({
      nic,
      device: ct ? f.name : null,
      mac: macs.length === 1 ? macs[0] : null,
      bridge: bridgeName(f.bridge) ? f.bridge : null,
      vlan: vlan(f.tag),
      trunks,
      disconnected: f.link_down === '1',
      firewall: f.firewall == null || f.firewall === '0' ? false : f.firewall === '1' ? true : null,
      ipv4: mode(ip.ip, 4),
      ipv6: mode(ip.ip6, 6),
      configured: unique([address(ip.ip, 4), address(ip.ip6, 6)]),
      gatewayIssue:
        (ip.gw != null && isIP(ip.gw) !== 4) ||
        (ip.gw6 != null && (isIP(ip.gw6) !== 6 || ip.gw6.includes('%'))),
      gateways: unique([
        isIP(ip.gw) === 4 && ip.gw,
        isIP(ip.gw6) === 6 && !ip.gw6.includes('%') && ip.gw6,
      ]),
      active: null,
      routes: null,
    })
  }
  return cards
}

export function overviewInterfaces(rows) {
  const result = []
  for (const r of rows) {
    if (typeof r?.identifier !== 'string' || !/^(?:lan|wan|opt[1-9]\d{0,5})$/.test(r.identifier))
      continue
    const addresses = [r.addr4, r.addr6]
    for (const list of [r.ipv4, r.ipv6]) {
      if (!Array.isArray(list)) continue
      for (const item of list) {
        const ip = item?.ipaddr
        const bits = item?.prefixlen ?? item?.subnet
        addresses.push(isIP(ip) && bits != null ? ip + '/' + bits : ip)
      }
    }
    const label = [r.description, r.descr].find((s) => typeof s === 'string' && s.trim())
    result.push({
      id: r.identifier,
      label: label?.trim().slice(0, 100) || r.identifier,
      mac: mac(r.macaddr),
      hardware: mac(r.macaddr_hw),
      vlan: r.vlan_tag == null && [true, 1, '1'].includes(r.is_vlan) ? 'unknown' : vlan(r.vlan_tag),
      disabled: [false, 0, '0'].includes(r.enabled),
      addresses: unique(addresses.map((s) => address(s))).slice(0, 32),
    })
  }
  return result
}

// A tag applied by the hypervisor and a tag applied by the appliance are
// different layers. Never collapse a double tag or match by list position.
export function matchInterface(cards, iface) {
  if (iface.disabled) return { issue: 'disabled' }
  const macs = unique([iface.mac, iface.hardware].map(mac))
  if (!macs.length) return { issue: 'missing_mac' }
  const matches = cards.filter((c) => macs.includes(c.mac))
  if (matches.length !== 1) return { issue: matches.length ? 'ambiguous_mac' : 'unmatched_mac' }
  const card = matches[0]
  if (!card.bridge || card.disconnected) return { issue: 'invalid_link' }
  if (card.vlan !== null && iface.vlan !== null) return { issue: 'double_tag' }
  const tag = card.vlan ?? iface.vlan
  if ((tag !== null && !numberIn(tag, 1, 4094)) || (card.trunks.length && !card.trunks.includes(tag)))
    return { issue: 'vlan_mismatch' }
  return { bridge: card.bridge, vlan: tag, nic: card.nic }
}
