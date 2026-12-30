/**
 * Pixel-accurate BO2 emblem solver.
 *
 * Strategy:
 *  1) Color regions → seed locations + rough size
 *  2) For each region, pick shape/pose by RGB match to SOURCE (not silhouette alone)
 *  3) Residual greedy stamps to fill remaining error (up to 32 layers)
 *
 * Fast: precomputed masks, tools-only (~61), limited pose search.
 */
import type {
  EmblemLayer,
  SolverProgress,
  SolverQuality,
  SolverResult,
} from "../types";
import { MAX_LAYERS, SHAPE_NATIVE } from "../types";
import { createLayerId } from "../shapes/renderer";
import {
  extractBlobs,
  quantizeColors,
  rgbToHsv255,
  type Blob,
} from "./regions";
import type { FitShape } from "./fit";
import {
  energySeeds,
  improvementScore,
  residualEnergy,
  sampleUnderShape,
  stampOnto,
  type RGB,
} from "./pixelScore";
import {
  fidelityFromError,
  mseAlphaWeighted,
  yieldToUi,
} from "./imageData";
import { hsvToRgb } from "../shapes/color";

// Re-export prepare types so existing imports of PreparedShape keep working
export type { PreparedShape } from "./prepare";
export { prepareShapes, pickAutoShapes } from "./prepare";
import type { PreparedShape } from "./prepare";

/** Core TOOLS that actually reconstruct cartoons — ordered by usefulness */
const CORE_SHAPES = [
  "Full Circle",
  "Circle 02",
  "Square Full",
  "Rectangle Medium",
  "Round Square",
  "Triangle Wide",
  "Half Circle",
  "Quarter Circle",
  "Diamond",
  "Cone",
  "Pie Slice",
  "Pyramid",
  "Half Tube",
  "Tube",
  "Heart",
  "Half Heart",
  "Monolith",
  "Shield",
  "Pillow",
  "Rock",
  "Bone",
  "Curved Line",
  "Ninja Star",
  "Shuriken",
  "Half Star",
  "Half Shuriken",
  "Asterisk Full",
  "Thimble",
  "Scoop",
  "Lamp Shade",
  "Kiss",
  "Igloo",
  "Swoop",
  "Visor",
  "Flag No Wind",
  "Flag Breeze",
  "Paint Splash",
  "Scribble",
];

function qualityConfig(q: SolverQuality) {
  switch (q) {
    case "quick":
      return {
        colors: 12,
        minAreaFrac: 0.003,
        maxLayers: 24,
        seeds: 4,
        rotations: [0, 30, 45, 90, 135, 180, 270],
        scaleMults: [0.8, 1.0, 1.2],
        residualLayers: 8,
        coreOnly: true,
      };
    case "thorough":
    case "maximum":
      return {
        colors: 18,
        minAreaFrac: 0.0012,
        maxLayers: MAX_LAYERS,
        seeds: 7,
        rotations: [0, 20, 40, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330],
        scaleMults: [0.7, 0.85, 1.0, 1.15, 1.35, 1.55],
        residualLayers: 16,
        coreOnly: false,
      };
    default:
      return {
        colors: 14,
        minAreaFrac: 0.0018,
        maxLayers: MAX_LAYERS,
        seeds: 5,
        rotations: [0, 30, 45, 90, 135, 180, 225, 270],
        scaleMults: [0.75, 0.9, 1.05, 1.2, 1.4],
        residualLayers: 12,
        coreOnly: true,
      };
  }
}

function toFit(p: PreparedShape): FitShape {
  return {
    meta: p.meta,
    baseCanvas: p.baseCanvas,
    mask: p.mask,
    fillRatio: p.fillRatio,
  };
}

function rgbToLayerColor(c: RGB): {
  hue: number;
  saturation: number;
  brightness: number;
} {
  const hsv = rgbToHsv255(c.r, c.g, c.b);
  return {
    hue: hsv.h,
    saturation: hsv.s < 0.05 ? hsv.s : Math.min(1, hsv.s * 1.12 + 0.02),
    brightness: Math.min(1, Math.max(0.05, hsv.v * 1.03)),
  };
}

