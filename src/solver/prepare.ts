/**
 * Catalog preparation for region auto + click-fit.
 * Measures opaque content size so scales match on-screen BO2 stamps.
 */
import type { ShapeMeta, SolverQuality } from "../types";
import { buildShapeMask } from "./fit";
import { yieldToUi } from "./imageData";

export interface PreparedShape {
  meta: ShapeMeta;
  nativeW: number;
  nativeH: number;
  /** Opaque content width in PNG pixels (excludes transparent padding) */
  contentW: number;
  /** Opaque content height in PNG pixels */
  contentH: number;
  baseCanvas: HTMLCanvasElement;
  alpha64: Uint8Array;
  fillRatio: number;
  mask: Uint8Array;
}

/** Shapes Auto is allowed to place (no decorative triangles, etc.). */
export const AUTO_SHAPE_NAMES = [
  "Square Full",
  "Rectangle Medium",
  "Full Circle",
  "Circle 02",
  "Round Square",
  "Pillow",
  "Half Circle",
] as const;

function measureOpaqueContent(canvas: HTMLCanvasElement): {
  contentW: number;
  contentH: number;
} {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w,
    minY = h,
    maxX = -1,
    maxY = -1;
  const step = w > 128 ? 2 : 1;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (data[(y * w + x) * 4 + 3] < 30) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    return { contentW: w * 0.72, contentH: h * 0.72 };
  }
  return {
    contentW: Math.max(8, maxX - minX + 1),
    contentH: Math.max(8, maxY - minY + 1),
  };
}

export async function prepareShapes(
  shapes: ShapeMeta[],
  loadImage: (meta: ShapeMeta) => Promise<HTMLImageElement>,
  onProgress?: (n: number, total: number) => void,
  cancel?: { cancelled: boolean }
): Promise<PreparedShape[]> {
  const prepared: PreparedShape[] = [];
  for (let i = 0; i < shapes.length; i++) {
    if (cancel?.cancelled) return [];
    const meta = shapes[i];
    const img = await loadImage(meta);
    const baseCanvas = document.createElement("canvas");
    baseCanvas.width = img.naturalWidth;
    baseCanvas.height = img.naturalHeight;
    baseCanvas.getContext("2d")!.drawImage(img, 0, 0);
    const { mask, fillRatio } = buildShapeMask(baseCanvas);
    const { contentW, contentH } = measureOpaqueContent(baseCanvas);
    prepared.push({
      meta,
      nativeW: img.naturalWidth,
      nativeH: img.naturalHeight,
      contentW,
      contentH,
      baseCanvas,
      alpha64: mask,
      fillRatio,
      mask,
    });
    onProgress?.(i + 1, shapes.length);
    if (i % 10 === 9) await yieldToUi();
  }
  return prepared;
}

const CATEGORY_ORDER = ["tools", "type", "ranks", "gear", "emblems"] as const;

/**
 * Every catalog shape Auto may place: Tools, Type (letters and numbers),
 * Ranks, Gear, and Emblems. Quality changes how long the search runs, not
 * which shapes exist.
 */
export function pickAutoShapes(
  catalog: ShapeMeta[],
  _quality: SolverQuality
): ShapeMeta[] {
  const rank = (category: string) => {
    const i = CATEGORY_ORDER.indexOf(category as (typeof CATEGORY_ORDER)[number]);
    return i < 0 ? 99 : i;
  };
  return [...catalog].sort((a, b) => {
    const c = rank(a.category) - rank(b.category);
    if (c !== 0) return c;
    return a.name.localeCompare(b.name);
  });
}

/** scale so opaque content covers wantW×wantH canvas pixels. */
export function scalesForContent(
  shape: PreparedShape,
  wantW: number,
  wantH: number
): { sx: number; sy: number; mode: "fixed" | "free" } {
  const sx = wantW / Math.max(8, shape.contentW);
  const sy = wantH / Math.max(8, shape.contentH);
  const aspect = wantW / Math.max(1, wantH);
  if (Math.abs(aspect - 1) < 0.2) {
    const s = Math.max(sx, sy);
    return { sx: s, sy: s, mode: "fixed" };
  }
  return { sx, sy, mode: "free" };
}
