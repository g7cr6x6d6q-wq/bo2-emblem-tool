// Matching-pursuit fitter. Each pass picks the shape, placement, colour, and
// opacity that most reduce squared error against the target, then a refine
// pass re-fits every layer now that the layers above it are known.
//
// Geometry matches docs/js/editor.js: translate, then rotate, then scale, then
// draw the 256px shape centred. Colour inside the loop is straight sRGB.
// Exported layers store the editor's linear hue / saturation / brightness.

import { BOARD, SHAPE_BOX, rgbToHsv, srgbDecode, snapLayer } from './color.js';

const ALPHA_WEIGHT = 2;
const OPACITIES = [1, 0.9, 0.75, 0.6, 0.45, 0.3];
const MIN_SCALE = 0.04;
const MAX_SCALE = 4.5;
const MIN_REGION_FRACTION = 0.00035;
const SYMMETRY_TOL = 0.03;

let LIB = null;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  return (rng() + rng() + rng() + rng() - 2) * 1.1;
}

let lastYield = 0;
function maybeYield() {
  const now = performance.now();
  if (now - lastYield < 80) return null;
  lastYield = now;
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function describeMask(alpha, base, res) {
  let m00 = 0;
  let m10 = 0;
  let m01 = 0;
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const a = alpha[base + y * res + x] / 255;
      if (a === 0) continue;
      m00 += a;
      m10 += a * x;
      m01 += a * y;
    }
  }
  if (m00 < 1e-6) return { fill: 0, cx: 0, cy: 0, rx: 0.5, ry: 0.5, aspect: 1, theta: 0, symmetric: true };

  const cx = m10 / m00;
  const cy = m01 / m00;
  let u20 = 0;
  let u02 = 0;
  let u11 = 0;
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const a = alpha[base + y * res + x] / 255;
      if (a === 0) continue;
      const dx = x - cx;
      const dy = y - cy;
      u20 += a * dx * dx;
      u02 += a * dy * dy;
      u11 += a * dx * dy;
    }
  }
  u20 /= m00;
  u02 /= m00;
  u11 /= m00;
  const tr = u20 + u02;
  const det = u20 * u02 - u11 * u11;
  const disc = Math.max(0, tr * tr / 4 - det);
  const l1 = tr / 2 + Math.sqrt(disc);
  const l2 = tr / 2 - Math.sqrt(disc);
  const toUnit = 2 / res;
  const rx = Math.sqrt(Math.max(l1, 1e-9)) * toUnit;
  const ry = Math.sqrt(Math.max(l2, 1e-9)) * toUnit;
  return {
    fill: m00 / (res * res),
    cx: (cx - res / 2) * toUnit,
    cy: (cy - res / 2) * toUnit,
    rx,
    ry,
    aspect: rx / Math.max(ry, 1e-6),
    theta: 0.5 * Math.atan2(2 * u11, u20 - u02),
    symmetric: false,
  };
}

function mirrorDiff(alpha, base, res, cxUnit) {
  const xc = cxUnit * res / 2 + res / 2;
  let diff = 0;
  let mass = 0;
  for (let y = 0; y < res; y++) {
    const row = base + y * res;
    for (let x = 0; x < res; x++) {
      const a = alpha[row + x];
      const sx = 2 * xc - x;
      const i0 = Math.floor(sx);
      const f = sx - i0;
      const s0 = i0 >= 0 && i0 < res ? alpha[row + i0] : 0;
      const s1 = i0 + 1 >= 0 && i0 + 1 < res ? alpha[row + i0 + 1] : 0;
      diff += Math.abs(a - (s0 * (1 - f) + s1 * f));
      mass += a;
    }
  }
  return mass < 1 ? 0 : diff / mass;
}

function buildMips(alpha, res, count) {
  const levels = [];
  let size = res;
  let cur = new Float32Array(count * size * size);
  for (let i = 0; i < cur.length; i++) cur[i] = alpha[i] / 255;
  levels.push({ size, data: cur });
  while (size > 16) {
    const half = size >> 1;
    const next = new Float32Array(count * half * half);
    for (let s = 0; s < count; s++) {
      const src = s * size * size;
      const dst = s * half * half;
      for (let y = 0; y < half; y++) {
        for (let x = 0; x < half; x++) {
          const a = cur[src + y * 2 * size + x * 2];
          const b = cur[src + y * 2 * size + x * 2 + 1];
          const c = cur[src + (y * 2 + 1) * size + x * 2];
          const d = cur[src + (y * 2 + 1) * size + x * 2 + 1];
          next[dst + y * half + x] = (a + b + c + d) * 0.25;
        }
      }
    }
    levels.push({ size: half, data: next });
    cur = next;
    size = half;
  }
  return levels;
}

export function loadMaskLibrary({ alpha, res, count, names, tabs }) {
  const desc = new Array(count);
  for (let i = 0; i < count; i++) {
    const d = describeMask(alpha, i * res * res, res);
    d.symmetric = mirrorDiff(alpha, i * res * res, res, d.cx) < SYMMETRY_TOL;
    desc[i] = d;
  }
  LIB = { count, names, tabs, desc, levels: buildMips(alpha, res, count) };
  return LIB;
}

function pickLevel(sx, sy, gridRes) {
  const span = SHAPE_BOX * (Math.abs(sx) + Math.abs(sy)) * 0.5 * gridRes / BOARD;
  const levels = LIB.levels;
  let best = levels.length - 1;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i].size <= span * 1.4) return i;
  }
  return best;
}

function sampleMask(level, shape, fx, fy) {
  const { size, data } = level;
  if (fx < 0 || fy < 0 || fx > size - 1 || fy > size - 1) return 0;
  const base = shape * size * size;
  const x = fx - 0.5;
  const y = fy - 0.5;
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const at = (px, py) => (px < 0 || py < 0 || px >= size || py >= size) ? 0 : data[base + py * size + px];
  const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * tx;
  const bot = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * tx;
  return top + (bot - top) * ty;
}

function setupTransform(cand, res) {
  const cos = Math.cos(cand.rot);
  const sin = Math.sin(cand.rot);
  const sc = BOARD / res;
  const halfW = Math.abs(cos * cand.sx * 128) + Math.abs(sin * cand.sy * 128);
  const halfH = Math.abs(sin * cand.sx * 128) + Math.abs(cos * cand.sy * 128);
  let i0 = Math.floor((cand.x - halfW) / sc - 0.5);
  let i1 = Math.ceil((cand.x + halfW) / sc - 0.5);
  let j0 = Math.floor((cand.y - halfH) / sc - 0.5);
  let j1 = Math.ceil((cand.y + halfH) / sc - 0.5);
  if (i0 < 0) i0 = 0;
  if (j0 < 0) j0 = 0;
  if (i1 > res - 1) i1 = res - 1;
  if (j1 > res - 1) j1 = res - 1;
  return { i0, i1, j0, j1, sc, cos, sin };
}

function snapCand(c, opts) {
  const lim = (v) => {
    const sign = Math.sign(v) || 1;
    const a = Math.abs(v);
    const minimum=opts.initialLayers?.length>=opts.layers ? .025 : MIN_SCALE;
    return sign * (a < minimum ? minimum : a > MAX_SCALE ? MAX_SCALE : a);
  };
  c.sx = lim(c.sx);
  c.sy = opts.nonUniform ? lim(c.sy) : (c.sy < 0 ? -1 : 1) * Math.abs(c.sx);
  if (c.sx < 0 && (!opts.allowFlip || LIB.desc[c.shape].symmetric)) c.sx = -c.sx;
  if (c.sy < 0 && LIB.desc[c.shape].symmetric) c.sy = -c.sy;
  if (c.x < -120) c.x = -120;
  else if (c.x > 420) c.x = 420;
  if (c.y < -120) c.y = -120;
  else if (c.y > 420) c.y = 420;
  c.x = Math.round(c.x);
  c.y = Math.round(c.y);
  let deg = Math.round(c.rot * 180 / Math.PI);
  deg = ((deg % 360) + 360) % 360;
  if (deg > 180) deg -= 360;
  c.rot = deg * Math.PI / 180;
  const grid = (v) => {
    const sign = v < 0 ? -1 : 1;
    return sign * Math.max(opts.initialLayers?.length>=opts.layers ? .025 : MIN_SCALE, Math.round(Math.abs(v) / 0.025) * 0.025);
  };
  c.sx = grid(c.sx);
  c.sy = opts.nonUniform ? grid(c.sy) : (c.sy < 0 ? -1 : 1) * Math.abs(c.sx);
  return c;
}

