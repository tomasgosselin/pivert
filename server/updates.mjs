import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { open, unlink } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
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
    headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (res.status === 404) return { version, latest: null }
  if (!res.ok) throw new Error('GitHub unavailable')
  const { tag_name: latest, assets = [], draft, prerelease } = await res.json()
  if (typeof latest !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(latest) || draft || prerelease)
    throw new Error('Invalid release')
  const exe = assets.find((a) => a.name === 'PiVErt-Windows-x64.exe')
  const msi = assets.find((a) => a.name === 'PiVErt-Windows-x64.msi')
  const download = msi ?? exe
  const available = isNewer(latest, version)
  return {
    version,
    latest,
    available,
    desktop: available && !!download,
    installer: available && !!msi,
    sha256:
      available && /^sha256:[a-f0-9]{64}$/.test(download?.digest) ? download.digest.slice(7) : undefined,
  }
}
export async function checkUpdates() {
  const { latest, available } = await release()
  if (available)
    console.log('PiVErt · ' + latest + ' · https://github.com/tomasgosselin/pivert/releases/latest')
}

// Called only over the private desktop pipe. Neither a URL nor the file path
// comes from the WebView. Re-read GitHub so a stale click cannot change versions.
export async function stageInstaller(tag, expected, file, progress, send = fetch) {
  const info = await release(send)
  if (!info.installer || !info.sha256 || info.latest !== tag || info.sha256 !== expected)
    throw Error('changed')
  const signal = AbortSignal.timeout(180000)
  const hosts = new Set([
    'github.com',
    'release-assets.githubusercontent.com',
    'objects.githubusercontent.com',
  ])
  let url = new URL(
    'https://github.com/tomasgosselin/pivert/releases/download/' + tag + '/PiVErt-Windows-x64.msi',
  )
  let res
  for (let i = 0; i < 4; i++) {
    if (url.protocol !== 'https:' || !hosts.has(url.host) || url.username || url.password)
      throw Error('redirect')
    res = await send(url, { signal, redirect: 'manual' })
    if (res.status === 200) break
    await res.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.get('location'))
      throw Error('download')
    url = new URL(res.headers.get('location'), url)
  }
  const limit = 256 * 1024 * 1024
  const size = Number(res.headers.get('content-length'))
  if (res.status !== 200 || !res.body || size > limit) throw Error('download')
  const hash = createHash('sha256')
  let received = 0,
    percent = -1
  const target = await open(file, 'wx', 0o600)
  try {
    await pipeline(
      Readable.fromWeb(res.body),
      async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length
          if (received > limit) throw Error('download')
          hash.update(chunk)
          const value = size > 0 ? Math.min(99, Math.floor((100 * received) / size)) : 0
          if (value !== percent) progress((percent = value))
          yield chunk
        }
      },
      target.createWriteStream(),
      { signal },
    )
    if (!received || (size && received !== size) || hash.digest('hex') !== info.sha256)
      throw Error('integrity')
    return info.sha256
  } catch (error) {
    await target.close().catch(() => {})
    await unlink(file).catch(() => {})
    throw error
  }
}
