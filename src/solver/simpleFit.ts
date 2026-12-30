/**
 * Fit each flat color patch with the fewest simple shapes.
 * A red flag becomes one rotated rectangle. A round ball becomes one circle.
 * Complex catalog art is not used to chew a patch into dozens of layers.
 */
import type { EmblemLayer, SolverProgress, SolverResult } from "../types";
import { MAX_LAYERS } from "../types";
import { createLayerId } from "../shapes/renderer";
import type { PreparedShape } from "./prepare";
import { yieldToUi } from "./imageData";
import {
  blobAxes,
  extractBlobs,
  quantizeColors,
  rgbToHsv255,
  type Blob,
} from "./regions";

const MASK = 64;
const SHAPE = 256;

const SIMPLE = [
  "Rectangle Medium",
  "Square Full",
  "Full Circle",
  "Round Square",
  "Triangle Wide",
  "Half Circle",
  "Quarter Circle",
  "Pie Slice",
  "Cone",
  "Diamond",
  "Tube",
] as const;

interface Stamp {
  shape: PreparedShape;
  alpha: Float32Array;
}

interface Fit {
  stamp: Stamp;
  rot: number;
  sx: number;
  sy: number;
  recall: number;
  precision: number;
  score: number;
}

function maskOf(canvas: HTMLCanvasElement): Float32Array {
  const c = document.createElement("canvas");
  c.width = MASK;
  c.height = MASK;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, MASK, MASK);
  const data = ctx.getImageData(0, 0, MASK, MASK).data;
  const alpha = new Float32Array(MASK * MASK);
  for (let i = 0; i < MASK * MASK; i++) alpha[i] = data[i * 4 + 3] / 255;
  return alpha;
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

function covers(
  stamp: Stamp,
  cx: number,
  cy: number,
  rot: number,
  sx: number,
  sy: number,
  wx: number,
  wy: number
) {
  const dx = wx - cx;
  const dy = wy - cy;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ix = (cos * dx + sin * dy) / sx;
  const iy = (-sin * dx + cos * dy) / sy;
  if (ix < -128 || ix > 128 || iy < -128 || iy > 128) return false;
  const ms = MASK / SHAPE;
  return sample(stamp.alpha, (ix + 128) * ms, (iy + 128) * ms) > 0.42;
}

function inBlob(blob: Blob, wx: number, wy: number) {
  const x = Math.round(wx) - blob.originX;
  const y = Math.round(wy) - blob.originY;
  if (x < 0 || y < 0 || x >= blob.maskW || y >= blob.maskH) return false;
  return blob.mask[y * blob.maskW + x] === 1;
}