// Closed-form colour for one placement. Returns null when the shape misses
// every pixel that still matters. dE is the change in squared error (negative
// means the picture got closer).
export function scoreCandidate(cand, st, weight) {
  const res = st.res;
  const t = setupTransform(cand, res);
  if (t.i1 < t.i0 || t.j1 < t.j0) return null;
  const levelIndex = pickLevel(cand.sx, cand.sy, res);
  const level = LIB.levels[levelIndex];
  const ms = level.size / SHAPE_BOX;
  const { P, Pa, Tp, Ta } = st;

  let A1 = 0;
  let A2r = 0; let A2g = 0; let A2b = 0;
  let A3r = 0; let A3g = 0; let A3b = 0;
  let A4r = 0; let A4g = 0; let A4b = 0;
  let A5r = 0; let A5g = 0; let A5b = 0;
  let B1 = 0;
  let B2 = 0;

  for (let j = t.j0; j <= t.j1; j++) {
    const by = (j + 0.5) * t.sc - cand.y;
    let bx = (t.i0 + 0.5) * t.sc - cand.x;
    for (let i = t.i0; i <= t.i1; i++, bx += t.sc) {
      const ix = (t.cos * bx + t.sin * by) / cand.sx;
      const iy = (-t.sin * bx + t.cos * by) / cand.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const idx = j * res + i;
      const w = weight ? weight[idx] : st.W ? st.W[idx] : 1;
      if (w <= 0.002) continue;
      const m = sampleMask(level, cand.shape, (ix + 128) * ms, (iy + 128) * ms);
      if (m <= 0.004) continue;
      const wm = w * m;
      const wmm = wm * m;
      A1 += wmm;
      const p3 = idx * 3;
      let pv = P[p3];
      let dv = pv - Tp[p3];
      A2r += wmm * pv; A3r += wmm * pv * pv; A4r += wm * dv; A5r += wm * pv * dv;
      pv = P[p3 + 1]; dv = pv - Tp[p3 + 1];
      A2g += wmm * pv; A3g += wmm * pv * pv; A4g += wm * dv; A5g += wm * pv * dv;
      pv = P[p3 + 2]; dv = pv - Tp[p3 + 2];
      A2b += wmm * pv; A3b += wmm * pv * pv; A4b += wm * dv; A5b += wm * pv * dv;
      const om = 1 - Pa[idx];
      const dav = Pa[idx] - Ta[idx];
      B1 += wmm * om * om;
      B2 += wm * om * dav;
    }
  }
  if (A1 <= 1e-8) return null;

  let bestE = -1e-6;
  let bestA = 0;
  let bR = 0;
  let bG = 0;
  let bB = 0;
  for (let k = 0; k < OPACITIES.length; k++) {
    const a = OPACITIES[k];
    const a2 = a * a;
    const inv = 1 / (a * A1);
    let cr = (a * A2r - A4r) * inv;
    let cg = (a * A2g - A4g) * inv;
    let cb = (a * A2b - A4b) * inv;
    if (cr < 0) cr = 0; else if (cr > 1) cr = 1;
    if (cg < 0) cg = 0; else if (cg > 1) cg = 1;
    if (cb < 0) cb = 0; else if (cb > 1) cb = 1;
    let dE = ALPHA_WEIGHT * (a2 * B1 + 2 * a * B2);
    dE += cr * cr * a2 * A1 - 2 * cr * a2 * A2r + a2 * A3r + 2 * cr * a * A4r - 2 * a * A5r;
    dE += cg * cg * a2 * A1 - 2 * cg * a2 * A2g + a2 * A3g + 2 * cg * a * A4g - 2 * a * A5g;
    dE += cb * cb * a2 * A1 - 2 * cb * a2 * A2b + a2 * A3b + 2 * cb * a * A4b - 2 * a * A5b;
    // Near ties prefer a more opaque layer. Those are easier to match in game.
    // dE is negative when the layer helps, so the penalty has to push it up.
    dE += Math.abs(dE) * 0.02 * (1 - a);
    if (dE < bestE) {
      bestE = dE;
      bestA = a;
      bR = cr;
      bG = cg;
      bB = cb;
    }
  }
  if (bestA === 0) return null;
  // A finished picture (a gun, a skull, a letter) still wins when it really
  // matches. A loose prefab has to beat a plain Tools shape by a clear margin,
  // otherwise the build fills up with locked shapes used as blobs.
  const tab = LIB.tabs[cand.shape];
  if (tab && tab !== 'tools' && tab !== 'type') bestE += Math.abs(bestE) * 0.07;
  return { dE: bestE, opacity: bestA, r: bR, g: bG, b: bB };
}

function applyCandidate(cand, sol, st) {
  const res = st.res;
  const t = setupTransform(cand, res);
  if (t.i1 < t.i0 || t.j1 < t.j0) return;
  const level = LIB.levels[pickLevel(cand.sx, cand.sy, res)];
  const ms = level.size / SHAPE_BOX;
  const { P, Pa } = st;
  for (let j = t.j0; j <= t.j1; j++) {
    const by = (j + 0.5) * t.sc - cand.y;
    let bx = (t.i0 + 0.5) * t.sc - cand.x;
    for (let i = t.i0; i <= t.i1; i++, bx += t.sc) {
      const ix = (t.cos * bx + t.sin * by) / cand.sx;
      const iy = (-t.sin * bx + t.cos * by) / cand.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const m = sampleMask(level, cand.shape, (ix + 128) * ms, (iy + 128) * ms);
      if (m <= 0.004) continue;
      const u = m * sol.opacity;
      const inv = 1 - u;
      const idx = j * res + i;
      const p3 = idx * 3;
      P[p3] = u * sol.r + inv * P[p3];
      P[p3 + 1] = u * sol.g + inv * P[p3 + 1];
      P[p3 + 2] = u * sol.b + inv * P[p3 + 2];
      Pa[idx] = u + inv * Pa[idx];
    }
  }
}

function accumulateUnder(cand, sol, st, accRGB, accA, accS) {
  const res = st.res;
  const t = setupTransform(cand, res);
  if (t.i1 < t.i0 || t.j1 < t.j0) return;
  const level = LIB.levels[pickLevel(cand.sx, cand.sy, res)];
  const ms = level.size / SHAPE_BOX;
  for (let j = t.j0; j <= t.j1; j++) {
    const by = (j + 0.5) * t.sc - cand.y;
    let bx = (t.i0 + 0.5) * t.sc - cand.x;
    for (let i = t.i0; i <= t.i1; i++, bx += t.sc) {
      const ix = (t.cos * bx + t.sin * by) / cand.sx;
      const iy = (-t.sin * bx + t.cos * by) / cand.sy;
      if (ix < -128 || ix > 128 || iy < -128 || iy > 128) continue;
      const m = sampleMask(level, cand.shape, (ix + 128) * ms, (iy + 128) * ms);
      if (m <= 0.004) continue;
      const idx = j * res + i;
      const u = m * sol.opacity;
      const s = accS[idx];
      const su = s * u;
      accRGB[idx * 3] += su * sol.r;
      accRGB[idx * 3 + 1] += su * sol.g;
      accRGB[idx * 3 + 2] += su * sol.b;
      accA[idx] += su;
      accS[idx] = s * (1 - u);
    }
  }
}