function makeLayer(
  shapeName: string,
  category: EmblemLayer["category"],
  x: number,
  y: number,
  rot: number,
  scaleX: number,
  scaleY: number,
  mode: "fixed" | "free",
  color: RGB,
  zIndex: number
): EmblemLayer {
  const col = rgbToLayerColor(color);
  return {
    id: createLayerId(),
    shapeName,
    category,
    x,
    y,
    rotation: rot,
    scaleX,
    scaleY,
    scaleMode: mode,
    hue: col.hue,
    saturation: col.saturation,
    brightness: col.brightness,
    opacity: 1, // solid stamps — partial alpha made BO2 results look washed out
    outline: false,
    zIndex,
  };
}

/** Scale candidates for a blob size / seed. */
function scaleCandidates(
  name: string,
  sizeHint: number,
  mults: number[]
): Array<{ sx: number; sy: number; mode: "fixed" | "free" }> {
  const n = name.toLowerCase();
  const base = Math.max(0.06, Math.min(2.5, sizeHint / SHAPE_NATIVE));
  const out: Array<{ sx: number; sy: number; mode: "fixed" | "free" }> = [];
  const isRound =
    n.includes("circle") ||
    n.includes("star") ||
    n.includes("asterisk") ||
    n.includes("shuriken");
  const isSquare = n.includes("square");
  const allowFree =
    !isRound &&
    !isSquare &&
    (n.includes("rectangle") ||
      n.includes("tube") ||
      n.includes("bone") ||
      n.includes("triangle") ||
      n.includes("half") ||
      n.includes("monolith") ||
      n.includes("cone") ||
      n.includes("pie") ||
      n.includes("flag") ||
      n.includes("swoop"));

  for (const m of mults) {
    const s = Math.max(0.06, Math.min(2.5, base * m));
    out.push({ sx: s, sy: s, mode: "fixed" });
    if (allowFree) {
      out.push({ sx: s * 1.25, sy: s * 0.75, mode: "free" });
      out.push({ sx: s * 0.75, sy: s * 1.25, mode: "free" });
    }
  }
  return out;
}

interface BestStamp {
  shape: PreparedShape;
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
  mode: "fixed" | "free";
  color: RGB;
  score: number;
}

function searchStamp(
  target: ImageData,
  composite: ImageData | null,
  shapes: PreparedShape[],
  cx: number,
  cy: number,
  sizeHint: number,
  rotations: number[],
  scaleMults: number[]
): BestStamp | null {
  let best: BestStamp | null = null;

  for (const shape of shapes) {
    const scales = scaleCandidates(shape.meta.name, sizeHint, scaleMults);
    for (const rot of rotations) {
      for (const sp of scales) {
        // Sample color from source under this pose
        const samp = sampleUnderShape(
          target,
          shape.mask,
          cx,
          cy,
          rot,
          sp.sx,
          sp.sy
        );
        if (samp.count < 8) continue;
        // Reject very noisy stamps (shape covering many different colors)
        if (samp.flatness < 0.12 && samp.solidMse > 4500) continue;

        const color: RGB = {
          r: samp.mean.r,
          g: samp.mean.g,
          b: samp.mean.b,
        };

        const imp = improvementScore(
          target,
          composite,
          shape.mask,
          cx,
          cy,
          rot,
          sp.sx,
          sp.sy,
          color
        );
        if (imp.score < 0) continue;

        // Bonus for flat solid regions (cartoons)
        const score =
          imp.score +
          samp.flatness * 0.25 -
          Math.min(0.3, samp.solidMse / 20000);

        if (!best || score > best.score) {
          best = {
            shape,
            x: cx,
            y: cy,
            rot,
            sx: sp.sx,
            sy: sp.sy,
            mode: sp.mode,
            color,
            score,
          };
        }
      }
    }
  }
  return best;
}

