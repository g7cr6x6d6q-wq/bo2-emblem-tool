/**
 * Shape-to-blob fitting with discriminative dual-coverage IoU.
 * Free-scale squares no longer win every solid region.
 */
import type { Blob } from "./regions";
import { blobAxes } from "./regions";
import { SHAPE_NATIVE } from "../types";

export interface FitShape {
  meta: { name: string; category: string };
  baseCanvas: HTMLCanvasElement;
  mask: Uint8Array;
  fillRatio: number;
}

export interface FitResult {
  shape: FitShape;
  score: number;
  x: number;
  y: number;
  rot: number;
  scaleX: number;
  scaleY: number;
  mode: "fixed" | "free";
}

export const MASK_SIZE = 48;

export interface BlobFeatures {
  aspect: number;
  fill: number;
  circularity: number;
  rectangularity: number;
  angle: number;
  major: number;
  minor: number;
  bw: number;
  bh: number;
}

export function buildShapeMask(base: HTMLCanvasElement): {
  mask: Uint8Array;
  fillRatio: number;
} {
  const c = document.createElement("canvas");
  c.width = MASK_SIZE;
  c.height = MASK_SIZE;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
  const pad = 3;
  const fit = (MASK_SIZE - pad * 2) / Math.max(base.width, base.height);
  const w = base.width * fit;
  const h = base.height * fit;
  ctx.drawImage(base, (MASK_SIZE - w) / 2, (MASK_SIZE - h) / 2, w, h);
  const d = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE);
  const mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  let on = 0;
  for (let i = 0; i < MASK_SIZE * MASK_SIZE; i++) {
    mask[i] = d.data[i * 4 + 3] > 28 ? 1 : 0;
    on += mask[i];
  }
  return { mask, fillRatio: on / (MASK_SIZE * MASK_SIZE) };
}

