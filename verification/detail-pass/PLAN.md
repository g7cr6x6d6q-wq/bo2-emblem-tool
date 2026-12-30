# Additional detail pass

One newly authorized pass, starting from the retained winner. No additional pass is implied by this run.

Baseline: mean character/bush/ball boundary F1 0.654288; mean pole/seam/seed stroke F1 zero; 32 layers. Global pixel error 0.008577906 is secondary.

Variants:

- A: detect missing dark line segments and small components, then seed narrow rectangle and ellipse placements. Reduce the minimum scale to the already supported 0.025 grid only for full-stack continuation. This may recover poles/seams/seeds but can mistake lettering for detail.
- B: increase the loss weight of dark pixels. Simpler, but does not provide missing stroke positions.

Implement A only. Keep it if weak-contour F1 increases by at least 0.01 or detail-stroke F1 by at least 0.10 over both the baseline and equal-budget control, with no measured contour or sign-lettering regression larger than 0.03, and visual inspection confirms a worthwhile improvement. Pixel-error reduction alone does not qualify. Fixture comparisons, layer limit, build, lint, and cancellation checks must pass.

The fixed screenshot-specific diagnostics are not general perceptual similarity scores. The previous engine and original regression tests are preserved in pass-1/.
