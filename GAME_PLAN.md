# Current architecture

File or paste → frame to 300² → prepare selected catalog → worker silhouette matching → residual search → joint stack refinement → redundant-layer removal → full-resolution pose and opacity correction → render and measure → manual guide.

`src/solver/pipeline.ts` is the canonical Auto entry point. `searchAdapter.ts` converts images and masks for the worker, and converts the engine's linear-light HSV output to this editor's sRGB colors. Quality selects distinct search budgets and work resolutions. No API or hosted model participates.

Search geometry: translate, rotate, independently scale, draw a centered 256-pixel asset. Horizontal reflection uses negative X scale. Color and alpha use premultiplied source-over compositing. Transparent source pixels participate in the loss. Final scores use the actual renderer.

The simple fitter is a regression baseline. Click-fit retains the existing manual-fit utilities. Old experimental solver modules are not active Auto paths.

Manual guides show isolated and accumulated layers. Positions and scales are editor coordinates and visual references; game controller increments have not been calibrated.

The standalone build uses scripts/standalone.mjs. Its worker and catalog run without network access. The bundled example is an ordinary project file restored by the same validator used for user JSON. See README.md for the conversion controls and test commands.