function searchStampAtBlob(
  target: ImageData,
  composite: ImageData | null,
  shapes: PreparedShape[],
  blob: Blob,
  rotations: number[],
  scaleMults: number[]
): BestStamp | null {
  const bw = blob.maxX - blob.minX + 1;
  const bh = blob.maxY - blob.minY + 1;
  const sizeHint = Math.max(bw, bh) * 1.05;

  // Try blob center + a couple offsets toward mass
  const centers = [
    { x: blob.cx, y: blob.cy },
    { x: (blob.minX + blob.maxX) / 2, y: (blob.minY + blob.maxY) / 2 },
  ];

  let best: BestStamp | null = null;
  for (const c of centers) {
    const hit = searchStamp(
      target,
      composite,
      shapes,
      c.x,
      c.y,
      sizeHint,
      rotations,
      scaleMults
    );
    if (hit && (!best || hit.score > best.score)) best = hit;
  }

  // Also try size from min side (for circles that should not use max bbox)
  const hit2 = searchStamp(
    target,
    composite,
    shapes,
    blob.cx,
    blob.cy,
    Math.min(bw, bh) * 1.15,
    rotations,
    scaleMults
  );
  if (hit2 && (!best || hit2.score > best.score)) best = hit2;

  return best;
}

async function renderLayersToImageData(
  layers: EmblemLayer[],
  prepared: PreparedShape[],
  size: number
): Promise<ImageData> {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const sorted = [...layers].sort((a, b) => a.zIndex - b.zIndex);
  for (const L of sorted) {
    const S = prepared.find((p) => p.meta.name === L.shapeName);
    if (!S) continue;
    const [r, g, b] = hsvToRgb(L.hue, L.saturation, L.brightness);
    const nw = S.baseCanvas.width;
    const nh = S.baseCanvas.height;
    const tint = document.createElement("canvas");
    tint.width = nw;
    tint.height = nh;
    const tctx = tint.getContext("2d")!;
    tctx.drawImage(S.baseCanvas, 0, 0);
    tctx.globalCompositeOperation = "source-in";
    tctx.fillStyle = `rgb(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0})`;
    tctx.fillRect(0, 0, nw, nh);
    ctx.save();
    ctx.globalAlpha = L.opacity;
    ctx.translate(L.x, L.y);
    ctx.rotate((L.rotation * Math.PI) / 180);
    const sx =
      L.scaleMode === "fixed"
        ? Math.abs(L.scaleX) * (L.scaleX < 0 ? -1 : 1)
        : L.scaleX;
    const sy = L.scaleMode === "fixed" ? Math.abs(L.scaleX) : L.scaleY;
    ctx.scale(sx, sy);
    ctx.drawImage(tint, -nw / 2, -nh / 2);
    ctx.restore();
  }
  return ctx.getImageData(0, 0, size, size);
}

