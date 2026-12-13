import { isIP } from 'node:net'
import { requireValue as check } from './ssh-keys.mjs'
import { address, mac, subnet, unique } from './network-links.mjs'
import { contains, split, flag } from './firewall-read.mjs'

export function host(value) {
  if (typeof value !== 'string') return null
  const ip = value.split('/')[0]
  if (!isIP(ip) || ip.includes('%')) return null
  return isIP(ip) === 6 ? new URL('http://[' + ip + ']/').hostname.slice(1, -1) : ip
}
function numeric(ip) {
  if (isIP(ip) === 4) return ip.split('.').reduce((n, v) => n * 256n + BigInt(v), 0n)
  const [a, b] = host(ip)
    .split('::')
    .map((v) => (v ? v.split(':') : []))
  return (b ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a).reduce(
    (n, v) => n * 65536n + BigInt('0x' + v),
    0n,
  )
}
function literal(n, family) {
  if (family === 4) return [24n, 16n, 8n, 0n].map((b) => Number((n >> b) & 255n)).join('.')
  return host(n.toString(16).padStart(32, '0').match(/..../g).join(':'))
}

// Only read fixed endpoints. Keep addresses and MACs, discard all other
// appliance fields (client identifiers, hostnames, comments, etc.).
export async function readDhcp(api) {
  const ranges = [],
    reservations = [],
    gaps = []
  async function rows(path, parse) {
    try {
      const result = await api.dhcp(path)
      check(Array.isArray(result?.rows) && result.rows.length <= 4096, 'limit')
      if (Number(result.total) !== result.rows.length) gaps.push(path)
      for (const r of result.rows)
        if (r && flag(r.disabled) !== true && flag(r.enabled) !== false) parse(r)
    } catch {
      gaps.push(path)
    }
    api.verify()
  }
  function range(a, b, source) {
    if (isIP(a) && isIP(a) === isIP(b) && host(a) && host(b) && numeric(a) <= numeric(b))
      ranges.push({ start: host(a), end: host(b), source })
    else gaps.push(source)
  }
  function reserve(ips, hw, source) {
    for (const ip of split(ips)) {
      if (host(ip)) reservations.push({ ip: host(ip), mac: mac(hw), source })
      else gaps.push(source)
    }
  }
  if (api) {
    await rows('dnsmasq/settings/searchRange', (r) => range(r.start_addr, r.end_addr, 'Dnsmasq'))
    await rows('dnsmasq/settings/searchHost', (r) =>
      reserve(r.ip ?? r.ipaddr, r.hwaddr ?? r.mac, 'Dnsmasq'),
    )
    for (const family of [4, 6]) {
      const base = 'kea/dhcpv' + family + '/'
      await rows(base + 'searchSubnet', (r) => {
        for (const pool of String(r.pools ?? '')
          .split(/[,;\n]+/)
          .filter(Boolean)) {
          const [a, b] = pool.trim().split(/\s*-\s*/)
          if (subnet(a) && !b) {
            const [ip, bits] = subnet(a).split('/')
            range(
              ip,
              literal(
                numeric(ip) + (1n << BigInt((isIP(ip) === 4 ? 32 : 128) - Number(bits))) - 1n,
                isIP(ip),
              ),
              'Kea',
            )
          } else range(a, b, 'Kea')
        }
      })
      await rows(base + 'searchReservation', (r) =>
        reserve(
          r.ip_address ?? r.ip_addresses ?? r['ip-address'] ?? r['ip-addresses'],
          r.hw_address ?? r['hw-address'],
          'Kea',
        ),
      )
    }
  } else gaps.push('DHCP')
  return { ranges, reservations, gaps: unique(gaps) }
}

