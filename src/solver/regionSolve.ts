/**
 * Region-first BO2 solver for flat cartoons.
 *
 * - 1 full-canvas Square Full for sky
 * - Each *connected* color blob → 1 Square / Rect / Circle covering its box
 * - Scale from real PNG alpha bounds (not broken SHAPE_NATIVE guess)
 * - Thorough: more colors, refine pose by pixel error, more residual
 */
import type {
  EmblemLayer,
  SolverProgress,
  SolverQuality,
  SolverResult,
} from "../types";
import { CANVAS_SIZE, MAX_LAYERS } from "../types";
import { createLayerId } from "../shapes/renderer";
import {
  extractBlobs,
  quantizeColors,
  rgbToHsv255,
  type Blob,
} from "./regions";
import { stampOnto, type RGB } from "./pixelScore";
import {
  fidelityFromError,
  mseAlphaWeighted,
  yieldToUi,
} from "./imageData";
import type { PreparedShape } from "./prepare";
import { scalesForContent } from "./prepare";

function qualityCfg(q: SolverQuality) {
  switch (q) {
    case "quick":
      return {
        colors: 8,
        minAreaFrac: 0.012,
        maxRegions: 12,
        residual: 2,
        refine: false,
        kmIters: 10,
        /** Extra hill-climb after placement (ms) */
        thinkMs: 0,
      };
    case "balanced":
      return {
        colors: 12,
        minAreaFrac: 0.006,
        maxRegions: 20,
        residual: 4,
        refine: true,
        kmIters: 16,
        thinkMs: 4_000,
      };
    case "thorough":
      return {
        colors: 18,
        minAreaFrac: 0.0035,
        maxRegions: 30,
        residual: 8,
        refine: true,
        kmIters: 22,
        thinkMs: 15_000,
      };
    case "maximum":
      return {
        colors: 22,
        minAreaFrac: 0.0025,
        maxRegions: 32,
        residual: 10,
        refine: true,
        kmIters: 28,
        thinkMs: 45_000,
      };
    default:
      return {
        colors: 12,
        minAreaFrac: 0.006,
        maxRegions: 20,
        residual: 4,
        refine: true,
        kmIters: 16,
        thinkMs: 4_000,
      };
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function colorDist2(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number }
): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

function estimateBorderBg(target: ImageData): RGB {
  const w = target.width;
  const h = target.height;
  const d = target.data;
  const ring = Math.max(4, Math.floor(Math.min(w, h) * 0.1));
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  const acc = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (d[i + 3] < 20) return;
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
    n++;
  };
  for (let x = 0; x < w; x++) {
    for (let t = 0; t < ring; t++) {
      acc(x, t);
      acc(x, h - 1 - t);
    }
  }
  for (let y = ring; y < h - ring; y++) {
    for (let t = 0; t < ring; t++) {
      acc(t, y);
      acc(w - 1 - t, y);
    }
  }
  if (n < 1) return { r: 90, g: 170, b: 220 };
  return { r: r / n, g: g / n, b: b / n };
}

function rgbToHsvLayer(c: RGB) {
  const hsv = rgbToHsv255(c.r, c.g, c.b);
  return {
    hue: hsv.h,
    saturation: hsv.s < 0.07 ? 0 : Math.min(1, hsv.s),
    brightness: Math.min(1, Math.max(0.04, hsv.v)),
  };
}

function makeLayer(
  shape: PreparedShape,
  x: number,
  y: number,
  rot: number,
  sx: number,
  sy: number,
  mode: "fixed" | "free",
  color: RGB,
  z: number
): EmblemLayer {
  const col = rgbToHsvLayer(color);
  const size = CANVAS_SIZE;
  return {
    id: createLayerId(),
    shapeName: shape.meta.name,
    category: shape.meta.category as EmblemLayer["category"],
    x: clamp(x, 0, size),
    y: clamp(y, 0, size),
    rotation: rot,
    scaleX: clamp(sx, 0.04, 3.2),
    scaleY: clamp(sy, 0.04, 3.2),
    scaleMode: mode,
    hue: col.hue,
    saturation: col.saturation,
    brightness: col.brightness,
    opacity: 1,
    outline: false,
    zIndex: z,
  };
}

function findShape(prepared: PreparedShape[], name: string) {
  return prepared.find((p) => p.meta.name === name);
}

