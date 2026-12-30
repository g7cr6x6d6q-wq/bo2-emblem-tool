/**
 * Residual-greedy BO2 solver (fogleman/primitive style).
 *
 * Every catalog shape can be placed: Tools, letters, numbers, ranks, gear,
 * and emblems. Each layer keeps the stamp that most reduces error against
 * the picture. Wall-clock budgets still cap Quick through Maximum.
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
import {
  improvementScore,
  residualEnergy,
  energySeeds,
  sampleUnderShape,
  stampOnto,
  type RGB,
} from "./pixelScore";
import {
  fidelityFromError,
  mseAlphaWeighted,
  yieldToUi,
} from "./imageData";
import type { PreparedShape } from "./prepare";

function qualityCfg(q: SolverQuality) {
  // Wall-clock total budget forces real runtime (seed counts alone were too fast)
  switch (q) {
    case "quick":
      return {
        maxLayers: 22,
        seeds: 200,
        mutations: 40,
        climbs: 1,
        energySeeds: 8,
        budgetMs: 5_000,
      };
    case "balanced":
      return {
        maxLayers: 28,
        seeds: 350,
        mutations: 70,
        climbs: 2,
        energySeeds: 10,
        budgetMs: 25_000,
      };
    case "thorough":
      return {
        maxLayers: MAX_LAYERS,
        seeds: 500,
        mutations: 100,
        climbs: 3,
        energySeeds: 12,
        budgetMs: 50_000,
      };
    case "maximum":
      return {
        maxLayers: MAX_LAYERS,
        seeds: 700,
        mutations: 140,
        climbs: 4,
        energySeeds: 14,
        budgetMs: 90_000,
      };
    default:
      return {
        maxLayers: 28,
        seeds: 350,
        mutations: 70,
        climbs: 2,
        energySeeds: 10,
        budgetMs: 25_000,
      };
  }
}

/** Interleave categories so the search is not all letters, then all guns. */
function mixCategories(shapes: PreparedShape[]): PreparedShape[] {
  const buckets = new Map<string, PreparedShape[]>();
  for (const shape of shapes) {
    const key = shape.meta.category;
    const list = buckets.get(key);
    if (list) list.push(shape);
    else buckets.set(key, [shape]);
  }
  const keys = [...buckets.keys()];
  const mixed: PreparedShape[] = [];
  let i = 0;
  while (mixed.length < shapes.length) {
    let added = false;
    for (const key of keys) {
      const bucket = buckets.get(key)!;
      if (i < bucket.length) {
        mixed.push(bucket[i]);
        added = true;
      }
    }
    if (!added) break;
    i++;
  }
  return mixed;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function rgbToLayer(c: RGB) {
  const hsv = rgbToHsv255(c.r, c.g, c.b);
  return {
    hue: hsv.h,
    saturation: hsv.s < 0.06 ? 0 : Math.min(1, hsv.s),
    brightness: Math.min(1, Math.max(0.04, hsv.v)),
  };
}

/** Scale so the opaque part of the PNG (not the transparent padding) is wantW×wantH. */
function stampScale(
  shape: PreparedShape,
  wantW: number,
  wantH: number,
  free: boolean
) {
  const sx = clamp(wantW / Math.max(8, shape.contentW), 0.05, 3.2);
  const sy = clamp(wantH / Math.max(8, shape.contentH), 0.05, 3.2);
  if (!free || Math.abs(sx - sy) / Math.max(sx, sy) < 0.12) {
    const s = (sx + sy) / 2;
    return { sx: s, sy: s, mode: "fixed" as const };
  }
  return { sx, sy, mode: "free" as const };
}

interface Cand {
  shape: PreparedShape;
  x: number;
  y: number;
  rot: number;
  wantW: number;
  wantH: number;
  free: boolean;
  color: RGB;
  score: number;
  ssx: number;
  ssy: number;
}

function makeLayer(
  shape: PreparedShape,
  x: number,
  y: number,
  rot: number,
  sx: number,
  sy: number,
  free: boolean,
  color: RGB,
  z: number
): EmblemLayer {
  const col = rgbToLayer(color);
  const uniform = !free || Math.abs(sx - sy) / Math.max(Math.abs(sx), Math.abs(sy), 0.001) < 0.12;
  return {
    id: createLayerId(),
    shapeName: shape.meta.name,
    category: shape.meta.category as EmblemLayer["category"],
    x: clamp(x, 0, CANVAS_SIZE),
    y: clamp(y, 0, CANVAS_SIZE),
    rotation: rot,
    scaleX: clamp(sx, 0.04, 3.2),
    scaleY: clamp(uniform ? Math.sign(sy || 1) * Math.abs(sx) : sy, 0.04, 3.2),
    scaleMode: uniform ? "fixed" : "free",
    hue: col.hue,
    saturation: col.saturation,
    brightness: col.brightness,
    opacity: 1,
    outline: false,
    zIndex: z,
  };
}

/**
 * @param largeBias 0 = prefer small detail, 1 = prefer large blocks
 */
function randomCand(
  shapes: PreparedShape[],
  size: number,
  largeBias: number,
  bias?: { x: number; y: number }
): Omit<Cand, "color" | "score"> {
  const shape = shapes[(Math.random() * shapes.length) | 0];
  const name = shape.meta.name.toLowerCase();
  const isRound =
    name.includes("circle") || name.includes("pillow") || name === "round square";

  // Size: early layers want big stamps
  const u = Math.random();
  let frac: number;
  if (largeBias > 0.6) {
    frac = u < 0.5 ? rand(0.28, 0.65) : u < 0.85 ? rand(0.14, 0.32) : rand(0.08, 0.16);
  } else if (largeBias > 0.3) {
    frac = u < 0.3 ? rand(0.25, 0.5) : u < 0.7 ? rand(0.12, 0.28) : rand(0.06, 0.14);
  } else {
    frac = u < 0.2 ? rand(0.2, 0.4) : u < 0.55 ? rand(0.1, 0.22) : rand(0.04, 0.12);
  }

  let wantW = size * frac;
  let wantH = isRound ? wantW : size * frac * rand(0.5, 1.4);
  if (!isRound && Math.random() < 0.25 + largeBias * 0.2) {
    // wide ground/flag bar
    wantW = size * rand(0.45, 0.98);
    wantH = size * rand(0.08, 0.28);
  }

  const free =
    !isRound && Math.abs(wantW - wantH) / Math.max(wantW, wantH) > 0.14;
  const x = bias
    ? clamp(bias.x + rand(-size * 0.1, size * 0.1), 0, size)
    : rand(0, size);
  const y = bias
    ? clamp(bias.y + rand(-size * 0.1, size * 0.1), 0, size)
    : rand(0, size);
  const rot = isRound ? 0 : rand(0, 180);
  const st = stampScale(shape, wantW, wantH, free);
  return {
    shape,
    x,
    y,
    rot,
    wantW,
    wantH,
    free,
    ssx: st.sx,
    ssy: st.sy,
  };
}

function mutateCand(
  c: Omit<Cand, "color" | "score">,
  size: number
): Omit<Cand, "color" | "score"> {
  const name = c.shape.meta.name.toLowerCase();
  const isRound = name.includes("circle") || name.includes("pillow");
  const wantW = clamp(c.wantW * rand(0.88, 1.12), size * 0.04, size * 0.98);
  const wantH = isRound
    ? wantW
    : clamp(c.wantH * rand(0.88, 1.12), size * 0.04, size * 0.98);
  const free = !isRound;
  const st = stampScale(c.shape, wantW, wantH, free);
  return {
    shape: c.shape,
    x: clamp(c.x + rand(-size * 0.05, size * 0.05), 0, size),
    y: clamp(c.y + rand(-size * 0.05, size * 0.05), 0, size),
    rot: isRound ? 0 : (c.rot + rand(-15, 15) + 360) % 180,
    wantW,
    wantH,
    free,
    ssx: st.sx,
    ssy: st.sy,
  };
}

function evaluate(
  target: ImageData,
  composite: ImageData,
  raw: Omit<Cand, "color" | "score">
): Cand | null {
  const samp = sampleUnderShape(
    target,
    raw.shape.mask,
    raw.x,
    raw.y,
    raw.rot,
    raw.ssx,
    raw.ssy
  );
  if (samp.count < 8) return null;

  const color: RGB = {
    r: samp.mean.r,
    g: samp.mean.g,
    b: samp.mean.b,
  };
  const imp = improvementScore(
    target,
    composite,
    raw.shape.mask,
    raw.x,
    raw.y,
    raw.rot,
    raw.ssx,
    raw.ssy,
    color
  );
  // Rank by total error removed, not by how pretty a few pixels look.
  if (!imp.gain || imp.gain < 1.5) return null;

  return { ...raw, color, score: imp.gain };
}

export async function solveResidualGreedy(
  target: ImageData,
  prepared: PreparedShape[],
  quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<SolverResult> {
  const t0 = performance.now();
  const cfg = qualityCfg(quality);
  const size = target.width;
  const layers: EmblemLayer[] = [];
  const composite = new ImageData(size, size);
  let z = 0;

  const report = (msg: string, layer = layers.length) => {
    onProgress?.({
      phase: "greedy",
      layer,
      maxLayers: cfg.maxLayers,
      bestError: 1,
      message: msg,
    });
  };

  // Round-robin across tabs so a letter or a rank is not stuck behind 200 guns.
  const shapes = mixCategories(prepared);
  if (!shapes.length) {
    return {
      layers: [],
      fidelity: 0,
      finalError: 1,
      elapsedMs: performance.now() - t0,
    };
  }

  report(`Greedy [${quality}]: ${shapes.length} shapes (tools, type, ranks, gear, emblems)…`);
  await yieldToUi();

  // ─── Residual layers with wall-clock budget ────────────────────
  const deadline = t0 + cfg.budgetMs;
  let li = layers.length;

  while (li < cfg.maxLayers) {
    if (cancel?.cancelled) break;
    if (performance.now() >= deadline) {
      report(`Greedy: time budget hit (${(cfg.budgetMs / 1000).toFixed(0)}s) · ${layers.length} layers`);
      break;
    }

    const energy = residualEnergy(target, composite);
    let meanE = 0;
    for (let i = 0; i < energy.length; i++) meanE += energy[i];
    meanE /= energy.length;
    if (meanE < 0.0035 && layers.length > 8) {
      report(`Greedy: residual low — stop at ${layers.length}`);
      break;
    }

    const peaks = energySeeds(energy, size, size, cfg.energySeeds);
    const largeBias = Math.max(0, 1 - layers.length / 18);
    // Time slice for this layer
    const remaining = Math.max(50, deadline - performance.now());
    const layersLeft = Math.max(1, cfg.maxLayers - layers.length);
    // First layers try the whole catalog, so they get a real slice of the budget.
    const sweepMs =
      layers.length < 2
        ? Math.min(cfg.budgetMs * 0.34, 12_000)
        : Math.max(220, remaining / layersLeft);
    const layerDeadline = Math.min(deadline, performance.now() + sweepMs);

    let best: Cand | null = null;
    let trials = 0;
    const consider = (raw: Omit<Cand, "color" | "score">) => {
      const ev = evaluate(target, composite, raw);
      trials++;
      if (ev && (!best || ev.score > best.score)) best = ev;
    };

    // Try every shape on the worst leftover spot. This is what lets a letter,
    // a rank, a gun, or an emblem win when it actually matches.
    const focus = peaks[0] ?? { x: size / 2, y: size / 2 };
    const fracs = layers.length < 2 ? [1.7, 1.05, 0.62, 0.34, 0.16] : [0.7, 0.34, 0.16];
    const coreNames = [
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
    const sweep = [
      ...coreNames
        .map((name) => shapes.find((s) => s.meta.name === name))
        .filter((s): s is PreparedShape => !!s),
      ...shapes.filter((s) => !coreNames.includes(s.meta.name)),
    ];
    for (const shape of sweep) {
      if (cancel?.cancelled || performance.now() >= layerDeadline) break;
      const sparse = shape.fillRatio < 0.62;
      for (const frac of fracs) {
        const want = size * frac;
        const square = stampScale(shape, want, want, false);
        consider({
          shape,
          x: focus.x,
          y: focus.y,
          rot: 0,
          wantW: want,
          wantH: want,
          free: false,
          ssx: square.sx,
          ssy: square.sy,
        });
        if (!sparse) continue;
        const wide = stampScale(shape, want * 1.35, want * 0.55, true);
        consider({
          shape,
          x: focus.x,
          y: focus.y,
          rot: 0,
          wantW: want * 1.35,
          wantH: want * 0.55,
          free: true,
          ssx: wide.sx,
          ssy: wide.sy,
        });
        const turned = stampScale(shape, want, want, false);
        consider({
          shape,
          x: focus.x,
          y: focus.y,
          rot: 90,
          wantW: want,
          wantH: want,
          free: false,
          ssx: turned.sx,
          ssy: turned.sy,
        });
      }
      if (trials % 48 === 0) await yieldToUi();
    }
    if (peaks[1] && layers.length > 0 && performance.now() < layerDeadline) {
      const spot = peaks[1];
      const want = size * (layers.length < 8 ? 0.22 : 0.14);
      for (const shape of shapes) {
        if (performance.now() >= layerDeadline) break;
        const st = stampScale(shape, want, want, false);
        consider({
          shape,
          x: spot.x,
          y: spot.y,
          rot: 0,
          wantW: want,
          wantH: want,
          free: false,
          ssx: st.sx,
          ssy: st.sy,
        });
      }
    }

    const seedsPerClimb = Math.max(40, Math.ceil(cfg.seeds / cfg.climbs));

    for (let climb = 0; climb < cfg.climbs; climb++) {
      if (cancel?.cancelled || performance.now() >= layerDeadline) break;
      let local: Cand | null = null;

      for (let s = 0; s < seedsPerClimb; s++) {
        if (performance.now() >= layerDeadline) break;
        const bias =
          peaks.length && Math.random() < 0.85
            ? peaks[(Math.random() * peaks.length) | 0]
            : undefined;
        const raw = randomCand(shapes, size, largeBias, bias);
        const ev = evaluate(target, composite, raw);
        trials++;
        if (ev && (!local || ev.score > local.score)) local = ev;
      }

      if (local) {
        for (let m = 0; m < cfg.mutations; m++) {
          if (performance.now() >= layerDeadline) break;
          const mut = mutateCand(local, size);
          const ev = evaluate(target, composite, mut);
          trials++;
          if (ev && ev.score > local.score) local = ev;
        }
        if (!best || local.score > best.score) best = local;
      }
    }

    // Forced large trials early
    if (layers.length < 12) {
      for (const shape of shapes.slice(0, 5)) {
        for (const frac of [0.5, 0.35, 0.25]) {
          const isRect = shape.meta.name.toLowerCase().includes("rect");
          const wantW = size * frac * (isRect ? 1.4 : 1);
          const wantH = size * frac * (isRect ? 0.55 : 1);
          const free = isRect;
          const st = stampScale(shape, wantW, wantH, free);
          for (const peak of peaks.slice(0, 6)) {
            const raw = {
              shape,
              x: peak.x,
              y: peak.y,
              rot: 0,
              wantW,
              wantH,
              free,
              ssx: st.sx,
              ssy: st.sy,
            };
            const ev = evaluate(target, composite, raw);
            trials++;
            if (ev && (!best || ev.score > best.score)) best = ev;
          }
        }
      }
    }

    if (!best || best.score < 4) {
      // Spend leftover time on this layer instead of quitting early
      if (performance.now() < layerDeadline - 100 && layers.length < 16) {
        // keep trying until slice ends
        while (performance.now() < layerDeadline && !cancel?.cancelled) {
          const bias = peaks.length
            ? peaks[(Math.random() * peaks.length) | 0]
            : undefined;
          const raw = randomCand(shapes, size, largeBias, bias);
          const ev = evaluate(target, composite, raw);
          trials++;
          if (ev && (!best || ev.score > best.score)) best = ev;
        }
      }
      if (!best || best.score < 4) {
        report(`Greedy: weak gain — stop at ${layers.length} (tried ${trials})`);
        // On early layers keep going with lower threshold
        if (layers.length < 10 && best && best.score > 2) {
          // accept weak
        } else if (layers.length >= 10) {
          break;
        } else {
          continue;
        }
      }
    }

    if (!best) continue;

    const layer = makeLayer(
      best.shape,
      best.x,
      best.y,
      best.rot,
      best.ssx,
      best.ssy,
      best.free,
      best.color,
      z++
    );
    layers.push(layer);
    stampOnto(
      composite,
      best.shape.mask,
      best.x,
      best.y,
      best.rot,
      best.ssx,
      best.ssy,
      best.color
    );
    li = layers.length;

    const left = Math.max(0, deadline - performance.now());
    report(
      `Greedy [${quality}]: ${layers.length}/${cfg.maxLayers} · ${best.shape.meta.name} · ~${(left / 1000).toFixed(0)}s budget left · ${trials} trials`,
      layers.length
    );
    await yieldToUi();
  }

  layers.forEach((l, i) => {
    l.zIndex = i;
    l.opacity = 1;
    l.x = clamp(l.x, 0, size);
    l.y = clamp(l.y, 0, size);
  });

  const finalError = mseAlphaWeighted(target, composite);
  const fidelity = fidelityFromError(finalError);
  const elapsedMs = performance.now() - t0;
  report(
    `Greedy done: ${layers.length} layers · ~${fidelity}% · ${(elapsedMs / 1000).toFixed(1)}s (budget ${(cfg.budgetMs / 1000).toFixed(0)}s)`
  );

  return { layers, fidelity, finalError, elapsedMs };
}
