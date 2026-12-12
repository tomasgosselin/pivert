import { l } from './locale.ts'
export type Lease = {
  network: string
  segment: string
  start: string
  end: string
  name: string
  kind: 'dhcp' | 'reserved' | 'device' | 'gateway'
  depends: string
}
function check(value: unknown): asserts value {
  if (!value)
    throw new Error(
      l('Vérifie le CIDR, les bornes, le segment et le nom.', 'Check CIDR, bounds, segment and name.'),
    )
}
export function ip(s: string) {
  check(typeof s === 'string' && s.length > 0 && s.length < 64)
  if (s.includes(':')) {
    check(/^[a-fA-F0-9:.]+$/.test(s))
    let encoded = ''
    try {
      encoded = new URL('http://[' + s + ']/').hostname.slice(1, -1)
    } catch {
      check(false)
    }
    const [head, tail] = encoded.split('::')
    const a = head ? head.split(':') : [],
      b = tail ? tail.split(':') : []
    const words = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]
    return {
      bits: 128,
      value: words.reduce<bigint>((n, x) => (n << 16n) + BigInt('0x' + x), 0n),
      text: encoded,
    }
  }
  const parts = s.split('.')
  check(parts.length === 4 && parts.every((n) => /^(?:0|[1-9]\d{0,2})$/.test(n) && Number(n) <= 255))
  return { bits: 32, value: parts.reduce((n, x) => (n << 8n) + BigInt(x), 0n), text: s }
}
function name(v: string) {
  check(typeof v === 'string' && v.trim() && v.length <= 100 && !/[\x00-\x1f]/.test(v))
  return v.trim()
}
export function cleanLease(r: Lease): Lease {
  check(r && ['dhcp', 'reserved', 'device', 'gateway'].includes(r.kind))
  const m = name(r.network).match(/^([^/]+)\/(0|[1-9]\d{0,2})$/)
  check(m)
  const base = ip(m[1]),
    prefix = Number(m[2])
  check(prefix <= base.bits)
  const mask = (1n << BigInt(base.bits - prefix)) - 1n
  check(!(base.value & mask))
  const start = ip(r.start),
    end = r.kind === 'dhcp' ? ip(r.end) : start
  check(
    start.bits === base.bits &&
      end.bits === base.bits &&
      start.value >= base.value &&
      end.value >= start.value &&
      end.value <= base.value + mask,
  )
  if (base.bits === 32 && prefix < 31) check(start.value > base.value && end.value < base.value + mask)
  return {
    kind: r.kind,
    segment: name(r.segment),
    network: base.text + '/' + prefix,
    name: name(r.name),
    start: start.text,
    end: end.text,
    depends: r.depends ? name(r.depends) : '',
  }
}
export function overlaps(a: Lease, b: Lease) {
  const left = ip(a.start),
    right = ip(b.start)
  return (
    a.segment === b.segment &&
    left.bits === right.bits &&
    left.value <= ip(b.end).value &&
    right.value <= ip(a.end).value
  )
}
export function cleanPlan(rows: Lease[] = []) {
  check(Array.isArray(rows) && rows.length <= 3000)
  const result = rows.map(cleanLease)
  const ordered = result
    .map((r) => ({ key: r.segment + '|' + ip(r.start).bits, a: ip(r.start).value, b: ip(r.end).value }))
    .sort((a, b) => (a.key === b.key ? (a.a < b.a ? -1 : a.a === b.a ? 0 : 1) : a.key < b.key ? -1 : 1))
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1],
      next = ordered[i]
    if (prev.key === next.key && prev.b >= next.a)
      throw new Error(l('Chevauchement dans ce segment.', 'Overlapping ranges in this segment.'))
  }
  return result
}
