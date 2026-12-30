import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { scoreImage } from './score-features.mjs';
const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const directory = process.argv[3] || 'verification/iteration-3';
const prefix = process.argv[4] || 'round-3';
const pass = Number(process.argv[2]);
if (!Number.isInteger(pass) || pass < 1) throw new Error('Choose a positive pass number.');
const baselinePath = pass === 1 ? `${directory}/baseline.png` : `${directory}/pass-${pass}/baseline.png`;
const controlPath = `verification/user-${prefix}-control-${pass}.png`;
const candidatePath = `verification/user-${prefix}-pass-${pass}.png`;
const baseline = await scoreImage(baselinePath), control = await scoreImage(controlPath), candidate = await scoreImage(candidatePath);
const weak = score => score.contours.filter(f => ['character', 'bush', 'basketball'].includes(f.name))
  .reduce((sum, f) => sum + f.boundaryF1, 0) / 3;
const regressions = candidate.contours.filter((f, i) => f.boundaryF1 < baseline.contours[i].boundaryF1 - 0.03);
const letteringRegressed = candidate.letteringF1 < baseline.letteringF1 - 0.03;
const gain = weak(candidate) - Math.max(weak(control), weak(baseline));
const detailGain = candidate.detailF1 - Math.max(control.detailF1, baseline.detailF1);
const decision = { pass, baseline, control, candidate,
  baselineWeakContourF1: weak(baseline), controlWeakContourF1: weak(control), candidateWeakContourF1: weak(candidate),
  gain, detailGain, regressions: [...regressions.map(f => f.name), ...(letteringRegressed ? ['sign lettering'] : [])],
  measurableGain: (gain >= 0.01 || detailGain >= 0.1) && regressions.length === 0 && !letteringRegressed,
  success: candidate.contours.every(f => f.boundaryF1 >= 0.85) && candidate.detailF1 >= 0.5,
};
await writeFile(`${directory}/pass-${pass}/scores.json`, JSON.stringify(decision, null, 2));
const canvas = createCanvas(1260, 422), ctx = canvas.getContext('2d');
ctx.fillStyle = '#11151d'; ctx.fillRect(0, 0, canvas.width, canvas.height);
const panels = [['Source', 'verification/user-source.png', null], ['Pass baseline', baselinePath, baseline],
  ['Previous engine, same budget', controlPath, control], [decision.measurableGain ? 'Candidate' : 'Rejected candidate', candidatePath, candidate]];
for (let i = 0; i < panels.length; i++) {
  const x = 12 + i * 312;
  ctx.fillStyle = '#f2f3f6'; ctx.font = 'bold 17px sans-serif'; ctx.fillText(panels[i][0], x, 27);
  ctx.drawImage(await loadImage(panels[i][1]), x, 42, 300, 300);
  if (panels[i][2]) {
    ctx.font = '14px sans-serif'; ctx.fillStyle = '#bcc5d4';
    ctx.fillText(`Weak contour F1: ${weak(panels[i][2]).toFixed(3)}`, x, 365);
    ctx.fillText(`Missing-detail F1: ${panels[i][2].detailF1.toFixed(3)}`, x, 386);
    const rays = panels[i][2].contours.find(f => f.name === 'sun rays');
    if (rays) ctx.fillText(`Sun-ray F1: ${rays.boundaryF1.toFixed(3)}`, x, 407);
  }
}
await writeFile(`${directory}/pass-${pass}/comparison.png`, canvas.toBuffer('image/png'));
const engineResult = JSON.parse(await readFile(`verification/user-${prefix}-pass-${pass}.json`, 'utf8'));
console.log(JSON.stringify({ ...decision, contours: undefined, candidateError: engineResult.error,
  layers: engineResult.layers.length }));
