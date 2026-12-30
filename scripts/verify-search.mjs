import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
// Reuse the browser test dependency already present in the companion project.
const { chromium } = require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
try {
  // A same-origin document without Vite HMR keeps long benchmarks stable during edits.
  await page.goto((process.env.BO2_TEST_URL || 'http://127.0.0.1:5173') + '/shapes.json');
  await mkdir('verification', { recursive: true });
  await page.exposeFunction('testStatus', (message) => console.log(message));
  const results = await page.evaluate(async () => {
    const catalog = await import('/src/shapes/catalog.ts');
    const { prepareShapes } = await import('/src/solver/prepare.ts');
    const { solveSearch } = await import('/src/solver/searchAdapter.ts');
    const { solveSimple } = await import('/src/solver/simpleFit.ts');
    const { renderEmblem, defaultLayer } = await import('/src/shapes/renderer.ts');
    const { mseAlphaWeighted } = await import('/src/solver/imageData.ts');
    await catalog.loadCatalog();
    const prepared = await prepareShapes(catalog.allShapes(), catalog.loadShapeImage);
    const layer = (name, values) => ({ ...defaultLayer(name, catalog.findShape(name).category, 0), ...values });
    const fixtures = [
      ['heart', [layer('Heart', { x: 140, y: 160, rotation: 27, scaleX: 0.8, scaleY: 0.55, scaleMode: 'free', hue: 0.98, saturation: 0.8, brightness: 0.85 })]],
      ['letter', [layer('Letter R', { x: 145, y: 145, rotation: 315, scaleX: -0.8, scaleY: 0.9, scaleMode: 'free', hue: 0.56, saturation: 0.8, brightness: 0.9 })]],
      ['flat-logo', [
        layer('Square Full', { scaleX: 2, scaleY: 2, brightness: 0.15 }),
        layer('Full Circle', { scaleX: 0.9, scaleY: 0.9, hue: 0.1, saturation: 0.9, brightness: 0.95, zIndex: 1 }),
        layer('Triangle Wide', { x: 145, y: 160, scaleX: 0.45, scaleY: 0.45, rotation: 25, hue: 0.56, saturation: 0.9, brightness: 0.8, zIndex: 2 }),
      ]],
      ['opacity', [layer('Half Circle', { x: 165, y: 140, rotation: 67, scaleX: 0.9, scaleY: 0.65, scaleMode: 'free', hue: 0.3, saturation: 0.7, brightness: 0.75, opacity: 0.6 })]],
    ];
    const results = [];
    for (const [name, layers] of fixtures) {
      await window.testStatus(`Testing ${name}…`);
      const source = await renderEmblem(layers);
      const target = source.getContext('2d').getImageData(0, 0, 300, 300);
      const realRandom = Math.random;
      let seed = 12345;
      Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      const old = await solveSimple(target, prepared);
      Math.random = realRandom;
      const result = await solveSearch(target, prepared, 'balanced');
      const output = await renderEmblem(result.layers);
      const baseline = await renderEmblem(old.layers);
      const error = (canvas) => mseAlphaWeighted(target, canvas.getContext('2d').getImageData(0, 0, 300, 300));
      results.push({ name, oldError: error(baseline), newError: error(output), layers: result.layers,
        elapsedMs: result.elapsedMs, source: source.toDataURL(), output: output.toDataURL(), baseline: baseline.toDataURL() });
      await window.testStatus(`${name}: ${result.layers.length} layers, error ${error(output).toFixed(6)} (old ${error(baseline).toFixed(6)})`);
    }
    const cancel = { cancelled: false };
    const source = await renderEmblem(fixtures[2][1]);
    const before = performance.now();
    setTimeout(() => { cancel.cancelled = true; }, 250);
    const stopped = await solveSearch(source.getContext('2d').getImageData(0, 0, 300, 300), prepared, 'maximum', undefined, cancel);
    results.push({ name: 'cancellation', elapsedMs: performance.now() - before, layers: stopped.layers });
    return results;
  });
  for (const r of results) {
    if (r.name === 'cancellation') { assert(r.elapsedMs < 4000, 'Cancellation must respond promptly'); continue; }
    assert(r.layers.length > 0 && r.layers.length <= 32);
    assert(r.newError < r.oldError, `${r.name} must improve on the former Auto fitter`);
    assert(r.newError < 0.006, `${r.name} has excessive reconstruction error`);
    if (r.name === 'letter') assert(r.layers.some((l) => l.shapeName === 'Letter R'));
    if (r.name === 'flat-logo') {
      assert(r.layers.length <= 10, 'The simple logo should use a short manual guide');
      for (const name of ['Square Full', 'Full Circle', 'Triangle Wide']) assert(r.layers.some((l) => l.shapeName === name));
    }
    for (const l of r.layers) assert([l.x,l.y,l.rotation,l.scaleX,l.scaleY,l.hue,l.saturation,l.brightness,l.opacity].every(Number.isFinite));
    for (const key of ['source', 'output', 'baseline']) {
      await writeFile(`verification/${r.name}-${key}.png`, Buffer.from(r[key].split(',')[1], 'base64'));
      delete r[key];
    }
  }
  await writeFile('verification/results.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.map(({ name, oldError, newError, layers, elapsedMs }) => ({ name, oldError, newError, shapes: layers.map((l) => l.shapeName), elapsedMs })), null, 2));
  assert.equal(errors.length, 0, errors.join('\n'));
} finally { await browser.close(); }
