# Spending the layer budget on missing details

Passes used: 4. Previous project, PNG and engine are recoverable in baseline-project.json, baseline.png and pass-1/engine-before.js. Rejected variants are saved in pass-1/engine-rejected.txt and pass-2/engine-rejected.txt.

Baseline: 32 layers, four sun rays, coherent body and scene fields, but no flagpole, basketball seams or melon seeds.

Pass 1 variants: A donate ray layers to individual primitive strokes (clean geometry, limited detail coverage); B fit compound catalog silhouettes to missing ink groups (potentially more marks per layer, but risks misleading symbols). Implemented B. The pole fitted well, but a collapsed crossbow produced only a small ball mark and the seed group had no layer. Measured trial: pixel error 0.00915843 and dark F1 0.877408 versus baseline 0.00866885 and 0.837011, with 32 layers. Rejected for insufficient useful seam/seed coverage.

Pass 2 variants: A release the small pale sign patch and emphasize source-ink recall (three new detail layers, but possible ink smears); B preserve that patch and omit seeds (less visual risk, leaves the fruit plain). Implemented A. A Letter C became a black smear on the melon. Measured trial: pixel error 0.00928424 and dark F1 0.878131 versus the same baseline, with 32 layers. Rejected despite its numeric improvement because the seed shape became a connected smear.

Pass 3 variants: A preserve separate source seed marks, fit an honest single seed when a compound symbol fails, and seed the ball's long straight stroke separately; B simplify the two eyes to a single prefab to fund more marks (risks degrading the face). Implemented A, with an eye-merge candidate checked and rejected because it did not improve the real render. Removed that unused experimental path. Compared the last spare layer as a rind versus a second seam; the seam gave the better dark-weighted error, so it was retained. The actual browser winner measured pixel error 0.00961589 and dark F1 0.886984, with 32 layers; that retained winner became the baseline for pass 4.

Pass 4 variants: A refit only the ball and melon colors beneath the new ink (no layer or pose cost); B adjust the curved seam geometry (potentially better seams, but risks contour regressions). Implemented A. Actual browser pixel error fell from 0.00961589 to 0.00959741 (0.19%), dark F1 rose from 0.886984 to 0.887100, and no source component crossed the regression threshold. Dark-weighted error rose slightly from 0.01980185 to 0.01989669. This is a small color correction, not a major reconstruction gain. All 32 layer geometries stayed exact; only two colors changed. The prior result is recoverable in pass-4/baseline-project.json and pass-4/baseline.png.

Kept: source-based pole/seam/seed proposals, full-catalog silhouette fitting, long-line proposals, one accurate seed rather than a smear, and release of only the required low-contribution layers. The retained result exchanges three sun rays and a small white sign patch for one pole, two seam layers and one seed. Twenty-eight original layers preserve their geometry except build indices. Twenty-six also preserve their exact colors; only the ball and melon colors were refitted. The figure, eyes, bush, sky, ground and remaining lettering remain exact.

| Criterion | Baseline | Retained |
|---|---:|---:|
| flag pole F1 | 0.000 | 0.987 |
| ball seams F1 | 0.000 | 0.802 |
| melon seeds F1 | 0.000 | 0.470 |
| Mean missing-detail F1 | 0.000 | 0.753 |
| Basketball contour F1 | 0.583 | 0.911 |
| Dark-detail F1 | 0.837 | 0.887 |
| Sun-ray contour F1 | 1.000 | 0.449 |
| Rays | 4 | 1 |
| Rendered RGBA pixel error | 0.00866885 | 0.00959741 |
| Layers | 32 | 32 |
| Simple fixtures | Prior output | Four identical outputs |

This is a detail tradeoff: global pixel error increases 10.7%. The renderer acceptance explicitly allows up to three donated small yellow components and their corresponding internal sky boundaries, while preserving actual scene and figure settings, protected layers, other source objects, dark precision, and a bounded raw-error increase. It requires at least 2 points of dark F1 gain and 2% dark-weighted error reduction. This exception applies only to the explicit budget repair, not ordinary refinement.

Diagnostics: sun-ray scoring now includes all four rays and removes the edge-connected sun component. The former corner ROI omitted one ray and accidentally counted part of the sun; the corrected values above are measured consistently for both baseline and candidate. Contour scores allow two pixels; stroke scores allow one. Neither is a percentage of overall resemblance.

Validation: build, lint, 20 solver/scoring tests, four identical fixture outputs, real browser rendering, 32 layers, 28 original geometries preserved, two color corrections, source preservation, role metadata reload, repeat stability and exact protection. The figure, scene and older-project browser checks follow the detail and color stages before requiring stability.

Remaining gaps: four seeds, rind, more curved ball seams, hooked head and body shading. The current sun has only one ray. The highest-value change left undone is a more efficient native shape combination for the ball's remaining curved seams; recovering a layer there could fund additional seeds.
