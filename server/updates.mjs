import { readFileSync } from 'node:fs'
export function isNewer(latest, local) {
  const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)(?:-([.\w-]+))?$/.exec(v)
  const l = parse(latest),
    r = parse(local)
  if (!l || !r || l[4]) return false
  for (let i = 1; i <= 3; i++) if (+l[i] !== +r[i]) return +l[i] > +r[i]
  return !!r[4]
}
export async function release(send = fetch) {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const res = await send('https://api.github.com/repos/tomasgosselin/pivert/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (res.status === 404) return { version, latest: null }
  if (!res.ok) throw new Error('GitHub unavailable')
  const { tag_name: latest, assets = [], draft, prerelease } = await res.json()
  if (typeof latest !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(latest) || draft || prerelease)
    throw new Error('Invalid release')
  const exe = assets.find((a) => a.name === 'PiVErt-Windows-x64.exe')
  const available = isNewer(latest, version)
  return {
    version,
    latest,
    available,
    desktop: available && !!exe,
    sha256: exe && /^sha256:[a-f0-9]{64}$/.test(exe.digest) ? exe.digest.slice(7) : undefined,
  }
}
export async function checkUpdates() {
  const { latest, available } = await release()
  if (available)
    console.log('PiVErt · ' + latest + ' · https://github.com/tomasgosselin/pivert/releases/latest')
}