export async function solveEmblem(
  targetFull: ImageData,
  prepared: PreparedShape[],
  quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void,
  signal?: { cancelled: boolean }
): Promise<SolverResult> {
  const t0 = performance.now();
  const cfg = qualityConfig(quality);
  const size = targetFull.width;

  // Prefer core shapes first in search order
  const core = prepared.filter((p) => CORE_SHAPES.includes(p.meta.name));
  const rest = prepared.filter((p) => !CORE_SHAPES.includes(p.meta.name));
  const shapePool = cfg.coreOnly
    ? core.length
      ? core
      : prepared
    : [...core, ...rest];

  const report = (phase: string, layer: number, message: string, err = 1) => {
    onProgress?.({
      phase,
      layer,
      maxLayers: cfg.maxLayers,
      bestError: err,
      message,
    });
  };

  report("init", 0, "Segmenting colors…");
  await yieldToUi();
  const { labels } = quantizeColors(targetFull, cfg.colors, 10);
  const minArea = Math.max(14, Math.floor(size * size * cfg.minAreaFrac));
  let blobs = extractBlobs(targetFull, labels, minArea);
  // Largest first (background first)
  blobs = blobs.slice(0, cfg.maxLayers);
  report("segment", 0, `${blobs.length} regions · matching to source pixels…`);
  await yieldToUi();

  const layers: EmblemLayer[] = [];
  const composite = new ImageData(size, size);
  let z = 0;

  // ---- Pass 1: one best stamp per color region ----
  for (let bi = 0; bi < blobs.length && layers.length < cfg.maxLayers; bi++) {
    if (signal?.cancelled) break;
    const blob = blobs[bi];

    if (bi % 2 === 0) {
      report("layer", layers.length + 1, `Region ${bi + 1}/${blobs.length}…`);
      await yieldToUi();
    }

    // Full-canvas background
    const areaFrac = blob.area / (size * size);
    if (blob.border && areaFrac > 0.2) {
      const sq =
        prepared.find((p) => p.meta.name === "Square Full") || prepared[0];
      const color: RGB = { r: blob.r, g: blob.g, b: blob.b };
      const cover = (size * 1.12) / SHAPE_NATIVE;
      layers.push(
        makeLayer(
          sq.meta.name,
          sq.meta.category as EmblemLayer["category"],
          size / 2,
          size / 2,
          0,
          cover,
          cover,
          "fixed",
          color,
          z++
        )
      );
      stampOnto(
        composite,
        sq.mask,
        size / 2,
        size / 2,
        0,
        cover,
        cover,
        color
      );
      continue;
    }

    const best = searchStampAtBlob(
      targetFull,
      composite,
      shapePool,
      blob,
      cfg.rotations,
      cfg.scaleMults
    );

    if (!best || best.score < 0.02) continue;

    layers.push(
      makeLayer(
        best.shape.meta.name,
        best.shape.meta.category as EmblemLayer["category"],
        best.x,
        best.y,
        best.rot,
        best.sx,
        best.sy,
        best.mode,
        best.color,
        z++
      )
    );
    stampOnto(
      composite,
      best.shape.mask,
      best.x,
      best.y,
      best.rot,
      best.sx,
      best.sy,
      best.color
    );
  }

  // ---- Pass 2: residual greedy fill ----
  const residualBudget = Math.min(
    cfg.residualLayers,
    cfg.maxLayers - layers.length
  );
  if (residualBudget > 0 && !signal?.cancelled) {
    report("residual", layers.length, "Filling gaps from source…");
    await yieldToUi();

    for (let r = 0; r < residualBudget; r++) {
      if (signal?.cancelled) break;
      const energy = residualEnergy(targetFull, composite);
      // mean residual
      let meanE = 0;
      for (let i = 0; i < energy.length; i++) meanE += energy[i];
      meanE /= energy.length;
      if (meanE < 0.006) break;

      const seeds = energySeeds(energy, size, size, cfg.seeds);
      let best: BestStamp | null = null;

      for (const seed of seeds) {
        // Size hint from local energy blob — use moderate default
        const sizeHint = size * 0.18;
        const hit = searchStamp(
          targetFull,
          composite,
          shapePool,
          seed.x,
          seed.y,
          sizeHint,
          cfg.rotations,
          cfg.scaleMults
        );
        // Also try smaller detail
        const hit2 = searchStamp(
          targetFull,
          composite,
          shapePool,
          seed.x,
          seed.y,
          size * 0.1,
          cfg.rotations,
          cfg.scaleMults
        );
        for (const h of [hit, hit2]) {
          if (h && (!best || h.score > best.score)) best = h;
        }
      }

      if (!best || best.score < 0.03) break;

      layers.push(
        makeLayer(
          best.shape.meta.name,
          best.shape.meta.category as EmblemLayer["category"],
          best.x,
          best.y,
          best.rot,
          best.sx,
          best.sy,
          best.mode,
          best.color,
          z++
        )
      );
      stampOnto(
        composite,
        best.shape.mask,
        best.x,
        best.y,
        best.rot,
        best.sx,
        best.sy,
        best.color
      );

      if (r % 2 === 0) {
        report(
          "residual",
          layers.length,
          `Detail ${r + 1}/${residualBudget}: ${best.shape.meta.name}`
        );
        await yieldToUi();
      }
    }
  }

  layers.forEach((l, i) => {
    l.zIndex = i;
  });

  report("score", layers.length, "Scoring…");
  await yieldToUi();
  let finalError = 0.4;
  try {
    const comp = await renderLayersToImageData(layers, prepared, size);
    finalError = mseAlphaWeighted(targetFull, comp);
  } catch {
    finalError = mseAlphaWeighted(targetFull, composite);
  }

  const elapsedMs = performance.now() - t0;
  const fidelity = fidelityFromError(finalError);
  report(
    "done",
    layers.length,
    `Done — ${layers.length} layers in ${(elapsedMs / 1000).toFixed(1)}s · ~${fidelity}%`
  );

  return { layers, fidelity, finalError, elapsedMs };
}