export function analyzeBlob(blob: Blob): BlobFeatures {
  const { mask, maskW, maskH, area, originX, originY } = blob;
  const bw = blob.maxX - blob.minX + 1;
  const bh = blob.maxY - blob.minY + 1;
  const fill = area / Math.max(1, bw * bh);

  let perim = 0;
  for (let y = 0; y < maskH; y++) {
    for (let x = 0; x < maskW; x++) {
      if (!mask[y * maskW + x]) continue;
      if (
        x === 0 ||
        !mask[y * maskW + x - 1] ||
        x === maskW - 1 ||
        !mask[y * maskW + x + 1] ||
        y === 0 ||
        !mask[(y - 1) * maskW + x] ||
        y === maskH - 1 ||
        !mask[(y + 1) * maskW + x]
      ) {
        perim++;
      }
    }
  }
  perim = Math.max(1, perim);
  const circularity = Math.min(1.5, (4 * Math.PI * area) / (perim * perim));
  const { angle, major, minor } = blobAxes(blob);

  let bestRect = 0;
  let bestAngle = angle;
  for (let a = 0; a < 180; a += 10) {
    const rad = (a * Math.PI) / 180;
    const c = Math.cos(rad),
      s = Math.sin(rad);
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    const step = Math.max(1, (Math.max(maskW, maskH) / 36) | 0);
    for (let y = 0; y < maskH; y += step) {
      for (let x = 0; x < maskW; x += step) {
        if (!mask[y * maskW + x]) continue;
        const gx = originX + x - blob.cx;
        const gy = originY + y - blob.cy;
        const u = c * gx + s * gy;
        const v = -s * gx + c * gy;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    const box = Math.max(1, (maxU - minU) * (maxV - minV));
    const rect = area / box;
    if (rect > bestRect) {
      bestRect = rect;
      bestAngle = a;
    }
  }

  return {
    aspect: bw / Math.max(1, bh),
    fill,
    circularity,
    rectangularity: Math.min(1.2, bestRect),
    angle: bestAngle,
    major,
    minor,
    bw,
    bh,
  };
}

function sampleShape(
  shapeMask: Uint8Array,
  gx: number,
  gy: number,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  invSx: number,
  invSy: number,
  flipX: number
): boolean {
  const dx = gx - cx;
  const dy = gy - cy;
  const lx = (cos * dx - sin * dy) * invSx * flipX;
  const ly = (sin * dx + cos * dy) * invSy;
  const half = MASK_SIZE / 2;
  const ax = Math.round(half + lx);
  const ay = Math.round(half + ly);
  if (ax < 0 || ay < 0 || ax >= MASK_SIZE || ay >= MASK_SIZE) return false;
  return shapeMask[ay * MASK_SIZE + ax] === 1;
}

function sampleBlob(
  blob: Blob,
  gx: number,
  gy: number
): boolean {
  const mx = Math.round(gx - blob.originX);
  const my = Math.round(gy - blob.originY);
  if (mx < 0 || my < 0 || mx >= blob.maskW || my >= blob.maskH) return false;
  return blob.mask[my * blob.maskW + mx] === 1;
}

/**
 * True dual IoU:
 *  - recall: fraction of blob pixels covered by shape
 *  - precision: fraction of shape footprint that lands on blob
 * Combined as F1-like: 2pr/(p+r) then used as score base.
 */
export function maskIou(
  blob: Blob,
  shapeMask: Uint8Array,
  cx: number,
  cy: number,
  rotDeg: number,
  scaleX: number,
  scaleY: number
): number {
  const usable = MASK_SIZE * 0.9;
  const drawW = Math.max(1e-3, Math.abs(scaleX) * SHAPE_NATIVE);
  const drawH = Math.max(1e-3, Math.abs(scaleY) * SHAPE_NATIVE);
  const invSx = usable / drawW;
  const invSy = usable / drawH;
  const rad = (-rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const flipX = scaleX < 0 ? -1 : 1;

  // --- Recall: blob → shape ---
  const step = blob.area > 3000 ? 2 : 1;
  let blobOn = 0;
  let blobHit = 0;
  for (let my = 0; my < blob.maskH; my += step) {
    for (let mx = 0; mx < blob.maskW; mx += step) {
      if (!blob.mask[my * blob.maskW + mx]) continue;
      blobOn++;
      const gx = blob.originX + mx + 0.5;
      const gy = blob.originY + my + 0.5;
      if (
        sampleShape(shapeMask, gx, gy, cx, cy, cos, sin, invSx, invSy, flipX)
      ) {
        blobHit++;
      }
    }
  }
  if (blobOn === 0) return 0;
  const recall = blobHit / blobOn;

  // --- Precision: sample shape footprint on canvas grid ---
  // Project mask ON pixels into canvas via forward transform, check blob.
  const fwdRad = (rotDeg * Math.PI) / 180;
  const fcos = Math.cos(fwdRad);
  const fsin = Math.sin(fwdRad);
  const half = MASK_SIZE / 2;
  let shapeOn = 0;
  let shapeHit = 0;
  const mStep = 1;
  for (let ay = 0; ay < MASK_SIZE; ay += mStep) {
    for (let ax = 0; ax < MASK_SIZE; ax += mStep) {
      if (!shapeMask[ay * MASK_SIZE + ax]) continue;
      shapeOn++;
      // mask local offset in "usable" units → canvas
      const lx = (ax - half) / invSx; // careful: invSx = usable/drawW, so lx = (ax-half)/usable * drawW
      const ly = (ay - half) / invSy;
      const lx2 = lx * flipX;
      const gx = cx + fcos * lx2 - fsin * ly;
      const gy = cy + fsin * lx2 + fcos * ly;
      if (sampleBlob(blob, gx, gy)) shapeHit++;
    }
  }
  if (shapeOn === 0) return 0;
  const precision = shapeHit / shapeOn;

  // F1 of precision/recall — squares that spill outside round blobs get low precision
  if (precision + recall < 1e-6) return 0;
  return (2 * precision * recall) / (precision + recall);
}

/** Which scale modes a shape is allowed to use. */
function allowedScales(
  name: string,
  f: BlobFeatures
): Array<{ sx: number; sy: number; mode: "fixed" | "free" }> {
  const n = name.toLowerCase();
  const sB = clamp(Math.max(f.bw, f.bh) / SHAPE_NATIVE);
  const sMinSide = clamp(Math.min(f.bw, f.bh) / SHAPE_NATIVE);
  const sW = clamp(f.bw / SHAPE_NATIVE);
  const sH = clamp(f.bh / SHAPE_NATIVE);
  const sMaj = clamp((f.major * 1.1) / SHAPE_NATIVE);
  const sMin = clamp((f.minor * 1.1) / SHAPE_NATIVE);

  const isCircle =
    n.includes("full circle") ||
    n === "circle 02" ||
    n.includes("ninja star") ||
    n.includes("ice star") ||
    n.includes("asterisk");
  const isSquare = n.includes("square full") || n.includes("round square");
  const isRect = n.includes("rectangle") || n.includes("monolith");
  const isTri =
    n.includes("triangle") ||
    n.includes("pyramid") ||
    n.includes("cone") ||
    n.includes("pie");

  const out: Array<{ sx: number; sy: number; mode: "fixed" | "free" }> = [];

  if (isCircle) {
    // Circles: fixed only (uniform). Size from diameter.
    out.push({ sx: sB * 1.0, sy: sB * 1.0, mode: "fixed" });
    out.push({ sx: sB * 0.9, sy: sB * 0.9, mode: "fixed" });
    out.push({ sx: sMinSide * 1.15, sy: sMinSide * 1.15, mode: "fixed" });
  } else if (isSquare) {
    // Squares: fixed only — free-scale square was cheating every blob
    out.push({ sx: sB * 1.0, sy: sB * 1.0, mode: "fixed" });
    out.push({ sx: sMinSide * 1.05, sy: sMinSide * 1.05, mode: "fixed" });
  } else if (isRect || n.includes("tube") || n.includes("bone")) {
    out.push({ sx: sW * 1.05, sy: sH * 1.05, mode: "free" });
    out.push({ sx: sMaj, sy: sMin, mode: "free" });
    out.push({ sx: sB * 1.0, sy: sB * 1.0, mode: "fixed" });
  } else if (isTri) {
    out.push({ sx: sB * 1.05, sy: sB * 1.05, mode: "fixed" });
    out.push({ sx: sW * 1.1, sy: sH * 1.1, mode: "free" });
  } else if (n.includes("half circle") || n.includes("quarter") || n.includes("half")) {
    out.push({ sx: sB * 1.05, sy: sB * 1.05, mode: "fixed" });
    out.push({ sx: sW * 1.08, sy: sH * 1.08, mode: "free" });
  } else {
    // General tools: both, but prefer fixed first
    out.push({ sx: sB * 1.02, sy: sB * 1.02, mode: "fixed" });
    out.push({ sx: sW * 1.06, sy: sH * 1.06, mode: "free" });
    out.push({ sx: sMaj, sy: sMin, mode: "free" });
  }
  return out;
}

function clamp(v: number): number {
  return Math.min(2.6, Math.max(0.05, v));
}

/**
 * Geometry routing: strongly prefer the right family for the blob,
 * but IoU still has to agree.
 */
export function geometryPrior(name: string, f: BlobFeatures): number {
  const n = name.toLowerCase();
  const round = f.circularity > 0.55 && f.aspect > 0.7 && f.aspect < 1.45;
  const squareish =
    f.fill > 0.75 &&
    f.aspect > 0.82 &&
    f.aspect < 1.22 &&
    f.rectangularity > 0.55 &&
    f.circularity < 0.85;
  const rectish =
    f.fill > 0.55 &&
    (f.aspect > 1.45 || f.aspect < 0.7) &&
    f.rectangularity > 0.42;
  const triish = f.fill > 0.2 && f.fill < 0.55 && f.circularity < 0.48;

  // Strong incentives for correct family
  if (n.includes("full circle") || n === "circle 02") {
    if (round) return 0.22;
    if (squareish) return -0.12; // don't put circles on squares
    return f.circularity * 0.12 - 0.05;
  }
  if (n.includes("square full")) {
    if (squareish && !round) return 0.18;
    if (round) return -0.18; // ban squares on round blobs
    if (rectish) return -0.08;
    return -0.06;
  }
  if (n.includes("round square")) {
    if (squareish && f.circularity > 0.35) return 0.06;
    if (round) return -0.15;
    return -0.1;
  }
  if (n.includes("rectangle")) {
    if (rectish) return 0.2;
    if (round) return -0.12;
    return 0;
  }
  if (n.includes("triangle") || n.includes("pyramid") || n.includes("cone")) {
    if (triish) return 0.2;
    return -0.02;
  }
  if (n.includes("half circle") || n.includes("quarter") || n.includes("pie")) {
    return f.circularity > 0.3 ? 0.08 : 0;
  }
  if (n.includes("diamond")) {
    return !round && f.fill < 0.75 ? 0.06 : 0;
  }
  if (n.includes("heart")) return 0.03;
  if (n.includes("star") || n.includes("shuriken") || n.includes("asterisk")) {
    return f.fill < 0.45 ? 0.1 : -0.02;
  }
  if (n.includes("shield") || n.includes("pillow") || n.includes("rock")) {
    return 0.02;
  }
  if (n.includes("tube") || n.includes("bone") || n.includes("curved")) {
    return rectish ? 0.1 : 0;
  }
  if (
    n.includes("letter") ||
    ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].some(
      (d) => n === d || n.includes(d)
    )
  ) {
    return f.fill < 0.5 && f.fill > 0.12 ? 0 : -0.25;
  }
  // Challenge/gear icons
  if (n.includes("qualified") || n.includes("killer") || n.includes("victory")) {
    return -0.2;
  }
  return 0.01; // slight room for other tools
}

export function fitBlob(
  blob: Blob,
  shapes: FitShape[],
  rotationSteps: number[],
  opts?: { topN?: number; fineRots?: boolean }
): FitResult | null {
  if (shapes.length === 0) return null;
  const f = analyzeBlob(blob);
  const topN = opts?.topN ?? 12;

  // Build a geometry-preferred shortlist + always include diverse primitives
  const mustNames = [
    "Full Circle",
    "Circle 02",
    "Square Full",
    "Rectangle Medium",
    "Triangle Wide",
    "Half Circle",
    "Quarter Circle",
    "Diamond",
    "Cone",
    "Pie Slice",
    "Pyramid",
    "Heart",
    "Half Heart",
    "Ninja Star",
    "Shuriken",
    "Half Tube",
    "Tube",
    "Monolith",
    "Shield",
    "Pillow",
    "Rock",
    "Bone",
    "Curved Line",
    "Asterisk Full",
    "Round Square",
    "Thimble",
    "Scoop",
    "Lamp Shade",
  ];

  const byName = new Map(shapes.map((s) => [s.meta.name, s]));
  const pool: FitShape[] = [];
  const seen = new Set<string>();
  for (const name of mustNames) {
    const s = byName.get(name);
    if (s && !seen.has(name)) {
      pool.push(s);
      seen.add(name);
    }
  }
  // Add remaining tools (and any other provided shapes)
  for (const s of shapes) {
    if (!seen.has(s.meta.name)) {
      pool.push(s);
      seen.add(s.meta.name);
    }
  }

  // Rotations: fewer for coarse
  const coarseRots = [
    0,
    90,
    180,
    270,
    ((f.angle % 360) + 360) % 360,
  ];

  type Cand = {
    shape: FitShape;
    score: number;
    iou: number;
    rot: number;
    sx: number;
    sy: number;
    mode: "fixed" | "free";
  };

  const hits: Cand[] = [];

  for (const shape of pool) {
    const prior = geometryPrior(shape.meta.name, f);
    // Hard skip: squares on clearly round blobs
    if (
      f.circularity > 0.65 &&
      f.aspect > 0.75 &&
      f.aspect < 1.35 &&
      (shape.meta.name === "Square Full" || shape.meta.name === "Round Square")
    ) {
      continue;
    }
    // Hard skip: circles on long thin rects
    if (
      (f.aspect > 1.8 || f.aspect < 0.55) &&
      (shape.meta.name === "Full Circle" || shape.meta.name === "Circle 02")
    ) {
      continue;
    }

    const scales = allowedScales(shape.meta.name, f);
    let local: Cand | null = null;
    for (const rot of coarseRots) {
      for (const sp of scales) {
        const iou = maskIou(
          blob,
          shape.mask,
          blob.cx,
          blob.cy,
          rot,
          sp.sx,
          sp.sy
        );
        // IoU is king; prior only steers
        const score = iou * 1.0 + prior * 0.35;
        if (!local || score > local.score) {
          local = {
            shape,
            score,
            iou,
            rot,
            sx: sp.sx,
            sy: sp.sy,
            mode: sp.mode,
          };
        }
      }
    }
    if (local) hits.push(local);
  }

  if (hits.length === 0) return null;
  hits.sort((a, b) => b.score - a.score);

  // Prefer diversity in finalists: keep best of each name family
  const finalists: Cand[] = [];
  const usedNames = new Set<string>();
  for (const h of hits) {
    if (finalists.length >= topN) break;
    // Always take top 1 overall
    if (finalists.length === 0 || !usedNames.has(h.shape.meta.name)) {
      finalists.push(h);
      usedNames.add(h.shape.meta.name);
    } else if (finalists.length < 4) {
      finalists.push(h);
    }
  }
  // Ensure we have at least top 8 by score even if names repeat
  for (const h of hits) {
    if (finalists.length >= topN) break;
    if (!finalists.includes(h)) finalists.push(h);
  }

  // Fine rotations on finalists
  const fineRots = new Set<number>(coarseRots);
  fineRots.add((((f.angle + 45) % 360) + 360) % 360);
  fineRots.add(45);
  fineRots.add(135);
  if (opts?.fineRots !== false) {
    for (const r of rotationSteps) {
      if (fineRots.size >= 10) break;
      fineRots.add(((r % 360) + 360) % 360);
    }
  }

  let best: FitResult | null = null;
  for (const cand of finalists) {
    const prior = geometryPrior(cand.shape.meta.name, f);
    const scales = allowedScales(cand.shape.meta.name, f);
    for (const rot of fineRots) {
      for (const sp of scales) {
        const iou = maskIou(
          blob,
          cand.shape.mask,
          blob.cx,
          blob.cy,
          rot,
          sp.sx,
          sp.sy
        );
        const score = iou + prior * 0.35;
        if (!best || score > best.score) {
          best = {
            shape: cand.shape,
            score,
            x: blob.cx,
            y: blob.cy,
            rot,
            scaleX: sp.sx,
            scaleY: sp.sy,
            mode: sp.mode,
          };
        }
      }
    }
  }

  if (!best) {
    const c = hits[0];
    return {
      shape: c.shape,
      score: c.score,
      x: blob.cx,
      y: blob.cy,
      rot: c.rot,
      scaleX: c.sx,
      scaleY: c.sy,
      mode: c.mode,
    };
  }

  // Micro refine
  let refined = best;
  for (const ds of [0.93, 1, 1.08]) {
    for (const dx of [-2, 0, 2]) {
      for (const dy of [-2, 0, 2]) {
        const sx = best.scaleX * ds;
        const sy = best.mode === "fixed" ? sx : best.scaleY * ds;
        const iou = maskIou(
          blob,
          best.shape.mask,
          best.x + dx,
          best.y + dy,
          best.rot,
          sx,
          Math.abs(sy)
        );
        const prior = geometryPrior(best.shape.meta.name, f);
        const score = iou + prior * 0.35;
        if (score > refined.score) {
          refined = {
            shape: best.shape,
            score,
            x: best.x + dx,
            y: best.y + dy,
            rot: best.rot,
            scaleX: sx,
            scaleY: best.mode === "fixed" ? sx : sy,
            mode: best.mode,
          };
        }
      }
    }
  }

  return refined;
}
