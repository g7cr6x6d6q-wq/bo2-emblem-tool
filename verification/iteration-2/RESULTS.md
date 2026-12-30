# Iterative refinement: one pass used

Scope: current React/TypeScript application, existing assets and worker solver. No stack changes. Source is the user's screenshot crop, not the original artwork.

Accepted criteria, in priority order: lower full-resolution rendered pixel error on the example; no regression on the four simple-image fixtures; at most 32 layers, with build and lint passing. No additional similarity threshold was specified.

## Baseline and pass 1

The saved result captures colors and some lettering, but the character silhouette, bush contour, and object details are still inaccurate. Both the control and candidate continue from exactly this saved stack, at work resolution 160 with a 90-second search budget, seed 1, and the same catalog.

| Result | Rendered pixel error | Layers | Total seconds |
| --- | ---: | ---: | ---: |
| Saved baseline | 0.009227721269596098 | 32 | — |
| Prior engine, equal-budget continuation control | 0.009212117390746446 | 32 | 91.71 |
| Variant A, kept | 0.008577905899440892 | 32 | 98.17 |

Variant A reduces error 7.04% from the saved baseline and 6.88% relative to the equal-budget control. The run took longer than the control despite the same maximum search budget because the control stopped earlier. These are single-run observations, not a claim of statistical significance or perceptual resemblance. Preprocessing and final rendering add time to the search budget.

## Variants and decision

- A: rank cached source-region matches by remaining error, then try their shapes and placements during full-stack refinement. This can replace unrelated layers with missing features, but consumes time otherwise spent on local replacements. Implemented only for continuation from a full layer stack; each trial includes occlusion and must beat the current layer fit.
- B: align replacement shapes by their visible centroid instead of their image-box center. This could improve contour alignment, but it cannot move a layer to a missing feature elsewhere. Proposed, not implemented or scored.

Kept A. The prior refinement strategy lost the example comparison and remains recoverable at pass-1/engine-before.js, alongside its original color helper. The kept engine snapshot is pass-1/engine-kept.js.

## Criterion checks

The fixture audit compares both engines continuing from the same saved short stacks. A fixed 3,500 cancellation-check limit and a nonbinding time budget avoid wall-clock search noise. Both engines returned exactly identical layers on all four fixtures. This verifies the unaffected continuation path; it does not claim a new cold-search quality gain.

| Fixture | Prior error | Kept error | Layers |
| --- | ---: | ---: | ---: |
| heart | 0.0015069961501148295 | 0.0015069961501148295 | 3 |
| letter | 0.003784394195608791 | 0.003784394195608791 | 2 |
| logo | 0.00037507109231522425 | 0.00037507109231522425 | 5 |
| opacity | 0.0008457888871997072 | 0.0008457888871997072 | 3 |

Production build and lint passed. Node regression checks passed for crossing/reflected copies and cancellation of a 32-layer continuation. The CPU fixture audit passed. Browser interaction was not re-tested in this pass.

All agreed criteria passed, so work stopped after pass 1. Passes 2 and 3 were not started; pass 4 was not started.

Highest-value change left undone: visible-centroid alignment for replacement shapes, to improve the character contour and other mismatched silhouettes. The final image is still visibly approximate.

Load refined-example.json in the application to continue from the kept result. See comparison.png for source/baseline/winner.
