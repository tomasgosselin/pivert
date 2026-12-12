import { parse } from 'yaml'
import { ensure, caption } from './projects.ts'

export function parseCompose(source: string) {
  ensure(source.length <= 262144)
  const services = parse(source, { maxAliasCount: 20, strict: true })?.services
  ensure(services && typeof services === 'object' && !Array.isArray(services))
  const entries = Object.entries(services)
  ensure(entries.length > 0 && entries.length <= 100)
  return entries.map(([name, service]) => {
    ensure(
      service && typeof service === 'object' && !Array.isArray(service) && /^[\w.-]{1,100}$/.test(name),
    )
    const spec = service as { image?: string; depends_on?: string[] | Record<string, unknown> }
    const image = spec.image && /^[a-zA-Z0-9._:/@-]{1,255}$/.test(spec.image) ? spec.image : '?'
    const depends = (
      Array.isArray(spec.depends_on) ? spec.depends_on : Object.keys(spec.depends_on ?? {})
    ).map(caption)
    return { name, image, depends }
  })
}