/** Local MSE under a stamp region (for refine). */
function localError(
  target: ImageData,
  composite: ImageData,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number
): number {
  const w = target.width;
  const h = target.height;
  const x0 = Math.max(0, Math.floor(cx - halfW));
  const y0 = Math.max(0, Math.floor(cy - halfH));
  const x1 = Math.min(w - 1, Math.ceil(cx + halfW));
  const y1 = Math.min(h - 1, Math.ceil(cy + halfH));
  let sum = 0,
    n = 0;
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const i = (y * w + x) * 4;
      if (target.data[i + 3] < 12) continue;
      const dr = (target.data[i] - composite.data[i]) / 255;
      const dg = (target.data[i + 1] - composite.data[i + 1]) / 255;
      const db = (target.data[i + 2] - composite.data[i + 2]) / 255;
      sum += dr * dr + dg * dg + db * db;
      n++;
    }
  }
  return n > 0 ? sum / n : 1;
}

function placeBlob(
  blob: Blob,
  prepared: PreparedShape[],
  canvasSize: number
): {
  shape: PreparedShape;
  x: number;
  y: number;
  sx: number;
  sy: number;
  mode: "fixed" | "free";
  wantW: number;
  wantH: number;
} | null {
  const square = findShape(prepared, "Square Full");
  const rect = findShape(prepared, "Rectangle Medium");
  const circle = findShape(prepared, "Full Circle");
  if (!square && !rect && !circle) return null;

  const bw = Math.max(6, blob.maxX - blob.minX + 1);
  const bh = Math.max(6, blob.maxY - blob.minY + 1);
  const cx = clamp((blob.minX + blob.maxX) / 2, 0, canvasSize);
  const cy = clamp((blob.minY + blob.maxY) / 2, 0, canvasSize);
  const aspect = bw / bh;
  const wantW = bw * 1.08;
  const wantH = bh * 1.08;
  const fill = blob.area / Math.max(1, bw * bh);

  // Ground: wide lower band
  if (
    cy > canvasSize * 0.52 &&
    aspect > 1.5 &&
    bh < canvasSize * 0.5 &&
    (rect || square)
  ) {
    const sh = rect || square!;
    const sc = scalesForContent(sh, canvasSize * 1.1, wantH);
    return {
      shape: sh,
      x: canvasSize / 2,
      y: cy,
      sx: sc.sx,
      sy: sc.sy,
      mode: "free",
      wantW: canvasSize * 1.1,
      wantH,
    };
  }

  // Round compact → circle
  if (
    circle &&
    fill > 0.5 &&
    aspect > 0.72 &&
    aspect < 1.38 &&
    Math.max(bw, bh) < canvasSize * 0.5
  ) {
    const d = Math.max(wantW, wantH);
    const sc = scalesForContent(circle, d, d);
    return {
      shape: circle,
      x: cx,
      y: cy,
      sx: sc.sx,
      sy: sc.sy,
      mode: "fixed",
      wantW: d,
      wantH: d,
    };
  }

  // Square-ish
  if (square && aspect > 0.78 && aspect < 1.28) {
    const d = Math.max(wantW, wantH);
    const sc = scalesForContent(square, d, d);
    return {
      shape: square,
      x: cx,
      y: cy,
      sx: sc.sx,
      sy: sc.sy,
      mode: "fixed",
      wantW: d,
      wantH: d,
    };
  }

  // Default free rect
  const sh = rect || square || circle!;
  const sc = scalesForContent(sh, wantW, wantH);
  return {
    shape: sh,
    x: cx,
    y: cy,
    sx: sc.sx,
    sy: sc.sy,
    mode: sc.mode,
    wantW,
    wantH,
  };
}

function layerColor(layer: EmblemLayer): RGB {
  // Reconstruct RGB from HSB for stamping
  const h = layer.hue;
  const s = layer.saturation;
  const v = layer.brightness;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0,
    g = 0,
    b = 0;
  switch (i % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    default:
      r = v;
      g = p;
      b = q;
  }
  return { r: r * 255, g: g * 255, b: b * 255 };
}

function rebuildComposite(
  layers: EmblemLayer[],
  prepared: PreparedShape[],
  size: number
): ImageData {
  const composite = new ImageData(size, size);
  const sorted = [...layers].sort((a, b) => a.zIndex - b.zIndex);
  for (const L of sorted) {
    const S = prepared.find((p) => p.meta.name === L.shapeName);
    if (!S) continue;
    stampOnto(
      composite,
      S.mask,
      L.x,
      L.y,
      L.rotation,
      L.scaleX,
      L.scaleY,
      layerColor(L)
    );
  }
  return composite;
}

