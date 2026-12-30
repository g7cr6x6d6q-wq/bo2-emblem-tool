# Verification results — October 5, 2026

The final search regression and UI workflow checks passed, along with TypeScript/production build and lint.

All sources in the search suite are rendered from the real bundled catalog before conversion. Reported error is normalized premultiplied RGB plus alpha squared loss measured by the actual editor renderer. The former fitter's random color quantization is seeded for repeatability. The new engine uses a seeded search with wall-clock budgets, so exact outcomes can vary with CPU load.

| Fixture | Former Auto error | New error | New layers | Error reduction |
| --- | ---: | ---: | ---: | ---: |
| Rotated, stretched heart | 0.046062 | 0.0000045 | 2 | 99.99% |
| Mirrored, rotated Letter R | 0.066783 | 0.003718 | 1 | 94.4% |
| Three-shape logo | 0.006254 | 0.000424 | 4 | 93.2% |
| Translucent curved shape | 0.004656 | 0.001046 | 1 | 77.5% |

The logo recovered Square Full, Full Circle, and Triangle Wide with one small corrective layer. The mirrored letter used Letter R. The translucent fixture selected Igloo and retains a visible contour mismatch. These synthetic examples establish functional shape/transform/opacity search, not general accuracy on arbitrary illustrations or game controller calibration.

Cancellation during setup returned in 271 ms. The UI suite verified demo conversion, PNG/JSON/PDF downloads, invalid-project rejection, editable-project reload, and immediate cancellation preserving an existing result. The exported guide's first two pages were rendered with Poppler and visually inspected.

Files:
- `results.json`: full transforms and measurements from the search suite.
- `*-source.png`, `*-output.png`, `*-baseline.png`: source, current result, and former fitter result.
- `ui-project.json`, `ui-emblem.png`, `ui-guide.pdf`: workflow test exports from Quick quality.
- `app.png`, `guide.png`: UI screenshots.

The production build emits Vite's advisory about a large JavaScript chunk. This does not prevent the app from building or running.
