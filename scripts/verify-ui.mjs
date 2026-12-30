import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
const download = async (button, name) => {
  const pending = page.waitForEvent('download'); await button.click();
  const file = await pending; await file.saveAs(`verification/${name}`);
};
try {
  await mkdir('verification', { recursive: true });
  await page.goto(process.env.BO2_TEST_URL || 'http://127.0.0.1:5173');
  await page.getByRole('button', { name: 'Try a demo logo' }).click({ timeout: 60000 });
  await page.locator('select').first().selectOption('quick');
  await page.getByRole('button', { name: 'Auto convert', exact: true }).click();
  await page.locator('.solving-overlay').waitFor({ state: 'hidden', timeout: 60000 });
  assert(await page.getByRole('button', { name: 'Save JSON' }).isEnabled(), 'Auto must produce layers');
  await page.screenshot({ path: 'verification/app.png', fullPage: true });
  await download(page.getByRole('button', { name: 'Save JSON' }), 'ui-project.json');
  const saved = JSON.parse(await readFile('verification/ui-project.json', 'utf8'));
  assert(saved.layers.length > 0 && saved.layers.length <= 32);
  await download(page.getByRole('button', { name: 'Save PNG' }), 'ui-emblem.png');
  const png = await readFile('verification/ui-emblem.png');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  await page.getByRole('button', { name: 'Recreation guide', exact: true }).click();
  await page.locator('.guide-previews img').first().waitFor();
  await page.screenshot({ path: 'verification/guide.png', fullPage: true });
  await download(page.getByRole('button', { name: 'Download PDF' }), 'ui-guide.pdf');
  assert((await readFile('verification/ui-guide.pdf')).subarray(0,4).toString() === '%PDF');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  // Bad projects should be rejected without replacing the emblem.
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1,"canvasSize":300,"layers":[{}]}') });
  await page.getByText('This project contains an invalid layer or an unavailable shape.').waitFor();
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/ui-project.json');
  await page.getByText(/Loaded ui-project.json/).waitFor();
  assert.equal(await page.locator('.layer-list li:not(.empty)').count(), saved.layers.length);
  // Cancellation remains clickable while worker search is active.
  await page.getByRole('button', { name: 'Try a demo logo' }).click();
  await page.locator('select').first().selectOption('maximum');
  await page.getByRole('button', { name: 'Auto convert', exact: true }).click();
  await page.locator('.solving-card').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('.solving-overlay').waitFor({ state: 'hidden', timeout: 5000 });
  assert(await page.getByRole('button', { name: 'Save JSON' }).isEnabled(), 'Immediate cancel must preserve the existing result');
  assert.deepEqual(errors, []);
  console.log(`UI checks passed: ${saved.layers.length} layers, PNG/JSON/PDF export, JSON validation and reload, responsive cancellation.`);
} finally { await browser.close(); }
