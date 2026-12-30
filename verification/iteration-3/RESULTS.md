# Contour-focused refinement: pass 1 rejected

Passes used: **1 of 3**. Stopped because pass 1 produced no measured feature gain. Passes 2, 3, and 4 were not started. The previous winning engine and project remain active.

The source is a crop of the user's screenshot. Fixed-region color-mask and boundary checks were added before testing the candidate. They are diagnostics for this example, not general perceptual similarity scores. Acceptance thresholds and the two proposed variants are recorded in PLAN.md.

## Results

Both candidate and control continue from the same saved 32-layer stack at resolution 160, seed 1, and a 90-second search budget. Actual total runtimes were 92.36 seconds for the candidate and 91.66 seconds for the control.

| Check | Saved baseline / kept result | Previous-engine control | Alignment candidate |
| --- | ---: | ---: | ---: |
| Character boundary F1 | 0.757611 | 0.757611 | 0.753076 |
| Bush boundary F1 | 0.622514 | 0.622514 | 0.622854 |
| Basketball boundary F1 | 0.582740 | 0.582740 | 0.582740 |
| Mean weak-contour F1 | **0.654288** | 0.654288 | **0.652890** |
| Mean missing-detail F1 | **0** | 0 | **0** |
| Pixel error, secondary only | 0.008577906 | 0.008597035 | 0.008483302 |
| Layers | 32 | 32 | 32 |

The candidate lowered pixel error by about 1.10%, but worsened the primary contour score and restored none of the flag pole, basketball seams, or watermelon seeds. Visual inspection also found no worthwhile improvement: the bush became more rectangular and the character remained an angular approximation. The candidate failed the feature-gain criterion and was reverted.

## Kept and rejected

- Kept: the previous winning reconstruction and solver, plus the new reproducible feature diagnostics in scripts/score-features.mjs and scripts/evaluate-contour-pass.mjs.
- Rejected: replacing shapes while preserving visible centroid and local X/Y spatial spread. The implementation is preserved in pass-1/engine-rejected.js; the prior version is in pass-1/engine-before.js.
- Proposed but not implemented: prioritizing thin strokes to recover missing poles, seams, and seeds.

Validation: candidate build and lint passed, including a focused alignment-geometry test. All four short-stack fixture comparisons returned exactly identical layers. Existing cancellation and reflection checks passed. After rejection, the original engine and regression tests were restored, and build, lint, and those regression checks were run again. Browser interaction was not re-tested.

Highest-value change left undone: detect and fit thin strokes separately from broad connected color regions, so the layer search can explicitly target the missing pole, ball seams, and seeds.

See pass-1/comparison.png for source, baseline, equal-budget control, and rejected candidate. kept-example.json contains the unchanged winning project with its embedded source image.
