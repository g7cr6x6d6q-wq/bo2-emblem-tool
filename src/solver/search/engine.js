// Matching-pursuit fitter. Each pass picks the shape, placement, colour, and
// opacity that most reduce squared error against the target, then a refine
// pass re-fits every layer now that the layers above it are known.
//
// Geometry matches docs/js/editor.js: translate, then rotate, then scale, then
// draw the 256px shape centred. Colour inside the loop is straight sRGB.
// Exported layers store the editor's linear hue / saturation / brightness.

import { BOARD, SHAPE_BOX, rgbToHsv, srgbDecode, snapLayer } from './color.js';
import { findDisc } from './disc.js';
import { detectFlatScene, foliageRegion } from './flatScene.js';
import { figureRegion, sunRegions, componentRegion, circleOnArc, componentBox, connectedRegions, splitCoverage, longestStroke } from './figureRegions.js';

const ALPHA_WEIGHT = 2;
const OPACITIES = [1, 0.9, 0.75, 0.6, 0.45, 0.3, 0.2, 0.1, 0.05, 0.02];
const PERCENT_OPACITIES = Array.from({length:100}, (_,i)=>(100-i)/100);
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
  const minScale=opts.minScale??MIN_SCALE;
  const lim = (v) => {
    const sign = Math.sign(v) || 1;
    const a = Math.abs(v);
    return sign * (a < minScale ? minScale : a > MAX_SCALE ? MAX_SCALE : a);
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
    return sign * Math.max(minScale, Math.round(Math.abs(v) / 0.025) * 0.025);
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
  let maskMass=0,fieldMass=0;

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
      if(st.scene){maskMass+=m;fieldMass+=m*(st.scene.skyMask[idx]+st.scene.groundMask[idx]);}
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
  // Foreground silhouettes may cross an antialiased edge, but cannot use broad
  // patches in the source background to lower average error.
  if(st.scene&&fieldMass>maskMass*.2)return null;

  let bestE = -1e-6;
  let bestA = 0;
  let bR = 0;
  let bG = 0;
  let bB = 0;
  const opacities = st.precision ? PERCENT_OPACITIES : OPACITIES;
  for (let k = 0; k < opacities.length; k++) {
    const a = opacities[k];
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
    if (!st.precision) dE += Math.abs(dE) * 0.02 * (1 - a);
    if (dE < bestE) {
      bestE = dE;
      bestA = a;
      bR = cr;
      bG = cg;
      bB = cb;
    }
  }
  if (bestA === 0) return null;
  if(st.scene) {
    const rgb=[bR,bG,bB],distance=other=>rgb.reduce((sum,v,c)=>sum+(v-other[c])**2,0);
    if(distance(st.scene.sky)<.025||distance(st.scene.ground)<.025)return null;
    if(st.scene.bush&&distance(st.scene.bush.rgb)<.025) {
      const mask=entryMask({cand},st.res);let mass=0,overlap=0;
      for(let p=0;p<mask.length;p++){mass+=mask[p];overlap+=mask[p]*st.scene.bush.coverage[p];}
      if(overlap>mass*.35)return null;
    }
  }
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
  // Scale the edge threshold with coverage for translucent PNG artwork.
  let peak = 0;
  for (let i=0; i<n; i++) peak=Math.max(peak,alpha[i]);
  for (let i = 0; i < n; i++) {
    if (alpha[i] <= peak*0.35) continue;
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
        if(opts.visibleMask&&!opts.visibleMask[y*res+x])continue;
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
        const cand = snapCand(placeOnRegion(idx, region, turn, flip, opts.nativeAxes), opts);
        const score = silhouetteScore(cand);
        scored.push({ cand, score });
        if(opts.visibleMask) {
          const box=regionBounds(region.coverage,res),native=nativeBounds(idx);
          const quarter=Math.abs(Math.sin(turn))>.707;
          for(const stretch of [1,1.25,1.5]) {
            const w=box.width,h=box.height*stretch;
            const sx=flip*(quarter?h:w)/(native.width),sy=(quarter?w:h)/(native.height);
            const cos=Math.cos(turn),sin=Math.sin(turn);
            const pose=snapCand({shape:idx,x:box.x-(cos*sx*native.x-sin*sy*native.y),
              y:box.top+h/2-(sin*sx*native.x+cos*sy*native.y),rot:turn,sx,sy},opts);
            scored.push({cand:pose,score:silhouetteScore(pose)});
          }
        }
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

function placeOnRegion(shapeIdx, region, turn, flip = 1, nativeAxes = false) {
  const d = LIB.desc[shapeIdx];
  const rot = region.theta - (flip < 0 ? -d.theta : d.theta) + turn;
  const vertical=nativeAxes&&Math.abs(Math.sin(d.theta))>.707;
  const sx = flip * (vertical?region.ry:region.rx) / Math.max((vertical?d.ry:d.rx) * 128, 1e-3);
  const sy = (vertical?region.rx:region.ry) / Math.max((vertical?d.rx:d.ry) * 128, 1e-3);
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
  return stack.map(({ cand, sol, protected: keep, sourceIndex, sceneRole, componentRole }) => {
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
    return { ...layer, ...(keep || sourceIndex!==undefined ? {sourceIndex}:{}), ...(sceneRole?{sceneRole}:{}), ...(componentRole?{componentRole}:{}) };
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
  const view = { res, P: st.P, Pa: st.Pa, Tp: new Float32Array(n * 3), Ta: new Float32Array(n),scene:st.scene, precision:st.precision };
  let lastError = totalError(st);
  let backup = stack.map((entry) => ({ ...entry, cand: { ...entry.cand } }));

  let passes = 0;
  while (performance.now() < endTime && !isCancelled() && passes++ < (opts.maxPasses ?? Infinity)) {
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
      if (!ranOut && !stack[i].protected && !stack[i].sceneRole && !stack[i].componentRole) {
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
          const until = st.precision ? endTime : performance.now() + slice;
          // A full saved stack has no spare layers. Spend most of its refinement
          // time correcting the existing poses instead of scanning the catalog.
          const polish = st.precision || opts.initialLayers?.length >= opts.layers;
          const replacementUntil = polish ? performance.now() + slice * 0.25 : until;
          // Explicit replacement trials avoid trapping a layer in an unrelated
          // prefab selected early in the greedy pass. Preserve the footprint
          // when the replacement asset has different transparent padding.
          if (!st.precision && !(i===0 && st.background)) {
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
            for (const step of (st.precision ? (passes === 1 ? [2, 1] : [1]) : [4, 2, 1])) {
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
          while (!st.precision && performance.now() < until && !isCancelled() && !(i === 0 && st.background)) {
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
    report({ phase: st.precision ? 'polish' : 'refine', layers: exportStack(stack), psnr: psnrOf(st), layer: N });
    if (ranOut || lastError - err < lastError * 0.0005) return;
    lastError = err;
  }
}

async function panelRegions(st,deadline,isCancelled) {
  // Four supported straight edges identify a framed pale panel even when its
  // outline touches a neighboring figure. A component's bounding box cannot.
  const {res,Tp,Ta}=st,n=res*res,dark=new Uint8Array(n),seen=new Uint8Array(n),panels=[];
  for(let p=0;p<n;p++) dark[p]=Ta[p]>.98&&Math.max(Tp[p*3],Tp[p*3+1],Tp[p*3+2])<.32;
  for(let p=0;p<n;p++) if(dark[p]&&!seen[p]) {
    if(performance.now()>deadline||isCancelled())break;
    const points=[p];seen[p]=1;
    for(let k=0;k<points.length;k++) {
      const q=points[k],x=q%res,y=Math.floor(q/res);
      for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
        const xx=x+dx,yy=y+dy,r=yy*res+xx;
        if(xx>=0&&xx<res&&yy>=0&&yy<res&&dark[r]&&!seen[r]) {seen[r]=1;points.push(r);}
      }
    }
    if(points.length<20||points.length>n*.2) continue;
    let best=null;
    for(let angle=0;angle<180;angle+=3) {
      if(performance.now()>deadline||isCancelled())break;
      const rot=angle*Math.PI/180,c=Math.cos(rot),s=Math.sin(rot);
      const projected=points.map(q=>{const x=q%res+.5,y=Math.floor(q/res)+.5;return [c*x+s*y,-s*x+c*y];});
      const peaks=axis=>{
        const bins=new Map();for(const q of projected){const v=Math.round(q[axis]);bins.set(v,(bins.get(v)||0)+1);}
        const found=[];for(const [v,count] of [...bins].sort((a,b)=>b[1]-a[1]))if(count>=6&&!found.some(q=>Math.abs(q-v)<3)){found.push(v);if(found.length===6)break;}
        return found.sort((a,b)=>a-b);
      };
      const xs=peaks(0),ys=peaks(1);
      for(let a=0;a<xs.length;a++)for(let b=a+1;b<xs.length;b++)for(let d=0;d<ys.length;d++)for(let e=d+1;e<ys.length;e++) {
        const x0=xs[a],x1=xs[b],y0=ys[d],y1=ys[e],w=x1-x0+1,h=y1-y0+1,area=w*h;
        if(w<12||h<12||area<n*.006)continue;
        const sides=[0,0,0,0];let mass=0;
        for(const [xx,yy] of projected){if(xx>=x0-1&&xx<=x1+1&&yy>=y0-1&&yy<=y1+1)mass++;if(yy>=y0-1&&yy<=y1+1){if(Math.abs(xx-x0)<.8)sides[0]++;if(Math.abs(xx-x1)<.8)sides[1]++;}if(xx>=x0-1&&xx<=x1+1){if(Math.abs(yy-y0)<.8)sides[2]++;if(Math.abs(yy-y1)<.8)sides[3]++;}}
        const support=[sides[0]/h,sides[1]/h,sides[2]/w,sides[3]/w];
        if(Math.min(...support)<.5||mass/area>.5)continue;
        const quality=support.reduce((sum,v)=>sum+Math.min(v,1),0);
        if(!best||quality>best.quality)best={rot,c,s,x0,y0,x1,y1,w,h,area,quality};
      }
      const yld=maybeYield();if(yld)await yld;
    }
    if(!best) continue;
    const cx=(best.x0+best.x1)/2,cy=(best.y0+best.y1)/2;
    let white=0,inside=0,sum=[0,0,0];
    for(let q=0;q<n;q++) {
      const x=q%res+.5,y=Math.floor(q/res)+.5,xx=best.c*x+best.s*y,yy=-best.s*x+best.c*y;
      if(xx<best.x0+1||xx>best.x1-1||yy<best.y0+1||yy>best.y1-1) continue;
      inside++;const rgb=[Tp[q*3],Tp[q*3+1],Tp[q*3+2]];
      if(Math.min(...rgb)>.5&&Math.max(...rgb)-Math.min(...rgb)<.16) {white++;for(let c=0;c<3;c++)sum[c]+=rgb[c];}
    }
    if(white<inside*.4) continue;
    panels.push({x:(best.c*cx-best.s*cy)*BOARD/res,y:(best.s*cx+best.c*cy)*BOARD/res,
      rot:best.rot,w:best.w*BOARD/res,h:best.h*BOARD/res,rgb:sum.map(v=>v/white)});
    if(panels.length>=8)break;
  }
  return panels;
}

function rectangleOnPanel(shape,panel,border,opts) {
  // PCA radii describe principal axes; stretch must use the asset's native X/Y.
  const d=LIB.desc[shape],nx=Math.hypot(d.rx*Math.cos(d.theta),d.ry*Math.sin(d.theta)),ny=Math.hypot(d.rx*Math.sin(d.theta),d.ry*Math.cos(d.theta));
  const sx=(panel.w-2*border)/(nx*Math.sqrt(12)*128),sy=(panel.h-2*border)/(ny*Math.sqrt(12)*128),c=Math.cos(panel.rot),s=Math.sin(panel.rot);
  return snapCand({shape,x:panel.x-128*(c*sx*d.cx-s*sy*d.cy),y:panel.y-128*(s*sx*d.cx+c*sy*d.cy),rot:panel.rot,sx,sy},opts);
}

async function repairPanels(st,stack,opts,allowed,isCancelled,report) {
  const deadline=performance.now()+Math.min(5000,opts.timeBudgetMs*.15);
  const n=st.res*st.res,panels=await panelRegions(st,deadline,isCancelled),shapes=['Square Full','Rectangle Medium'].map(indexByName).filter(s=>s>=0&&allowed.includes(s));
  const originalWeight=st.W;st.W=originalWeight.map((w,p)=>Math.max(st.Tp[p*3],st.Tp[p*3+1],st.Tp[p*3+2])<.32?w*8:w);
  const baselineError=totalError(st);
  let best=null,bestError=baselineError;
  const fine={...opts,minScale:.025};
  for(const panel of panels) {
    const overlap=[];
    for(let i=1;i<stack.length;i++) {
      const e=stack[i],rgb=[e.sol.r,e.sol.g,e.sol.b];
      if(e.protected||e.componentRole||e.sol.opacity<.5||Math.min(...rgb)<.6||Math.max(...rgb)-Math.min(...rgb)>.18) continue;
      const mask={res:st.res,P:new Float32Array(n*3),Pa:new Float32Array(n)};applyCandidate(e.cand,{r:1,g:1,b:1,opacity:1},mask);
      let mass=0,inside=0,c=Math.cos(panel.rot),s=Math.sin(panel.rot);
      for(let p=0;p<n;p++) if(mask.Pa[p]>.01) {const dx=(p%st.res+.5)*BOARD/st.res-panel.x,dy=(Math.floor(p/st.res)+.5)*BOARD/st.res-panel.y;mass+=mask.Pa[p];if(Math.abs(c*dx+s*dy)<panel.w/2+2&&Math.abs(-s*dx+c*dy)<panel.h/2+2)inside+=mask.Pa[p];}
      if(inside>mass*.5&&inside>3)overlap.push({i,fraction:inside/mass});
    }
    const groups=[];for(let a=0;a<overlap.length;a++)for(let b=a+1;b<overlap.length;b++)groups.push([overlap[a].i,overlap[b].i]);
    // Preserve already-matched pale content outside the rebuilt panel.
    const anchors=[];
    for(let p=0;p<n;p++) {
      const rgb=[st.Tp[p*3],st.Tp[p*3+1],st.Tp[p*3+2]],dx=(p%st.res+.5)*BOARD/st.res-panel.x,dy=(Math.floor(p/st.res)+.5)*BOARD/st.res-panel.y,c=Math.cos(panel.rot),s=Math.sin(panel.rot);
      if(Math.abs(c*dx+s*dy)<panel.w/2+2&&Math.abs(-s*dx+c*dy)<panel.h/2+2)continue;
      let error=0;for(let c=0;c<3;c++)error+=(st.P[p*3+c]-rgb[c])**2;
      if(Math.min(...rgb)>.5&&Math.max(...rgb)-Math.min(...rgb)<.16&&error<.025)anchors.push({p,limit:error+.01});
    }
    for(const group of groups) {
    // Freeze every other layer. Compose the new pair between the exact lower
    // prefix and upper occlusion buffers, then score the whole reconstruction.
    const first=group[0],prefix={res:st.res,P:new Float32Array(n*3),Pa:new Float32Array(n)},A=new Float32Array(n*3),Aa=new Float32Array(n),S=new Float32Array(n).fill(1);
    for(let i=0;i<first;i++)applyCandidate(stack[i].cand,stack[i].sol,prefix);
    for(let i=stack.length-1;i>=first;i--)if(!group.includes(i))accumulateUnder(stack[i].cand,stack[i].sol,st,A,Aa,S);
    const trial={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)};
    search: for(const dx of [-2,0,2])for(const dy of [-2,0,2])for(const turn of [-2,0,2])for(const outer of shapes)for(const inner of shapes)for(const border of [1,2,3,4]) {
      if(isCancelled()||performance.now()>deadline)break search;
      const pose={...panel,x:panel.x+dx,y:panel.y+dy,rot:panel.rot+turn*Math.PI/180};
      const entries=[{cand:rectangleOnPanel(outer,pose,0,fine),sol:{r:.025,g:.025,b:.025,opacity:1,dE:0}},
        {cand:rectangleOnPanel(inner,pose,border,fine),sol:{r:panel.rgb[0],g:panel.rgb[1],b:panel.rgb[2],opacity:1,dE:0}}];
      trial.P.set(prefix.P);trial.Pa.set(prefix.Pa);for(const e of entries)applyCandidate(e.cand,e.sol,trial);
      for(let p=0;p<n;p++) {trial.Pa[p]=Aa[p]+S[p]*trial.Pa[p];for(let c=0;c<3;c++)trial.P[p*3+c]=A[p*3+c]+S[p]*trial.P[p*3+c];}
      let lost=0;for(const {p,limit} of anchors){let error=0;for(let c=0;c<3;c++)error+=(trial.P[p*3+c]-st.Tp[p*3+c])**2;if(error>limit)lost++;}
      if(lost>Math.max(1,anchors.length*.005))continue;
      const error=totalError(trial);
      if(error<bestError) {bestError=error;best={group,first,entries};}
      const yld=maybeYield();if(yld)await yld;
    }
    }
  }
  const accepted=!!best&&bestError<baselineError*.98&&!isCancelled();
  if(accepted) {
    const next=stack.filter((_,i)=>!best.group.includes(i));next.splice(best.first,0,...best.entries);stack.splice(0,stack.length,...next);
    st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);
    report({phase:'joint',layers:exportStack(stack),layer:stack.length,psnr:psnrOf(st),pair:best.group,after:bestError});
  }
  st.W=originalWeight;
  return accepted;
}

function importEntries(layers) {
  return layers.map((layer,sourceIndex)=>({
    cand:{shape:indexByName(layer.name),x:layer.x,y:layer.y,rot:layer.rotate*Math.PI/180,sx:layer.scalex,sy:layer.scaley},
    sol:{r:layer.r,g:layer.g,b:layer.b,opacity:layer.alpha,dE:0},sourceIndex,
    ...(layer.protected?{protected:true}:{}),...(layer.sceneRole?{sceneRole:layer.sceneRole}:{}),...(layer.componentRole?{componentRole:layer.componentRole}:{}),
  })).filter(e=>e.cand.shape>=0);
}

function nativeBounds(shape) {
  const {size,data}=LIB.levels[0];let x0=size,y0=size,x1=0,y1=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(data[shape*size*size+y*size+x]>.5){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  const unit=256/size;
  return {x:((x0+x1+1)/2-size/2)*unit,y:((y0+y1+1)/2-size/2)*unit,width:(x1-x0+1)*unit,height:(y1-y0+1)*unit};
}

function regionBounds(coverage,res) {
  let x0=res,y0=res,x1=0,y1=0;
  for(let p=0;p<coverage.length;p++)if(coverage[p]){const x=p%res,y=Math.floor(p/res);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
  const scale=300/res;
  return {x:(x0+x1+1)/2*scale,top:y0*scale,width:(x1-x0+1)*scale,height:(y1-y0+1)*scale};
}

function entryMask(entry,res) {
  const scratch={res,P:new Float32Array(res*res*3),Pa:new Float32Array(res*res)};
  applyCandidate(entry.cand,{r:1,g:1,b:1,opacity:1},scratch);
  return scratch.Pa;
}

function flatRectangle(shape,left,top,width,height,rgb,role,opts) {
  const bounds=nativeBounds(shape),sx=width/bounds.width,sy=height/bounds.height;
  // Center the native opaque bounds, including transparent padding.
  const cand=snapCand({shape,x:left+width/2-bounds.x*sx,
    y:top+height/2-bounds.y*sy,rot:0,sx,sy},opts);
  return {cand,sol:{r:rgb[0],g:rgb[1],b:rgb[2],opacity:1,dE:0},sceneRole:role};
}

async function simplifyScene(st,stack,opts,allowed,isCancelled,report) {
  if(stack.some(e=>e.sceneRole)||isCancelled())return null;
  const scene=detectFlatScene(st.Tp,st.Ta,st.res),square=indexByName('Square Full');
  if(!scene||!allowed.includes(square))return null;
  const bush=foliageRegion(st.Tp,st.res,scene),remove=new Set();let bushIndex=-1;
  const distance=(rgb,other)=>rgb.reduce((sum,v,c)=>sum+(v-other[c])**2,0);
  for(let i=0;i<stack.length;i++) {
    const e=stack[i],rgb=[e.sol.r,e.sol.g,e.sol.b],mask=entryMask(e,st.res);
    let mass=0,sky=0,ground=0,foliage=0;
    for(let p=0;p<mask.length;p++){mass+=mask[p];sky+=mask[p]*scene.skyMask[p];ground+=mask[p]*scene.groundMask[p];foliage+=mask[p]*(bush?.coverage[p]||0);}
    const background=(i===0&&mass>mask.length*.8)
      ||(distance(rgb,scene.sky)<.05&&sky/mass>.35&&mass>mask.length*.015)
      ||(distance(rgb,scene.ground)<.03&&ground/mass>.2&&mass>mask.length*.12);
    const foliageLayer=bush&&distance(rgb,bush.rgb)<.025&&foliage/bush.count>.3;
    if(background||foliageLayer){if(e.protected)return null;remove.add(i);if(foliageLayer&&bushIndex<0)bushIndex=i;}
  }
  // A saved scene must actually contain a fragmented backdrop; avoid unrelated edits.
  if(remove.size<3)return null;
  let bushEntry;
  if(bush&&bushIndex>=0) {
    report({phase:'scene',layers:exportStack(stack),layer:stack.length,psnr:psnrOf(st)});
    const visibleMask=new Uint8Array(st.res*st.res);
    for(let p=0;p<visibleMask.length;p++)visibleMask[p]=+(Math.floor(p/st.res)*300/st.res<scene.horizon);
    const candidates=await shortlistForRegion(bush,allowed,st.res,{...opts,nativeAxes:true,visibleMask},isCancelled);
    if(isCancelled()||!candidates.length)return null;
    bushEntry={cand:candidates[0],sol:{r:bush.rgb[0],g:bush.rgb[1],b:bush.rgb[2],opacity:1,dE:0},sceneRole:'bush'};
  }
  const repaired=[flatRectangle(square,-5,-5,310,310,scene.sky,'sky',opts)],foreground=[];
  for(let i=0;i<stack.length;i++)if(!remove.has(i)) {
    const e=stack[i],rgb=[e.sol.r,e.sol.g,e.sol.b];let overlap=0;
    if(bush&&Math.min(...rgb)>.6&&Math.max(...rgb)-Math.min(...rgb)<.15) {
      const mask=entryMask(e,st.res);for(let p=0;p<mask.length;p++)overlap+=mask[p]*bush.coverage[p];
    }
    // A pale body behind foliage stays behind it; objects on the ground remain above the fill.
    if(bushEntry&&overlap>bush.count*.05)repaired.push(e);else foreground.push(e);
  }
  if(bushEntry)repaired.push(bushEntry);
  // The single ground fill occludes any portion of the bush below the horizon.
  const ground=flatRectangle(square,-5,scene.horizon,310,310-scene.horizon,scene.ground,'ground',opts);
  repaired.push(ground,...foreground);
  if(repaired.length>opts.layers)return null;
  st.P.fill(0);st.Pa.fill(0);for(const e of repaired)applyCandidate(e.cand,e.sol,st);
  report({phase:'scene',layers:exportStack(repaired),layer:repaired.length,psnr:psnrOf(st)});
  return repaired;
}

function pairBorder(cand,border,opts) {
  const bounds=nativeBounds(cand.shape),sx=Math.sign(cand.sx)*(Math.abs(cand.sx)+2*border/bounds.width),sy=Math.sign(cand.sy)*(Math.abs(cand.sy)+2*border/bounds.height);
  const dx=(sx-cand.sx)*bounds.x,dy=(sy-cand.sy)*bounds.y,cos=Math.cos(cand.rot),sin=Math.sin(cand.rot);
  return snapCand({...cand,x:cand.x-(cos*dx-sin*dy),y:cand.y-(sin*dx+cos*dy),sx,sy},opts);
}

async function repairFigure(st,stack,opts,allowed,isCancelled) {
  if(stack.some(e=>e.componentRole==='figure-fill'))return false;
  const scene=st.scene||detectFlatScene(st.Tp,st.Ta,st.res);
  if(!scene||!stack.some(e=>e.sceneRole==='bush'))return false;
  const region=figureRegion(st.Tp,st.Ta,st.res,scene);
  if(!region)return false;
  const group=new Set(),box=componentBox(region,st.res);
  for(let i=0;i<stack.length;i++) {
    const e=stack[i],rgb=[e.sol.r,e.sol.g,e.sol.b];
    if(e.sceneRole||Math.min(...rgb)<.6||Math.max(...rgb)-Math.min(...rgb)>.2)continue;
    const mask=entryMask(e,st.res);let overlap=0,mass=0;
    for(let p=0;p<mask.length;p++){overlap+=mask[p]*region.coverage[p];mass+=mask[p];}
    const body=overlap>region.count*.15;
    const patch=e.sol.opacity<.95&&mass<region.count*.3
      &&e.cand.x>box.left-8&&e.cand.x<box.left+box.width*.4
      &&e.cand.y>box.top+box.height*.55&&e.cand.y<box.top+box.height+8;
    if(body||patch){if(e.protected)return false;group.add(i);}
  }
  if(!group.size||stack.length-group.size+2>opts.layers)return false;
  const n=st.res*st.res,S=new Float32Array(n).fill(1),A=new Float32Array(n*3),Aa=new Float32Array(n);
  const sky=stack.find(e=>e.sceneRole==='sky');if(!sky)return false;
  for(let i=stack.length-1;i>=0;i--)if(!group.has(i)&&stack[i]!==sky)accumulateUnder(stack[i].cand,stack[i].sol,st,A,Aa,S);
  const visibleMask=Uint8Array.from(S,s=>+(s>.2));
  const visible=componentRegion(region.points.filter(p=>visibleMask[p]),st.Tp,st.res);
  if(visible.count<region.count*.5)return false;
  const fine={...opts,nativeAxes:true,minScale:.025,visibleMask};
  const candidates=await shortlistForRegion(visible,allowed,st.res,fine,isCancelled);
  // Smooth curves need their own starting poses: jagged prefabs can otherwise
  // occupy every silhouette finalist before the visible outer edge is scored.
  const curves=['Flag No Wind','Flag Breeze','Quarter Circle','Swoop','Bone','Wind Sock','Half Column','Axe','Half Mustache'].map(indexByName).filter(s=>allowed.includes(s));
  candidates.push(...await shortlistForRegion(visible,curves,st.res,fine,isCancelled));
  for(const shape of curves) {
    const seed=flatRectangle(shape,box.left,box.top,box.width,box.height,region.rgb,'',fine).cand;
    candidates.push(seed);
    const d=nativeBounds(shape);
    for(const rot of [0,Math.PI/2,Math.PI,-Math.PI/2])for(const flip of [1,-1]) {
      const quarter=Math.abs(Math.sin(rot))>.7,sx=flip*(quarter?box.height:box.width)/d.width,sy=(quarter?box.width:box.height)/d.height;
      const cos=Math.cos(rot),sin=Math.sin(rot);
      candidates.push(snapCand({shape,rot,sx,sy,x:box.left+box.width/2-(cos*sx*d.x-sin*sy*d.y),
        y:box.top+box.height/2-(sin*sx*d.x+cos*sy*d.y)},fine));
    }
  }
  if(isCancelled())return false;
  const prefix={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)};
  applyCandidate(sky.cand,sky.sol,prefix);
  const trial={...st,P:new Float32Array(n*3),Pa:new Float32Array(n),W:Float32Array.from(st.W,(w,p)=>w*(Math.max(...st.Tp.subarray(p*3,p*3+3))<.3?8:1))};
  const error=()=>{let sum=0;for(let p=0;p<n;p++){const q=p*3;let e=0;for(let c=0;c<3;c++)e+=(trial.P[q+c]-st.Tp[q+c])**2;
    const falseDark=Math.max(trial.P[q],trial.P[q+1],trial.P[q+2])<.3&&Math.max(st.Tp[q],st.Tp[q+1],st.Tp[q+2])>=.3;
    sum+=trial.W[p]*e*(falseDark?8:1);}return sum;};
  trial.P.set(st.P);let bestError=error(),best;
  const evaluate=(cand,border)=>{
    const entries=[{cand:pairBorder(cand,border,fine),sol:{r:.025,g:.025,b:.025,opacity:1,dE:0},componentRole:'figure-outline'},
      {cand,sol:{r:region.rgb[0],g:region.rgb[1],b:region.rgb[2],opacity:1,dE:0},componentRole:'figure-fill'}];
    trial.P.set(prefix.P);trial.Pa.set(prefix.Pa);for(const e of entries)applyCandidate(e.cand,e.sol,trial);
    for(let p=0;p<n;p++){trial.Pa[p]=Aa[p]+S[p]*trial.Pa[p];for(let c=0;c<3;c++)trial.P[p*3+c]=A[p*3+c]+S[p]*trial.P[p*3+c];}
    const score=error();if(score<bestError){bestError=score;best=entries;}return score;
  };
  const ranked=[];
  for(const cand of candidates) {
    let fit={cand,border:1,error:Infinity};
    for(const border of [1,2,3]){const error=evaluate(cand,border);if(error<fit.error)fit={cand,border,error};}
    ranked.push(fit);
  }
  ranked.sort((a,b)=>a.error-b.error);
  const selected=ranked.slice(0,12);
  for(const shape of curves){const fit=ranked.find(e=>e.cand.shape===shape);if(fit&&!selected.includes(fit))selected.push(fit);}
  for(const fit of selected)for(const step of [4,2,1])for(let pass=0;pass<5;pass++) {
    let changed=false;
    for(const key of ['x','y','rot','sx','sy'])for(const sign of [-1,1]){
      const delta=key==='rot'?step*Math.PI/180:key==='sx'||key==='sy'?.025:step;
      const cand=snapCand({...fit.cand,[key]:fit.cand[key]+sign*delta},fine),error=evaluate(cand,fit.border);
      if(error<fit.error){fit.cand=cand;fit.error=error;changed=true;}
    }
    for(const border of [1,2,3]){const error=evaluate(fit.cand,border);if(error<fit.error){fit.border=border;fit.error=error;changed=true;}}
    if(!changed||isCancelled())break;
    const yld=maybeYield();if(yld)await yld;
  }
  if(!best||isCancelled())return false;
  const next=stack.filter((_,i)=>!group.has(i));next.splice(next.indexOf(sky)+1,0,...best);
  stack.splice(0,stack.length,...next);st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);
  return true;
}

function rectangleOnRay(region,shape,opts) {
  const cos=Math.cos(region.theta),sin=Math.sin(region.theta),scale=300/opts.workRes;
  let a0=Infinity,a1=-Infinity,b0=Infinity,b1=-Infinity;
  for(const p of region.points){const dx=(p%opts.workRes+.5)*scale-region.x,dy=(Math.floor(p/opts.workRes)+.5)*scale-region.y;
    const a=dx*cos+dy*sin,b=-dx*sin+dy*cos;a0=Math.min(a0,a);a1=Math.max(a1,a);b0=Math.min(b0,b);b1=Math.max(b1,b);}
  const d=nativeBounds(shape),vertical=d.height>d.width,rot=region.theta-(vertical?Math.PI/2:0),c=Math.cos(rot),s=Math.sin(rot);
  const width=a1-a0+scale*.8,height=b1-b0+scale*.8,sx=(vertical?height:width)/d.width,sy=(vertical?width:height)/d.height;
  const x=region.x+(a0+a1)/2*cos-(b0+b1)/2*sin,y=region.y+(a0+a1)/2*sin+(b0+b1)/2*cos;
  return snapCand({shape,x:x-(c*sx*d.x-s*sy*d.y),y:y-(s*sx*d.x+c*sy*d.y),sx,sy,rot}, {...opts,minScale:.025});
}

async function repairRays(st,stack,opts,allowed,isCancelled) {
  if(stack.some(e=>e.componentRole==='sun-ray'))return false;
  const source=sunRegions(st.Tp,st.Ta,st.res),circle=indexByName('Full Circle'),rectangle=indexByName('Rectangle Medium');
  if(!source||!allowed.includes(circle)||!allowed.includes(rectangle))return false;
  const all=componentRegion([source.sun,...source.rays].flatMap(r=>r.points),st.Tp,st.res),group=new Set();let oldSun;
  for(let i=0;i<stack.length;i++) {
    const e=stack[i],{r,g,b}=e.sol;if(r<.6||g<.55||b>.5||e.sceneRole)continue;
    const mask=entryMask(e,st.res);let hit=0,mass=0,sunHit=0;
    for(let p=0;p<mask.length;p++){mass+=mask[p];hit+=mask[p]*all.coverage[p];sunHit+=mask[p]*source.sun.coverage[p];}
    if(sunHit>source.sun.count*.6){oldSun=e;continue;}
    if(hit>mass*.15){if(e.protected)return false;group.add(i);}
  }
  if(!group.size||stack.length-group.size+(oldSun?0:1)+source.rays.length>opts.layers)return false;
  const arc=circleOnArc(source.sun,st.res);if(!arc)return false;
  if(oldSun){if(oldSun.protected)return false;group.add(stack.indexOf(oldSun));}
  const sun=flatRectangle(circle,arc.x-arc.radius,arc.y-arc.radius,arc.radius*2,arc.radius*2,source.sun.rgb,'',opts);
  sun.componentRole='sun';
  const sunLoss=cand=>{const mask=entryMask({cand},st.res);let sum=0;for(let p=0;p<mask.length;p++)sum+=(mask[p]-source.sun.coverage[p])**2;return sum;};
  let loss=sunLoss(sun.cand);
  for(const step of [2,1])for(let pass=0;pass<8;pass++) {
    let changed=false;
    for(const key of ['x','y','sx','sy'])for(const sign of [-1,1]){
      const cand=snapCand({...sun.cand,[key]:sun.cand[key]+sign*(key==='x'||key==='y'?step:.025)},opts),next=sunLoss(cand);
      if(next<loss){sun.cand=cand;loss=next;changed=true;}
    }
    if(!changed)break;
  }
  const entries=[sun,...source.rays.map(region=>({cand:rectangleOnRay(region,rectangle,opts),
    sol:{r:region.rgb[0],g:region.rgb[1],b:region.rgb[2],opacity:1,dE:0},componentRole:'sun-ray'}))];
  if(isCancelled())return false;
  const first=Math.min(...group),next=stack.filter((_,i)=>!group.has(i));next.splice(first,0,...entries);
  stack.splice(0,stack.length,...next);st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);
  return true;
}

async function repairFigureDetails(st,stack,opts,allowed,isCancelled,report) {
  const body=await repairFigure(st,stack,opts,allowed,isCancelled);
  if(body) {
    const bush=stack.find(e=>e.sceneRole==='bush');
    const source=st.scene&&connectedRegions(st.Tp,st.Ta,st.res,([r,g,b],_x,y)=>g>r*1.4&&g>b*1.3&&g>.12&&g<115/255&&y*300/st.res<st.scene.horizon)[0];
    if(bush&&source&&!bush.protected) {
      const res=st.res,n=res*res,index=stack.indexOf(bush),prefix={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)};
      for(let i=0;i<index;i++)applyCandidate(stack[i].cand,stack[i].sol,prefix);
      const A=new Float32Array(n*3),Aa=new Float32Array(n),S=new Float32Array(n).fill(1);
      for(let i=stack.length-1;i>index;i--)accumulateUnder(stack[i].cand,stack[i].sol,st,A,Aa,S);
      const trial={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)},prediction=new Uint8Array(n);
      const boundary=mask=>{const list=[];for(let p=res;p<n-res;p++)if(mask[p]&&(!mask[p-1]||!mask[p+1]||!mask[p-res]||!mask[p+res]))list.push(p);return list;};
      const a=boundary(source.coverage),aMask=new Uint8Array(n);for(const p of a)aMask[p]=1;
      const near=(mask,p)=>{const x=p%res,y=Math.floor(p/res);for(let yy=Math.max(0,y-1);yy<=Math.min(res-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(res-1,x+1);xx++)if(mask[yy*res+xx])return true;return false;};
      const loss=cand=>{
        trial.P.set(prefix.P);trial.Pa.set(prefix.Pa);applyCandidate(cand,bush.sol,trial);
        let miss=0;
        for(let p=0;p<n;p++){const q=p*3,r=A[q]+S[p]*trial.P[q],g=A[q+1]+S[p]*trial.P[q+1],b=A[q+2]+S[p]*trial.P[q+2];
          prediction[p]=+(g>r*1.4&&g>b*1.3&&g>.12&&g<115/255&&Math.floor(p/res)*300/res<st.scene.horizon);
          miss+=(prediction[p]-source.coverage[p])**2;
        }
        const b=boundary(prediction),bMask=new Uint8Array(n);for(const p of b)bMask[p]=1;
        const recall=a.filter(p=>near(bMask,p)).length/a.length,precision=b.length?b.filter(p=>near(aMask,p)).length/b.length:0;
        const f1=precision+recall?2*precision*recall/(precision+recall):0;
        return (1-f1)*source.count+miss*.02;
      };
      let best=loss(bush.cand),pose=bush.cand;
      for(const step of [2,1])for(let pass=0;pass<6;pass++) {
        let changed=false;
        for(const key of ['x','y','rot','sx','sy'])for(const sign of [-1,1]) {
          const delta=key==='rot'?step*Math.PI/180:key==='sx'||key==='sy'?.025:step;
          const cand=snapCand({...pose,[key]:pose[key]+delta*sign},opts),error=loss(cand);
          if(error<best){pose=cand;best=error;changed=true;}
        }
        if(!changed)break;
      }
      if(pose!==bush.cand){bush.cand=pose;delete bush.sourceIndex;}
    }
    st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);
  }
  const rays=await repairRays(st,stack,opts,allowed,isCancelled);
  if(body||rays)report({phase:'figure',layers:exportStack(stack),layer:stack.length,psnr:psnrOf(st)});
  return body||rays;
}

// Spend low-contribution layers on missing ink. Region geometry comes from the
// source; a catalog symbol may encode several strokes in a single game layer.
async function repairInkBudget(st,stack,opts,allowed,isCancelled,report) {
  if(!stack.some(e=>e.componentRole==='figure-fill')||stack.some(e=>e.componentRole==='flag-pole'))return false;
  const scene=st.scene;if(!scene)return false;
  const n=st.res*st.res,fine={...opts,nativeAxes:true,minScale:.025};
  const shapeParts=shape=>{
    const d=LIB.desc[shape];if(d.inkParts===undefined){const {size,data}=LIB.levels[0];d.inkParts=splitCoverage(data.subarray(shape*size*size,(shape+1)*size*size),size,32).length;}return d.inkParts;
  };
  const fitInk=async task=>{
    const parts=splitCoverage(task.region.coverage,st.res),weights=new Float32Array(n).fill(2);
    if(task.role==='melon-seeds'&&!task.single) {
      task.allowed=task.allowed.filter(s=>shapeParts(s)>=Math.min(3,parts.length));
      for(const part of parts)for(const p of part)weights[p]=2*task.region.count/(parts.length*part.length);
    }
    if(!task.allowed.length||isCancelled())return null;
    const candidates=await shortlistForRegion(task.region,task.allowed,st.res,fine,isCancelled);
    if(task.role==='ball-seams')candidates.push(...await shortlistForRegion(task.region,
      ['Smile Outline','Curved Line','Quarter Circle','All Clear','Hard Counter','Treyarch'].map(indexByName).filter(s=>task.allowed.includes(s)),st.res,fine,isCancelled));
    if(task.role==='ball-seams'&&task.allowed.includes(indexByName('Rectangle Medium'))) {
      const points=longestStroke(task.region,st.res);
      if(points)candidates.push(rectangleOnRay(componentRegion(points,st.Tp,st.res),indexByName('Rectangle Medium'),fine));
    }
    if(task.role==='flag-pole')candidates.push(rectangleOnRay(task.region,task.allowed[0],fine));
    const loss=cand=>{const mask=entryMask({cand},st.res);let sum=0;for(let p=0;p<n;p++)sum+=task.region.coverage[p]?weights[p]*(1-mask[p])**2:mask[p]**2;return sum;};
    let best,bestError=task.region.count*2;
    for(const cand of candidates) {
      let pose=cand,error=loss(cand);
      for(const step of [2,1])for(let pass=0;pass<5;pass++) {
        let changed=false;
        for(const key of ['x','y','rot','sx','sy'])for(const sign of [-1,1]) {
          const delta=key==='rot'?step*Math.PI/180:key==='sx'||key==='sy'?.025:step;
          const next=snapCand({...pose,[key]:pose[key]+sign*delta},fine),nextError=loss(next);
          if(nextError<error){pose=next;error=nextError;changed=true;}
        }
        if(!changed||isCancelled())break;
        const yld=maybeYield();if(yld)await yld;
      }
      if(error<bestError){bestError=error;best=pose;}
    }
    return best&&bestError<task.region.count*1.7?{cand:best,sol:{r:.025,g:.025,b:.025,opacity:1,dE:0},componentRole:task.role}:null;
  };
  const plainError=P=>{let sum=0;for(let i=0;i<P.length;i++)sum+=(P[i]-st.Tp[i])**2;return sum;};
  const baseline=plainError(st.P),trial={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)};
  const compose=entries=>{trial.P.fill(0);trial.Pa.fill(0);for(const e of entries)applyCandidate(e.cand,e.sol,trial);return plainError(trial.P);};
  const remove=new Set();let least=baseline*.03,patch;
  for(const e of stack)if(!e.protected&&!e.sceneRole&&!e.componentRole&&Math.min(e.sol.r,e.sol.g,e.sol.b)>.6) {
    const mass=entryMask(e,st.res).reduce((s,v)=>s+v,0);if(mass>n*.025)continue;
    const cost=compose(stack.filter(x=>x!==e))-baseline;if(cost<least){least=cost;patch=e;}
  }
  if(patch)remove.add(patch);
  const rays=stack.filter(e=>e.componentRole==='sun-ray'),sun=stack.find(e=>e.componentRole==='sun');
  if(rays.length>2&&sun) {
    // Retain the top ray while making room for the higher-value missing ink.
    const sorted=rays.slice().sort((a,b)=>Math.atan2(a.cand.y-sun.cand.y,a.cand.x-sun.cand.x)-Math.atan2(b.cand.y-sun.cand.y,b.cand.x-sun.cand.x));
    for(const ray of sorted.slice(1))if(!ray.protected)remove.add(ray);
  }
  const additions=[];
  const available=opts.layers-stack.length+remove.size-additions.length;if(available<1)return false;
  const red=connectedRegions(st.Tp,st.Ta,st.res,([r,g,b])=>r>.55&&r>g*2&&r>b*2);
  const flag=red.find(r=>r.y<scene.horizon&&r.area>.015),melon=red.find(r=>r.y>scene.horizon&&r.area>.01);
  const tasks=[];
  if(flag) {
    const box=componentBox(flag,st.res);
    const pole=connectedRegions(st.Tp,st.Ta,st.res,([r,g,b])=>Math.max(r,g,b)<.27)
      .find(r=>r.rx>r.ry*3&&r.area<.012&&r.count>20&&r.x<box.left+box.width*.25
        &&r.x>box.left-25&&r.y>box.top+box.height*.65&&r.y<box.top+box.height+40);
    if(pole)tasks.push({role:'flag-pole',region:pole,allowed:[indexByName('Rectangle Medium')].filter(s=>allowed.includes(s))});
  }
  const ball=stack.find(e=>!e.componentRole&&!e.sceneRole&&LIB.names[e.cand.shape]==='Full Circle'
    &&e.sol.r>.4&&e.sol.r>e.sol.g*1.3&&e.sol.g>e.sol.b*1.3&&e.cand.y>scene.horizon);
  if(ball) {
    const mask=entryMask(ball,st.res),points=[];
    for(let p=0;p<n;p++)if(mask[p]>.5&&Math.max(...st.Tp.subarray(p*3,p*3+3))<.3)points.push(p);
    if(points.length>20)tasks.push({role:'ball-seams',region:componentRegion(points,st.Tp,st.res),allowed});
  }
  if(melon) {
    const box=componentBox(melon,st.res),points=[];
    for(let p=0;p<n;p++){const x=(p%st.res+.5)*300/st.res,y=(Math.floor(p/st.res)+.5)*300/st.res,rgb=st.Tp.subarray(p*3,p*3+3);
      if(x>box.left+3&&x<box.left+box.width-3&&y>box.top+3&&y<box.top+box.height-3
        &&Math.max(...rgb)<.2&&Math.max(...rgb)-Math.min(...rgb)<.1)points.push(p);
    }
    if(points.length>8)tasks.push({role:'melon-seeds',region:componentRegion(points,st.Tp,st.res),allowed});
  }
  const redLayer=stack.find(e=>!e.sceneRole&&!e.componentRole&&e.cand.y>scene.horizon&&e.sol.r>.55&&e.sol.r>e.sol.g*2&&e.sol.r>e.sol.b*2);
  const rindSource=redLayer&&connectedRegions(st.Tp,st.Ta,st.res,([r,g,b],_x,y)=>y*300/st.res>scene.horizon&&g>.08&&g<.4&&g>r*1.4&&g>b*1.3)
    .find(r=>Math.hypot(r.x-redLayer.cand.x,r.y-redLayer.cand.y)<30&&r.area>.001);
  let rind;
  if(rindSource&&available>tasks.length) {
    let best=baseline,entry;
    for(const border of [3,4,5,6,7,8]) {
      const candidate={cand:pairBorder(redLayer.cand,border,fine),sol:{r:rindSource.rgb[0],g:rindSource.rgb[1],b:rindSource.rgb[2],opacity:1,dE:0},componentRole:'melon-rind'};
      const next=stack.slice();next.splice(next.indexOf(redLayer),0,candidate);
      const error=compose(next);if(error<best){best=error;entry=candidate;}
    }
    if(entry){rind=entry;entry.under=redLayer;}
  }
  for(const task of tasks.slice(0,available)) {
    let fit=await fitInk(task);
    if(!fit&&task.role==='melon-seeds') {
      const points=splitCoverage(task.region.coverage,st.res).sort((a,b)=>b.length-a.length)[0];
      if(points)fit=await fitInk({...task,single:true,region:componentRegion(points,st.Tp,st.res),allowed:['Cone','Full Circle','Heart'].map(indexByName).filter(s=>allowed.includes(s))});
    }
    if(fit)additions.push(fit);
  }
  if(opts.layers-stack.length+remove.size>additions.length) {
    const task=tasks.find(t=>t.role==='ball-seams'),first=additions.find(e=>e.componentRole==='ball-seams');
    let second;
    if(task&&first){const mask=entryMask(first,st.res),points=task.region.points.filter(p=>mask[p]<.3);
      if(points.length>15)second=await fitInk({...task,region:componentRegion(points,st.Tp,st.res)});
    }
    const existing=[...stack.filter(e=>!remove.has(e)),...additions];
    const withRind=existing.slice();if(rind)withRind.splice(withRind.indexOf(redLayer),0,rind);
    const inkError=entries=>{compose(entries);let sum=0;for(let p=0;p<n;p++){const q=p*3,w=Math.max(...st.Tp.subarray(q,q+3))<.3?8:1;
      for(let c=0;c<3;c++)sum+=w*(trial.P[q+c]-st.Tp[q+c])**2;}return sum;};
    if(second&&(!rind||inkError([...existing,second])<inkError(withRind)))additions.push(second);
    else if(rind)additions.push(rind);
  }
  if(!additions.length||isCancelled())return false;
  // Release only the layers actually needed by accepted detail proposals.
  const needed=Math.max(0,stack.length+additions.length-opts.layers);
  const restore=[...remove].map(e=>({e,cost:compose(stack.filter(x=>x!==e))-baseline})).sort((a,b)=>b.cost-a.cost);
  for(const {e}of restore.slice(0,remove.size-needed))remove.delete(e);
  const next=stack.filter(e=>!remove.has(e));
  for(const e of additions){if(e.under){next.splice(next.indexOf(e.under),0,e);delete e.under;}else next.push(e);}
  if(next.length>opts.layers)return false;
  stack.splice(0,stack.length,...next);st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);
  report({phase:'ink',layers:exportStack(stack),layer:stack.length,psnr:psnrOf(st)});
  return true;
}

