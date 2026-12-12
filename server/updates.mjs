import { readFileSync } from 'node:fs'
export function isNewer(latest, local) {
  const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)(?:-([.\w-]+))?$/.exec(v)
  const l = parse(latest),
    r = parse(local)
  if (!l || !r || l[4]) return false
  for (let i = 1; i <= 3; i++) if (+l[i] !== +r[i]) return +l[i] > +r[i]
  return !!r[4]
}
export async function checkUpdates() {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const res = await fetch('https://api.github.com/repos/tomasgosselin/pivert/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) return
  const latest = (await res.json()).tag_name
  if (isNewer(latest, version))
    console.log('Pivert · ' + latest + ' · https://github.com/tomasgosselin/pivert/releases/latest')
}
