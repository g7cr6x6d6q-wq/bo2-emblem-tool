import { CANVAS_SIZE } from "../types";

export function imageToImageData(
  img: CanvasImageSource,
  size = CANVAS_SIZE
): ImageData {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);

  let sw = size;
  let sh = size;
  if (img instanceof HTMLImageElement) {
    const ratio = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    sw = img.naturalWidth * ratio;
    sh = img.naturalHeight * ratio;
  } else if (img instanceof HTMLCanvasElement) {
    const ratio = Math.min(size / img.width, size / img.height);
    sw = img.width * ratio;
    sh = img.height * ratio;
  }
  const ox = (size - sw) / 2;
  const oy = (size - sh) / 2;
  ctx.drawImage(img as CanvasImageSource, ox, oy, sw, sh);
  return ctx.getImageData(0, 0, size, size);
}

export function mseAlphaWeighted(
  target: ImageData,
  composite: ImageData
): number {
  const t = target.data;
  const c = composite.data;
  let sum = 0;
  let n = 0;
  // Include single-pixel strokes and boundaries when comparing final renders.
  for (let y = 0; y < target.height; y++) {
    for (let x = 0; x < target.width; x++) {
      const i = (y * target.width + x) * 4;
      const ta = t[i + 3] / 255;
      const ca = c[i + 3] / 255;
      const dr = (t[i] * ta - c[i] * ca) / 255;
      const dg = (t[i + 1] * ta - c[i + 1] * ca) / 255;
      const db = (t[i + 2] * ta - c[i + 2] * ca) / 255;
      const da = (t[i + 3] - c[i + 3]) / 255;
      sum += dr * dr + dg * dg + db * db + da * da * 2;
      n += 5;
    }
  }
  return n > 0 ? sum / n : 0;
}

export function fidelityFromError(error: number): number {
  // Pixel agreement, not a claim of semantic likeness or game accuracy.
  const f = Math.max(0, Math.min(1, 1 - Math.sqrt(error)));
  return Math.round(f * 1000) / 10;
}

export function downsample(src: ImageData, factor: number): ImageData {
  if (factor <= 1) return src;
  const w = Math.floor(src.width / factor);
  const h = Math.floor(src.height / factor);
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        n = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const sx = x * factor + dx;
          const sy = y * factor + dy;
          if (sx >= src.width || sy >= src.height) continue;
          const i = (sy * src.width + sx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          a += src.data[i + 3];
          n++;
        }
      }
      const o = (y * w + x) * 4;
      out.data[o] = r / n;
      out.data[o + 1] = g / n;
      out.data[o + 2] = b / n;
      out.data[o + 3] = a / n;
    }
  }
  return out;
}

export function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
}

export function compositeOver(base: ImageData, layer: ImageData): ImageData {
  const out = cloneImageData(base);
  const d = out.data;
  const l = layer.data;
  for (let i = 0; i < d.length; i += 4) {
    const la = l[i + 3] / 255;
    if (la <= 0) continue;
    const ba = d[i + 3] / 255;
    const outA = la + ba * (1 - la);
    if (outA <= 0) continue;
    d[i] = (l[i] * la + d[i] * ba * (1 - la)) / outA;
    d[i + 1] = (l[i + 1] * la + d[i + 1] * ba * (1 - la)) / outA;
    d[i + 2] = (l[i + 2] * la + d[i + 2] * ba * (1 - la)) / outA;
    d[i + 3] = outA * 255;
  }
  return out;
}

/** Paint layer onto base in-place (faster for iterative composite). */
export function compositeOverInPlace(base: ImageData, layer: ImageData): void {
  const d = base.data;
  const l = layer.data;
  for (let i = 0; i < d.length; i += 4) {
    const la = l[i + 3] / 255;
    if (la <= 0) continue;
    const ba = d[i + 3] / 255;
    const outA = la + ba * (1 - la);
    if (outA <= 0) continue;
    d[i] = (l[i] * la + d[i] * ba * (1 - la)) / outA;
    d[i + 1] = (l[i + 1] * la + d[i + 1] * ba * (1 - la)) / outA;
    d[i + 2] = (l[i + 2] * la + d[i + 2] * ba * (1 - la)) / outA;
    d[i + 3] = outA * 255;
  }
}

export function sampleColorUnderMask(
  target: ImageData,
  mask: ImageData
): { h: number; s: number; v: number; a: number } {
  let r = 0,
    g = 0,
    b = 0,
    w = 0,
    aSum = 0,
    aN = 0;
  const stride = target.width >= 96 ? 2 : 1;
  for (let y = 0; y < mask.height; y += stride) {
    for (let x = 0; x < mask.width; x += stride) {
      const i = (y * mask.width + x) * 4;
      const m = mask.data[i + 3] / 255;
      if (m < 0.12) continue;
      const tw = m;
      r += target.data[i] * tw;
      g += target.data[i + 1] * tw;
      b += target.data[i + 2] * tw;
      w += tw;
      aSum += target.data[i + 3] / 255;
      aN++;
    }
  }
  if (w < 1e-6) return { h: 0, s: 0, v: 1, a: 1 };
  r = r / w / 255;
  g = g / w / 255;
  b = b / w / 255;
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
  const opacity = aN ? Math.min(1, Math.max(0.25, aSum / aN)) : 1;
  return { h, s, v, a: opacity };
}

/** Fast block-based residual peaks (avoids O(n²) neighborhood scans). */
export function residualSeeds(
  target: ImageData,
  composite: ImageData,
  count: number
): Array<{ x: number; y: number }> {
  const w = target.width;
  const h = target.height;
  const block = Math.max(4, Math.floor(Math.min(w, h) / 12));
  const scores: Array<{ x: number; y: number; e: number }> = [];

  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      let e = 0;
      let n = 0;
      const x1 = Math.min(w, bx + block);
      const y1 = Math.min(h, by + block);
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const i = (y * w + x) * 4;
          const ta = target.data[i + 3] / 255;
          if (ta < 0.04 && composite.data[i + 3] < 10) continue;
          const dr = (target.data[i] - composite.data[i]) / 255;
          const dg = (target.data[i + 1] - composite.data[i + 1]) / 255;
          const db = (target.data[i + 2] - composite.data[i + 2]) / 255;
          const da = (target.data[i + 3] - composite.data[i + 3]) / 255;
          e += Math.max(ta, 0.15) * (dr * dr + dg * dg + db * db) + da * da;
          n++;
        }
      }
      if (n > 0) {
        scores.push({
          x: bx + (x1 - bx) / 2,
          y: by + (y1 - by) / 2,
          e: e / n,
        });
      }
    }
  }

  scores.sort((a, b) => b.e - a.e);
  const seeds: Array<{ x: number; y: number }> = [];
  const minDist2 = (block * 1.2) ** 2;
  for (const s of scores) {
    if (seeds.some((p) => (p.x - s.x) ** 2 + (p.y - s.y) ** 2 < minDist2)) {
      continue;
    }
    seeds.push({ x: s.x, y: s.y });
    if (seeds.length >= count) break;
  }
  if (seeds.length === 0) seeds.push({ x: w / 2, y: h / 2 });
  return seeds;
}

export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    // Double rAF ensures a paint can happen between heavy chunks
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}
