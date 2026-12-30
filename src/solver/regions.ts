/** Color quantize + connected components for region-based emblem fitting. */

export interface Blob {
  id: number;
  cluster: number;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  r: number;
  g: number;
  b: number;
  a: number;
  mask: Uint8Array;
  maskW: number;
  maskH: number;
  originX: number;
  originY: number;
  border: boolean;
}

function dist2(
  r: number,
  g: number,
  b: number,
  cr: number,
  cg: number,
  cb: number
): number {
  // Weight green slightly (human luminance) for cleaner cartoon splits
  const dr = r - cr;
  const dg = (g - cg) * 1.2;
  const db = b - cb;
  return dr * dr + dg * dg + db * db;
}

/** k-means++ init + k-means. */
export function quantizeColors(
  data: ImageData,
  k: number,
  iterations = 12
): { labels: Int16Array; centers: Float32Array; counts: Uint32Array } {
  const { width: w, height: h, data: px } = data;
  const n = w * h;
  const labels = new Int16Array(n);
  labels.fill(-1);

  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    if (px[i * 4 + 3] > 20) samples.push(i);
  }
  if (samples.length === 0) {
    return {
      labels,
      centers: new Float32Array(k * 3),
      counts: new Uint32Array(k),
    };
  }

  const kk = Math.max(1, Math.min(k, samples.length));
  const centers = new Float32Array(kk * 3);

  // k-means++
  {
    const first = samples[(Math.random() * samples.length) | 0];
    centers[0] = px[first * 4];
    centers[1] = px[first * 4 + 1];
    centers[2] = px[first * 4 + 2];
    const d2 = new Float64Array(samples.length);
    for (let c = 1; c < kk; c++) {
      let sum = 0;
      for (let s = 0; s < samples.length; s++) {
        const idx = samples[s];
        const r = px[idx * 4],
          g = px[idx * 4 + 1],
          b = px[idx * 4 + 2];
        let best = Infinity;
        for (let j = 0; j < c; j++) {
          const d = dist2(
            r,
            g,
            b,
            centers[j * 3],
            centers[j * 3 + 1],
            centers[j * 3 + 2]
          );
          if (d < best) best = d;
        }
        d2[s] = best;
        sum += best;
      }
      let rpick = Math.random() * sum;
      let chosen = samples[samples.length - 1];
      for (let s = 0; s < samples.length; s++) {
        rpick -= d2[s];
        if (rpick <= 0) {
          chosen = samples[s];
          break;
        }
      }
      centers[c * 3] = px[chosen * 4];
      centers[c * 3 + 1] = px[chosen * 4 + 1];
      centers[c * 3 + 2] = px[chosen * 4 + 2];
    }
  }

  const counts = new Uint32Array(kk);
  const sum = new Float64Array(kk * 3);

  for (let iter = 0; iter < iterations; iter++) {
    counts.fill(0);
    sum.fill(0);
    for (const idx of samples) {
      const r = px[idx * 4],
        g = px[idx * 4 + 1],
        b = px[idx * 4 + 2];
      let best = 0,
        bestD = Infinity;
      for (let c = 0; c < kk; c++) {
        const d = dist2(
          r,
          g,
          b,
          centers[c * 3],
          centers[c * 3 + 1],
          centers[c * 3 + 2]
        );
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      labels[idx] = best;
      counts[best]++;
      sum[best * 3] += r;
      sum[best * 3 + 1] += g;
      sum[best * 3 + 2] += b;
    }
    for (let c = 0; c < kk; c++) {
      if (counts[c] > 0) {
        centers[c * 3] = sum[c * 3] / counts[c];
        centers[c * 3 + 1] = sum[c * 3 + 1] / counts[c];
        centers[c * 3 + 2] = sum[c * 3 + 2] / counts[c];
      }
    }
  }

  // Merge nearly-identical centers (prevents over-fragmentation of same color)
  const map = new Int16Array(kk);
  for (let i = 0; i < kk; i++) map[i] = i;
  for (let i = 0; i < kk; i++) {
    if (map[i] !== i) continue;
    for (let j = i + 1; j < kk; j++) {
      if (map[j] !== j) continue;
      const d = dist2(
        centers[i * 3],
        centers[i * 3 + 1],
        centers[i * 3 + 2],
        centers[j * 3],
        centers[j * 3 + 1],
        centers[j * 3 + 2]
      );
      // ~18 RGB units
      if (d < 18 * 18 * 3) map[j] = i;
    }
  }
  for (let i = 0; i < n; i++) {
    if (labels[i] >= 0) labels[i] = map[labels[i]];
  }

  return { labels, centers, counts };
}

