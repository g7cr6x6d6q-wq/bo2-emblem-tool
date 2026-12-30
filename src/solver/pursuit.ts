/**
 * Image → emblem search over the whole catalog.
 *
 * Each candidate is scored on a small grid with the same transform the
 * renderer uses: translate, rotate, scale, draw the 256px shape from its
 * center. The color is the one least-squares fit for that footprint.
 * Letters, numbers, ranks, gear, and emblems compete with the plain shapes.
 */
import type {
  EmblemLayer,
  SolverProgress,
  SolverQuality,
  SolverResult,
} from "../types";
import { CANVAS_SIZE, MAX_LAYERS } from "../types";
import { createLayerId } from "../shapes/renderer";
import { rgbToHsv255 } from "./regions";
import { yieldToUi } from "./imageData";
import type { PreparedShape } from "./prepare";
import { solveSimple } from "./simpleFit";

const WORK = 48;
const MASK = 64;
const SHAPE = 256;

interface Stamp {
  shape: PreparedShape;
  alpha: Float32Array;
  fill: number;
  aspect: number;
}

interface Pose {
  stamp: Stamp;
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
}

function budgetMs(q: SolverQuality) {
  switch (q) {
    case "quick":
      return 8_000;
    case "balanced":
      return 20_000;
    case "thorough":
      return 40_000;
    case "maximum":
      return 70_000;
    default:
      return 20_000;
  }
}

function maskOf(canvas: HTMLCanvasElement): Float32Array {
  const c = document.createElement("canvas");
  c.width = MASK;
  c.height = MASK;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.clearRect(0, 0, MASK, MASK);
  ctx.drawImage(canvas, 0, 0, MASK, MASK);
  const data = ctx.getImageData(0, 0, MASK, MASK).data;
  const alpha = new Float32Array(MASK * MASK);
  let ink = 0;
  let minX = MASK, minY = MASK, maxX = 0, maxY = 0;
  for (let y = 0; y < MASK; y++) {
    for (let x = 0; x < MASK; x++) {
      const a = data[(y * MASK + x) * 4 + 3] / 255;
      alpha[y * MASK + x] = a;
      if (a > 0.2) {
        ink++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  (alpha as Float32Array & { aspect?: number }).aspect = w / h;
  void ink;
  return alpha;
}

function describe(shape: PreparedShape): Stamp {
  const alpha = maskOf(shape.baseCanvas);
  let minX = MASK, minY = MASK, maxX = 0, maxY = 0, ink = 0;
  for (let y = 0; y < MASK; y++) {
    for (let x = 0; x < MASK; x++) {
      if (alpha[y * MASK + x] <= 0.2) continue;
      ink++;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  return { shape, alpha, fill: ink / (MASK * MASK), aspect: w / h };
}

function targetGrid(image: ImageData) {
  const scale = image.width / WORK;
  const rgb = new Float32Array(WORK * WORK * 3);
  const a = new Float32Array(WORK * WORK);
  const src = image.data;
  for (let y = 0; y < WORK; y++) {
    const y0 = Math.floor(y * scale);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * scale));
    for (let x = 0; x < WORK; x++) {
      const x0 = Math.floor(x * scale);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * scale));
      let r = 0, g = 0, b = 0, al = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * image.width + xx) * 4;
          const pa = src[i + 3] / 255;
          r += (src[i] / 255) * pa;
          g += (src[i + 1] / 255) * pa;
          b += (src[i + 2] / 255) * pa;
          al += pa;
          n++;
        }
      }
      const o = y * WORK + x;
      rgb[o * 3] = r / n;
      rgb[o * 3 + 1] = g / n;
      rgb[o * 3 + 2] = b / n;
      a[o] = al / n;
    }
  }
  return { rgb, a };
}

function sample(mask: Float32Array, fx: number, fy: number) {
  if (fx < 0 || fy < 0 || fx > MASK - 1 || fy > MASK - 1) return 0;
  const x = fx - 0.5;
  const y = fy - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const at = (px: number, py: number) =>
    px < 0 || py < 0 || px >= MASK || py >= MASK ? 0 : mask[py * MASK + px];
  const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const bot = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
  return top + (bot - top) * ty;
}