/**
 * Spend up to `budgetMs` hill-climbing layer poses against the target.
 * This is what makes Thorough/Maximum actually "think longer".
 */
async function thinkLonger(
  target: ImageData,
  layers: EmblemLayer[],
  prepared: PreparedShape[],
  budgetMs: number,
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<{ composite: ImageData; trials: number; improved: number }> {
  if (budgetMs <= 0 || layers.length === 0) {
    return {
      composite: rebuildComposite(layers, prepared, target.width),
      trials: 0,
      improved: 0,
    };
  }

  const size = target.width;
  let composite = rebuildComposite(layers, prepared, size);
  let bestErr = mseAlphaWeighted(target, composite);
  let trials = 0;
  let improved = 0;
  const tStart = performance.now();
  let lastUi = tStart;

  // Don't move full-canvas sky (z0) much — only tiny tweaks
  const movable = layers.filter((l) => l.zIndex > 0);
  if (movable.length === 0) {
    return { composite, trials: 0, improved: 0 };
  }

  while (performance.now() - tStart < budgetMs) {
    if (cancel?.cancelled) break;

    const layer = movable[(Math.random() * movable.length) | 0];
    const backup = {
      x: layer.x,
      y: layer.y,
      rotation: layer.rotation,
      scaleX: layer.scaleX,
      scaleY: layer.scaleY,
    };

    // Random mutation strength decays slightly over time
    const t = (performance.now() - tStart) / budgetMs;
    const amp = 1 - t * 0.5;
    const kind = Math.random();
    if (kind < 0.45) {
      layer.x = clamp(layer.x + (Math.random() - 0.5) * 28 * amp, 0, size);
      layer.y = clamp(layer.y + (Math.random() - 0.5) * 28 * amp, 0, size);
    } else if (kind < 0.75) {
      const m = 1 + (Math.random() - 0.5) * 0.35 * amp;
      layer.scaleX = clamp(layer.scaleX * m, 0.04, 3.2);
      if (layer.scaleMode === "fixed") {
        layer.scaleY = Math.abs(layer.scaleX);
      } else {
        layer.scaleY = clamp(
          layer.scaleY * (1 + (Math.random() - 0.5) * 0.35 * amp),
          0.04,
          3.2
        );
      }
    } else if (kind < 0.9) {
      layer.rotation = (layer.rotation + (Math.random() - 0.5) * 40 * amp + 360) % 360;
    } else {
      // Combined small nudge
      layer.x = clamp(layer.x + (Math.random() - 0.5) * 12 * amp, 0, size);
      layer.y = clamp(layer.y + (Math.random() - 0.5) * 12 * amp, 0, size);
      const m = 1 + (Math.random() - 0.5) * 0.15 * amp;
      layer.scaleX = clamp(layer.scaleX * m, 0.04, 3.2);
      if (layer.scaleMode === "fixed") layer.scaleY = Math.abs(layer.scaleX);
    }

    const trial = rebuildComposite(layers, prepared, size);
    const err = mseAlphaWeighted(target, trial);
    trials++;

    if (err < bestErr - 1e-7) {
      bestErr = err;
      composite = trial;
      improved++;
    } else {
      // Revert
      layer.x = backup.x;
      layer.y = backup.y;
      layer.rotation = backup.rotation;
      layer.scaleX = backup.scaleX;
      layer.scaleY = backup.scaleY;
    }

    const now = performance.now();
    if (now - lastUi > 200) {
      lastUi = now;
      const left = Math.max(0, budgetMs - (now - tStart));
      onProgress?.({
        phase: "think",
        layer: layers.length,
        maxLayers: MAX_LAYERS,
        bestError: bestErr,
        message: `Thinking… ${Math.ceil(left / 1000)}s left · ${improved}/${trials} improvements · err ${(bestErr * 100).toFixed(1)}`,
      });
      await yieldToUi();
    }
  }

  // Final rebuild after possible last revert
  composite = rebuildComposite(layers, prepared, size);
  return { composite, trials, improved };
}

export type RegionSolveResult = SolverResult;

export async function solveRegionFirst(
  target: ImageData,
  prepared: PreparedShape[],
  quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<RegionSolveResult> {
  const t0 = performance.now();
  const cfg = qualityCfg(quality);
  const size = target.width;
  const pixelCount = size * size;
  const layers: EmblemLayer[] = [];
  const composite = new ImageData(size, size);
  let z = 0;

  const report = (msg: string) => {
    onProgress?.({
      phase: "region",
      layer: layers.length,
      maxLayers: MAX_LAYERS,
      bestError: 1,
      message: msg,
    });
  };

  // ─── 1) Sky ────────────────────────────────────────────────────
  report(
    `Region [${quality}]: sky · ${cfg.colors} colors · up to ${cfg.maxRegions} regions…`
  );
  await yieldToUi();

  const bg = estimateBorderBg(target);
  const sq =
    findShape(prepared, "Square Full") ||
    findShape(prepared, "Round Square") ||
    prepared[0];

  if (sq) {
    const sc = scalesForContent(sq, size * 1.2, size * 1.2);
    const layer = makeLayer(
      sq,
      size / 2,
      size / 2,
      0,
      sc.sx,
      sc.sy,
      "fixed",
      bg,
      z++
    );
    layers.push(layer);
    stampOnto(
      composite,
      sq.mask,
      layer.x,
      layer.y,
      0,
      layer.scaleX,
      layer.scaleY,
      bg
    );
  }

  if (cancel?.cancelled) {
    return finish(layers, target, composite, t0);
  }

  // ─── 2) Connected blobs only (no same-color merge across image) ─
  report(`Region [${quality}]: quantize ${cfg.colors} colors…`);
  await yieldToUi();

  const { labels } = quantizeColors(target, cfg.colors, cfg.kmIters);
  const minArea = Math.max(36, Math.floor(pixelCount * cfg.minAreaFrac));
  let blobs = extractBlobs(target, labels, minArea);

  blobs = blobs.filter((blob) => {
    const c = { r: blob.r, g: blob.g, b: blob.b };
    // Skip large sky-colored areas
    if (colorDist2(c, bg) < 30 * 30 * 3) {
      if (blob.border || blob.area > pixelCount * 0.1) return false;
    }
    return true;
  });
  blobs.sort((a, b) => b.area - a.area);

  report(
    `Region [${quality}]: ${blobs.length} blobs · placing (content-scaled)…`
  );
  await yieldToUi();

  let placed = 0;
  for (const blob of blobs) {
    if (cancel?.cancelled || layers.length >= MAX_LAYERS) break;
    if (placed >= cfg.maxRegions) break;

    const color: RGB = { r: blob.r, g: blob.g, b: blob.b };
    const bw = blob.maxX - blob.minX + 1;
    const bh = blob.maxY - blob.minY + 1;
    if (bw < 5 || bh < 5) continue;

    let place = placeBlob(blob, prepared, size);
    if (!place) continue;

    // Thorough/balanced: nudge position to cut local error
    if (cfg.refine) {
      let best = {
        x: place.x,
        y: place.y,
        err: localError(
          target,
          composite,
          place.x,
          place.y,
          place.wantW / 2,
          place.wantH / 2
        ),
      };
      // Simulate stamp colors into a temp sense: try offsets without full stamp
      // Use target color match under bbox as proxy (already have blob color)
      const step = quality === "thorough" ? 3 : 5;
      for (const dx of [-step * 2, -step, 0, step, step * 2]) {
        for (const dy of [-step * 2, -step, 0, step, step * 2]) {
          const x = clamp(place.x + dx, 0, size);
          const y = clamp(place.y + dy, 0, size);
          // Score: how well blob mean matches target under proposed center
          // + prefer staying near blob centroid
          const pull =
            ((x - (blob.minX + blob.maxX) / 2) ** 2 +
              (y - (blob.minY + blob.maxY) / 2) ** 2) /
            (size * size);
          const err =
            localError(
              target,
              composite,
              x,
              y,
              place.wantW / 2,
              place.wantH / 2
            ) +
            pull * 0.15;
          if (err < best.err) best = { x, y, err };
        }
      }
      place = { ...place, x: best.x, y: best.y };

      // Scale refine: ±12%
      if (quality === "thorough") {
        let bestS = { sx: place.sx, sy: place.sy, err: best.err };
        for (const m of [0.88, 0.95, 1, 1.08, 1.15]) {
          const sx = place.sx * m;
          const sy = place.sy * m;
          // Approximate: larger coverage lowers residual if color matches
          const err = localError(
            target,
            composite,
            place.x,
            place.y,
            (place.wantW * m) / 2,
            (place.wantH * m) / 2
          );
          if (err < bestS.err) bestS = { sx, sy, err };
        }
        place = { ...place, sx: bestS.sx, sy: bestS.sy };
      }
    }

    const layer = makeLayer(
      place.shape,
      place.x,
      place.y,
      0,
      place.sx,
      place.sy,
      place.mode,
      color,
      z++
    );
    layers.push(layer);
    stampOnto(
      composite,
      place.shape.mask,
      layer.x,
      layer.y,
      0,
      layer.scaleX,
      layer.scaleY,
      color
    );
    placed++;

    if (placed % 2 === 0) {
      report(
        `[${quality}] ${placed}/${Math.min(cfg.maxRegions, blobs.length)}: ${place.shape.meta.name} ${bw}×${bh}`
      );
      await yieldToUi();
    }
  }

  // ─── 3) Residual small fills ───────────────────────────────────
  const circle = findShape(prepared, "Full Circle");
  const rect = findShape(prepared, "Rectangle Medium");
  if (circle && layers.length < MAX_LAYERS && !cancel?.cancelled) {
    report(`[${quality}] residual details…`);
    await yieldToUi();
    const block = Math.max(10, Math.floor(size / (quality === "thorough" ? 10 : 7)));

    for (let r = 0; r < cfg.residual && layers.length < MAX_LAYERS; r++) {
      if (cancel?.cancelled) break;
      let peak = { x: size / 2, y: size / 2, e: 0 };
      for (let by = 0; by < size; by += block) {
        for (let bx = 0; bx < size; bx += block) {
          let e = 0,
            n = 0;
          for (let y = by; y < Math.min(size, by + block); y += 2) {
            for (let x = bx; x < Math.min(size, bx + block); x += 2) {
              const i = (y * size + x) * 4;
              if (target.data[i + 3] < 16) continue;
              const dr = target.data[i] - composite.data[i];
              const dg = target.data[i + 1] - composite.data[i + 1];
              const db = target.data[i + 2] - composite.data[i + 2];
              e += dr * dr + dg * dg + db * db;
              n++;
            }
          }
          const avg = n ? e / n : 0;
          if (avg > peak.e) {
            peak = {
              x: clamp(bx + block / 2, 0, size),
              y: clamp(by + block / 2, 0, size),
              e: avg,
            };
          }
        }
      }
      if (peak.e < 1800) break;

      const ix = Math.min(size - 1, Math.max(0, Math.round(peak.x)));
      const iy = Math.min(size - 1, Math.max(0, Math.round(peak.y)));
      const pi = (iy * size + ix) * 4;
      const color: RGB = {
        r: target.data[pi],
        g: target.data[pi + 1],
        b: target.data[pi + 2],
      };
      if (colorDist2(color, bg) < 28 * 28 * 3) continue;

      const d = size * (quality === "thorough" ? 0.07 : 0.09);
      const sh = circle;
      const sc = scalesForContent(sh, d, d);
      const layer = makeLayer(
        sh,
        peak.x,
        peak.y,
        0,
        sc.sx,
        sc.sy,
        "fixed",
        color,
        z++
      );
      layers.push(layer);
      stampOnto(
        composite,
        sh.mask,
        layer.x,
        layer.y,
        0,
        layer.scaleX,
        layer.scaleY,
        color
      );
      void rect;
    }
  }

  layers.forEach((l, i) => {
    l.zIndex = i;
    l.opacity = 1;
    l.x = clamp(l.x, 0, size);
    l.y = clamp(l.y, 0, size);
  });

  // ─── 4) Time-budgeted pose optimization ("think longer") ───────
  let finalComposite = composite;
  if (cfg.thinkMs > 0 && !cancel?.cancelled) {
    report(
      `[${quality}] thinking for up to ${(cfg.thinkMs / 1000).toFixed(0)}s to improve poses…`
    );
    await yieldToUi();
    const thought = await thinkLonger(
      target,
      layers,
      prepared,
      cfg.thinkMs,
      onProgress,
      cancel
    );
    finalComposite = thought.composite;
    report(
      `[${quality}] think done: ${thought.improved}/${thought.trials} improvements`
    );
  }

  layers.forEach((l, i) => {
    l.zIndex = i;
    l.opacity = 1;
    l.x = clamp(l.x, 0, size);
    l.y = clamp(l.y, 0, size);
  });

  const elapsed = performance.now() - t0;
  report(
    `[${quality}] done: ${layers.length} layers in ${(elapsed / 1000).toFixed(1)}s`
  );
  return finish(layers, target, finalComposite, t0);
}

function finish(
  layers: EmblemLayer[],
  target: ImageData,
  composite: ImageData,
  t0: number
): RegionSolveResult {
  const finalError = mseAlphaWeighted(target, composite);
  const fidelity = fidelityFromError(finalError);
  return {
    layers,
    fidelity,
    finalError,
    elapsedMs: performance.now() - t0,
  };
}
