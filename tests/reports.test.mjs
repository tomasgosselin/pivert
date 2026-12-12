import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { dossier, csv, reportHTML, diagram } from '../src/reports.ts'
import { example } from '../src/exploration.ts'
test('Dossier technique avec classeur, cartes et CSV résistants aux noms interprétés', () => {
  const board = example()
  board.report.guests[1].name = '=1+1 <img src=x>'
  const p = { id: crypto.randomUUID(), board, name: 'A&B', saved: 1, rev: 1 }
  const zip = unzipSync(dossier([p], 'Rapport'))
  const xlsx = unzipSync(zip['inventaire.xlsx'])
  assert.ok(xlsx['xl/worksheets/sheet4.xml'])
  const sheet = strFromU8(xlsx['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /inlineStr/)
  assert.doesNotMatch(sheet, /<f>|<img/)
  assert.match(strFromU8(zip['Inventaire.csv']), /'=1\+1/)
  assert.match(csv([['@a;test']]), /'@a;test/)
  assert.doesNotMatch(reportHTML([p], '<script>', 'bad'), /<script>|<img/)
  const map = diagram(p)
  assert.match(map.drawio, /mxGraphModel/)
  assert.doesNotMatch(map.svg, /<img/)
  assert.match(map.mmd, /flowchart LR/)
})