export function extractBlobs(
  data: ImageData,
  labels: Int16Array,
  minArea: number
): Blob[] {
  const w = data.width;
  const h = data.height;
  const n = w * h;
  const seen = new Uint8Array(n);
  const blobs: Blob[] = [];
  const stack = new Int32Array(n);
  let blobId = 0;

  for (let start = 0; start < n; start++) {
    if (seen[start] || labels[start] < 0) continue;
    const cluster = labels[start];
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;

    const pixels: number[] = [];
    let minX = w,
      minY = h,
      maxX = 0,
      maxY = 0;
    let sr = 0,
      sg = 0,
      sb = 0,
      sa = 0;
    let border = false;

    while (top > 0) {
      const i = stack[--top];
      const x = i % w;
      const y = (i / w) | 0;
      pixels.push(i);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      const p = i * 4;
      sr += data.data[p];
      sg += data.data[p + 1];
      sb += data.data[p + 2];
      sa += data.data[p + 3];

      const tryN = (nx: number, ny: number) => {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
        const j = ny * w + nx;
        if (seen[j] || labels[j] !== cluster) return;
        seen[j] = 1;
        stack[top++] = j;
      };
      tryN(x - 1, y);
      tryN(x + 1, y);
      tryN(x, y - 1);
      tryN(x, y + 1);
    }

    if (pixels.length < minArea) continue;

    const mw = maxX - minX + 1;
    const mh = maxY - minY + 1;
    const mask = new Uint8Array(mw * mh);
    let cx = 0,
      cy = 0;
    for (const i of pixels) {
      const x = i % w;
      const y = (i / w) | 0;
      mask[(y - minY) * mw + (x - minX)] = 1;
      cx += x;
      cy += y;
    }
    cx /= pixels.length;
    cy /= pixels.length;

    blobs.push({
      id: blobId++,
      cluster,
      area: pixels.length,
      minX,
      minY,
      maxX,
      maxY,
      cx,
      cy,
      r: sr / pixels.length,
      g: sg / pixels.length,
      b: sb / pixels.length,
      a: sa / pixels.length / 255,
      mask,
      maskW: mw,
      maskH: mh,
      originX: minX,
      originY: minY,
      border,
    });
  }

  blobs.sort((a, b) => b.area - a.area);
  return blobs;
}

export function blobAxes(blob: Blob): {
  angle: number;
  major: number;
  minor: number;
} {
  const { mask, maskW, maskH, originX, originY, cx, cy, area } = blob;
  let mxx = 0,
    myy = 0,
    mxy = 0;
  for (let y = 0; y < maskH; y++) {
    for (let x = 0; x < maskW; x++) {
      if (!mask[y * maskW + x]) continue;
      const dx = originX + x - cx;
      const dy = originY + y - cy;
      mxx += dx * dx;
      myy += dy * dy;
      mxy += dx * dy;
    }
  }
  mxx /= Math.max(1, area);
  myy /= Math.max(1, area);
  mxy /= Math.max(1, area);
  const trace = mxx + myy;
  const det = mxx * myy - mxy * mxy;
  const tmp = Math.sqrt(Math.max(0, (trace * trace) / 4 - det));
  const l1 = trace / 2 + tmp;
  const l2 = trace / 2 - tmp;
  let angle = 0;
  if (Math.abs(mxy) > 1e-6 || Math.abs(mxx - myy) > 1e-6) {
    angle = (Math.atan2(2 * mxy, mxx - myy) / 2) * (180 / Math.PI);
  }
  const major = Math.max(4, Math.sqrt(Math.max(l1, 0)) * 2.5);
  const minor = Math.max(4, Math.sqrt(Math.max(l2, 0)) * 2.5);
  return { angle, major, minor };
}

export function rgbToHsv255(
  r: number,
  g: number,
  b: number
): { h: number; s: number; v: number } {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const v = max;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return { h, s, v };
}
