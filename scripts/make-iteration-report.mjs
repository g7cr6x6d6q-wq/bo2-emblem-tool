import { createRequire } from 'node:module';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const directory = process.argv[2] || 'verification/iteration';
const prefix = process.argv[3] || 'iteration';
const residualVariant = process.argv[4] === 'residual';
const baseline = JSON.parse(await readFile(`${directory}/baseline.json`, 'utf8'));
const control = JSON.parse(await readFile(`verification/user-${prefix}-control-1.json`, 'utf8'));
const winner = JSON.parse(await readFile(`verification/user-${prefix}-pass-1.json`, 'utf8'));
const fixtures = JSON.parse(await readFile(`${directory}/fixture-scores.json`, 'utf8'));
const reduction = (before, after) => ((1 - after / before) * 100).toFixed(2);
const canvas = createCanvas(948, 376), ctx = canvas.getContext('2d');
ctx.fillStyle = '#11151d'; ctx.fillRect(0, 0, 948, 376);
const panels = [
  ['Source from screenshot', 'verification/user-source.png', '300 × 300 screenshot crop'],
  ['Start of pass 1', `${directory}/baseline.png`, `${baseline.layers.length}/32 layers · error ${baseline.error.toFixed(6)}`],
  ['Kept pass 1', `verification/user-${prefix}-pass-1.png`, `${winner.layers.length}/32 layers · ${reduction(baseline.error, winner.error)}% lower error`],
];
for (let i = 0; i < panels.length; i++) {
  const x = 12 + i * 312;
  ctx.fillStyle = '#f2f3f6'; ctx.font = 'bold 18px sans-serif';
  ctx.fillText(panels[i][0], x, 27);
  ctx.drawImage(await loadImage(panels[i][1]), x, 42, 300, 300);
  ctx.fillStyle = '#bcc5d4'; ctx.font = '14px sans-serif';
  ctx.fillText(panels[i][2], x, 364);
}
await writeFile(`${directory}/comparison.png`, canvas.toBuffer('image/png'));
const project = JSON.parse(await readFile(`verification/user-${prefix}-pass-1-project.json`, 'utf8'));
project.sourceImageDataUrl = 'data:image/png;base64,' + (await readFile('verification/user-source.png')).toString('base64');
await writeFile(`${directory}/refined-example.json`, JSON.stringify(project, null, 2));
await copyFile('src/solver/search/engine.js', `${directory}/pass-1/engine-kept.js`);
await writeFile(`${directory}/RESULTS.md`, `# Iterative refinement: one pass used

Scope: current React/TypeScript application, existing assets and worker solver. No stack changes. Source is the user's screenshot crop, not the original artwork.

Accepted criteria, in priority order: lower full-resolution rendered pixel error on the example; no regression on the four simple-image fixtures; at most 32 layers, with build and lint passing. No additional similarity threshold was specified.

## Baseline and pass 1

The saved result captures colors and some lettering, but the character silhouette, bush contour, and object details are still inaccurate. Both the control and candidate continue from exactly this saved stack, at work resolution 160 with a 90-second search budget, seed 1, and the same catalog.

| Result | Rendered pixel error | Layers | Total seconds |
| --- | ---: | ---: | ---: |
| Saved baseline | ${baseline.error} | ${baseline.layers.length} | — |
| Prior engine, equal-budget continuation control | ${control.error} | ${control.layers.length} | ${(control.elapsedMs / 1000).toFixed(2)} |
| Variant A, kept | ${winner.error} | ${winner.layers.length} | ${(winner.elapsedMs / 1000).toFixed(2)} |

Variant A reduces error ${reduction(baseline.error, winner.error)}% from the saved baseline and ${reduction(control.error, winner.error)}% relative to the equal-budget control. The run took longer than the control despite the same maximum search budget because the control stopped earlier. These are single-run observations, not a claim of statistical significance or perceptual resemblance. Preprocessing and final rendering add time to the search budget.

## Variants and decision

- A: ${residualVariant
  ? 'rank cached source-region matches by remaining error, then try their shapes and placements during full-stack refinement. This can replace unrelated layers with missing features, but consumes time otherwise spent on local replacements. Implemented only for continuation from a full layer stack; each trial includes occlusion and must beat the current layer fit.'
  : 'reserve 75% of each full-stack refinement slice for pose correction, including small deterministic position/rotation/scale probes. It should improve existing contours; fewer catalog trials could miss a better asset. Implemented only for continuation from a full layer stack.'}
- B: ${residualVariant
  ? 'align replacement shapes by their visible centroid instead of their image-box center. This could improve contour alignment, but it cannot move a layer to a missing feature elsewhere. Proposed, not implemented or scored.'
  : 'remove a weak layer and seed its replacement from a missing residual feature. It could recover missing details but might destabilize occlusion and existing artwork. Proposed, not implemented or scored.'}

Kept A. The prior refinement strategy lost the example comparison and remains recoverable at pass-1/engine-before.js, alongside its original color helper. The kept engine snapshot is pass-1/engine-kept.js.

## Criterion checks

The fixture audit compares both engines continuing from the same saved short stacks. A fixed 3,500 cancellation-check limit and a nonbinding time budget avoid wall-clock search noise. Both engines returned exactly identical layers on all four fixtures. This verifies the unaffected continuation path; it does not claim a new cold-search quality gain.

| Fixture | Prior error | Kept error | Layers |
| --- | ---: | ---: | ---: |
${fixtures.map(f => `| ${f.fixture} | ${f.before} | ${f.after} | ${f.layers} |`).join('\n')}

Production build and lint passed. Node regression checks passed for crossing/reflected copies and cancellation of a 32-layer continuation. The CPU fixture audit passed. Browser interaction was not re-tested in this pass.

All agreed criteria passed, so work stopped after pass 1. Passes 2 and 3 were not started; pass 4 was not started.

Highest-value change left undone: ${residualVariant
  ? 'visible-centroid alignment for replacement shapes, to improve the character contour and other mismatched silhouettes.'
  : 'residual-driven replacement of low-value layers to recover missing character contours and object details.'} The final image is still visibly approximate.

Load refined-example.json in the application to continue from the kept result. See comparison.png for source/baseline/winner.
`);
console.log(JSON.stringify({ passesUsed: 1, baseline: baseline.error, control: control.error,
  final: winner.error, baselineReductionPercent: reduction(baseline.error, winner.error),
  controlReductionPercent: reduction(control.error, winner.error), layers: winner.layers.length }));
