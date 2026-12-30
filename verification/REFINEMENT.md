# Reconstruction refinement verification

The source for this benchmark is the 533×533 source panel cropped from the user's app screenshot and fitted to 300×300. It is not the original uploaded artwork. The comparison reruns the archived prior engine, rather than extracting the prior rendered result from the screenshot.

| Engine | Layers | Normalized rendered pixel error |
| --- | ---: | ---: |
| Prior engine | 14 | 0.01675427560337663 |
| Updated engine | 32 | 0.009558626237766344 |

The updated run used Maximum settings (160×160 search grid and a 90-second search budget); total elapsed time was about 99 seconds. Pixel error decreased by 42.95%. This measures squared pixel error, not perceptual similarity or accuracy of in-game reproduction.

See `user-comparison.png`. `refined-example.json` contains the updated layers and embedded screenshot source, and can be opened through Load JSON for continued refinement.

The latest result recovers more lettering, rays, and foreground objects. The character silhouette, bush contour, flag pole, watermelon seeds, and basketball seams remain visibly inaccurate or missing. It is not a near one-to-one reconstruction yet.

Validation completed:

- Production build and lint passed.
- Node regression tests passed for distinct rotated/reflected copies and cancellation of a full 32-layer continuation.
- Pure CPU synthetic reconstructions passed for a stretched rotated heart, reflected letter, three-shape logo, and translucent composition.
- The real screenshot reconstruction completed and remained within 32 layers.

The browser workflow was not reverified during this refinement because the browser automation connection timed out. Earlier workflow verification predates these changes.
