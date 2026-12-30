import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Fixed cancellation checks, rather than a wall-clock deadline, make the
// unaffected short-stack refinement path comparable across both engines.
const scores = [];
const directory = process.argv[2] || 'verification/iteration';
const prefix = process.argv[3] || 'iteration';
const pass = Number(process.argv[4] || 1);
for (const fixture of ['heart', 'letter', 'logo', 'opacity']) {
  const pair = [];
  for (const version of ['before', 'after']) {
    const mode = `${prefix}-${version}-${fixture}`;
    const env = { ...process.env, BO2_FIXTURE: fixture, BO2_WORK_RES: '64',
      BO2_BUDGET_MS: '1000000', BO2_CANCEL_CHECKS: '3500',
      BO2_REFINE_FILE: `verification/user-regression-${fixture}.json`,
      BO2_ENGINE_FILE: version === 'before' ? `${directory}/pass-${pass}/engine-before.js` : '',
    };
    const run = spawnSync(process.execPath, ['scripts/verify-user-image.mjs', mode],
      { env, encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.error?.message || run.stderr || run.stdout);
    pair.push(JSON.parse(await readFile(`verification/user-${mode}.json`, 'utf8')));
  }
  assert(pair[1].error <= pair[0].error + 1e-12, `${fixture} pixel error regressed`);
  assert.deepEqual(pair[1].layers, pair[0].layers, `${fixture} unaffected path changed`);
  scores.push({ fixture, before: pair[0].error, after: pair[1].error,
    layers: pair[1].layers.length, identical: true });
  console.log(JSON.stringify(scores.at(-1)));
}
await writeFile(`${directory}/fixture-scores.json`, JSON.stringify(scores, null, 2));
