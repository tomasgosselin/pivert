// The server loads features on demand. Build the offline variant in memory
// so the single HTML file never depends on server chunks or network access.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

const { output } = await build({
  mode: 'standalone',
  build: {
    write: false,
    modulePreload: false,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
const files = new Map(
  output.map((asset) => [
    asset.fileName,
    Buffer.from(asset.type === 'chunk' ? asset.code : asset.source),
  ]),
)
if (output.filter((asset) => asset.type === 'chunk').length !== 1)
  throw new Error('Standalone build must be a single script')
const load = (path) => (path === 'pivert.svg' ? readFile(resolve('public', path)) : files.get(path))
const asset = async (path, mime) => 'data:' + mime + ';base64,' + (await load(path)).toString('base64')
const logo = await asset('pivert.svg', 'image/svg+xml')
const html = (await load('index.html')).toString()
const [, scriptName] = html.match(/<script[^>]+src="\/(assets\/[\w.-]+\.js)"/)
const [, cssName] = html.match(/<link[^>]+href="\/(assets\/[\w.-]+\.css)"/)
const script = (await load(scriptName)).toString().replaceAll('/pivert.svg', logo)
let css = (await load(cssName)).toString()
for (const [match, path] of css.matchAll(/url\(["']?\/(assets\/[\w.-]+\.woff2)["']?\)/g)) {
  css = css.replaceAll(match, 'url(' + (await asset(path, 'font/woff2')) + ')')
}
if (/<\/script/i.test(script) || /<\/style/i.test(css)) throw new Error('Unescaped HTML in build')
const notices = await Promise.all(
  [
    'yaml/LICENSE',
    'fflate/LICENSE',
    'react/LICENSE',
    'react-dom/LICENSE',
    'lucide-react/LICENSE',
    '@fontsource-variable/inter/LICENSE',
    'simple-icons/LICENSE.md',
    '@xterm/xterm/LICENSE',
    '@xterm/addon-fit/LICENSE',
  ].map(async (name) => name + '\n' + (await readFile(resolve('node_modules', name), 'utf8'))),
)
notices.unshift(
  'PiVErt · AGPL-3.0-only · https://github.com/tomasgosselin/pivert\n' +
    (await readFile(resolve('LICENSE'), 'utf8')),
)
const standalone = html
  .replace('/pivert.svg', logo)
  .replace(/<script [^>]+><\/script>/, () => '<script type="module">' + script + '</script>')
  .replace(/<link rel="stylesheet"[^>]+>/, () => '<style>' + css + '</style>')
  .replace(
    '<head>',
    () =>
      "<head><meta name=\"pivert-offline\" content=\"true\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'\">",
  )
  .replace(
    '</body>',
    () =>
      '<template id="licences">' +
      notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
      '</template></body>',
  )
await writeFile(resolve('dist/PiVErt.html'), standalone)
console.log('Démo hors ligne · dist/PiVErt.html')