function totalError(st) {
  let e = 0;
  const n = st.res * st.res;
  for (let i = 0; i < n; i++) {
    const p3 = i * 3;
    const weight = st.W ? st.W[i] : 1;
    let d = st.P[p3] - st.Tp[p3]; e += weight * d * d;
    d = st.P[p3 + 1] - st.Tp[p3 + 1]; e += weight * d * d;
    d = st.P[p3 + 2] - st.Tp[p3 + 2]; e += weight * d * d;
    d = st.Pa[i] - st.Ta[i]; e += weight * ALPHA_WEIGHT * d * d;
  }
  return e;
}

function psnrOf(st) {
  let e = 0;
  const n = st.res * st.res;
  for (let i = 0; i < n; i++) {
    const p3 = i * 3;
    let d = st.P[p3] - st.Tp[p3]; e += d * d;
    d = st.P[p3 + 1] - st.Tp[p3 + 1]; e += d * d;
    d = st.P[p3 + 2] - st.Tp[p3 + 2]; e += d * d;
  }
  const mse = e / (n * 3);
  return mse <= 1e-12 ? 99 : 10 * Math.log10(1 / mse);
}

function srgbToLab(r, g, b) {
  const f = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const R = f(r);
  const G = f(g);
  const B = f(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const g2 = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  x = g2(x); y = g2(y); z = g2(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function quantise(rgb, alpha, size, k, rng) {
  const n = size * size;
  const lab = new Float32Array(n * 3);
  const valid = [];
  for (let i = 0; i < n; i++) {
    if (alpha[i] <= 0.35) continue;
    valid.push(i);
    const L = srgbToLab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
    lab[i * 3] = L[0];
    lab[i * 3 + 1] = L[1];
    lab[i * 3 + 2] = L[2];
  }
  if (valid.length === 0) return new Int32Array(n).fill(-1);
  const kk = Math.min(k, valid.length);
  const centres = new Float32Array(kk * 3);
  const first = valid[(rng() * valid.length) | 0];
  centres[0] = lab[first * 3];
  centres[1] = lab[first * 3 + 1];
  centres[2] = lab[first * 3 + 2];
  const d2 = new Float32Array(valid.length).fill(Infinity);
  for (let c = 1; c < kk; c++) {
    let total = 0;
    for (let vi = 0; vi < valid.length; vi++) {
      const i3 = valid[vi] * 3;
      const dl = lab[i3] - centres[(c - 1) * 3];
      const da = lab[i3 + 1] - centres[(c - 1) * 3 + 1];
      const db = lab[i3 + 2] - centres[(c - 1) * 3 + 2];
      const d = dl * dl + da * da + db * db;
      if (d < d2[vi]) d2[vi] = d;
      total += d2[vi];
    }
    let pick = rng() * total;
    let chosen = valid[valid.length - 1];
    for (let vi = 0; vi < valid.length; vi++) {
      pick -= d2[vi];
      if (pick <= 0) { chosen = valid[vi]; break; }
    }
    centres[c * 3] = lab[chosen * 3];
    centres[c * 3 + 1] = lab[chosen * 3 + 1];
    centres[c * 3 + 2] = lab[chosen * 3 + 2];
  }
  const labels = new Int32Array(n).fill(-1);
  const sum = new Float64Array(kk * 3);
  const cnt = new Float64Array(kk);
  for (let iter = 0; iter < 10; iter++) {
    sum.fill(0);
    cnt.fill(0);
    for (let vi = 0; vi < valid.length; vi++) {
      const i = valid[vi];
      let bestc = 0;
      let bestd = Infinity;
      for (let c = 0; c < kk; c++) {
        const dl = lab[i * 3] - centres[c * 3];
        const da = lab[i * 3 + 1] - centres[c * 3 + 1];
        const db = lab[i * 3 + 2] - centres[c * 3 + 2];
        const d = dl * dl + da * da + db * db;
        if (d < bestd) { bestd = d; bestc = c; }
      }
      labels[i] = bestc;
      sum[bestc * 3] += lab[i * 3];
      sum[bestc * 3 + 1] += lab[i * 3 + 1];
      sum[bestc * 3 + 2] += lab[i * 3 + 2];
      cnt[bestc]++;
    }
    for (let c = 0; c < kk; c++) {
      if (cnt[c] < 1) continue;
      centres[c * 3] = sum[c * 3] / cnt[c];
      centres[c * 3 + 1] = sum[c * 3 + 1] / cnt[c];
      centres[c * 3 + 2] = sum[c * 3 + 2] / cnt[c];
    }
  }
  return labels;
}

function segmentTarget(rgb, alpha, size, k, rng) {
  const labels = quantise(rgb, alpha, size, k, rng);
  const n = size * size;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const pixels = new Int32Array(n);
  const minArea = Math.max(3, MIN_REGION_FRACTION * n);
  const boardScale = BOARD / size;
  const regions = [];
  for (let start = 0; start < n; start++) {
    if (seen[start] || labels[start] < 0) continue;
    const lab = labels[start];
    let sp = 0;
    let count = 0;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp > 0) {
      const p = stack[--sp];
      pixels[count++] = p;
      const px = p % size;
      const py = (p / size) | 0;
      if (px > 0 && !seen[p - 1] && labels[p - 1] === lab) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (px < size - 1 && !seen[p + 1] && labels[p + 1] === lab) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (py > 0 && !seen[p - size] && labels[p - size] === lab) { seen[p - size] = 1; stack[sp++] = p - size; }
      if (py < size - 1 && !seen[p + size] && labels[p + size] === lab) { seen[p + size] = 1; stack[sp++] = p + size; }
    }
    if (count < minArea) continue;
    let sx = 0; let sy = 0;
    for (let i = 0; i < count; i++) {
      sx += pixels[i] % size;
      sy += (pixels[i] / size) | 0;
    }
    const cx = sx / count;
    const cy = sy / count;
    let u20 = 0; let u02 = 0; let u11 = 0;
    for (let i = 0; i < count; i++) {
      const dx = (pixels[i] % size) - cx;
      const dy = ((pixels[i] / size) | 0) - cy;
      u20 += dx * dx; u02 += dy * dy; u11 += dx * dy;
    }
    u20 /= count; u02 /= count; u11 /= count;
    const tr = u20 + u02;
    const det = u20 * u02 - u11 * u11;
    const disc = Math.max(0, tr * tr / 4 - det);
    const l1 = tr / 2 + Math.sqrt(disc);
    const l2 = tr / 2 - Math.sqrt(disc);
    const coverage = new Uint8Array(n);
    for (let i = 0; i < count; i++) coverage[pixels[i]] = 1;
    regions.push({
      coverage,
      count,
      area: count / n,
      x: (cx + 0.5) * boardScale,
      y: (cy + 0.5) * boardScale,
      rx: Math.sqrt(Math.max(l1, 0.25)) * boardScale,
      ry: Math.sqrt(Math.max(l2, 0.25)) * boardScale,
      theta: 0.5 * Math.atan2(2 * u11, u20 - u02),
      solidity: count / Math.max(1, 4 * Math.PI * Math.sqrt(Math.max(l1, 0.25) * Math.max(l2, 0.25))),
    });
  }
  regions.sort((a, b) => b.area - a.area);
  return regions;
}

// Compare the actual silhouette, including holes and reflected variants.
// Moments alone confuse letters, hearts and triangles with unrelated prefabs.
async function shortlistForRegion(region, allowed, res, opts, isCancelled) {
  const scored = [];
  const silhouetteScore = (cand) => {
    const t = setupTransform(cand, res);
    const level = LIB.levels[pickLevel(cand.sx, cand.sy, res)];
    const ms = level.size / SHAPE_BOX;
    let mass = 0, overlap = 0;
    for (let y = t.j0; y <= t.j1; y++) {
      const by = (y + 0.5) * t.sc - cand.y;
      for (let x = t.i0; x <= t.i1; x++) {
        const bx = (x + 0.5) * t.sc - cand.x;
        const ix = (t.cos * bx + t.sin * by) / cand.sx;
        const iy = (-t.sin * bx + t.cos * by) / cand.sy;
        const m = sampleMask(level, cand.shape, (ix + 128) * ms, (iy + 128) * ms);
        mass += m;
        overlap += m * region.coverage[y * res + x];
      }
    }
    return 2 * overlap / Math.max(1, mass + region.count);
  };
  for (let i = 0; i < allowed.length; i++) {
    if (isCancelled()) break;
    const idx = allowed[i];
    const d = LIB.desc[idx];
    if (d.fill < 1e-4) continue;
    for (const flip of opts.allowFlip ? [1, -1] : [1]) {
      for (const turn of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const cand = snapCand(placeOnRegion(idx, region, turn, flip), opts);
        const score = silhouetteScore(cand);
        scored.push({ cand, score });
      }
    }
    const yld = maybeYield();
    if (yld) await yld;
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  const finalists = scored.filter((entry) => {
    if (seen.has(entry.cand.shape)) return false;
    seen.add(entry.cand.shape); return true;
  }).slice(0, 32);
  // Resolve the rotation/stretch coupling that PCA alone cannot determine.
  for (const entry of finalists) {
    for (const strength of [4, 2, 1]) {
      for (let pass = 0; pass < 4; pass++) {
        let improved = false;
        for (const field of ['x', 'y', 'rot', 'sx', 'sy']) {
          const delta = field === 'rot' ? strength * Math.PI / 180
            : field === 'sx' || field === 'sy' ? strength * 0.025 : strength;
          for (const sign of [-1, 1]) {
            const cand = snapCand({ ...entry.cand, [field]: entry.cand[field] + delta * sign }, opts);
            const score = silhouetteScore(cand);
            if (score > entry.score) { entry.cand = cand; entry.score = score; improved = true; }
          }
        }
        if (!improved || isCancelled()) break;
        const yld = maybeYield(); if (yld) await yld;
      }
    }
    if (isCancelled()) break;
  }
  finalists.sort((a, b) => b.score - a.score);
  return finalists.slice(0, 16).map((s) => s.cand);
}

function placeOnRegion(shapeIdx, region, turn, flip = 1) {
  const d = LIB.desc[shapeIdx];
  const rot = region.theta - (flip < 0 ? -d.theta : d.theta) + turn;
  const sx = flip * region.rx / Math.max(d.rx * 128, 1e-3);
  const sy = region.ry / Math.max(d.ry * 128, 1e-3);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ccx = d.cx * 128;
  const ccy = d.cy * 128;
  return {
    shape: shapeIdx,
    x: region.x - (cos * sx * ccx - sin * sy * ccy),
    y: region.y - (sin * sx * ccx + cos * sy * ccy),
    rot,
    sx,
    sy,
  };
}

// Seed round pieces inside connected silhouettes. A multi-lobed shape such as
// foliage often needs several circles, not a single prefab fitted to its box.
function circleSeeds(region,res,shape) {
  if(shape<0 || region.count<12) return [];
  const dist=new Float32Array(res*res);
  for(let i=0;i<dist.length;i++) dist[i]=region.coverage[i]?res:0;
  for(let y=0;y<res;y++) for(let x=0;x<res;x++) {
    const i=y*res+x;
    if(!dist[i]) continue;
    dist[i]=Math.min(dist[i],x?dist[i-1]+1:1,y?dist[i-res]+1:1,x&&y?dist[i-res-1]+1.414:res);
  }
  for(let y=res-1;y>=0;y--) for(let x=res-1;x>=0;x--) {
    const i=y*res+x;
    if(!dist[i]) continue;
    dist[i]=Math.min(dist[i],x+1<res?dist[i+1]+1:1,y+1<res?dist[i+res]+1:1,x+1<res&&y+1<res?dist[i+res+1]+1.414:res);
  }
  const points=[];
  for(let i=0;i<dist.length;i++) if(dist[i]>1.5) points.push({x:i%res,y:(i/res)|0,r:dist[i]});
  points.sort((a,b)=>b.r-a.r);
  const selected=[],seeds=[],d=LIB.desc[shape],sc=BOARD/res;
  for(const p of points) {
    if(selected.some(q=>(p.x-q.x)**2+(p.y-q.y)**2<Math.max(p.r,q.r)**2)) continue;
    selected.push(p);
    for(const expand of [1,1.25]) for(const aspect of [0.75,1,1.33]) {
      const sx=p.r*sc*expand/(2*d.rx*128)*aspect;
      const sy=p.r*sc*expand/(2*d.ry*128);
      seeds.push({shape,x:(p.x+0.5)*sc-d.cx*128*sx,y:(p.y+0.5)*sc-d.cy*128*sy,rot:0,sx,sy});
    }
    if(selected.length>=3) break;
  }
  return seeds;
}

function residualCDF(st) {
  const n = st.res * st.res;
  const cdf = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const p3 = i * 3;
    let e = 0;
    let d = st.P[p3] - st.Tp[p3]; e += d * d;
    d = st.P[p3 + 1] - st.Tp[p3 + 1]; e += d * d;
    d = st.P[p3 + 2] - st.Tp[p3 + 2]; e += d * d;
    d = st.Pa[i] - st.Ta[i]; e += ALPHA_WEIGHT * d * d;
    acc += e * (st.W ? st.W[i] : 1) + 1e-6;
    cdf[i] = acc;
  }
  return cdf;
}

function sampleCDF(cdf, rng, res) {
  const target = rng() * cdf[cdf.length - 1];
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const sc = BOARD / res;
  return { x: ((lo % res) + 0.5) * sc, y: (((lo / res) | 0) + 0.5) * sc };
}

function mutate(c, temp, rng, opts, shapes) {
  const n = { shape: c.shape, x: c.x, y: c.y, rot: c.rot, sx: c.sx, sy: c.sy };
  const r = rng();
  if (r < 0.36) {
    n.x += gauss(rng) * 28 * temp;
    n.y += gauss(rng) * 28 * temp;
  } else if (r < 0.62) {
    n.rot += gauss(rng) * 0.5 * temp;
  } else if (r < 0.88) {
    const f = Math.exp(gauss(rng) * 0.28 * temp);
    n.sx *= f;
    n.sy *= opts.nonUniform ? Math.exp(gauss(rng) * 0.28 * temp) : f;
  } else if (r < 0.94 && opts.allowFlip && !LIB.desc[n.shape].symmetric) {
    n.sx = -n.sx;
  } else if (shapes && shapes.length > 1) {
    n.shape = shapes[(rng() * shapes.length) | 0];
  }
  return snapCand(n, opts);
}

function exportStack(stack) {
  return stack.map(({ cand, sol, protected: keep, sourceIndex }) => {
    const [h, s, v] = rgbToHsv(srgbDecode(sol.r), srgbDecode(sol.g), srgbDecode(sol.b));
    const layer = snapLayer({
      name: LIB.names[cand.shape],
      tab: LIB.tabs[cand.shape],
      x: cand.x,
      y: cand.y,
      rotate: cand.rot * 180 / Math.PI,
      hue: h,
      saturation: s,
      brightness: v,
      alpha: sol.opacity,
      scalex: cand.sx,
      scaley: cand.sy,
    });
    return keep ? { ...layer, sourceIndex } : layer;
  });
}

export function duplicateIndex(cand, stack) {
  for (let i = 0; i < stack.length; i++) {
    const other = stack[i].cand;
    if (other.shape !== cand.shape) continue;
    if (Math.abs(other.x - cand.x) > 6) continue;
    if (Math.abs(other.y - cand.y) > 6) continue;
    if (Math.sign(other.sx)!==Math.sign(cand.sx) || Math.sign(other.sy)!==Math.sign(cand.sy)) continue;
    const angle=Math.atan2(Math.sin(other.rot-cand.rot),Math.cos(other.rot-cand.rot));
    if(Math.abs(angle)>Math.PI/36) continue;
    if (Math.abs(Math.abs(other.sx) - Math.abs(cand.sx)) > 0.06) continue;
    if (Math.abs(Math.abs(other.sy) - Math.abs(cand.sy)) > 0.06) continue;
    return i;
  }
  return -1;
}

function indexByName(name) {
  for (let i = 0; i < LIB.count; i++) if (LIB.names[i] === name) return i;
  return -1;
}

async function refineStack(st, stack, opts, rng, endTime, isCancelled, report, allowed, seedGroups = []) {
  const res = st.res;
  const n = res * res;
  const N = stack.length;
  const S = new Float32Array(N * n);
  const A = new Float32Array(N * n * 3);
  const Aa = new Float32Array(N * n);
  const accS = new Float32Array(n);
  const accRGB = new Float32Array(n * 3);
  const accA = new Float32Array(n);
  const weight = new Float32Array(n);
  const view = { res, P: st.P, Pa: st.Pa, Tp: new Float32Array(n * 3), Ta: new Float32Array(n) };
  let lastError = totalError(st);
  let backup = stack.map((entry) => ({ ...entry, cand: { ...entry.cand } }));

  while (performance.now() < endTime && !isCancelled()) {
    // A saved full stack can replace a weak layer with a missing feature.
    // Rank cached source matches by the actual remaining error once per sweep;
    // all trials still include the layer's occlusion and must beat its current fit.
    const residualSeeds = opts.initialLayers?.length >= opts.layers
      ? seedGroups.map(({ coverage, seeds }) => {
        let error = 0;
        for (let p = 0; p < n; p++) if (coverage[p]) {
          const p3 = p * 3;
          error += (st.W ? st.W[p] : 1) * (
            (st.P[p3] - st.Tp[p3]) ** 2 + (st.P[p3 + 1] - st.Tp[p3 + 1]) ** 2
            + (st.P[p3 + 2] - st.Tp[p3 + 2]) ** 2
            + ALPHA_WEIGHT * (st.Pa[p] - st.Ta[p]) ** 2);
        }
        return { error, seeds };
      }).sort((a, b) => b.error - a.error).slice(0, 8).flatMap(group => group.seeds)
      : [];
    accS.fill(1);
    accRGB.fill(0);
    accA.fill(0);
    for (let i = N - 1; i >= 0; i--) {
      S.set(accS, i * n);
      A.set(accRGB, i * n * 3);
      Aa.set(accA, i * n);
      accumulateUnder(stack[i].cand, stack[i].sol, st, accRGB, accA, accS);
    }
    st.P.fill(0);
    st.Pa.fill(0);
    let ranOut = false;
    for (let i = 0; i < N; i++) {
      if (!ranOut && (performance.now() >= endTime || isCancelled())) ranOut = true;
      if (!ranOut && !stack[i].protected) {
        const so = i * n;
        const so3 = so * 3;
        for (let p = 0; p < n; p++) {
          const s = S[so + p];
          if (s < 0.05) { weight[p] = 0; continue; }
          weight[p] = s * s * (st.W ? st.W[p] : 1);
          const inv = 1 / s;
          const p3 = p * 3;
          view.Tp[p3] = (st.Tp[p3] - A[so3 + p3]) * inv;
          view.Tp[p3 + 1] = (st.Tp[p3 + 1] - A[so3 + p3 + 1]) * inv;
          view.Tp[p3 + 2] = (st.Tp[p3 + 2] - A[so3 + p3 + 2]) * inv;
          view.Ta[p] = (st.Ta[p] - Aa[so + p]) * inv;
        }
        let best = { cand: { ...stack[i].cand }, sol: scoreCandidate(stack[i].cand, view, weight) };
        if (best.sol) {
          const slice = Math.max(8, (endTime - performance.now()) / Math.max(1, N - i) * 0.45);
          const until = performance.now() + slice;
          // A full saved stack has no spare layers. Spend most of its refinement
          // time correcting the existing poses instead of scanning the catalog.
          const polish = opts.initialLayers?.length >= opts.layers;
          const replacementUntil = polish ? performance.now() + slice * 0.25 : until;
          // Explicit replacement trials avoid trapping a layer in an unrelated
          // prefab selected early in the greedy pass. Preserve the footprint
          // when the replacement asset has different transparent padding.
          if (!(i===0 && st.background)) {
            for (const seed of residualSeeds) {
              if (performance.now() >= replacementUntil || isCancelled()) break;
              const cand = snapCand({ ...seed }, opts);
              const sol = scoreCandidate(cand, view, weight);
              if (sol && sol.dE < best.sol.dE) best = { cand, sol };
              const yld = maybeYield(); if (yld) await yld;
            }
            const original={...best.cand}, old=LIB.desc[original.shape];
            for(const shape of allowed) {
              if(performance.now()>=replacementUntil || isCancelled()) break;
              const next=LIB.desc[shape];
              const replacement=snapCand({...original,shape,
                sx:original.sx*old.rx/Math.max(next.rx,0.001),
                sy:original.sy*old.ry/Math.max(next.ry,0.001)},opts);
              const sol=scoreCandidate(replacement,view,weight);
              if(sol && sol.dE<best.sol.dE) best={cand:replacement,sol};
              const yld=maybeYield(); if(yld) await yld;
            }
          }
          if (polish && !(i === 0 && st.background)) {
            for (const step of [4, 2, 1]) {
              const offsets = [
                { x: step }, { x: -step }, { y: step }, { y: -step },
                { rot: step * Math.PI / 180 }, { rot: -step * Math.PI / 180 },
                { sx: 0.025 * Math.sign(best.cand.sx) },
                { sx: -0.025 * Math.sign(best.cand.sx) },
                { sy: 0.025 * Math.sign(best.cand.sy) },
                { sy: -0.025 * Math.sign(best.cand.sy) },
              ];
              for (const offset of offsets) {
                if (performance.now() >= until || isCancelled()) break;
                const cand = { ...best.cand };
                for (const key of Object.keys(offset)) cand[key] += offset[key];
                const sol = scoreCandidate(snapCand(cand, opts), view, weight);
                if (sol && sol.dE < best.sol.dE) best = { cand, sol };
                const yld = maybeYield(); if (yld) await yld;
              }
            }
          }
          let temp = 0.4;
          while (performance.now() < until && !isCancelled() && !(i === 0 && st.background)) {
            const m = mutate(best.cand, temp, rng, opts, allowed);
            const sol = scoreCandidate(m, view, weight);
            if (sol && sol.dE < best.sol.dE) best = { cand: m, sol };
            temp *= 0.97;
            if (temp < 0.08) temp = 0.08;
            const yld = maybeYield();
            if (yld) await yld;
          }
          stack[i] = { ...stack[i], ...best };
        }
      }
      applyCandidate(stack[i].cand, stack[i].sol, st);
    }
    const err = totalError(st);
    if (err >= lastError) {
      for (let i = 0; i < N; i++) stack[i] = backup[i];
      st.P.fill(0);
      st.Pa.fill(0);
      for (let i = 0; i < N; i++) applyCandidate(stack[i].cand, stack[i].sol, st);
      return;
    }
    backup = stack.map((entry) => ({ ...entry, cand: { ...entry.cand } }));
    report({ phase: 'refine', layers: exportStack(stack), psnr: psnrOf(st), layer: N });
    if (ranOut || lastError - err < lastError * 0.0005) return;
    lastError = err;
  }
}

function strokeProposals(st,opts,allowed) {
  const res=st.res,sc=BOARD/res,points=[],dark=new Uint8Array(res*res);
  for(let p=0;p<dark.length;p++) {
    if(st.Ta[p]>.5&&Math.max(st.Tp[p*3],st.Tp[p*3+1],st.Tp[p*3+2])<.32) {
      dark[p]=1;
      if(Math.max(st.P[p*3],st.P[p*3+1],st.P[p*3+2])>.4) points.push({x:p%res+.5,y:Math.floor(p/res)+.5});
    }
  }
  const rectangle=indexByName('Rectangle Medium'),circle=indexByName('Full Circle'),seeds=[];
  if(rectangle>=0&&allowed.includes(rectangle)) {
    const lines=[];
    for(let angle=0;angle<180;angle+=5) {
      const rot=angle*Math.PI/180,c=Math.cos(rot),s=Math.sin(rot),bins=new Map();
      for(const p of points) {const d=Math.round(-s*p.x+c*p.y);bins.set(d,(bins.get(d)||0)+1);}
      for(const [d,votes] of bins) if(votes>=6) lines.push({rot,c,s,d,votes});
    }
    lines.sort((a,b)=>b.votes-a.votes);
    const desc=LIB.desc[rectangle],width=desc.rx*Math.sqrt(12)*128,height=desc.ry*Math.sqrt(12)*128;
    for(const line of lines.slice(0,128)) {
      const along=points.filter(p=>Math.abs(-line.s*p.x+line.c*p.y-line.d)<1.1).map(p=>line.c*p.x+line.s*p.y).sort((a,b)=>a-b);
      let start=0;
      for(let end=1;end<=along.length;end++) {
        if(end<along.length&&along[end]-along[end-1]<2.2) continue;
        const lo=along[start],hi=along[end-1],length=hi-lo;
        if(length>=6&&(end-start)/(length+1)>.55) {
          const mid=(hi+lo)/2,sx=(length+2)*sc/width,sy=2.2*sc/height;
          const x=(line.c*mid-line.s*line.d)*sc,y=(line.s*mid+line.c*line.d)*sc;
          const cand=snapCand({shape:rectangle,x:x-128*(line.c*sx*desc.cx-line.s*sy*desc.cy),y:y-128*(line.s*sx*desc.cx+line.c*sy*desc.cy),rot:line.rot,sx,sy},opts);
          if(!seeds.some(q=>Math.hypot(q.x-cand.x,q.y-cand.y)<5&&Math.abs(q.rot-cand.rot)<.18)) seeds.push(cand);
        }
        start=end;
      }
      if(seeds.length>=40) break;
    }
  }
  {
    const visited=new Uint8Array(dark.length),desc=LIB.desc[circle];
    for(let p=0;p<dark.length;p++) if(dark[p]&&!visited[p]) {
      const component=[p];visited[p]=1;
      for(let k=0;k<component.length;k++) {
        const q=component[k],x=q%res,y=Math.floor(q/res);
        for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
          const xx=x+dx,yy=y+dy,r=yy*res+xx;
          if(xx>=0&&xx<res&&yy>=0&&yy<res&&dark[r]&&!visited[r]) {visited[r]=1;component.push(r);}
        }
      }
      if(component.length<3) continue;
      const xs=component.map(q=>q%res),ys=component.map(q=>Math.floor(q/res));
      const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
      if(rectangle>=0&&allowed.includes(rectangle)&&component.length>=8&&component.length<250) {
        const cx=xs.reduce((a,b)=>a+b,0)/xs.length+.5,cy=ys.reduce((a,b)=>a+b,0)/ys.length+.5;
        let xx=0,xy=0,yy=0;
        for(const q of component) {const dx=q%res+.5-cx,dy=Math.floor(q/res)+.5-cy;xx+=dx*dx;xy+=dx*dy;yy+=dy*dy;}
        xx/=component.length;xy/=component.length;yy/=component.length;
        const rot=.5*Math.atan2(2*xy,xx-yy),c=Math.cos(rot),s=Math.sin(rot);
        const major=(xx+yy+Math.hypot(xx-yy,2*xy))/2,minor=(xx+yy-Math.hypot(xx-yy,2*xy))/2;
        if(major>minor*16&&minor<3&&component.some(q=>Math.max(st.P[q*3],st.P[q*3+1],st.P[q*3+2])>.4)) {
          const rd=LIB.desc[rectangle],sx=Math.sqrt(major+.1)*sc/(rd.rx*128),sy=Math.sqrt(minor+.2)*sc/(rd.ry*128);
          seeds.unshift(snapCand({shape:rectangle,x:cx*sc-128*(c*sx*rd.cx-s*sy*rd.cy),y:cy*sc-128*(s*sx*rd.cx+c*sy*rd.cy),rot,sx,sy},opts));
        }
      }
      if(circle<0||!allowed.includes(circle)||component.length>24) continue;
      if(Math.max(maxX-minX,maxY-minY)>7||!component.some(q=>Math.max(st.P[q*3],st.P[q*3+1],st.P[q*3+2])>.4)) continue;
      const sx=(maxX-minX+1)*sc/(desc.rx*Math.sqrt(12)*128),sy=(maxY-minY+1)*sc/(desc.ry*Math.sqrt(12)*128);
      seeds.push(snapCand({shape:circle,x:(minX+maxX+1)*sc/2-desc.cx*128*sx,y:(minY+maxY+1)*sc/2-desc.cy*128*sy,rot:0,sx,sy},opts));
    }
  }
  return {seeds:seeds.slice(0,64),dark};
}

export function matchedComponents(st) {
  const n=st.res*st.res,labels=new Int16Array(n).fill(-1),visited=new Uint8Array(n),groups=[];
  for(let p=0;p<n;p++) if(st.Ta[p]>.5) {
    const color=[st.Tp[p*3]/st.Ta[p],st.Tp[p*3+1]/st.Ta[p],st.Tp[p*3+2]/st.Ta[p]];
    const [h,s,v]=rgbToHsv(...color);
    labels[p]=v<.32?0:s<.25?(v<.5?1:2):3+Math.floor((h*360+22.5)/45)%8+(v<.45?8:0);
  }
  for(let p=0;p<n;p++) if(labels[p]>=0&&!visited[p]) {
    const component=[p],indices=[];visited[p]=1;
    for(let k=0;k<component.length;k++) {
      const q=component[k],x=q%st.res,y=Math.floor(q/st.res);
      let error=0;for(let c=0;c<3;c++) error+=(st.P[q*3+c]-st.Tp[q*3+c])**2;
      if(error<.06) indices.push({p:q,limit:Math.min(.06,error+.008)});
      for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const xx=x+dx,yy=y+dy,r=yy*st.res+xx;
        if(xx>=0&&xx<st.res&&yy>=0&&yy<st.res&&!visited[r]&&labels[r]===labels[p]) {visited[r]=1;component.push(r);}
      }
    }
    if(indices.length>=6) groups.push(indices);
  }
  return groups;
}

