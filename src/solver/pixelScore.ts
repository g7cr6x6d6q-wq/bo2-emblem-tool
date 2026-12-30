/**
 * Score a shape stamp against the target image (RGB), not just a binary blob.
 * This is the main accuracy lever: pick the pose that actually looks like the source.
 */
import { MASK_SIZE } from "./fit";
import { SHAPE_NATIVE } from "../types";

export type RGB = { r: number; g: number; b: number };

/** Forward-project shape mask pixels; return canvas samples under the stamp. */
export function sampleUnderShape(
  target: ImageData,
  shapeMask: Uint8Array,
  cx: number,
  cy: number,
  rotDeg: number,
  scaleX: number,
  scaleY: number
): {
  count: number;
  mean: RGB;
  /** mean squared error if painted with mean color */
  solidMse: number;
  /** how uniform the color is under the stamp (0 = messy, 1 = flat) */
  flatness: number;
} {
  const w = target.width;
  const h = target.height;
  const usable = MASK_SIZE * 0.9;
  const drawW = Math.max(1e-3, Math.abs(scaleX) * SHAPE_NATIVE);
  const drawH = Math.max(1e-3, Math.abs(scaleY) * SHAPE_NATIVE);
  const invSx = usable / drawW;
  const invSy = usable / drawH;
  const rad = (rotDeg * Math.PI) / 180;
  const fcos = Math.cos(rad);
  const fsin = Math.sin(rad);
  const flipX = scaleX < 0 ? -1 : 1;
  const half = MASK_SIZE / 2;

  let n = 0;
  let sr = 0,
    sg = 0,
    sb = 0;
  // collect for variance
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const seen = new Uint8Array(w * h);
  const step = 1;
  for (let ay = 0; ay < MASK_SIZE; ay += step) {
    for (let ax = 0; ax < MASK_SIZE; ax += step) {
      if (!shapeMask[ay * MASK_SIZE + ax]) continue;
      const lx = ((ax - half) / invSx) * flipX;
      const ly = (ay - half) / invSy;
      const gx = Math.round(cx + fcos * lx - fsin * ly);
      const gy = Math.round(cy + fsin * lx + fcos * ly);
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
      const p = gy * w + gx;
      if (seen[p]) continue;
      seen[p] = 1;
      const i = p * 4;
      if (target.data[i + 3] < 12) continue;
      const r = target.data[i];
      const g = target.data[i + 1];
      const b = target.data[i + 2];
      sr += r;
      sg += g;
      sb += b;
      rs.push(r);
      gs.push(g);
      bs.push(b);
      n++;
    }
  }

  if (n < 4) {
    return {
      count: n,
      mean: { r: 128, g: 128, b: 128 },
      solidMse: 1e9,
      flatness: 0,
    };
  }

  const mean = { r: sr / n, g: sg / n, b: sb / n };
  // Majority color, not the average. A stamp that covers a blue field and a
  // yellow circle should paint the blue, and let a later layer paint the circle.
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let k = 0; k < n; k++) {
    const key = ((rs[k] >> 4) << 8) | ((gs[k] >> 4) << 4) | (bs[k] >> 4);
    let bin = bins.get(key);
    if (!bin) {
      bin = { n: 0, r: 0, g: 0, b: 0 };
      bins.set(key, bin);
    }
    bin.n++;
    bin.r += rs[k];
    bin.g += gs[k];
    bin.b += bs[k];
  }
  let top = { n: 0, r: mean.r, g: mean.g, b: mean.b };
  for (const bin of bins.values()) if (bin.n > top.n) top = bin;
  const paint = { r: top.r / top.n, g: top.g / top.n, b: top.b / top.n };

  let mse = 0;
  let varSum = 0;
  for (let k = 0; k < n; k++) {
    const dr = rs[k] - paint.r;
    const dg = gs[k] - paint.g;
    const db = bs[k] - paint.b;
    mse += dr * dr + dg * dg + db * db;
    varSum += dr * dr + dg * dg + db * db;
  }
  mse /= n;
  const flatness = Math.max(0, Math.min(1, 1 - varSum / n / (3 * 80 * 80)));

  return { count: n, mean: paint, solidMse: mse, flatness };
}

/**
 * How much painting this stamp improves the image vs current composite.
 * Higher is better.
 */
