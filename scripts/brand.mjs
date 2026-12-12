// Render the local SVG and Inter font. No remote fonts, APIs or user data.
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const dir = 'docs/brand'
await mkdir(dir, { recursive: true })
const mark = await readFile('public/pivert.svg', 'utf8')
const font = await readFile(
  'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
)

// The links on the right repeat the fork in the woodpecker’s wing.
const nodes = [
  [112, 432, '#25df99'],
  [280, 264, '#25df99'],
  [280, 144, '#ff695c'],
  [400, 264, '#ffbf53'],
]
const network = `<svg class="network" viewBox="0 -112 540 800" fill="none">
  <defs>
    <pattern id="grid" width="24" height="24" x="16" patternUnits="userSpaceOnUse">
      <circle r="1.6" fill="#709798" cx="12" cy="12"/>
    </pattern>
    <linearGradient id="trace" x1="0" x2="1" y1="1" y2="0">
      <stop stop-color="#106550"/><stop offset="1" stop-color="#25df99"/>
    </linearGradient>
  </defs>
  <rect y="-112" width="540" height="800" fill="url(#grid)" opacity=".37"/>
  <g stroke="#226357" stroke-width="2.5" stroke-linejoin="round" opacity=".8">
    <path d="M-120 312H88L208 192V-112 M40 720V432L232 240V-112 M88 312V96L208-24"/>
    <path d="M152 700V488L304 336H448L560 224 M352 700V492L560 284"/>
    <path d="M352-112V144H472L560 56 M352 144V192H544 M472 144V-112"/>
    <path d="M112 432H328L400 360H560 M280 264H544 M280 144V-112"/>
  </g>
  <g fill="#0b201f" stroke="#358571" stroke-width="3">
    <circle cx="88" cy="312" r="7"/><circle cx="208" cy="192" r="7"/>
    <circle cx="472" cy="144" r="7"/><circle cx="352" cy="144" r="7"/>
    <circle cx="328" cy="432" r="7"/><circle cx="400" cy="360" r="7"/>
  </g>
  <path d="M112 432 280 264V144M280 264H400" stroke="url(#trace)" stroke-width="6"/>
  ${nodes
    .map(
      ([x, y, color]) => `<g transform="translate(${x} ${y})" fill="${color}">
    <circle r="32" opacity=".10"/><circle r="16" stroke="#0c2826" stroke-width="7"/>
  </g>`,
    )
    .join('')}
</svg>`

const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
try {
  const page = await browser.newPage()
  for (const [name, width, height] of [
    ['banner', 1440, 400],
    ['social', 1280, 640],
    ['avatar', 512, 512],
  ]) {
    const avatar = name === 'avatar'
    await page.setViewportSize({ width, height })
    await page.setContent(`<!doctype html><style>
      @font-face { font-family: Inter; font-weight: 100 900;
        src: url(data:font/woff2;base64,${font.toString('base64')}) format('woff2') }
      body { margin: 0; height: 100vh; display: flex; align-items: center; overflow: hidden;
        background: radial-gradient(ellipse at 86% 45%, #103e35, transparent 47%), #0b171b;
        color: #f2faf7; font: 760 8.6vw/1 Inter; letter-spacing: -.035em; }
      body > svg:first-child { width: ${avatar ? 70 : 16}vw; margin-left: ${avatar ? 17 : 7}vw }
      div { margin-left: 2.4vw; z-index: 1; }
      span { color: #25df99 }
      small { display: block; margin: 1.2vw 0 0 .45vw; color: #c1d9d4;
        font: 460 2.15vw/1.2 Inter; letter-spacing: -.028em }
      .network { position: absolute; width: 40vw; top: 50%; right: 0;
        transform: translateY(-50%);
        mask-image: linear-gradient(90deg, transparent, black 30%); }
    </style>${mark}${avatar ? '' : '<div><span>P</span>i<span>VE</span>rt<small>Your Proxmox VE network, mapped.</small></div>' + network}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: dir + '/' + name + '.png' })
  }
} finally {
  await browser.close()
}