async function repairStrokes(st,stack,opts,endTime,isCancelled,report,allowed) {
  const n=st.res*st.res,N=stack.length,{seeds,dark}=strokeProposals(st,opts,allowed);
  if(!seeds.length) return;
  const anchorGroups=matchedComponents(st);
  // Small dark details get a turn without letting an existing matched source
  // component disappear. Color/pose of all unreplaced layers stay fixed.
  const oldWeight=st.W;st.W=oldWeight.map((w,p)=>dark[p]?w*8:w);
  for(let sweep=0;sweep<3;sweep++) {
    if(performance.now()>=endTime||isCancelled()) break;
    const upperS=new Float32Array(N*n),upperRGB=new Float32Array(N*n*3),upperAlpha=new Float32Array(N*n);
    const accS=new Float32Array(n).fill(1),accRGB=new Float32Array(n*3),accA=new Float32Array(n);
    for(let i=N-1;i>=0;i--) {
      upperS.set(accS,i*n);upperRGB.set(accRGB,i*n*3);upperAlpha.set(accA,i*n);
      accumulateUnder(stack[i].cand,stack[i].sol,st,accRGB,accA,accS);
    }
    const prefix={res:st.res,P:new Float32Array(n*3),Pa:new Float32Array(n)};
    const trial={res:st.res,P:new Float32Array(n*3),Pa:new Float32Array(n)};
    const painted=new Float32Array(n*3),alpha=new Float32Array(n);
    let best=null,bestError=totalError(st);
    for(let i=0;i<N;i++) {
      if(i>0&&!stack[i].protected) for(const cand of seeds) {
        if(performance.now()>=endTime||isCancelled()) break;
        const sol={r:.025,g:.025,b:.025,opacity:1,dE:0};
        trial.P.set(prefix.P);trial.Pa.set(prefix.Pa);applyCandidate(cand,sol,trial);
        let error=0;
        for(let p=0;p<n;p++) {
          const s=upperS[i*n+p],off=i*n*3+p*3;
          alpha[p]=upperAlpha[i*n+p]+s*trial.Pa[p];
          for(let c=0;c<3;c++) {painted[p*3+c]=upperRGB[off+c]+s*trial.P[p*3+c];error+=st.W[p]*(painted[p*3+c]-st.Tp[p*3+c])**2;}
          error+=st.W[p]*ALPHA_WEIGHT*(alpha[p]-st.Ta[p])**2;
        }
        if(error<bestError-.1) {
          const preserves=anchorGroups.every(indices=>{
            let matched=0;
            for(const {p,limit} of indices) {let d=0;for(let c=0;c<3;c++) d+=(painted[p*3+c]-st.Tp[p*3+c])**2;if(d<=limit) matched++;}
            return matched>=Math.ceil(indices.length*.9);
          });
          if(preserves) {bestError=error;best={i,cand,sol};}
        }
        const yld=maybeYield();if(yld) await yld;
      }
      applyCandidate(stack[i].cand,stack[i].sol,prefix);
    }
    if(!best) break;
    stack[best.i]={cand:best.cand,sol:best.sol};
    st.P.fill(0);st.Pa.fill(0);for(const entry of stack) applyCandidate(entry.cand,entry.sol,st);
    report({phase:'joint',layers:exportStack(stack),layer:N,psnr:psnrOf(st),pair:[best.i],after:bestError});
  }
  st.W=oldWeight;
}

