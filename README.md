# BO2 Emblem Studio

Double-click **[BO2 Emblem Studio.html](BO2%20Emblem%20Studio.html)** in Edge or Chrome. The single file includes the solver and all 261 shapes. It works offline, with no sign-in or installation. Your pictures stay in the browser. The app opens with an editable [wolf example](verification/studio/tools-wolf.json) built automatically from a [generated sample image](verification/studio/sample.md) using only the 61 Tools shapes.

## Convert a picture

1. Click **Upload image**, drop a file anywhere, or paste an image. Save an existing project first, as opening another image replaces the current work. JPEGs start in **Fill**. Choose **Fit** for a complete image with transparent margins, or **Fill** to crop. Zoom and drag to put the subject in the square. Faces, silhouettes and logos benefit from tight framing.
2. Choose a **Layer limit** from 1 to 32. **All shapes** uses all five tabs. **Tools + Type** includes the tools, letters and digits. **Tools only** skips lettering and unlockable tabs. The limit and shape set apply when you convert. Changing them leaves the current result intact.
3. Click **Auto convert** for a fresh build. The quality settings give the search about 5, 25, 50 or 90 seconds. Matching and final checks can add time. Watch the layers appear. **Cancel** keeps a partial result if available. **Compare** gives a slider over the render. **Diff** highlights errors. Judge likeness by eye, as flat areas can dominate pixel agreement.
4. Click any layer to edit its color, opacity, rotation, flip, outline or dimensions. Choose **Free** for separate X and Y scales. Drag the emblem to move the selected layer. Enable **Grid** for its pivot or **Ghost** for an overlay. Select a row to reorder, duplicate or delete it. **Ctrl+Z** and **Ctrl+Y** undo and redo stack changes. **Click-fit** fits a shape at a point when space is available.
5. Use **Replace selected** in the shape library to swap a shape without losing its settings, even at 32 layers. Check **Protect** to keep a layer's exact settings on **Refine result**. Other layers can still overlap it. A fresh Auto conversion starts over. If the new limits exclude current layers, restore the settings before refining or run Auto again.
6. **Save project** stores editable JSON including the framed 300 × 300 source, limit and shape set. **Open project** restores it. Keep your original file if you want to change the crop later. Older JSON without an image still loads. **Save PNG** exports just the layers, with no editor overlays.
7. Open **Recreation guide** to rebuild by hand in BO2. Start at the back. Use the arrow keys to step through the original shapes and accumulated image. Size percentages measure the visible shape before rotation and clipping. The pivot uses percentages from the top left. The grid is a visual reference. Each step is also available in **Download PDF**. [See the example guide](output/pdf/Wolf-Guide.pdf).

## Development

The source app uses Vite and Node. **Start-Emblem-Tool.cmd** opens a local development server. For source changes, run these commands from this directory with dependencies installed.

```powershell
npm.cmd run dev -- --host 127.0.0.1
npm.cmd run build
npm.cmd run standalone
```

The last command rebuilds the single HTML file. The development server is only needed while editing.

## Search

The worker sees only permitted catalog images. The adapter adds outline masks for sparse transparent art and existing outlines. A detector votes on circular boundaries and checks the colors on either side, allowing partially hidden discs to be built before foreground shapes. The main search uses reduced images to explore poses quickly. For ordinary images, a final pass revisits positions, rotation, scale, tint and 1% opacity increments against all 300 × 300 target pixels. The browser renders both candidates and keeps the lower-error one. The specialized scene repairs described below use their existing acceptance checks.

The active path is `pipeline.ts → searchAdapter.ts → search/worker.js → search/engine.js`.

The engine comes from the companion Emblem Master project, with improvements here. It segments connected color regions, compares real catalog silhouettes including rotations/reflections, fits poses, solves color and opacity against a premultiplied RGBA residual, and refines layers with their occlusion relationships. Redundant detail layers are removed to shorten the manual guide. The worker keeps the UI responsive.

The older simple fitter remains as a benchmark baseline. The previous Auto path unconditionally called it for every quality, bypassing the catalog search.

The detailed search re-ranks regions by remaining error, preserves small strokes, and weights high-contrast boundaries more strongly. Thorough uses a 112×112 work grid; Maximum uses 160×160. It tries explicit shape replacements during refinement, and seeds round components inside larger silhouettes. Complex images can use the full 32-layer budget. Rotated and reflected copies are allowed to form distinct layers.

