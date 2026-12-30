# Continued refinement

Seven passes used. Five automatic reconstruction variants were rejected; two correction-workflow changes were kept. The user lifted the previous three-pass cap. The retained reconstruction artifact is still `baseline.png` / `baseline.json`; none of these experiments is presented as a closer automatic reconstruction.

## Baseline and scoring

The screenshot crop is the available source, not the original uploaded artwork. The retained result uses 32 layers. Character, bush and basketball boundary F1 average 0.654288; missing pole, ball seams and melon seeds score 0. Source-specific diagnostics measure fixed color masks and contours, not general perceptual quality. Pixel error is recorded as a secondary diagnostic, not treated as a win.

For reconstruction passes, acceptance requires at least 0.01 weak-contour F1 gain or 0.1 missing-detail F1 gain against both baseline and same-budget control, with no contour or lettering regression exceeding 0.03. Visual inspection also matters. Simple-image continuation fixtures must not regress and the layer count must stay at most 32.

The shared control was run once at work resolution 160, 90,000 ms search budget, 24 clusters and 192 random seeds, starting from the retained baseline. Its output was reused for the five identical-baseline comparisons; the copied control files are not five separate runs. Wall-clock search and browser/CPU rasterization can affect results. Fixture comparisons use deterministic cancellation and check existing saved simple-image continuations, not a new cold-search benchmark.

## Pass outcomes

| Pass | Implemented variant | Weak contour F1 | Missing-detail F1 | Decision |
|---|---|---:|---:|---|
| 1 | Regional error guard plus narrow-detail seeds | 0.654288 | 0 | Reject: froze progress |
| 2 | Source-color coverage guard | 0.447941 | 0 | Reject: bush lost |
| 3 | Palette coverage guard and missing-dark-pixel weight | 0.628056 | 0 | Reject: character regressed |
| 4 | Coarse neutral silhouettes with palette protection | 0.654288 | 0 | Reject: no gain |
| 5 | Remove initial-search prefab/opacity penalties during full-stack refinement | 0.655103 | 0 | Reject: trivial change, missing details unchanged |
| 6 | Explicit protection for corrected layers | See below | — | Keep |
| 7 | Replace selected shape at the full layer budget | See below | — | Keep |

Every reconstruction pass started from the previous retained solver and the same saved baseline. Recoverable `engine-before.js` files and candidate images/scores are in the pass directories. Pass 5's rejected code is also archived. The normal unprotected search behavior remains the retained solver.

## Kept correction workflow

Pass 6 compared explicit layer protection with automatic protection of inferred source regions. Explicit protection is the simpler, reliable choice after the failed inferred-region guards. A controlled fixture contained one intentionally different-color protected layer and one fully transparent redundant protected layer. The previous engine preserved **0/2**; the current engine preserved **2/2**, while still using an unprotected slot to improve the target. The app additionally preserved all exact editor values, including fractional pose values and outline, through refinement and JSON reload. Protected layers remain manually editable and can still be overlapped by other layers.

Pass 7 compared replacing the selected catalog shape with source-click refitting of an existing layer. Catalog replacement requires fewer assumptions about occlusion. Before this change, the shape browser was disabled at 32 layers. Afterward, **Replace selected** works at 32, preserves every other selected-layer field, leaves all other layers identical, and still respects the limit. Normal **Add layer** remains disabled at 32 and works after a slot is freed.

These two passes deliberately score correction capability, not automatic pixel error. They make human-guided reconstruction more practical; they do not recover the missing source details automatically.

## Validation run

- TypeScript and production build passed; Vite still reports the existing large-bundle warning.
- Lint passed without warnings after cleanup.
- Three engine regression tests passed, including protection through refinement/recoloring/pruning and cancellation.
- All four saved simple-image continuation fixtures were identical before and after: heart, mirrored letter, logo, opacity.
- Local headless Edge verified protection, exact-value preservation, JSON persistence, full-budget replacement, unchanged other layers and ordinary adding. No page errors.
- Existing app checks passed: 10-layer demo, JSON/PNG/PDF export, invalid-JSON rejection, reload and responsive cancellation.

Evidence: `pass-1` through `pass-5/scores.json`, `pass-6/scores.json`, `pass-6/fixture-scores.json`, `pass-6/ui-scores.json`, `pass-7/ui-scores.json`. Browser tests use separate headless sessions and do not modify the user's open browser tab.

## Highest-value change left undone

Jointly rebuild groups of overlapping layers, with reserved capacity for thin details and contour-aware acceptance. The present local search struggles when replacing one layer requires two or more neighbors to change at the same time. This is an algorithmic limitation of the current approach, not evidence that the task has reached a technology ceiling. Further small weighting/seed changes have now shown diminishing returns on this source.