async function refitInkSupportColors(st,stack,isCancelled) {
  const supports=stack.filter(e=>!e.protected&&!e.sceneRole&&!e.componentRole&&e.sol.opacity===1
    &&(['Full Circle','Half Circle'].includes(LIB.names[e.cand.shape])));
  let changed=false;
  for(const entry of supports) {
    if(isCancelled())break;
    const index=stack.indexOf(entry),mask=entryMask(entry,st.res),hasInk=stack.slice(index+1).some(e=>
      ['ball-seams','melon-seeds'].includes(e.componentRole)&&Math.hypot(e.cand.x-entry.cand.x,e.cand.y-entry.cand.y)<80);
    if(!hasInk)continue;
    const n=st.res*st.res,prefix={...st,P:new Float32Array(n*3),Pa:new Float32Array(n)};
    for(let i=0;i<index;i++)applyCandidate(stack[i].cand,stack[i].sol,prefix);
    const A=new Float32Array(n*3),Aa=new Float32Array(n),S=new Float32Array(n).fill(1),numerator=[0,0,0];let denominator=0;
    for(let i=stack.length-1;i>index;i--)accumulateUnder(stack[i].cand,stack[i].sol,st,A,Aa,S);
    for(let p=0;p<n;p++){const coefficient=S[p]*mask[p],q=p*3;denominator+=coefficient*coefficient;
      for(let c=0;c<3;c++)numerator[c]+=coefficient*(st.Tp[q+c]-A[q+c]-S[p]*(1-mask[p])*prefix.P[q+c]);}
    if(denominator<1)continue;
    const rgb=numerator.map(v=>Math.max(0,Math.min(1,v/denominator))),old=[entry.sol.r,entry.sol.g,entry.sol.b];
    if(rgb.some((v,c)=>Math.abs(v-old[c])>.003)){
      [entry.sol.r,entry.sol.g,entry.sol.b]=rgb;delete entry.sourceIndex;changed=true;
    }
  }
  if(changed){st.P.fill(0);st.Pa.fill(0);for(const e of stack)applyCandidate(e.cand,e.sol,st);}
  return changed;
}