When refining a saved full 32-layer stack, most of each layer's search time is reserved for position, rotation, and scale corrections, including small deterministic probes. The prior engine and measured single-pass comparison are preserved in `verification/iteration/`.

Full-stack refinement also ranks the remaining errors and tests cached region matches at their source positions. This lets an unrelated layer become a missing feature elsewhere in the image. Trials account for the layers above them and must improve the existing fit. The next refinement round and its recoverable baseline are in `verification/iteration-2/`.

The contour-focused round in `verification/iteration-3/` rejected an alignment experiment despite lower pixel error. Its diagnostics track character/bush/ball boundaries and missing pole/seam/seed strokes on the screenshot example. Run `node scripts/score-features.mjs path-to-render.png` to score another 300×300 rendering of that same source.

The additional `verification/detail-pass/` experiment tried narrow-stroke placements but was reverted after it erased the sun rays. Feature diagnostics now also check rays and sign lettering. The active solver remains the previously retained version.

The continued round in `verification/continued/` rejected five automatic-search variants after contour/detail checks. It retained explicit layer protection and replacement at the full layer budget. These improve the correction workflow; they do not claim an automatic resemblance gain. The pass report records the scores, tests, and remaining reconstruction gap.

The overlapping-layer round in `verification/joint/` retained a targeted pair rebuild: detect four supported frame edges in the source, jointly fit its dark frame and pale interior, and preserve all other layer settings. On the screenshot example, dark-detail F1 rose from 0.672 to 0.806 and the sign diagnostic from 0.879 to 0.978 at 32 layers. Raw pixel error increased from 0.00858 to 0.00931. This is a measured detail tradeoff, not a claim of overall 81% resemblance. The report records the rejected broader rebuilds and remaining gaps.

The scene-fill correction in `verification/flat-scene/` recognizes an opaque blue sky and green ground with a continuous horizontal horizon. It uses one square for the sky, one stretched square for the ground, and one full-catalog match for a large dark-green bush. The ground hides the native bush shape below the horizon. On the example, an oak-leaf rank icon matches the bush much better than the previous half circle. The result uses 30 layers and retains all 27 other foreground layers' exact settings. Sky-region error fell 75%, ground-region error fell 33%, and bush contour F1 rose from 0.619 to 0.939. These roles appear in the layer list and persist through JSON reload. Automatic fitting preserves them; manual editing and replacement remain available. Fresh conversion also rejects foreground stamps that spill substantially into the source background. Recognition is deliberately restricted to this clear scene structure; logos and transparent images keep their existing search path.

Scene simplification is checked separately from dark-detail repair: both background fields must improve, each must use one opaque layer, and source objects and dark details must remain within the documented safeguards. A cleanup rejected on an older stack falls back to the existing overlapping-layer repair so that refinement can still progress.

The figure round in `verification/figure/` refines an existing scene with a tall neutral body and a clipped yellow sun. It replaces disconnected body fragments with a jointly fitted native fill and outline behind the foreground, fits the visible sun arc, and uses one native rectangle per detected ray. Source components determine the geometry; no source coordinates or API key are required. Maximum or Thorough **Refine result** runs this repair after scene consolidation. The example uses all 32 layers, removes the pink hand patch, and restores four rays. Actual browser body contour F1 rose from 0.716 to 0.797, dark-detail F1 from 0.806 to 0.837, and pixel error fell 5.2%. The bush contour fell slightly from 0.939 to 0.909 after a small pose adjustment. Its silhouette remains a single layer. The hooked head and shading remain incomplete. Load `verification/figure/refined-example.json` to inspect the retained result and source; `comparison.png` and `report.md` record the three passes and rejected variants.

## Limits

The budget round in `verification/budget/` uses source ink components to fit a flagpole, basketball seams, and melon seeds into an already reconstructed scene. It can trade up to three unprotected sun-ray layers and a low-contribution pale patch for missing details. The example retains 32 layers and 28 original layers' geometry, adds a pole, two seam layers and one accurate seed, and retains one ray. Dark-detail F1 improves from 0.837 to 0.887; flagpole F1 reaches 0.987 and seam F1 0.802. A fourth pass corrects only the ball and melon colors, improving pixel error by 0.19% without changing any geometry. Twenty-six original layers retain all their settings. Global pixel error rises 10.7% against the original baseline because most rays are omitted. This is a measured detail tradeoff. The banner explicitly reports donated rays, and protecting those layers prevents their donation. The figure and scene settings remain exact. Maximum or Thorough Refine result applies it after the figure repair; load `verification/budget/refined-example.json` for the retained result. Four more seeds, additional curved seams, the melon rind, and the figure's upper hook remain incomplete.

