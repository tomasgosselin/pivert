import { timingSafeEqual } from 'node:crypto'

const minimum = { proxy: 32, api: 32, metrics: 24 }

function valid(token, usage) {
  return typeof token === 'string' && token.length >= minimum[usage] && /^[!-~]+$/.test(token)
}

export function validateTokens(tokens) {
  for (const [usage, value] of Object.entries(tokens)) {
    if (value !== undefined && !valid(value, usage))
      throw new Error(
        `PIVERT_${usage.toUpperCase()}_TOKEN: ${minimum[usage]} printable ASCII characters minimum, no spaces`,
      )
  }
}

export function matchToken(header, token, usage) {
  if (!valid(token, usage)) return false
  const a = Buffer.from(header ?? '')
  const b = Buffer.from('Bearer ' + token)
  return a.length === b.length && timingSafeEqual(a, b)
}