export async function solveImage(job, report = () => {}, isCancelled = () => false) {
  if (!LIB) throw new Error('shape library is not loaded');
  if (!Number.isInteger(job.layers) || job.layers < 1 || job.layers > 32) throw new Error('Choose 1 to 32 layers.');
  if (job.initialLayers?.length > job.layers) throw new Error('Raise the layer limit before refining this stack.');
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
  if(opts.initialLayers?.some(l=>l.sceneRole)) {
    const scene=detectFlatScene(st.Tp,st.Ta,res);
    if(scene)st.scene={...scene,bush:foliageRegion(st.Tp,res,scene)};
  }
  if(opts.budgetRepair&&opts.initialLayers?.some(l=>l.componentRole==='figure-fill')&&!opts.initialLayers.some(l=>l.outline)&&!isCancelled()) {
    const stack=importEntries(opts.initialLayers.slice(0,opts.layers));
    for(const e of stack)applyCandidate(e.cand,e.sol,st);
    if(stack.some(e=>e.componentRole==='flag-pole')&&await refitInkSupportColors(st,stack,isCancelled)) {
      report({phase:'ink-color',layers:exportStack(stack),layer:stack.length,psnr:psnrOf(st)});
      return {layers:exportStack(stack),psnr:psnrOf(st),seed:opts.seed||1};
    }
    if(await repairInkBudget(st,stack,opts,allowed,isCancelled,report))return {layers:exportStack(stack),psnr:psnrOf(st),seed:opts.seed||1,structureRefined:true,budgetRefined:true};
    st.P.fill(0);st.Pa.fill(0);
  }
  if(opts.detailRepair&&opts.initialLayers?.some(l=>l.sceneRole)&&!opts.initialLayers.some(l=>l.outline)&&!isCancelled()) {
    const stack=importEntries(opts.initialLayers.slice(0,opts.layers));
    for(const e of stack)applyCandidate(e.cand,e.sol,st);
    if(await repairFigureDetails(st,stack,opts,allowed,isCancelled,report))return {layers:exportStack(stack),psnr:psnrOf(st),seed:opts.seed||1,structureRefined:true,detailRefined:true};
    st.P.fill(0);st.Pa.fill(0);
  }

  if(opts.sceneRepair&&opts.initialLayers?.length&&!opts.initialLayers.some(l=>l.outline)&&!isCancelled()) {
    const stack=importEntries(opts.initialLayers.slice(0,opts.layers));
    for(const e of stack)applyCandidate(e.cand,e.sol,st);
    const simplified=await simplifyScene(st,stack,opts,allowed,isCancelled,report);
    if(simplified)return {layers:exportStack(simplified),psnr:psnrOf(st),seed:opts.seed||1,sceneSimplified:true};
    st.P.fill(0);st.Pa.fill(0);
  }

  if(opts.groupRepair && opts.refine!==false && (opts.initialLayers?.length>=opts.layers||opts.initialLayers?.some(l=>l.sceneRole))
    && !opts.initialLayers.some(l=>l.outline) && !isCancelled()) {
    const stack=importEntries(opts.initialLayers.slice(0,opts.layers));
    for(const e of stack)applyCandidate(e.cand,e.sol,st);
    const changed=await repairPanels(st,stack,opts,allowed,isCancelled,report);
    if(changed)return {layers:exportStack(stack),psnr:psnrOf(st),seed:opts.seed||1,structureRefined:true};
    if(stack.some(e=>e.sceneRole))return {layers:exportStack(stack),psnr:psnrOf(st),seed:opts.seed||1};
    st.P.fill(0);st.Pa.fill(0);
  }

  const straight = new Float32Array(res * res * 3);
  for (let i = 0; i < res * res; i++) {
    const a = Math.max(st.Ta[i], 1e-4);
    straight[i * 3] = st.Tp[i * 3] / a;
    straight[i * 3 + 1] = st.Tp[i * 3 + 1] / a;
    straight[i * 3 + 2] = st.Tp[i * 3 + 2] / a;
  }
  const scene=opts.sceneRepair && opts.layers>=3 && !opts.initialLayers?.length?detectFlatScene(st.Tp,st.Ta,res):null;
  const bush=scene&&foliageRegion(st.Tp,res,scene);
  const regions = segmentTarget(straight, st.Ta, res, opts.clusters || 10, rng).filter(region=>{
    if(!scene)return true;
    let fields=0,foliage=0;
    for(let p=0;p<region.coverage.length;p++)if(region.coverage[p]){
      fields+=scene.skyMask[p]+scene.groundMask[p];foliage+=bush?.coverage[p]||0;
    }
    return fields<region.count*.7&&foliage<region.count*.7;
  });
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
    if (isCancelled()) break;
    shortlists.push(await shortlistForRegion(region, allowed, res, opts, isCancelled));
    report({ phase: 'match', layers: [], psnr: 0, layer: 0,
      matched: shortlists.length, regions: Math.min(regions.length, 96) });
  }
  const circle = indexByName('Full Circle');
  const circles=regions.slice(0,shortlists.length).map(region=>allowed.includes(circle) ? circleSeeds(region,res,circle) : []);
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
  const square = indexByName('Square Full');
  if(scene&&allowed.includes(square)) {
    stack.push(flatRectangle(square,-5,-5,310,310,scene.sky,'sky',opts));
    if(bush&&!isCancelled()) {
      const visibleMask=new Uint8Array(res*res);
      for(let p=0;p<visibleMask.length;p++)visibleMask[p]=+(Math.floor(p/res)*300/res<scene.horizon);
      const candidates=await shortlistForRegion(bush,allowed,res,{...opts,nativeAxes:true,visibleMask},isCancelled);
      if(candidates.length)stack.push({cand:candidates[0],sol:{r:bush.rgb[0],g:bush.rgb[1],b:bush.rgb[2],opacity:1,dE:0},sceneRole:'bush'});
    }
    stack.push(flatRectangle(square,-5,scene.horizon,310,310-scene.horizon,scene.ground,'ground',opts));
    for(const entry of stack)applyCandidate(entry.cand,entry.sol,st);
    st.scene={...scene,bush};st.background=true;
  }
  for (const [sourceIndex, layer] of (opts.initialLayers || []).slice(0,opts.layers).entries()) {
    const shape=indexByName(layer.name);
    if(shape<0) continue;
    const pose={shape,x:layer.x,y:layer.y,rot:layer.rotate*Math.PI/180,sx:layer.scalex,sy:layer.scaley};
    const cand=layer.protected ? pose : snapCand(pose,opts);
    const sol={r:layer.r,g:layer.g,b:layer.b,opacity:layer.alpha,dE:0};
    stack.push({cand,sol, ...(layer.protected||layer.sceneRole||layer.componentRole ? { protected: !!layer.protected, sourceIndex,sceneRole:layer.sceneRole,componentRole:layer.componentRole } : {})}); applyCandidate(cand,sol,st);
  }
  const opaque = st.Ta.every(a=>a>0.98);
  const disc = !stack.length && opaque && opts.layers>=3 && allowed.includes(circle) && allowed.includes(square)
    && !isCancelled() && opts.fullTarget && findDisc(opts.fullTarget.Tp, opts.fullTarget.res);
  if (disc) {
    stack.push(flatRectangle(square,-5,-5,310,310,disc.outside,'',opts),
      flatRectangle(circle,disc.x-disc.r,disc.y-disc.r,2*disc.r,2*disc.r,disc.inside,'',opts));
    for (const entry of stack) applyCandidate(entry.cand,entry.sol,st);
    st.background=true;
  } else if (!stack.length && opaque && allowed.includes(square)) {
    const cand=snapCand({shape:square,x:150,y:150,rot:0,sx:2.4,sy:2.4},opts);
    const sol=scoreCandidate(cand,st,null);
    if(sol) { stack.push({cand,sol}); applyCandidate(cand,sol,st); st.background=true; }
  } else if (stack.length && opaque && stack[0].cand.shape===square
    && Math.abs(stack[0].cand.sx)>1.5 && Math.abs(stack[0].cand.sy)>1.5) st.background=true;
  if (stack.length && !opts.initialLayers?.length && !isCancelled())
    report({phase:'greedy',layers:exportStack(stack),psnr:psnrOf(st),layer:stack.length});
  if (stack.length && opts.initialLayers?.length && opts.refine !== false && !isCancelled()) {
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
    let stagnant = 0;
    while ((performance.now() < deadline || climbs < 6) && !isCancelled()) {
      climbs++;
      let improved = false;
      for (let i = 0; i < ranked.length; i++) {
        const entry = ranked[i];
        const m = mutate(entry.cand, temp, rng, opts, allowed);
        const sol = scoreCandidate(m, st, null);
        if (sol && sol.dE < entry.sol.dE) {
          entry.cand = m;
          entry.sol = sol;
          improved = true;
        }
      }
      // Avoid waiting out the time budget once all discrete poses converge.
      stagnant = improved ? 0 : stagnant+1;
      if (stagnant >= 600) break;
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
      if (dup >= 0 && (stack[dup].protected||stack[dup].sceneRole||stack[dup].componentRole)) continue;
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
    await refineStack(st, stack, opts, rng, t0 + opts.timeBudgetMs, isCancelled, report, allowed,seedGroups);
  }
  // Remove hidden/redundant detail stamps within a small total pixel-loss allowance.
  // A manual guide should not spend layers on subpixel edge corrections.
  const allowance = totalError(st) + res * res * 5 * (opts.pruneTolerance ?? (detailMode?0.000005:0.00035));
  while (stack.length > 1 && !isCancelled()) {
    let remove = -1, lowest = Infinity;
    for (let i = 0; i < stack.length; i++) {
      if (stack[i].protected||stack[i].sceneRole||stack[i].componentRole) continue;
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
  // The fast search sees a reduced target. At full board resolution, keep
  // each shape, re-solve tint and opacity at 1% steps and try nearby poses.
  // The adapter compares both stacks using the browser's actual renderer.
  const coarse = { layers: exportStack(stack), psnr: psnrOf(st), seed: opts.seed || 1 };
  if (!opts.fullTarget || !stack.length || st.scene || isCancelled() || opts.refine===false) return coarse;
  const n=opts.fullTarget.res**2;
  const full={...opts.fullTarget,P:new Float32Array(n*3),Pa:new Float32Array(n),
    precision:true,background:st.background};
  for (const entry of stack) applyCandidate(entry.cand,entry.sol,full);
  report({phase:'polish',layers:coarse.layers,psnr:coarse.psnr,layer:stack.length});
  await refineStack(full,stack,{...opts,maxPasses:3},rng,performance.now()+4000,isCancelled,report,allowed);
  return { ...coarse, polished:exportStack(stack) };
}