- A 32-layer approximation cannot reproduce every picture. Flat artwork usually works better than photos, tiny text, or many overlapping details.
- Pixel agreement is `100 × (1 − sqrt(normalized RGBA squared error))`, measured on the rendered result. It is not a perceptual resemblance rating; blank areas can make the score look high.
- Detail agreement is dark-stroke F1 with a one-pixel matching allowance. It balances missing and invented strokes. Group refinements must gain at least 3 points, reduce dark-weighted rendered error by 2%, preserve source-component recall and colored contours within 3 points, and increase raw pixel error by no more than 20%.
- Targeted figure/ray repair uses a tighter 3% pixel-error ceiling, at least 1% dark-weighted error reduction, the same component safeguards, and either a 2-point dark-detail gain or a 25-point yellow-component recall gain. Repaired component roles survive saving and prevent later automatic fragmentation. Protected layers take precedence over these repairs.
- Explicit budget repair allows only the donated small yellow components and corresponding sky boundaries to regress, with at most three rays donated and at least one retained. Scene and figure settings and protected layers must stay exact. It requires at least 2 dark-detail F1 points, 2% dark-weighted error reduction, a maximum 3.5-point precision loss, and at most 12% raw pixel-error increase. Other source-object regressions remain blocked.
- Position percentages start at the top-left of the 300×300 board. Scales are this editor's values. The guide is a visual reference, not calibrated controller presses or a game import.
- All bundled shapes are eligible with All shapes selected. The community catalog is not certified against every game version or unlock state.
- Inspect the result before spending time recreating it in-game.

## Verification

```powershell
npm.cmd run build
npm.cmd run lint
npm.cmd run standalone
node --test scripts/studio.test.mjs
node scripts/verify-studio.mjs
node --test scripts/search-regression.test.mjs
node --test scripts/structural-score.test.mjs
node --test scripts/flat-scene.test.mjs
node --test scripts/figure-regions.test.mjs
node scripts/verify-search.mjs
node scripts/verify-ui.mjs
node scripts/verify-protection-ui.mjs
node scripts/verify-joint-ui.mjs
node scripts/verify-flat-scene-ui.mjs
node scripts/verify-figure-ui.mjs
node scripts/verify-budget-ui.mjs
node scripts/score-protection.mjs
```

The verification scripts use the existing Playwright dependency in the adjacent `Black-Ops-2-Emblem-Master` folder and installed Microsoft Edge. The standalone test runs directly against the HTML file with the browser offline. Start the development server for the older browser scripts. The search test compares the former fitter and current engine on a rotated stretched heart, mirrored rotated letter, three-layer logo, and translucent shape. Images and measurements are written to `verification/`.

`scripts/verify-user-image.mjs` is a pure CPU reconstruction benchmark using the bundled Node canvas runtime. It compares against the source panel in the user-provided screenshot, with the prior engine archived in `verification/baseline/`. It also supports synthetic fixtures through `BO2_FIXTURE` and seeded continuation through `BO2_REFINE_FILE`. Current sample comparisons are in `verification/user-comparison.png`.

Run `node scripts/score-structure.mjs before.png after.png report.json` to compare real screenshot-example renders using the detail acceptance checks. `score-flat-fields.mjs` measures sky/ground color error separately. Set `BO2_REPEAT_REFINE=true` when running `verify-joint-ui.mjs` to verify that older projects can consolidate their scene, repair the sign and figure, and reach stable refinement. If the real-render checks reject a targeted figure change, the pipeline retries the existing sign repair from the original stack.

## Credits

The project uses the 32-layer limit and transforms described in [MP1st's Black Ops II multiplayer coverage](https://mp1st.com/news/new-black-ops-2-multiplayer-details-game-modes-challenges-player-card-theater-and-prestige). The layer fields also correspond to the BO2 section of [this community specification](https://github.com/olie304/CallOfDutyEmblemSpecs/blob/master/README.md). Guides use visible reference positions and approximate outline masks. No direct game import is included.

Shape assets: [505e06b2/Black-Ops-2-Emblem-Editor](https://github.com/505e06b2/Black-Ops-2-Emblem-Editor). The reused engine retains its MIT license in `src/solver/search/LICENSE`.

Fan tool; not affiliated with Activision or Treyarch.
