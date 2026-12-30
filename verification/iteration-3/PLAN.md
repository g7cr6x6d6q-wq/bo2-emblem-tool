# Contour and detail refinement round

Hard limit: three passes. No pass four. Each pass begins from the kept winner only. Stop after a pass without a measured feature gain, or when all targets are met.

The user explicitly made global pixel-error reduction secondary. Quality is evaluated on visible features of the screenshot crop instead. The checks use fixed color thresholds and fixed regions for this one example; they are heuristic diagnostics, not general perceptual ratings.

Priority criteria:

1. Contours: improve the character, bush, and basketball. A candidate needs at least 0.01 absolute improvement in their mean boundary F1 over both the saved baseline and an equal-budget previous-engine continuation, or the detail improvement below. No other measured feature may regress by more than 0.03. The boundary check allows a two-pixel alignment tolerance. Visual inspection is also required.
2. Details: flag pole, basketball seams, and watermelon seeds. A gain of at least 0.10 in their mean stroke F1 can qualify a pass, subject to the same contour regression guard. Stroke matching allows one pixel.
3. Existing fixture behavior, cancellation, production build, lint, and at most 32 layers must remain valid.

Full success requires every measured feature contour F1 to reach 0.85 and mean detail F1 to reach 0.50. A qualifying smaller gain continues to another pass rather than triggering an early success stop.

Baseline: character 0.757611, bush 0.622514, basketball 0.582740; their mean is 0.654288. Mean detail F1 is zero. The other measured features are the flag, drumstick, and pistol. Global rendered pixel error is 0.008577906, recorded only as a secondary diagnostic.

Pass 1 variants:

- A: preserve the visible centroid and local X/Y spatial spread of replacement shapes, including rotated/reflected instances. This may reduce contour drift but changes which coarse replacements fit.
- B: prioritize thin strokes to recover poles, seams, and seeds. This may restore details but can introduce clutter.

Implement A only. Preserve the prior engine in pass-1/engine-before.js and its original color helper. Fixture checks use identical short-stack inputs and fixed cancellation-work limits; they do not establish a cold-search quality improvement.