/** Majority color under the stamp, and how much painting it helps. */
function scorePose(
  pose: Pose,
  cur: Float32Array,
  cura: Float32Array,
  tgt: Float32Array,
  tgta: Float32Array
): { gain: number; r: number; g: number; b: number } | null {
  const sc = CANVAS_SIZE / WORK;
  const cos = Math.cos(pose.rot);
  const sin = Math.sin(pose.rot);
  const halfW = Math.abs(cos * pose.sx * 128) + Math.abs(sin * pose.sy * 128);
  const halfH = Math.abs(sin * pose.sx * 128) + Math.abs(cos * pose.sy * 128);
  let i0 = Math.floor((pose.x - halfW) / sc);
  let i1 = Math.ceil((pose.x + halfW) / sc);
  let j0 = Math.floor((pose.y - halfH) / sc);
  let j1 = Math.ceil((pose.y + halfH) / sc);
  if (i0 < 0) i0 = 0;
  if (j0 < 0) j0 = 0;
  if (i1 > WORK - 1) i1 = WORK - 1;
  if (j1 > WORK - 1) j1 = WORK - 1;
  if (i1 < i0 || j1 < j0) return null;

  const ms = MASK / SHAPE;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let covered = 0;
  for (let j = j0; j <= j1; j++) {
    const by = (j + 0.5) * sc - pose.y;
    for (let i = i0; i <= i1; i++) {
      const bx = (i + 0.5) * sc - pose.x;
      const ix = (cos * bx + sin * by) / pose.sx;
      const iy = (-sin * bx + cos * by) / pose.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const m = sample(pose.stamp.alpha, (ix + 128) * ms, (iy + 128) * ms);
      if (m < 0.18) continue;
      const idx = j * WORK + i;
      if (tgta[idx] < 0.12) continue;
      const tr = tgt[idx * 3] / tgta[idx];
      const tg = tgt[idx * 3 + 1] / tgta[idx];
      const tb = tgt[idx * 3 + 2] / tgta[idx];
      const key = ((tr * 15) | 0) * 256 + ((tg * 15) | 0) * 16 + ((tb * 15) | 0);
      let bin = bins.get(key);
      if (!bin) {
        bin = { n: 0, r: 0, g: 0, b: 0 };
        bins.set(key, bin);
      }
      bin.n++;
      bin.r += tr;
      bin.g += tg;
      bin.b += tb;
      covered++;
    }
  }
  if (covered < 6) return null;
  let topN = 0, r = 0, g = 0, b = 0;
  for (const bin of bins.values()) {
    if (bin.n > topN) {
      topN = bin.n;
      r = bin.r / bin.n;
      g = bin.g / bin.n;
      b = bin.b / bin.n;
    }
  }

  // Score by how much this color beats what is already there. A hard
  // "must be one flat color" rule rejected every stamp on real pictures
  // and Auto convert returned 0 layers.
  let gain = 0;
  let counted = 0;
  for (let j = j0; j <= j1; j++) {
    const by = (j + 0.5) * sc - pose.y;
    for (let i = i0; i <= i1; i++) {
      const bx = (i + 0.5) * sc - pose.x;
      const ix = (cos * bx + sin * by) / pose.sx;
      const iy = (-sin * bx + cos * by) / pose.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const m = sample(pose.stamp.alpha, (ix + 128) * ms, (iy + 128) * ms);
      if (m < 0.18) continue;
      const idx = j * WORK + i;
      if (tgta[idx] < 0.12) continue;
      const tr = tgt[idx * 3] / tgta[idx];
      const tg = tgt[idx * 3 + 1] / tgta[idx];
      const tb = tgt[idx * 3 + 2] / tgta[idx];
      const has = cura[idx] > 0.2;
      const before = has
        ? (tr - cur[idx * 3]) ** 2 +
          (tg - cur[idx * 3 + 1]) ** 2 +
          (tb - cur[idx * 3 + 2]) ** 2
        : 0.55;
      const after = (tr - r) ** 2 + (tg - g) ** 2 + (tb - b) ** 2;
      if (has && before < 0.015) continue;
      gain += (before - after) * m;
      counted++;
    }
  }
  if (counted < 4 || gain < 0.25) return null;
  return { gain, r, g, b };
}

function paint(
  pose: Pose,
  color: { r: number; g: number; b: number },
  cur: Float32Array,
  cura: Float32Array
) {
  const sc = CANVAS_SIZE / WORK;
  const cos = Math.cos(pose.rot);
  const sin = Math.sin(pose.rot);
  const halfW = Math.abs(cos * pose.sx * 128) + Math.abs(sin * pose.sy * 128);
  const halfH = Math.abs(sin * pose.sx * 128) + Math.abs(cos * pose.sy * 128);
  let i0 = Math.floor((pose.x - halfW) / sc);
  let i1 = Math.ceil((pose.x + halfW) / sc);
  let j0 = Math.floor((pose.y - halfH) / sc);
  let j1 = Math.ceil((pose.y + halfH) / sc);
  if (i0 < 0) i0 = 0;
  if (j0 < 0) j0 = 0;
  if (i1 > WORK - 1) i1 = WORK - 1;
  if (j1 > WORK - 1) j1 = WORK - 1;
  const ms = MASK / SHAPE;
  for (let j = j0; j <= j1; j++) {
    const by = (j + 0.5) * sc - pose.y;
    for (let i = i0; i <= i1; i++) {
      const bx = (i + 0.5) * sc - pose.x;
      const ix = (cos * bx + sin * by) / pose.sx;
      const iy = (-sin * bx + cos * by) / pose.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const m = sample(pose.stamp.alpha, (ix + 128) * ms, (iy + 128) * ms);
      if (m < 0.08) continue;
      const idx = j * WORK + i;
      const p3 = idx * 3;
      const inv = 1 - m;
      cur[p3] = m * color.r + inv * cur[p3];
      cur[p3 + 1] = m * color.g + inv * cur[p3 + 1];
      cur[p3 + 2] = m * color.b + inv * cur[p3 + 2];
      cura[idx] = m + inv * cura[idx];
    }
  }
}

