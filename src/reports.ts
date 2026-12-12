import { automationFiles } from './automation-files.ts'
import { zipSync, strToU8 } from 'fflate'
import type { Project } from './projects.ts'
import { audit } from './timeline.ts'
import { describePort, placements, segmentTitle } from './exploration.ts'
import { l, locale } from './locale.ts'
import { tr } from './messages.ts'

const xml = (value: unknown) =>
  String(value ?? '').replace(/[<>&"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
type Table = (string | number)[][]
export function tables(projects: Project[]) {
  const inventory: Table = [
    [
      'Client',
      'Site',
      'Datacenter',
      'Cluster',
      l('Hôte', 'Host'),
      'VMID',
      'Type',
      l('Nom', 'Name'),
      l('État', 'Status'),
      'vCPU',
      'RAM (B)',
      'Disk (B)',
    ],
  ]
  const adapters: Table = [
    [
      'Client',
      l('Hôte', 'Host'),
      'VMID',
      'Interface',
      l('Observé', 'Observed'),
      l('Cible', 'Target'),
      l('Comparaison', 'Comparison'),
    ],
  ]
  const checks: Table = [
    ['Client', l('Hôte', 'Host'), l('Ressource', 'Resource'), l('Constat', 'Finding'), 'Action'],
  ]
  const ipam: Table = [
    [
      'Client',
      l('Hôte', 'Host'),
      'Segment',
      'CIDR',
      'Type',
      l('Nom', 'Name'),
      'IP',
      l('Fin', 'End'),
      l('Dépend de', 'Depends on'),
    ],
  ]
  const volumes: Table = [
    [
      'Client',
      l('Hôte', 'Host'),
      l('Stockage', 'Storage'),
      'Type',
      'Total (B)',
      l('Utilisé (B)', 'Used (B)'),
    ],
  ]
  for (const p of projects) {
    const { report } = p.board,
      m = p.meta ?? {},
      client = m.client ?? ''
    for (const r of p.addresses ?? [])
      ipam.push([client, report.name, r.segment, r.network, r.kind, r.name, r.start, r.end, r.depends])
    for (const g of report.guests)
      inventory.push([
        client,
        m.site ?? '',
        m.dc ?? '',
        m.cluster ?? '',
        report.name,
        g.id,
        g.kind,
        g.name,
        g.metrics?.status ?? '?',
        g.metrics?.maxcpu ?? '?',
        g.metrics?.maxmem ?? '?',
        g.metrics?.maxdisk ?? '?',
      ])
    for (const a of placements({ ...p.board, gateway: null })) {
      adapters.push([
        client,
        report.name,
        a.guest.id,
        a.port?.nic ?? '?',
        describePort(a),
        a.lane ? segmentTitle(a.lane) : '—',
        tr(a.state),
      ])
    }
    for (const v of report.storage ?? [])
      volumes.push([client, report.name, v.storage, v.type, v.total ?? '?', v.used ?? '?'])
    for (const c of audit(p.board, p)) checks.push([client, report.name, c.name, c.evidence, c.action])
  }
  return {
    [l('Inventaire', 'Inventory')]: inventory,
    Interfaces: adapters,
    IPAM: ipam,
    [l('Stockages', 'Storage')]: volumes,
    Audit: checks,
  }
}
export function csv(rows: Table) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const s = String(cell)
            return '"' + (/^[\s]*[=@+\-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
          })
          .join(';'),
      )
      .join('\r\n')
  )
}
export function excel(data: Record<string, Table>) {
  const files: Record<string, Uint8Array> = {}
  const add = (name: string, text: string) =>
    (files[name] = strToU8('<?xml version="1.0" encoding="UTF-8"?>' + text))
  const pkg = 'http://schemas.openxmlformats.org/package/2006',
    office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
  const part = (n: number) => 'worksheets/sheet' + n + '.xml'
  const list = Object.entries(data)
  add(
    '[Content_Types].xml',
    '<Types xmlns="' +
      pkg +
      '/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
      mime +
      'sheet.main+xml"/>' +
      list
        .map(
          (_, i) =>
            '<Override PartName="/xl/' + part(i + 1) + '" ContentType="' + mime + 'worksheet+xml"/>',
        )
        .join('') +
      '</Types>',
  )
  const rel = (id: number, type: string, target: string) =>
    '<Relationship Id="rId' + id + '" Type="' + office + '/' + type + '" Target="' + target + '"/>'
  const relations = (s: string) =>
    '<Relationships xmlns="' + pkg + '/relationships">' + s + '</Relationships>'
  add('_rels/.rels', relations(rel(1, 'officeDocument', 'xl/workbook.xml')))
  add(
    'xl/_rels/workbook.xml.rels',
    relations(list.map((_, i) => rel(i + 1, 'worksheet', part(i + 1))).join('')),
  )
  add(
    'xl/workbook.xml',
    '<workbook xmlns="' +
      sheet +
      '" xmlns:r="' +
      office +
      '"><sheets>' +
      list
        .map(
          ([name], i) =>
            '<sheet name="' + xml(name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>',
        )
        .join('') +
      '</sheets></workbook>',
  )
  list.forEach(([, rows], i) => {
    const cells = rows
      .map(
        (row, k) =>
          '<row r="' +
          (k + 1) +
          '">' +
          row
            .map((v, j) => {
              const ref = String.fromCharCode(65 + j) + (k + 1)
              return (
                '<c r="' +
                ref +
                '" ' +
                (typeof v === 'number'
                  ? 't="n"><v>' + v + '</v>'
                  : 't="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is>') +
                '</c>'
              )
            })
            .join('') +
          '</row>',
      )
      .join('')
    add(
      'xl/' + part(i + 1),
      '<worksheet xmlns="' +
        sheet +
        '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="' +
        rows[0].length +
        '" width="24" customWidth="1"/></cols><sheetData>' +
        cells +
        '</sheetData><autoFilter ref="A1:' +
        String.fromCharCode(64 + rows[0].length) +
        rows.length +
        '"/></worksheet>',
    )
  })
  return zipSync(files)
}
export function diagram(p: Project) {
  const nodes = [{ label: p.board.report.name, parent: -1, depth: 0 }]
  const list = placements(p.board)
  const grouped = new Map<string, typeof list>()
  for (const row of list) {
    const group = row.lane ? segmentTitle(row.lane) : l('À classer', 'Unassigned')
    if (!grouped.has(group)) grouped.set(group, [])
    grouped.get(group)!.push(row)
  }
  for (const lane of p.board.lanes)
    if (!grouped.has(segmentTitle(lane))) grouped.set(segmentTitle(lane), [])
  if (p.board.gateway) nodes.push({ label: 'OPNsense · VM ' + p.board.gateway, parent: 0, depth: 1 })
  for (const [lane, rows] of grouped) {
    const parent = nodes.push({ label: lane, parent: 0, depth: 1 }) - 1
    for (const r of rows)
      nodes.push({
        parent,
        depth: 2,
        label: r.guest.kind + ' ' + r.guest.id + ' · ' + r.guest.name + ' · ' + (r.port?.nic ?? '?'),
      })
  }
  const height = nodes.length * 52 + 30
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="' +
    height +
    '" viewBox="0 0 1000 ' +
    height +
    '"><rect width="100%" height="100%" fill="white"/>'
  let draw =
    '<mxfile><diagram name="Pivert"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
  let mermaid = 'flowchart LR\n'
  nodes.forEach(({ label, parent, depth }, i) => {
    const x = 20 + depth * 140,
      y = 16 + i * 52
    mermaid +=
      '  n' +
      i +
      '["' +
      label.replace(/[^\p{L}\p{N} .:_/-]/gu, (s) => '#' + s.codePointAt(0) + ';') +
      '"]\n'
    draw +=
      '<mxCell id="v' +
      i +
      '" vertex="1" parent="1" style="rounded=1;html=0;" value="' +
      xml(label) +
      '"><mxGeometry x="' +
      x +
      '" y="' +
      y +
      '" width="650" height="38" as="geometry"/></mxCell>'
    if (parent >= 0) {
      mermaid += '  n' + parent + ' --> n' + i + '\n'
      draw +=
        '<mxCell id="e' +
        i +
        '" edge="1" source="v' +
        parent +
        '" target="v' +
        i +
        '" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>'
      svg +=
        '<path d="M' +
        (x - 120) +
        ' ' +
        (54 + parent * 52) +
        ' V' +
        (y + 19) +
        ' H' +
        x +
        '" fill="none" stroke="#71839a" stroke-width="2"/>'
    }
    svg +=
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ')"><title>' +
      xml(label) +
      '</title><rect width="670" height="38" rx="8" fill="' +
      ['#203041', '#d6e7ef', '#f1f5f8'][depth] +
      '"/><text x="14" y="25" fill="' +
      (depth ? '#203041' : 'white') +
      '" font-family="sans-serif" font-size="15">' +
      xml(label.length > 70 ? label.slice(0, 68) + '…' : label) +
      '</text></g>'
  })
  return {
    svg: svg + '</svg>',
    drawio: draw + '</root></mxGraphModel></diagram></mxfile>',
    mmd: mermaid,
    height,
  }
}
export function reportHTML(projects: Project[], title: string, logo = '', data = tables(projects)) {
  const brand = /^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(logo)
    ? '<img alt="" height="64" src="' + logo + '">'
    : ''
  return (
    '<!doctype html><html lang="' +
    locale().slice(0, 2) +
    '"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><title>' +
    xml(title) +
    '</title><style>@page{size:landscape;margin:12mm}body{font:14px system-ui;color:#172635;padding:3%}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #ccd3de;text-align:left;padding:6px;overflow-wrap:anywhere}tr{break-inside:avoid}th{background:#edf1f4}h2{break-after:avoid}</style></head><body>' +
    brand +
    '<h1>' +
    xml(title) +
    '</h1>' +
    projects
      .map(
        (p) =>
          '<p>' +
          xml(
            [p.meta?.client, p.name, 'r' + p.rev, new Date(p.saved).toLocaleString(locale())]
              .filter(Boolean)
              .join(' · '),
          ) +
          '</p>',
      )
      .join('') +
    Object.entries(data)
      .map(
        ([title, rows]) =>
          '<h2>' +
          xml(title) +
          '</h2><table>' +
          rows
            .map((row, i) => {
              const tag = i ? 'td' : 'th'
              return (
                '<tr>' + row.map((v) => '<' + tag + '>' + xml(v) + '</' + tag + '>').join('') + '</tr>'
              )
            })
            .join('') +
          '</table>',
      )
      .join('') +
    '</body></html>'
  )
}
export function dossier(projects: Project[], title: string, logo = '', data = tables(projects)) {
  const files: Record<string, Uint8Array> = {
    'rapport.html': strToU8(reportHTML(projects, title, logo, data)),
    'inventaire.xlsx': excel(data),
  }
  for (const [name, body] of Object.entries(automationFiles(projects)))
    files['integrations/' + name] = strToU8(body)
  for (const [key, rows] of Object.entries(data)) files[key + '.csv'] = strToU8(csv(rows))
  for (const p of projects) {
    const { svg, drawio, mmd } = diagram(p)
    for (const [ext, body] of Object.entries({ svg, drawio, mmd }))
      files['cartes/' + p.id + '.' + ext] = strToU8(body)
  }
  return zipSync(files)
}
