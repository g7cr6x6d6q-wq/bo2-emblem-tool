# Figure and sun-ray refinement

Passes used: 3. The retained baseline project and engine snapshot remain in baseline-project.json and pass-1/engine-before.js. Rejected engine variants remain in pass-1/engine-rejected.txt and pass-2/engine-rejected.txt.

Baseline: one sky, ground and bush, but a disconnected white wedge and pink hand patch stand in for the figure. Two malformed sun rays occupy two layers; two rays are missing.

Pass 1 variants: A tune the existing wedge and patch individually (cheap, but leaves disconnected anatomy); B replace them with a jointly fitted native body fill and dark outline behind the foreground, and source-fitted rectangle rays (uses two spare layers). Implemented B. It improved the body and rays, but regressed the bush contour beyond the established 0.03 tolerance. Rejected and restored the baseline. Additional native Flag and Swoop candidates had worse body contours than the selected Bone shape.

Pass 2 variants: A place the body above the bush and clip it with the ground (may restore the shared boundary, but risks covering foliage); B retain the original overlap order and adjust the single bush pose (may slightly move foliage). Implemented A. The body contour fell to 0.735 and bush contour to 0.799, with greater pixel error; rejected and restored the baseline.

Pass 3 variants: A retain the body behind the bush and jointly account for the rendered shared boundary with a small single-bush pose adjustment; B spend another layer masking the body intersection (risks losing a sun ray or breaking the budget). Implemented A and retained it after actual browser rendering and production acceptance checks. The sky and ground retain their exact settings, the bush retains its native silhouette and color, and 24 original layers retain their exact settings except build indices.

| Criterion | Baseline | Retained |
|---|---:|---:|
| character contour F1 | 0.716 | 0.797 |
| sun rays contour F1 | 0.760 | 1.000 |
| bush contour F1 | 0.939 | 0.909 |
| Dark-detail F1 | 0.806 | 0.837 |
| Mean measured contour F1 | 0.840 | 0.893 |
| Rendered RGBA pixel error | 0.00914611 | 0.00866885 |
| Layers | 30 | 32 |
| Straight rectangle rays | 0 | 4 |
| Unwanted pink hand patch | Present | Removed |
| Simple-image fixtures | Previous output | Four identical outputs |

Contour F1 allows two pixels of displacement; a ray score of 1.000 does not mean pixel-identical rays. The bush contour falls slightly within the existing 0.03 tolerance; its measured area overlap remains high. The body has a coherent outline but its upper hook and shading still differ from the source. This is an improvement in the existing result, not a claim that fresh Auto convert reaches the same quality. Load refined-example.json to recover this result and its source.

Kept: source component detection, all-catalog visible-contour matching, paired native fill/outline fitting with foreground occlusion, clipped sun-arc fitting, four rectangle rays, exact protected settings, and persistent object roles to prevent later fragmentation. Rejected: independent body fragments, placing the body above the bush, and worse Flag/Swoop silhouettes.

Validation: build and lint; 17 solver/scoring tests; identical heart, letter, logo and opacity fixture outputs; browser rendering, 32-layer limit, one sky/ground/bush, four rays, hand removal, 24 unchanged layers, embedded source, JSON round-trip, repeat stability, protected hand/ray and general protection checks.

Highest-value change left undone: recover the figure's hooked upper contour and internal shading while retaining the repaired overlap and layer budget.

Compatibility check: legacy projects can now pass scene consolidation first after fixing the overlapping-color contour diagnostic. A rejected figure candidate previously starved the sign repair; the pipeline now retries once from the original stack with scene and figure repair disabled, then applies the existing real-render acceptance checks. The browser test recovered an 81% dark-detail sign result, then an 84% figure result, and retained it on the next call. General conversion, PNG/JSON/PDF guide export, validation, reload, responsive cancellation and replacement at 32 layers also pass.