function pixelError(
  i: number,
  j: number,
  cur: Float32Array,
  cura: Float32Array,
  tgt: Float32Array,
  tgta: Float32Array
) {
  if (i < 0 || j < 0 || i >= WORK || j >= WORK) return 0;
  const idx = j * WORK + i;
  if (tgta[idx] < 0.2) return 0;
  const p3 = idx * 3;
  const tr = tgt[p3] / tgta[idx];
  const tg = tgt[p3 + 1] / tgta[idx];
  const tb = tgt[p3 + 2] / tgta[idx];
  if (cura[idx] < 0.15) return 0.35 + tr * tr + tg * tg + tb * tb;
  return (tr - cur[p3]) ** 2 + (tg - cur[p3 + 1]) ** 2 + (tb - cur[p3 + 2]) ** 2;
}

/** Several leftover spots, spread apart, so a figure is not skipped because one edge scored higher. */
function errorPeaks(
  cur: Float32Array,
  cura: Float32Array,
  tgt: Float32Array,
  tgta: Float32Array,
  count: number
) {
  const sc = CANVAS_SIZE / WORK;
  const cells: { x: number; y: number; e: number }[] = [];
  for (let j = 1; j < WORK - 1; j += 2) {
    for (let i = 1; i < WORK - 1; i += 2) {
      const e = pixelError(i, j, cur, cura, tgt, tgta);
      if (e > 0.05) cells.push({ x: (i + 0.5) * sc, y: (j + 0.5) * sc, e });
    }
  }
  cells.sort((a, b) => b.e - a.e);
  const out: { x: number; y: number; e: number }[] = [];
  const minD = 26;
  for (const cell of cells) {
    if (out.some((p) => (p.x - cell.x) ** 2 + (p.y - cell.y) ** 2 < minD * minD)) continue;
    out.push(cell);
    if (out.length >= count) break;
  }
  if (out.length === 0) out.push({ x: CANVAS_SIZE / 2, y: CANVAS_SIZE / 2, e: 0 });
  return out;
}

/** How wide the mismatched patch around a spot is, in canvas pixels. */
function blobDiameter(
  cx: number,
  cy: number,
  cur: Float32Array,
  cura: Float32Array,
  tgt: Float32Array,
  tgta: Float32Array
) {
  const sc = CANVAS_SIZE / WORK;
  const i0 = Math.round(cx / sc);
  const j0 = Math.round(cy / sc);
  const center = pixelError(i0, j0, cur, cura, tgt, tgta);
  let r = 1;
  for (; r < 16; r++) {
    let sum = 0;
    let n = 0;
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      sum += pixelError(
        i0 + Math.round(Math.cos(ang) * r),
        j0 + Math.round(Math.sin(ang) * r),
        cur, cura, tgt, tgta
      );
      n++;
    }
    if (n > 0 && sum / n < Math.max(0.06, center * 0.4)) break;
  }
  return Math.max(16, r * 2 * sc);
}

function toLayer(pose: Pose, color: { r: number; g: number; b: number }, z: number): EmblemLayer {
  const hsv = rgbToHsv255(color.r * 255, color.g * 255, color.b * 255);
  const uniform = Math.abs(Math.abs(pose.sx) - Math.abs(pose.sy)) < 0.08;
  let deg = Math.round((pose.rot * 180) / Math.PI) % 360;
  if (deg < 0) deg += 360;
  return {
    id: createLayerId(),
    shapeName: pose.stamp.shape.meta.name,
    category: pose.stamp.shape.meta.category,
    x: Math.round(pose.x),
    y: Math.round(pose.y),
    rotation: deg,
    scaleX: pose.sx,
    scaleY: uniform ? Math.sign(pose.sy || 1) * Math.abs(pose.sx) : pose.sy,
    scaleMode: uniform ? "fixed" : "free",
    hue: hsv.h,
    saturation: hsv.s,
    brightness: hsv.v,
    opacity: 1,
    outline: false,
    zIndex: z,
  };
}

