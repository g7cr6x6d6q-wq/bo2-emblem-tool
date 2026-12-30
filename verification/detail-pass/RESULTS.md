# Additional detail pass: rejected after visual verification

One pass used, as requested. No second pass was started. The previous winning solver and reconstruction were restored.

## Variants

A detected missing dark line segments and small components, seeded narrow rectangles/ellipses there, and allowed the existing 0.025 scale grid during full-stack refinement. B would have increased the loss weight of dark pixels without adding stroke placements. Only A was implemented.

## Evidence and decision

The CPU benchmark uses the source panel cropped from the user's screenshot, resolution 160, seed 1, the same 32-layer input, and a 90-second search budget for both engines. Total times were 99.19 seconds for the candidate and 91.85 seconds for the previous-engine control, which stopped earlier.

| Diagnostic | Starting / retained result | Previous-engine control | Rejected candidate |
| --- | ---: | ---: | ---: |
| Mean character/bush/ball boundary F1 | 0.654288 | 0.654288 | 0.709002 |
| Sign lettering F1 | 0.878656 | 0.878345 | 0.986003 |
| Sun-ray boundary F1 | **0.759549** | 0.759549 | **0** |
| Pole/seam/seed stroke F1 | **0** | 0 | **0** |
| Overall measured contour F1, including rays | 0.800469 | 0.800469 | 0.715411 |
| Pixel error, secondary | 0.008577906 | 0.008597035 | 0.008189111 |
| Layers | 32 | 32 | 32 |

The initial feature checks showed improvements in lettering and some contours, but visual inspection revealed that all sun rays had disappeared. An explicit ray diagnostic was added after discovering that omission; it confirmed the regression. This is an added verification check prompted by an observed failure, not evidence that the original checks were sufficient. The candidate did not restore the three target details either. Losing an existing feature is unacceptable despite lower pixel error, so the entire solver variant was reverted.

The scores use fixed regions and color masks for this screenshot. They are diagnostics, not general perceptual similarity ratings. The initial checks' omission of the rays demonstrates why visual inspection remains necessary.

## Kept and rejected

- Kept: the unchanged previous solver/project, broader feature diagnostics including lettering and rays, parameterized pass evaluation, and the archived experiment.
- Rejected: missing-stroke seed generation and its narrower-scale search variant. See pass-1/engine-rejected.js. The original is pass-1/engine-before.js, alongside its color helper and original regression tests.
- Not implemented: dark-pixel weighting variant B.

Candidate build, lint, focused stroke-placement checks, and the existing cancellation/reflection checks passed. Four short-stack fixture comparisons produced exactly identical layers before and after. Following restoration, build, lint, and the original regression checks were rerun successfully. The browser workflow was not re-tested.

The highest-value change left undone is a source-region preservation guard during layer replacement: improving lettering or broad fills must not erase already-matched rays or other objects. The experiment shows that supplying stroke placements alone does not fix the layer-allocation problem.

See pass-1/comparison.png for the source/baseline/control/rejected result. kept-example.json is the unchanged winning project with its embedded source.