/**
 * Stage C — residual catalog polish on top of an existing layer stack.
 * Fills remaining error hotspots until max layers or plateau.
 */
export async function polishResidual(
  targetFull: ImageData,
  prepared: PreparedShape[],
  existing: EmblemLayer[],
  quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void,
  signal?: { cancelled: boolean }
): Promise<SolverResult> {
  const t0 = performance.now();
  const cfg = qualityConfig(quality);
  const size = targetFull.width;
  const core = prepared.filter((p) => CORE_SHAPES.includes(p.meta.name));
  const rest = prepared.filter((p) => !CORE_SHAPES.includes(p.meta.name));
  const shapePool = cfg.coreOnly
    ? core.length
      ? core
      : prepared
    : [...core, ...rest];

  const layers = existing.map((l, i) => ({ ...l, zIndex: i }));
  let z = layers.length;

  // Seed composite from existing layers
  const composite = await renderLayersToImageData(layers, prepared, size);

  // Conservative residual: don't wreck a good faithful map with junk stamps
  const already = layers.length;
  const residualBudget = Math.min(
    already >= 24
      ? 4
      : already >= 16
        ? Math.min(8, cfg.residualLayers)
        : cfg.residualLayers,
    MAX_LAYERS - layers.length
  );
  const minScore = already >= 20 ? 0.055 : 0.04;

  onProgress?.({
    phase: "residual",
    layer: layers.length,
    maxLayers: MAX_LAYERS,
    bestError: 1,
    message: `Residual polish: up to ${residualBudget} careful fills…`,
  });
  await yieldToUi();

  // Prefer simple solid shapes for residual (avoid decorative junk)
  const residualPool = shapePool.filter((p) => {
    const n = p.meta.name.toLowerCase();
    return (
      n.includes("circle") ||
      n.includes("square") ||
      n.includes("rectangle") ||
      n.includes("triangle") ||
      n.includes("pillow") ||
      n.includes("cone") ||
      n.includes("pyramid") ||
      n.includes("monolith") ||
      n.includes("tube")
    );
  });
  const pool = residualPool.length >= 6 ? residualPool : shapePool;

  for (let r = 0; r < residualBudget; r++) {
    if (signal?.cancelled || layers.length >= MAX_LAYERS) break;
    const energy = residualEnergy(targetFull, composite);
    let meanE = 0;
    for (let i = 0; i < energy.length; i++) meanE += energy[i];
    meanE /= energy.length;
    if (meanE < 0.008) break;

    const seeds = energySeeds(energy, size, size, Math.min(4, cfg.seeds));
    let best: BestStamp | null = null;

    for (const seed of seeds) {
      for (const sizeHint of [size * 0.14, size * 0.09, size * 0.06]) {
        const hit = searchStamp(
          targetFull,
          composite,
          pool,
          seed.x,
          seed.y,
          sizeHint,
          cfg.rotations,
          cfg.scaleMults
        );
        if (hit && (!best || hit.score > best.score)) best = hit;
      }
    }

    if (!best || best.score < minScore) break;

    // Don't residual-spam sky/ground: skip large stamps near color of first layers
    const isBig =
      Math.abs(best.sx) * SHAPE_NATIVE > size * 0.35 ||
      Math.abs(best.sy) * SHAPE_NATIVE > size * 0.35;
    if (isBig && layers.length > 0) {
      const top = layers[0];
      // Rough HSV→RGB check via layer brightness — skip huge residual of same family
      const n = best.shape.meta.name.toLowerCase();
      if (
        (n.includes("square") || n.includes("circle") || n.includes("rectangle")) &&
        layers.length >= 2
      ) {
        // Prefer detail residual only after structure
        if (best.score < minScore + 0.03) break;
      }
      void top;
    }

    const layer = makeLayer(
      best.shape.meta.name,
      best.shape.meta.category as EmblemLayer["category"],
      best.x,
      best.y,
      best.rot,
      best.sx,
      best.sy,
      best.mode,
      best.color,
      z++
    );
    layer.opacity = 1;
    // Cap residual stamp size so it can't become another full sky
    if (Math.abs(layer.scaleX) * SHAPE_NATIVE > size * 0.55) {
      const s = (size * 0.4) / SHAPE_NATIVE;
      layer.scaleX = Math.sign(layer.scaleX || 1) * s;
      layer.scaleY = s;
      layer.scaleMode = "fixed";
    }
    layers.push(layer);
    stampOnto(
      composite,
      best.shape.mask,
      layer.x,
      layer.y,
      layer.rotation,
      layer.scaleX,
      layer.scaleY,
      best.color
    );

    if (r % 2 === 0) {
      onProgress?.({
        phase: "residual",
        layer: layers.length,
        maxLayers: MAX_LAYERS,
        bestError: meanE,
        message: `Residual ${r + 1}/${residualBudget}: ${best.shape.meta.name}`,
      });
      await yieldToUi();
    }
  }

  layers.forEach((l, i) => {
    l.zIndex = i;
    l.opacity = 1;
  });

  let finalError = mseAlphaWeighted(targetFull, composite);
  try {
    const comp = await renderLayersToImageData(layers, prepared, size);
    finalError = mseAlphaWeighted(targetFull, comp);
  } catch {
    /* keep stamp-based error */
  }

  const elapsedMs = performance.now() - t0;
  const fidelity = fidelityFromError(finalError);
  onProgress?.({
    phase: "done",
    layer: layers.length,
    maxLayers: MAX_LAYERS,
    bestError: finalError,
    message: `Polish done — ${layers.length} layers · ~${fidelity}%`,
  });

  return { layers, fidelity, finalError, elapsedMs };
}