export async function solvePursuit(
  targetImage: ImageData,
  prepared: PreparedShape[],
  quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<SolverResult> {
  // Flat patches first: one rectangle, circle, or triangle each.
  // The residual search was spending the other layers on extra stamps.
  if (quality === "quick" || quality === "balanced" || quality === "thorough" || quality === "maximum") {
    return solveSimple(targetImage, prepared, onProgress, cancel);
  }
  const t0 = performance.now();
  const limit = budgetMs(quality);
  const core = [
    "Square Full",
    "Full Circle",
    "Rectangle Medium",
    "Round Square",
    "Circle 02",
    "Half Circle",
    "Triangle Wide",
    "Diamond",
    "Tube",
    "Heart",
  ];
  const stamps = prepared
    .map(describe)
    .sort((a, b) => {
      const ia = core.indexOf(a.shape.meta.name);
      const ib = core.indexOf(b.shape.meta.name);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  const tgt = targetGrid(targetImage);
  const cur = new Float32Array(WORK * WORK * 3);
  const cura = new Float32Array(WORK * WORK);
  const layers: EmblemLayer[] = [];
  const bigScales = [1.55, 1.05, 0.72, 0.46];

  const report = (message: string) =>
    onProgress?.({
      phase: "greedy",
      layer: layers.length,
      maxLayers: MAX_LAYERS,
      bestError: 1,
      message,
    });

  report(`Fitting with ${stamps.length} shapes…`);
  await yieldToUi();

  for (let n = 0; n < MAX_LAYERS; n++) {
    if (cancel?.cancelled || performance.now() > t0 + limit) break;
    const spots = n === 0
      ? [{ x: CANVAS_SIZE / 2, y: CANVAS_SIZE / 2, e: 1, diameter: CANVAS_SIZE }]
      : errorPeaks(cur, cura, tgt.rgb, tgt.a, n < 4 ? 4 : 6).map((spot) => ({
          ...spot,
          diameter: blobDiameter(spot.x, spot.y, cur, cura, tgt.rgb, tgt.a),
        }));
    if (n > 4 && spots[0].e < 0.04) break;
    let best: { pose: Pose; gain: number; r: number; g: number; b: number } | null = null;
    let tried = 0;
    for (const stamp of stamps) {
      if (cancel?.cancelled || performance.now() > t0 + limit) break;
      const rots = n >= 3 && (stamp.aspect > 1.45 || stamp.aspect < 0.68)
        ? [0, Math.PI / 2]
        : [0];
      for (const spot of spots) {
        const scales = n < 3
          ? bigScales
          : (() => {
              const fit = spot.diameter / Math.max(16, stamp.shape.contentW);
              const s = Math.max(0.07, Math.min(1.2, fit));
              return [s * 0.72, s];
            })();
        for (const s of scales) {
          for (const rot of rots) {
            const pose: Pose = { stamp, x: spot.x, y: spot.y, rot, sx: s, sy: s };
            const fit = scorePose(pose, cur, cura, tgt.rgb, tgt.a);
            tried++;
            if (fit && (!best || fit.gain > best.gain)) best = { pose, ...fit };
          }
        }
      }
      if (tried % 80 === 0) await yieldToUi();
    }
    if (!best && n === 0) {
      const square =
        stamps.find((s) => s.shape.meta.name === "Square Full") ?? stamps[0];
      if (square) {
        let r = 0, g = 0, b = 0, nPix = 0;
        for (let i = 0; i < WORK * WORK; i++) {
          if (tgt.a[i] < 0.2) continue;
          r += tgt.rgb[i * 3] / tgt.a[i];
          g += tgt.rgb[i * 3 + 1] / tgt.a[i];
          b += tgt.rgb[i * 3 + 2] / tgt.a[i];
          nPix++;
        }
        if (nPix > 0) {
          best = {
            pose: { stamp: square, x: 150, y: 150, rot: 0, sx: 1.45, sy: 1.45 },
            gain: 1,
            r: r / nPix,
            g: g / nPix,
            b: b / nPix,
          };
        }
      }
    }
    if (!best) break;
    // Keep going after the sky and ground. Only stop when the next shape
    // barely changes the picture, or the time budget is gone.
    if (n > 8 && best.gain < 0.06) break;
    paint(best.pose, best, cur, cura);
    layers.push(toLayer(best.pose, best, layers.length));
    report(
      `${layers.length} layers · ${best.pose.stamp.shape.meta.name} · ${((performance.now() - t0) / 1000).toFixed(1)}s`
    );
    await yieldToUi();
  }

  return {
    layers,
    fidelity: 0,
    finalError: 1,
    elapsedMs: performance.now() - t0,
  };
}