function tightBox(blob: Blob, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let y = 0; y < blob.maskH; y++) {
    for (let x = 0; x < blob.maskW; x++) {
      if (!blob.mask[y * blob.maskW + x]) continue;
      const dx = blob.originX + x - blob.cx;
      const dy = blob.originY + y - blob.cy;
      const u = c * dx + s * dy;
      const v = -s * dx + c * dy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  return {
    w: Math.max(6, maxU - minU),
    h: Math.max(6, maxV - minV),
    rad,
  };
}

function orient(stamp: Stamp, w: number, h: number, rad: number) {
  const wideStamp = stamp.shape.contentW >= stamp.shape.contentH;
  const wideBox = w >= h;
  if (wideStamp !== wideBox) {
    return {
      sx: h / stamp.shape.contentW,
      sy: w / stamp.shape.contentH,
      rot: rad + Math.PI / 2,
    };
  }
  return {
    sx: w / stamp.shape.contentW,
    sy: h / stamp.shape.contentH,
    rot: rad,
  };
}

function scoreFit(
  stamp: Stamp,
  blob: Blob,
  rot: number,
  sx: number,
  sy: number
): Fit | null {
  if (!(sx > 0.04) || !(sy > 0.04) || sx > 3.2 || sy > 3.2) return null;
  let hit = 0;
  const step = blob.area > 4000 ? 2 : 1;
  let seen = 0;
  for (let y = 0; y < blob.maskH; y += step) {
    for (let x = 0; x < blob.maskW; x += step) {
      if (!blob.mask[y * blob.maskW + x]) continue;
      seen++;
      if (covers(stamp, blob.cx, blob.cy, rot, sx, sy, blob.originX + x, blob.originY + y)) hit++;
    }
  }
  if (seen < 4) return null;
  const recall = hit / seen;
  const ext = 128 * Math.max(Math.abs(sx), Math.abs(sy));
  let shapeN = 0;
  let inside = 0;
  const grid = Math.max(2, Math.round(ext / 18));
  for (let wy = blob.cy - ext; wy <= blob.cy + ext; wy += grid) {
    for (let wx = blob.cx - ext; wx <= blob.cx + ext; wx += grid) {
      if (!covers(stamp, blob.cx, blob.cy, rot, sx, sy, wx, wy)) continue;
      shapeN++;
      if (inBlob(blob, wx, wy)) inside++;
    }
  }
  const precision = shapeN > 0 ? inside / shapeN : 0;
  if (precision < 0.45 || recall < 0.08) return null;
  return {
    stamp,
    rot,
    sx,
    sy,
    recall,
    precision,
    score: recall * precision,
  };
}

function candidates(blob: Blob, stamps: Stamp[]): Fit[] {
  const axes = blobAxes(blob);
  const angles = [axes.angle - 10, axes.angle, axes.angle + 10];
  const out: Fit[] = [];
  const circle = stamps.find((s) => s.shape.meta.name === "Full Circle");
  const round = stamps.find((s) => s.shape.meta.name === "Round Square");
  const rect = stamps.find((s) => s.shape.meta.name === "Rectangle Medium");
  const square = stamps.find((s) => s.shape.meta.name === "Square Full");
  const tri = stamps.find((s) => s.shape.meta.name === "Triangle Wide");
  const half = stamps.find((s) => s.shape.meta.name === "Half Circle");
  const pie = stamps.find((s) => s.shape.meta.name === "Pie Slice");
  const diameter = 2 * Math.sqrt(blob.area / Math.PI);

  for (const angle of angles) {
    const box = tightBox(blob, angle);
    if (rect) {
      const o = orient(rect, box.w, box.h, box.rad);
      const fit = scoreFit(rect, blob, o.rot, o.sx, o.sy);
      if (fit) out.push(fit);
    }
    if (square && box.w / box.h > 0.75 && box.w / box.h < 1.35) {
      const s = Math.max(box.w, box.h) / square.shape.contentW;
      const fit = scoreFit(square, blob, 0, s, s);
      if (fit) out.push(fit);
    }
    if (circle) {
      const s = diameter / circle.shape.contentW;
      const fit = scoreFit(circle, blob, 0, s, s);
      if (fit) out.push(fit);
      const boxS = Math.max(box.w, box.h) / circle.shape.contentW;
      const fit2 = scoreFit(circle, blob, 0, boxS, boxS);
      if (fit2) out.push(fit2);
    }
    if (round) {
      const s = diameter / round.shape.contentW;
      const fit = scoreFit(round, blob, 0, s, s);
      if (fit) out.push(fit);
    }
    if (tri) {
      const o = orient(tri, box.w * 1.05, box.h * 1.15, box.rad);
      const fit = scoreFit(tri, blob, o.rot, o.sx, o.sy);
      if (fit) out.push(fit);
    }
    if (half) {
      const o = orient(half, box.w, box.h, box.rad);
      const fit = scoreFit(half, blob, o.rot, o.sx, o.sy);
      if (fit) out.push(fit);
    }
    if (pie) {
      const s = diameter / pie.shape.contentW;
      const fit = scoreFit(pie, blob, box.rad, s, s);
      if (fit) out.push(fit);
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function subtract(blob: Blob, fit: Fit): Blob[] {
  const mask = blob.mask.slice();
  for (let y = 0; y < blob.maskH; y++) {
    for (let x = 0; x < blob.maskW; x++) {
      const i = y * blob.maskW + x;
      if (!mask[i]) continue;
      if (covers(fit.stamp, blob.cx, blob.cy, fit.rot, fit.sx, fit.sy, blob.originX + x, blob.originY + y)) {
        mask[i] = 0;
      }
    }
  }
  const w = blob.maskW;
  const h = blob.maskH;
  const seen = new Uint8Array(w * h);
  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !mask[start]) continue;
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    const pixels: number[] = [];
    let minX = w, minY = h, maxX = 0, maxY = 0, cx = 0, cy = 0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i / w) | 0;
      pixels.push(i);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      cx += x;
      cy += y;
      const nbs = [i - 1, i + 1, i - w, i + w];
      for (const j of nbs) {
        if (j < 0 || j >= w * h || seen[j] || !mask[j]) continue;
        if (j === i - 1 && x === 0) continue;
        if (j === i + 1 && x === w - 1) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    if (pixels.length < 36) continue;
    const mw = maxX - minX + 1;
    const mh = maxY - minY + 1;
    const sub = new Uint8Array(mw * mh);
    for (const i of pixels) {
      const x = i % w;
      const y = (i / w) | 0;
      sub[(y - minY) * mw + (x - minX)] = 1;
    }
    blobs.push({
      ...blob,
      id: blob.id * 100 + blobs.length,
      area: pixels.length,
      minX: blob.originX + minX,
      minY: blob.originY + minY,
      maxX: blob.originX + maxX,
      maxY: blob.originY + maxY,
      cx: blob.originX + cx / pixels.length,
      cy: blob.originY + cy / pixels.length,
      mask: sub,
      maskW: mw,
      maskH: mh,
      originX: blob.originX + minX,
      originY: blob.originY + minY,
    });
  }
  return blobs;
}

function toLayer(blob: Blob, fit: Fit, z: number): EmblemLayer {
  const hsv = rgbToHsv255(blob.r, blob.g, blob.b);
  const uniform = Math.abs(Math.abs(fit.sx) - Math.abs(fit.sy)) < 0.06;
  let deg = Math.round((fit.rot * 180) / Math.PI) % 360;
  if (deg < 0) deg += 360;
  const opacity = blob.a >= 0.94 ? 1 : Math.max(0.35, Math.round(blob.a * 20) / 20);
  return {
    id: createLayerId(),
    shapeName: fit.stamp.shape.meta.name,
    category: fit.stamp.shape.meta.category,
    x: Math.round(blob.cx),
    y: Math.round(blob.cy),
    rotation: deg,
    scaleX: fit.sx,
    scaleY: uniform ? Math.sign(fit.sy || 1) * Math.abs(fit.sx) : fit.sy,
    scaleMode: uniform ? "fixed" : "free",
    hue: hsv.h,
    saturation: hsv.s,
    brightness: hsv.v,
    opacity,
    outline: false,
    zIndex: z,
  };
}

export async function solveSimple(
  targetImage: ImageData,
  prepared: PreparedShape[],
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<SolverResult> {
  const t0 = performance.now();
  const wanted = new Set<string>(SIMPLE);
  const stamps: Stamp[] = [];
  for (const shape of prepared) {
    if (!wanted.has(shape.meta.name)) continue;
    stamps.push({ shape, alpha: maskOf(shape.baseCanvas) });
  }
  const { labels } = quantizeColors(targetImage, 14, 10);
  const queue: { blob: Blob; depth: number }[] = extractBlobs(targetImage, labels, 48).map(
    (blob) => ({ blob, depth: 0 })
  );
  const layers: EmblemLayer[] = [];

  const report = (message: string) =>
    onProgress?.({
      phase: "greedy",
      layer: layers.length,
      maxLayers: MAX_LAYERS,
      bestError: 1,
      message,
    });
  report(`Matching ${queue.length} color patches with simple shapes…`);
  await yieldToUi();

  while (queue.length > 0 && layers.length < MAX_LAYERS) {
    if (cancel?.cancelled) break;
    queue.sort((a, b) => b.blob.area - a.blob.area);
    const item = queue.shift()!;
    const fits = candidates(item.blob, stamps);
    const best = fits[0];
    if (!best) continue;
    const onePiece = best.recall >= 0.55 && best.precision >= 0.58;
    const canSplit =
      !onePiece &&
      best.precision >= 0.66 &&
      best.recall >= 0.1 &&
      item.blob.area > 180 &&
      item.depth < 3;
    if (!onePiece && !canSplit && !(best.recall >= 0.4 && best.precision >= 0.55)) continue;
    layers.push(toLayer(item.blob, best, layers.length));
    report(`${layers.length} shapes · ${best.stamp.shape.meta.name}`);
    if (canSplit) {
      for (const child of subtract(item.blob, best)) {
        queue.push({ blob: child, depth: item.depth + 1 });
      }
    }
    if (layers.length % 2 === 0) await yieldToUi();
  }

  return {
    layers,
    fidelity: 0,
    finalError: 1,
    elapsedMs: performance.now() - t0,
  };
}