export function addressing(snapshot, zone, card, request, dhcp, manage) {
  const used = new Set(
    [
      ...snapshot.bridges.flatMap((b) => b.configured),
      ...snapshot.hostVlans.flatMap((b) => b.configured),
      ...snapshot.interfaces.flatMap((i) => i.addresses),
      ...snapshot.guests.flatMap(
        (g) =>
          g.cards?.flatMap((c) => [
            ...c.configured,
            ...(c.active ?? []),
            ...c.gateways,
            ...(c.routes ?? []),
          ]) ?? [],
      ),
    ].map(host),
  )
  const changes = {},
    families = []
  for (const family of [4, 6]) {
    const field = family === 4 ? 'ip' : 'ip6',
      gw = family === 4 ? 'gw' : 'gw6'
    const oldMode = card['ipv' + family]
    const oldIP = card.configured.find((ip) => isIP(host(ip)) === family)
    const oldGW = card.gateways.find((ip) => isIP(ip) === family)
    const value = request['ipv' + family],
      gateway = request['gw' + family]
    const prefixes = zone.subnets.map((s) => s.cidr).filter((ip) => isIP(host(ip)) === family)
    const inZone = (ip) => prefixes.some((net) => contains(net, ip))
    const pools = dhcp.ranges
      .filter((r) => isIP(r.start) === family)
      .map((r) => [numeric(r.start), numeric(r.end)])
    const ranges = dhcp.ranges.filter((r) => inZone(r.start) && inZone(r.end))
    const reserved = dhcp.reservations.filter((r) => inZone(r.ip) && card.mac && r.mac === card.mac)
    const info = {
      family,
      oldIP: oldIP ?? oldMode,
      oldGW,
      ranges: ranges.length,
      reservations: reserved.length,
    }
    families.push(info)
    const mode = value ?? (manage ? oldMode : 'unknown')
    if (mode === 'dhcp' || mode === 'auto' || mode === 'manual' || mode === 'unknown') {
      check(!gateway || gateway === 'none', 'move_gateway')
      if (mode === 'dhcp' && !value) check(ranges.length || reserved.length, 'move_dhcp')
      if (mode === 'dhcp' && reserved.length === 1) info.reserved = reserved[0].ip
      if (mode !== 'unknown') Object.assign(changes, { [field]: mode, [gw]: null })
      info.mode = mode
      continue
    }
    const explicit = value && host(value)
    const matches = prefixes.filter(
      (p) => !explicit || (value.includes('/') ? p === subnet(value) : contains(p, explicit)),
    )
    if (!matches.length && !prefixes.length && explicit && subnet(value)) matches.push(subnet(value))
    check(matches.length === 1, 'move_ipv' + family)
    const net = matches[0]
    const [base, bits] = net.split('/')
    const start = numeric(base),
      size = 1n << BigInt((family === 4 ? 32 : 128) - Number(bits))
    check(Number(bits) > 0 && size > 1n, 'move_ipv' + family)
    const conflicts = new Set(
      dhcp.reservations.filter((r) => !card.mac || r.mac !== card.mac).map((r) => r.ip),
    )
    const poolEnd = (n) => pools.find(([lo, hi]) => lo <= n && hi >= n)?.[1]
    const routable = (ip) =>
      !!ip &&
      contains(net, ip) &&
      !/^(?:0\.|127\.|169\.254\.|2(?:2[4-9]|[3-5]\d)\.|::1?$|f[ef][89ab0-9a-f])/i.test(ip) &&
      ((family === 4 && size === 2n) ||
        (numeric(ip) > start && (family !== 4 || numeric(ip) < start + size - 1n)))
    const gateways = unique(
      (zone.gateways ?? []).filter((g) => !g.uncertain && contains(net, g.ip)).map((g) => host(g.ip)),
    )
    // A router interface address alone is not evidence of a default route.
    const needsGateway = oldGW || card.routes?.some((ip) => isIP(ip) === family)
    let nextGW = gateway === 'none' ? null : host(gateway)
    if (!gateway && needsGateway) {
      check(gateways.length === 1, 'move_gateway' + family)
      nextGW = gateways[0]
    }
    if (nextGW) {
      check(
        routable(nextGW) || (family === 6 && /^fe[89ab][0-9a-f]:/i.test(nextGW)),
        'move_gateway' + family,
      )
      check(
        !snapshot.guests
          .find((g) => g.id === request.id)
          ?.cards.some((c) => c !== card && c.gateways.some((g) => isIP(g) === family)),
        'move_gateway',
      )
    }
    function available(ip) {
      if (!routable(ip) || used.has(ip) || ip === nextGW) return false
      return !conflicts.has(ip) && poolEnd(numeric(ip)) === undefined
    }
    let ip = explicit
    if (ip) check(available(ip), 'move_conflict')
    else {
      ip = reserved.find((r) => available(r.ip))?.ip
      if (!ip && oldIP) {
        const candidate = literal(start + (numeric(host(oldIP)) % size), family)
        if (available(candidate)) ip = candidate
      }
      for (
        let n = start + 1n, attempts = 0;
        !ip && n < start + size && attempts < 8192;
        n++, attempts++
      ) {
        const end = poolEnd(n)
        if (end !== undefined) {
          n = end
          continue
        }
        const candidate = literal(n, family)
        if (available(candidate)) ip = candidate
      }
      check(ip, 'move_ipv' + family)
    }
    changes[field] = ip + '/' + bits
    changes[gw] = nextGW
    Object.assign(info, {
      mode: 'static',
      ip: changes[field],
      gateway: nextGW,
      explicit: !!explicit,
      availability: reserved.some((r) => r.ip === ip) ? 'reserved' : 'candidate',
    })
  }
  return { changes, families }
}
