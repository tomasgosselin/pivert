const { chromium } = require('playwright')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { mkdir } = require('node:fs/promises')
const assert = require('node:assert/strict')
async function run() {
  const { makeServer } = await import('../server/app.mjs')
  const { openProjects } = await import('../server/projects.mjs')
  const server = makeServer({ projectStore: () => openProjects(':memory:') })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  server.unref()
  const browser = await chromium.launch({ channel: process.env.PVE_MANAGER_BROWSER || 'chrome' })
  try {
    await mkdir('.reports', { recursive: true })
    for (const base of [
      'http://127.0.0.1:' + server.address().port + '/',
      pathToFileURL(resolve('dist/PiVErt.html')).href,
    ]) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
      page.setDefaultTimeout(5000)
      const errors = []
      const workers = []
      page.on('worker', (worker) => workers.push(worker.url()))
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (req) => {
        if (base.startsWith('file:') && /^https?:/.test(req.url()))
          errors.push('offline network request')
      })
      const button = (name, target = page) => target.getByRole('button', { name, exact: true })
      const dialog = page.getByRole('dialog')
      await page.goto(base + '#explore')
      await button('Nouvelle carte').click()
      await button('Reprendre l’exemple', dialog).click()
      await button('Enregistrer').click()
      await dialog.getByLabel('Nom du projet').fill('Test Bruxelles')
      await dialog.getByRole('checkbox').first().check()
      await button('Enregistrer', dialog).click()
      await page.getByText('Test Bruxelles · r1', { exact: true }).waitFor()
      await button('Identifier la VM').click()
      await button('Confirmer le rôle', dialog).click()
      await page.getByText('Test Bruxelles · r2', { exact: true }).waitFor()
      await button('Mon parc').click()
      await page.reload()
      await page.getByText('Test Bruxelles', { exact: true }).first().waitFor()
      await button('Versions · 2').click()
      await dialog.getByRole('button', { name: /r1/ }).click()
      await page.getByText('Test Bruxelles · r1 · r1', { exact: true }).waitFor()
      await button('Mon parc').click()
      await page.locator('.pv-row').nth(1).waitFor()
      await page.screenshot({ path: '.reports/library.png' })
      await button('Rapports').click()
      for (const [name, ext] of [
        ['Dossier ZIP', 'zip'],
        ['Excel', 'xlsx'],
        ['CSV', 'csv'],
        ['HTML', 'html'],
        ['Mermaid', 'mmd'],
        ['Draw.io', 'drawio'],
        ['SVG', 'svg'],
        ['PNG', 'png'],
      ]) {
        const [file] = await Promise.all([page.waitForEvent('download'), button(name, dialog).click()])
        assert.ok(file.suggestedFilename().endsWith('.' + ext))
        assert.equal(await file.failure(), null)
        if (ext === 'xlsx') await file.saveAs('.reports/test.xlsx')
        if (ext === 'zip') {
          const { readFile } = require('node:fs/promises')
          const { unzipSync, strFromU8 } = await import('fflate')
          const contents = unzipSync(await readFile(await file.path()))
          assert.match(strFromU8(contents['rapport.html']), /Test Bruxelles/)
          assert.ok(contents['inventaire.xlsx'])
          assert.equal(
            workers.some((url) => url.includes('report-worker')),
            base.startsWith('http:'),
          )
        }
      }
      const pdf = await page.pdf({ preferCSSPageSize: true, path: '.reports/test.pdf' })
      assert.ok(pdf.length > 9000)
      await button('Fermer', dialog).click()
      await page.setViewportSize({ width: 320, height: 860 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Parc mobile',
      )
      await button('Ouvrir').last().click()
      await page.getByText('Test Bruxelles · r2', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      await page.close()
      console.log('Library OK', new URL(base).protocol)
    }
  } finally {
    await browser.close()
    server.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
