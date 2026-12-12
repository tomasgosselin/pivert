// dist may also contain older builds and portable downloads. Only ship this build.
import { readFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

const manifest = JSON.parse(
  readFileSync(new URL('../dist/.vite/manifest.json', import.meta.url), 'utf8'),
)
const files = new Set(
  Object.values(manifest).flatMap(({ file, assets = [], css = [] }) => [file, ...assets, ...css]),
)
const dist = join(process.argv[2], 'dist')
mkdirSync(join(dist, 'assets'), { recursive: true })
for (const path of files) {
  if (!/^assets\/[\w.-]+\.(js|woff2|css|svg)$/.test(path)) throw new Error('Unexpected build asset')
  copyFileSync(new URL('../dist/' + path, import.meta.url), join(dist, path))
}
