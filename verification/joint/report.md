# Overlapping-layer refinement

20 solver passes used. Pass 19 is retained. Pass 20 produced insufficient contour gain and its solver changes were reverted. The contour-preservation safeguard found during its verification is retained and tested.

The source is a 300×300 crop of the source panel in the user's screenshot, not the original image file. Every result uses bundled catalog shapes and at most 32 layers. The retained method uses no image-specific coordinates, shape exclusions, API, or external model.

## Baseline and retained result

| Check | Starting result | Retained result |
|---|---:|---:|
| Dark-detail F1, CPU render | 0.6720 | 0.8065 |
| Dark-detail F1, browser render | 0.6723 | 0.8068 |
| Sign lettering/border F1, CPU | 0.8787 | 0.9776 |
| Dark-weighted rendered error, CPU | 0.02206 | 0.01987 |
| Raw RGBA pixel error, CPU | 0.008578 | 0.009315 |
| Weak-contour mean, older ROI diagnostic | 0.6543 | 0.6435 |
| Layers | 32 | 32 |
| Unchanged layer settings in browser | — | 30 of 32, exact |

The raw-error increase is 8.6%. The retained gain is a reconstructed sign frame and cleaner interior; this is **not** an overall 81% resemblance score. Pole, basketball seams, and melon seeds remain absent in the dedicated diagnostic. The figure, bush, and basketball are still visibly inaccurate.

## Scoring clarification

Passes 1–18 used the existing weak-contour and missing pole/seam/seed diagnostics. Its approximate sign polygon includes some sign pixels in the character measurement. That older character score changed from 0.7576 to 0.7289; it must not be described as an improvement.

Pass 19 was assessed additionally with a source-wide dark-detail F1 and source-color component checks, following the user's instruction to prioritize reconstruction over raw pixel-error reduction. The main pale figure component's recall is unchanged at 0.7752; the pale sign component improves from 0.9262 to 0.9710. Colored components have no recall or contour regressions exceeding 0.03. The older diagnostic scores remain reported above rather than being silently replaced.

The app evaluates actual rendered pixels before retaining a rebuilt group. It requires dark F1 to improve by at least 0.03, precision to drop by no more than 0.04, dark-weighted error to improve by at least 2%, and raw error to increase by no more than 20%. Source-component recall and colored-component boundary F1 may not regress by more than 0.03. Ordinary Thorough/Maximum continuation at 32 layers also rejects these component regressions, even if raw error falls.

## Pass decisions

| Pass | Implemented candidate | Decision and evidence |
|---:|---|---|
| 1 | Rebuild overlapping layer pairs | Rejected: no contour/detail gain. |
| 2 | Broader pair candidates with neutral-color regions | Rejected: no contour/detail gain. |
| 3 | Interleave placement probes with pair candidates | Rejected: a tiny pixel change, no feature gain. |
| 4 | Include base-color pairs and coarse neutral seeds | Rejected: no feature gain. |
| 5 | Replace broad background layers together | Rejected: joint trial error exceeded the baseline. |
| 6 | Reallocate a layer to dark strokes | Rejected: erased the bush. |
| 7 | Preserve matched source pixels during stroke reallocation | Rejected: no accepted repair. |
| 8 | Preserve coherent color components | Rejected: no accepted repair. |
| 9 | Rebuild pale support with a released detail slot | Rejected: no accepted feature gain. |
| 10 | Preserve pale support color while fitting detail | Rejected: no accepted feature gain. |
| 11 | Restart from two flat background layers | Rejected: pole F1 reached 0.953, but the drumstick disappeared and rays regressed. |
| 12 | Preserve well-matched objects above a restarted background | Rejected: basketball contour fell from 0.583 to 0.461. |
| 13 | Preserve all foreground layers over two flat backgrounds | Rejected: weak-contour mean 0.645 and higher pixel error. Corrected a rectangle-axis mapping error during the check. |
| 14 | Corrected native-axis thin-stroke proposals | Rejected: proposals found the pole but no single-layer swap passed preservation checks. |
| 15 | Replace overlapping sign fills using connected-component bounds | Rejected: the sign outline touches the figure, so those bounds were wrong. |
| 16 | Detect four sign edges and replace three fills | Rejected: sign F1 0.978, but the older character diagnostic dropped to 0.687 and an extra stroke appeared. |
| 17 | Combine two sign fills into a plain panel | Rejected: no accepted gain. |
| 18 | Score the panel and released stroke as one move | Rejected: sign F1 0.933 but character diagnostic 0.713; no pole/seam/seed gain. |
| 19 | Jointly rebuild two fills as frame plus pale panel, preserving other layers | **Retained:** dark F1 +0.1344, sign F1 +0.0989, no significant source-component loss, 32 layers. |
| 20 | Match the connected pale figure silhouette against the catalog | Rejected: character diagnostic +0.0199 but weak-contour mean only +0.0066, below the 0.01 threshold; dark F1 unchanged. |

Each pass's prior winner is recoverable through its `engine-before.js` and baseline artifacts. Rejected prototype sources are archived where available, often as `.txt` to keep historical experiments out of lint. Pass 19's keeper is also preserved in `pass-19/engine-kept.js`; the final source includes its real-render safeguards.

Passes 1–19 reused one explicitly shared, already-run Maximum control from the same original starting stack and settings. They are not 19 independent control runs. Pass 20 used a fresh 90-second control from the retained result: pixel error fell to 0.007975, but bush F1 fell from 0.619 to 0.567. The new component contour guard rejects that regression. Prototype group repair takes roughly 1–2 seconds after masks are loaded; source matching and normal refinement can take longer.

## Retained implementation

- Detect framed pale regions through four supported straight edges, including when an outline touches another object.
- Rebuild a pair jointly, using native X/Y covariance rather than confusing principal axes with horizontal/vertical dimensions.
- Score the pair through the exact lower-layer prefix and fixed upper-layer occlusion buffers.
- Preserve protected layers and every untouched layer's exact editor values and ID within the session.
- Validate the final real render with dark-detail, source-component, and colored-contour checks.
- Ignore negligible group proposals so ordinary refinement can continue; show `Kept previous result` when a worse continuation is discarded.

## Checks

- Build and lint pass. Vite's pre-existing large-chunk advisory remains.
- Eight search/structural tests pass, including invented strokes, erased objects, lost contours, transparency, protection, and cancellation.
- Heart, mirrored letter, simple logo, and opacity fixtures have identical layers and errors before/after.
- Browser: retained detail gain, exactly 30 untouched layers, protected layer preservation, source preservation, JSON round trip, and no page errors.
- Existing browser tests: conversion; PNG/JSON/PDF exports; project validation; cancellation; protection; replacement at 32 layers; normal Add.
- Repeated Maximum browser refinement checks that the measured contour regression is rejected rather than replacing the winner.

See `comparison.png`, `refined-example.json`, `final-structure-scores.json`, `browser-structure-scores.json`, `fixture-scores.json`, and `ui-scores.json` for reviewable outputs and measurements.

## Highest-value unfinished change

Rebuild the figure's curved body and outline as a coordinated shape group, using connected pale **and gray** source regions and explicit masking. A single replacement still fits it as a wedge. This is a larger representation/search change than another local pose sweep; it was not demonstrated by this round.
