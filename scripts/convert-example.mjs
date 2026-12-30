// Feed a file through the actual browser UI and keep its exports.
import { createServer } from 'vite'
import { chromium } from '../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test/index.mjs'
import { readFile, mkdir } from 'node:fs/promises'
const [name = 'wolf', quality = 'balanced', source = 'public/wolf.png', set, limit] = process.argv.slice(2)
const dir = 'verification/studio'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const server = await createServer({server: {host: '127.0.0.1', port: 5194, hmr: false}, logLevel: 'error'})
await server.listen()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  page.on('pageerror', e => console.error(e))
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(process.env.BO2_TEST_URL || server.resolvedUrls.local[0])
  await page.locator('input[accept="image/*"]').setInputFiles(source)
  await page.locator('select').first().selectOption(quality)
  if (set) await page.getByLabel('Shape set').selectOption(set)
  if (limit) await page.getByLabel('Layer limit', {exact: true}).fill(limit)
  await button('Auto convert').click()
  await page.locator('.solving-overlay').waitFor({state:'hidden', timeout:300000})
  console.log(await page.locator('.banner.info').textContent())
  for (const ext of ['json','png']) {
    const event = page.waitForEvent('download')
    await button('Save ' + ext.toUpperCase()).click()
    await (await event).saveAs(dir + '/' + name + '.' + ext)
  }
  const { layers } = JSON.parse(await readFile(dir + '/' + name + '.json'))
  console.log(layers.map(l => l.shapeName).join(', '))
} finally { await browser.close(); await server.close() }
