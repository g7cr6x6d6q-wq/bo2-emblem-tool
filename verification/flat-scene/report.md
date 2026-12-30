# Single-layer scene refinement

Passes used: 1 scene-refinement cycle, including checks of fresh conversion and repeat refinement. Previous engine, adapter and pipeline are recoverable in pass-1/.

Baseline: three backdrop layers plus a small blue patch approximate the sky and irregular ground. One half-circle approximates the bush. The sign reconstruction is retained from the previous round.

Variants: A consolidate the backdrop only (simpler, but leaves the wrong bush silhouette); B consolidate the backdrop and match the entire bush to one native catalog silhouette, accounting for its occlusion by the ground. B was selected and implemented. A was not implemented.

| Criterion | Before | Retained |
|---|---:|---:|
| Sky / ground / bush roles | Fragmented sky, irregular ground, half-circle bush | One opaque sky square, one opaque ground square, one oak-leaf bush |
| sky region error | 0.004897 | 0.001218 |
| ground region error | 0.001793 | 0.001199 |
| Bush contour F1 | 0.619 | 0.939 |
| Mean measured contour F1 | 0.796 | 0.840 |
| Actual RGBA pixel error | 0.00928833 | 0.00914611 |
| Layers | 32 | 30 |
| Other foreground layers preserved exactly | — | 27 (build indices adjusted) |
| Simple fixtures | Prior output | Identical heart / letter / logo / opacity outputs |

Kept: source-based horizon detection, native one-shape bush matching, scene roles retained across reload and refinement, foreground-spill checks, real-render acceptance, legacy sign-repair fallback. Rejected during implementation: fitting the bush without accounting for ground occlusion (blocky silhouette), placing ground over existing low objects (hid them), and a color-only foreground guard (allowed large gray patches).

Validation: build and lint pass; 12 solver/scoring tests pass; four fixture comparisons are identical; browser checks pass for 30 layers, one of each scene role, all 27 other foreground layers unchanged, exact protected settings, embedded source, JSON round-trip, and repeated Maximum refinement. General browser conversion, PNG/JSON/PDF exports, validation, cancellation, replacement at 32 layers, and legacy sign-pair refinement also pass.

A fresh Thorough conversion was rendered and checked separately. It retains one sky, one ground, and one bush, but its other foreground objects remain rough; do not treat it as matching the quality of the retained warm-start example. The silhouette matcher selected Major with Node canvas and Lt. Colonel with browser canvas; both are native oak-leaf rank silhouettes.

Remaining limits: the character's contour diagnostic changed from 0.729 to 0.716 after removing backdrop stand-ins. Its curved body is still poorly approximated. Pole, basketball seams and melon seeds are missing in the retained image. Pixel agreement is not a resemblance score.

Highest-value change left undone: reconstruct the character's curved body and dark outline as a coherent foreground object, above the fixed sky and behind the bush.