/**
 * Fit best catalog stamp at a canvas point (semi-auto region tool).
 * Pass current composite so fits improve residual, not just bare source.
 */
export function fitShapeAtPoint(
  target: ImageData,
  prepared: PreparedShape[],
  x: number,
  y: number,
  sizeHint?: number,
  quality: SolverQuality = "balanced",
  composite: ImageData | null = null
): EmblemLayer | null {
  const cfg = qualityConfig(quality);
  const size = target.width;
  const core = prepared.filter((p) => CORE_SHAPES.includes(p.meta.name));
  const shapePool = core.length ? core : prepared;
  const hint = sizeHint ?? size * 0.16;
  let best: BestStamp | null = null;
  for (const sh of [hint, hint * 0.7, hint * 1.25, size * 0.1]) {
    const hit = searchStamp(
      target,
      composite,
      shapePool,
      x,
      y,
      sh,
      cfg.rotations,
      cfg.scaleMults
    );
    if (hit && (!best || hit.score > best.score)) best = hit;
  }
  if (!best || best.score < 0.02) return null;
  return makeLayer(
    best.shape.meta.name,
    best.shape.meta.category as EmblemLayer["category"],
    best.x,
    best.y,
    best.rot,
    best.sx,
    best.sy,
    best.mode,
    best.color,
    0
  );
}

// silence unused
void toFit;