export function improvementScore(
  target: ImageData,
  composite: ImageData | null,
  shapeMask: Uint8Array,
  cx: number,
  cy: number,
  rotDeg: number,
  scaleX: number,
  scaleY: number,
  color: RGB
): { score: number; gain: number; covered: number; meanErr: number } {
  const w = target.width;
  const h = target.height;
  const usable = MASK_SIZE * 0.9;
  const drawW = Math.max(1e-3, Math.abs(scaleX) * SHAPE_NATIVE);
  const drawH = Math.max(1e-3, Math.abs(scaleY) * SHAPE_NATIVE);
  const invSx = usable / drawW;
  const invSy = usable / drawH;
  const rad = (rotDeg * Math.PI) / 180;
  const fcos = Math.cos(rad);
  const fsin = Math.sin(rad);
  const flipX = scaleX < 0 ? -1 : 1;
  const half = MASK_SIZE / 2;

  let covered = 0;
  let errNew = 0;
  let errOld = 0;
  let spill = 0; // shape over empty/wrong areas
  const seen = new Uint8Array(w * h);

  for (let ay = 0; ay < MASK_SIZE; ay++) {
    for (let ax = 0; ax < MASK_SIZE; ax++) {
      if (!shapeMask[ay * MASK_SIZE + ax]) continue;
      const lx = ((ax - half) / invSx) * flipX;
      const ly = (ay - half) / invSy;
      const gx = Math.round(cx + fcos * lx - fsin * ly);
      const gy = Math.round(cy + fsin * lx + fcos * ly);
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) {
        continue;
      }
      const p = gy * w + gx;
      if (seen[p]) continue;
      seen[p] = 1;
      const i = p * 4;
      const ta = target.data[i + 3];
      if (ta < 12) {
        spill++;
        continue;
      }

      const tr = target.data[i];
      const tg = target.data[i + 1];
      const tb = target.data[i + 2];

      // old composite error
      let cr = 0,
        cg = 0,
        cb = 0,
        ca = 0;
      if (composite) {
        cr = composite.data[i];
        cg = composite.data[i + 1];
        cb = composite.data[i + 2];
        ca = composite.data[i + 3];
      }
      // An uncovered target pixel is a full miss, dark or bright.
      // Using distance-from-black made the search ignore dark backgrounds.
      let oldE: number;
      if (!composite || ca < 10) {
        oldE = 1;
      } else {
        const oldDr = tr - cr;
        const oldDg = tg - cg;
        const oldDb = tb - cb;
        oldE =
          (oldDr * oldDr + oldDg * oldDg + oldDb * oldDb) / (3 * 255 * 255);
      }

      const nDr = tr - color.r;
      const nDg = tg - color.g;
      const nDb = tb - color.b;
      const newE =
        (nDr * nDr + nDg * nDg + nDb * nDb) / (3 * 255 * 255);

      errOld += oldE;
      errNew += newE;
      covered++;
    }
  }

  if (covered < 6) {
    return { score: -1, gain: -1, covered, meanErr: 1 };
  }

  // Total error removed. A large stamp that fixes the background must beat
  // a tiny stamp that only matches a few pixels perfectly.
  const gain = errOld - errNew - spill * 0.15;
  const improve = gain / covered;
  const score = improve;
  return { score, gain, covered, meanErr: errNew / covered };
}

/** Stamp color onto composite (opaque replace under shape). */
export function stampOnto(
  composite: ImageData,
  shapeMask: Uint8Array,
  cx: number,
  cy: number,
  rotDeg: number,
  scaleX: number,
  scaleY: number,
  color: RGB
): void {
  const w = composite.width;
  const h = composite.height;
  const usable = MASK_SIZE * 0.9;
  const drawW = Math.max(1e-3, Math.abs(scaleX) * SHAPE_NATIVE);
  const drawH = Math.max(1e-3, Math.abs(scaleY) * SHAPE_NATIVE);
  const invSx = usable / drawW;
  const invSy = usable / drawH;
  const rad = (rotDeg * Math.PI) / 180;
  const fcos = Math.cos(rad);
  const fsin = Math.sin(rad);
  const flipX = scaleX < 0 ? -1 : 1;
  const half = MASK_SIZE / 2;

  for (let ay = 0; ay < MASK_SIZE; ay++) {
    for (let ax = 0; ax < MASK_SIZE; ax++) {
      if (!shapeMask[ay * MASK_SIZE + ax]) continue;
      const lx = ((ax - half) / invSx) * flipX;
      const ly = (ay - half) / invSy;
      const gx = Math.round(cx + fcos * lx - fsin * ly);
      const gy = Math.round(cy + fsin * lx + fcos * ly);
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
      const i = (gy * w + gx) * 4;
      composite.data[i] = color.r;
      composite.data[i + 1] = color.g;
      composite.data[i + 2] = color.b;
      composite.data[i + 3] = 255;
    }
  }
}

/** Residual energy map for seed picking (per-pixel error). */
export function residualEnergy(
  target: ImageData,
  composite: ImageData
): Float32Array {
  const n = target.width * target.height;
  const e = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const ta = target.data[i + 3];
    if (ta < 12) {
      e[p] = 0;
      continue;
    }
    const ca = composite.data[i + 3];
    if (ca < 10) {
      e[p] =
        (target.data[i] ** 2 +
          target.data[i + 1] ** 2 +
          target.data[i + 2] ** 2) /
        (3 * 255 * 255);
    } else {
      const dr = target.data[i] - composite.data[i];
      const dg = target.data[i + 1] - composite.data[i + 1];
      const db = target.data[i + 2] - composite.data[i + 2];
      e[p] = (dr * dr + dg * dg + db * db) / (3 * 255 * 255);
    }
  }
  return e;
}

export function energySeeds(
  energy: Float32Array,
  w: number,
  h: number,
  count: number
): Array<{ x: number; y: number }> {
  const block = Math.max(6, Math.floor(Math.min(w, h) / 10));
  const cells: Array<{ x: number; y: number; e: number }> = [];
  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      let s = 0,
        n = 0;
      const x1 = Math.min(w, bx + block);
      const y1 = Math.min(h, by + block);
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          s += energy[y * w + x];
          n++;
        }
      }
      if (n > 0 && s / n > 0.008) {
        cells.push({ x: bx + (x1 - bx) / 2, y: by + (y1 - by) / 2, e: s / n });
      }
    }
  }
  cells.sort((a, b) => b.e - a.e);
  const seeds: Array<{ x: number; y: number }> = [];
  const minD2 = (block * 0.9) ** 2;
  for (const c of cells) {
    if (seeds.some((s) => (s.x - c.x) ** 2 + (s.y - c.y) ** 2 < minD2))
      continue;
    seeds.push({ x: c.x, y: c.y });
    if (seeds.length >= count) break;
  }
  if (seeds.length === 0) seeds.push({ x: w / 2, y: h / 2 });
  return seeds;
}