export async function solveImage(job, report = () => {}, isCancelled = () => false) {
  if (!LIB) throw new Error('shape library is not loaded');
  const opts = job;
  const res = opts.workRes;
  const rng = mulberry32(opts.seed || 1);
  lastYield = performance.now();
  const st = {
    res,
    Tp: opts.Tp,
    Ta: opts.Ta,
    P: new Float32Array(res * res * 3),
    Pa: new Float32Array(res * res),
  };
  // High-contrast boundaries carry the features that make emblems recognizable.
  // Keep a nonzero weight everywhere, but give eyes, text and outlines more influence.
  st.W = new Float32Array(res * res).fill(1);
  for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
    const i = y * res + x;
    let contrast = 0;
    for (const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const xx = x+dx, yy=y+dy;
      if (xx<0 || yy<0 || xx>=res || yy>=res) continue;
      const j=yy*res+xx;
      let difference = Math.abs(st.Ta[i]-st.Ta[j]);
      for(let c=0;c<3;c++) difference += Math.abs(st.Tp[i*3+c]-st.Tp[j*3+c])/3;
      contrast=Math.max(contrast,difference);
    }
    st.W[i] = 1 + 4 * Math.min(1,contrast);
  }
  const allowed = [];
  for (let i = 0; i < LIB.count; i++) if (!opts.allowed || opts.allowed[i]) allowed.push(i);
  if (allowed.length === 0) return { layers: [], psnr: 0, seed: opts.seed || 1 };

  const straight = new Float32Array(res * res * 3);
  for (let i = 0; i < res * res; i++) {
    const a = Math.max(st.Ta[i], 1e-4);
    straight[i * 3] = st.Tp[i * 3] / a;
    straight[i * 3 + 1] = st.Tp[i * 3 + 1] / a;
    straight[i * 3 + 2] = st.Tp[i * 3 + 2] / a;
  }
  const regions = segmentTarget(straight, st.Ta, res, opts.clusters || 10, rng);
  const colorCounts=new Map();
  for(let i=0;i<st.Ta.length;i++) if(st.Ta[i]>0.5) {
    const key=((straight[i*3]*7)|0)*64+((straight[i*3+1]*7)|0)*8+((straight[i*3+2]*7)|0);
    colorCounts.set(key,(colorCounts.get(key)||0)+1);
  }
  const majorColors=[...colorCounts.values()].filter(n=>n>res*res*0.02).length;
  const darkRegions=regions.filter(region=>{
    let brightness=0;
    for(let i=0;i<region.coverage.length;i++) if(region.coverage[i]) brightness+=straight[i*3]+straight[i*3+1]+straight[i*3+2];
    return region.area>0.0006 && brightness/region.count<0.3;
  }).length;
  const detailMode=majorColors>6 || darkRegions>6 || regions.filter(r=>r.area>0.02).length>8;
  report({ phase: 'match', layers: [], psnr: 0, layer: 0 });
  const shortlists = [];
  for (const region of regions.slice(0, 96)) {
    shortlists.push(await shortlistForRegion(region, allowed, res, opts, isCancelled));
    report({ phase: 'match', layers: [], psnr: 0, layer: 0,
      matched: shortlists.length, regions: Math.min(regions.length, 96) });
  }
  const circles=regions.slice(0,96).map(region=>circleSeeds(region,res,indexByName('Full Circle')));
  const seedGroups = regions.slice(0, shortlists.length).map((region, i) => ({
    coverage: region.coverage,
    seeds: [...shortlists[i].slice(0, 3), ...circles[i].slice(0, 1)],
  }));

  const bigNames = ['Square Full', 'Full Circle', 'Round Square', 'Rectangle Medium', 'Circle 02', 'Box', 'Disk'];
  const bigShapes = bigNames.map(indexByName).filter((i) => i >= 0 && (!opts.allowed || opts.allowed[i]));

  const t0 = performance.now();
  const greedyMs = opts.timeBudgetMs * (opts.refine === false ? 1 : 0.62);
  // The first layer tries every shape, so it gets a larger slice of the budget.
  // Later layers share what is left instead of being cancelled by that sweep.
  const firstSlice = Math.min(greedyMs * 0.3, 2500);
  const laterSlice = (greedyMs - firstSlice) / Math.max(1, opts.layers - 1);
  const stack = [];
  for (const [sourceIndex, layer] of (opts.initialLayers || []).slice(0,opts.layers).entries()) {
    const shape=indexByName(layer.name);
    if(shape<0) continue;
    const pose={shape,x:layer.x,y:layer.y,rot:layer.rotate*Math.PI/180,sx:layer.scalex,sy:layer.scaley};
    const cand=layer.protected ? pose : snapCand(pose,opts);
    const sol={r:layer.r,g:layer.g,b:layer.b,opacity:layer.alpha,dE:0};
    stack.push({cand,sol, ...(layer.protected ? { protected: true, sourceIndex } : {})}); applyCandidate(cand,sol,st);
  }
  const opaque = st.Ta.every(a=>a>0.98);
  const square = indexByName('Square Full');
  if (!stack.length && opaque && square>=0) {
    const cand=snapCand({shape:square,x:150,y:150,rot:0,sx:2.4,sy:2.4},opts);
    const sol=scoreCandidate(cand,st,null);
    if(sol) { stack.push({cand,sol}); applyCandidate(cand,sol,st); st.background=true; }
  } else if (stack.length && opaque && stack[0].cand.shape===square
    && Math.abs(stack[0].cand.sx)>1.5 && Math.abs(stack[0].cand.sy)>1.5) st.background=true;
  if (stack.length && opts.refine !== false && !isCancelled()) {
    await refineStack(st, stack, opts, rng, performance.now()+opts.timeBudgetMs*0.45,isCancelled,report,allowed,seedGroups);
  }
  const randomSeeds = opts.randomSeeds ?? 64;

  const useful = allowed.filter(s => LIB.tabs[s] === 'tools' || LIB.tabs[s] === 'type');
  for (let layer = stack.length; layer < opts.layers; layer++) {
    if (isCancelled() || performance.now() > t0 + greedyMs) break;
    if(stack.length && totalError(st)/(res*res*5)<0.00015) break;
    const deadline = layer === 0 ? t0 + firstSlice : Math.min(t0 + greedyMs, performance.now() + laterSlice);
    const cdf = residualCDF(st);
    const pool = [];
    // Re-rank regions by remaining error: eyes, strokes and letters get their
    // turn once the sky and other broad fills have been painted.
    const priorities = regions.slice(0, shortlists.length).map((region, ri) => {
      let error = 0;
      for (let i = 0; i < region.coverage.length; i++) if (region.coverage[i]) {
        const p = i * 3;
        error += st.W[i] * ((st.P[p] - st.Tp[p]) ** 2 + (st.P[p+1] - st.Tp[p+1]) ** 2 + (st.P[p+2] - st.Tp[p+2]) ** 2
          + ALPHA_WEIGHT * (st.Pa[i] - st.Ta[i]) ** 2);
      }
      return { ri, error };
    }).sort((a,b) => b.error - a.error);
    const regionLimit = 16;
    const shapeLimit = 5;
    for (const { ri } of priorities.slice(0, regionLimit)) {
      const sl = shortlists[ri];
      for (let s = 0; s < sl.length && s < shapeLimit; s++) {
        pool.push({ ...sl[s] });
      }
      for(const cand of circles[ri]) pool.push(snapCand({...cand},opts));
    }
    if (layer < 3) {
      for (let s = 0; s < bigShapes.length; s++) {
        for (const k of [1.15, 1.7, 2.4]) {
          pool.push(snapCand({ shape: bigShapes[s], x: 150, y: 150, rot: 0, sx: k, sy: k }, opts));
        }
      }
    }
    // The back layer tries every allowed shape on the largest region, so a
    // prefab (a skull, a letter, a weapon) can win when it actually fits.
    // It is scored after the moment shortlist and the big fills, and the
    // deadline stops the sweep if the budget is gone.
    if (layer === 0) {
      const anchor = regions[0];
      if (anchor) {
        for (let s = 0; s < allowed.length; s++) {
          pool.push(snapCand(placeOnRegion(allowed[s], anchor, 0), opts));
        }
      }
    }
    for (let i = 0; i < randomSeeds; i++) {
      const p = sampleCDF(cdf, rng, res);
      const choices = useful.length && rng() < 0.8 ? useful : allowed;
      const shape = choices[(rng() * choices.length) | 0];
      const mag = Math.exp(Math.log(0.1) + rng() * (Math.log(2.6) - Math.log(0.1)));
      pool.push(snapCand({
        shape,
        x: p.x + gauss(rng) * 10,
        y: p.y + gauss(rng) * 10,
        rot: rng() * Math.PI * 2,
        sx: mag,
        sy: mag * (opts.nonUniform ? Math.exp(gauss(rng) * 0.25) : 1),
      }, opts));
    }

    let ranked = [];
    for (let i = 0; i < pool.length; i++) {
      if (performance.now() > deadline - 30) break;
      const sol = scoreCandidate(pool[i], st, null);
      if (sol) ranked.push({ cand: pool[i], sol });
      if ((i & 31) === 0) {
        const yld = maybeYield();
        if (yld) await yld;
        if (isCancelled()) break;
      }
    }
    if (ranked.length === 0) break;
    ranked.sort((a, b) => a.sol.dE - b.sol.dE);
    ranked = ranked.slice(0, 5);
    let temp = 1;
    let climbs = 0;
    while ((performance.now() < deadline || climbs < 6) && !isCancelled()) {
      climbs++;
      for (let i = 0; i < ranked.length; i++) {
        const entry = ranked[i];
        const m = mutate(entry.cand, temp, rng, opts, allowed);
        const sol = scoreCandidate(m, st, null);
        if (sol && sol.dE < entry.sol.dE) {
          entry.cand = m;
          entry.sol = sol;
        }
      }
      temp *= 0.985;
      if (temp < 0.12) temp = 0.12;
      const yld = maybeYield();
      if (yld) await yld;
    }
    ranked.sort((a, b) => a.sol.dE - b.sol.dE);
    let winner = null;
    let recolored = false;
    for (let k = 0; k < ranked.length; k++) {
      const entry = ranked[k];
      if (entry.sol.dE > -0.02) break;
      const dup = duplicateIndex(entry.cand, stack);
      if (dup >= 0 && stack[dup].protected) continue;
      if (dup < 0) { winner = entry; break; }
      const old = stack[dup].sol;
      const dr = old.r - entry.sol.r;
      const dg = old.g - entry.sol.g;
      const db = old.b - entry.sol.b;
      // Same shape on top of itself only changes the colour. Keep one layer.
      if (dr * dr + dg * dg + db * db > 0.004) {
        const before=totalError(st);
        stack[dup].sol = entry.sol;
        st.P.fill(0);
        st.Pa.fill(0);
        for (let s = 0; s < stack.length; s++) applyCandidate(stack[s].cand, stack[s].sol, st);
        if(totalError(st)<before) { recolored = true; break; }
        stack[dup].sol=old;
        st.P.fill(0); st.Pa.fill(0);
        for(const item of stack) applyCandidate(item.cand,item.sol,st);
      }
    }
    if (recolored) continue;
    if (!winner) break;
    const errNow = totalError(st);
    // Stop once a new shape barely changes what's left. Otherwise the last
    // layers chase speckle with shapes that do not read as part of the picture.
    if (stack.length >= 3 && -winner.sol.dE < (detailMode
      ? Math.max(0.025,errNow*0.0003) : Math.max(1.5,errNow*0.025))) break;
    applyCandidate(winner.cand, winner.sol, st);
    stack.push(winner);
    report({ phase: 'greedy', layers: exportStack(stack), psnr: psnrOf(st), layer: stack.length });
  }

  if (opts.refine !== false && stack.length > 0 && !isCancelled()) {
    if(opts.initialLayers?.length>=opts.layers && opts.joint!==false) {
      await repairStrokes(st,stack,opts,t0+opts.timeBudgetMs,isCancelled,report,allowed,seedGroups);
    } else await refineStack(st, stack, opts, rng, t0 + opts.timeBudgetMs, isCancelled, report, allowed,seedGroups);
  }
  // Remove hidden/redundant detail stamps within a small total pixel-loss allowance.
  // A manual guide should not spend layers on subpixel edge corrections.
  const allowance = totalError(st) + res * res * 5 * (opts.pruneTolerance ?? (detailMode?0.000005:0.00035));
  while (stack.length > 1 && !isCancelled()) {
    let remove = -1, lowest = Infinity;
    for (let i = 0; i < stack.length; i++) {
      if (stack[i].protected) continue;
      st.P.fill(0); st.Pa.fill(0);
      for (let j = 0; j < stack.length; j++) if (j !== i) applyCandidate(stack[j].cand, stack[j].sol, st);
      const error = totalError(st);
      if (error < lowest) { lowest = error; remove = i; }
    }
    if (lowest > allowance) break;
    stack.splice(remove, 1);
    const yld = maybeYield(); if (yld) await yld;
  }
  st.P.fill(0); st.Pa.fill(0);
  for (const entry of stack) applyCandidate(entry.cand, entry.sol, st);
  return { layers: exportStack(stack), psnr: psnrOf(st), seed: opts.seed || 1 };
}
