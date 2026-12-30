import type { EmblemLayer } from "../types";
import { CANVAS_SIZE, SHAPE_NATIVE } from "../types";
import { hsvToRgb } from "./color";
import { findShape, getOutlineCanvas, loadShapeImage } from "./catalog";

export function createLayerId(): string {
  return `L${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultLayer(
  shapeName: string,
  category: EmblemLayer["category"],
  zIndex: number
): EmblemLayer {
  return {
    id: createLayerId(),
    shapeName,
    category,
    x: CANVAS_SIZE / 2,
    y: CANVAS_SIZE / 2,
    rotation: 0,
    scaleX: 1.15,
    scaleY: 1.15,
    scaleMode: "fixed",
    hue: 0,
    saturation: 0,
    brightness: 1,
    opacity: 1,
    outline: false,
    zIndex,
  };
}

/** Draw one layer onto a 2D context (canvas already sized). */
export async function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: EmblemLayer
): Promise<void> {
  const meta = findShape(layer.shapeName);
  if (!meta) return;
  const img = await loadShapeImage(meta);
  const source: CanvasImageSource = layer.outline
    ? getOutlineCanvas(img)
    : img;

  const [r, g, b] = hsvToRgb(layer.hue, layer.saturation, layer.brightness);

  // Tint via offscreen: multiply white shape by color
  const w = (img as HTMLImageElement).naturalWidth || SHAPE_NATIVE;
  const h = (img as HTMLImageElement).naturalHeight || SHAPE_NATIVE;
  const tint = document.createElement("canvas");
  tint.width = w;
  tint.height = h;
  const tctx = tint.getContext("2d")!;
  tctx.drawImage(source, 0, 0);
  tctx.globalCompositeOperation = "source-in";
  tctx.fillStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},1)`;
  tctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  const sx =
    layer.scaleMode === "fixed"
      ? Math.abs(layer.scaleX) * Math.sign(layer.scaleX || 1)
      : layer.scaleX;
  const sy =
    layer.scaleMode === "fixed"
      ? Math.abs(layer.scaleX) * Math.sign(layer.scaleY || 1)
      : layer.scaleY;
  // Keep flip on X when fixed mode
  const scaleX =
    layer.scaleMode === "fixed"
      ? Math.abs(layer.scaleX) * (layer.scaleX < 0 ? -1 : 1)
      : layer.scaleX;
  const scaleY =
    layer.scaleMode === "fixed" ? Math.abs(layer.scaleX) : layer.scaleY;
  void sx;
  void sy;
  ctx.scale(scaleX, scaleY);
  ctx.drawImage(tint, -w / 2, -h / 2);
  ctx.restore();
}

/** Synchronous draw when images already cached (solver path uses ImageData). */
export function drawLayerSync(
  ctx: CanvasRenderingContext2D,
  layer: EmblemLayer,
  img: HTMLImageElement,
  outlineCanvas?: HTMLCanvasElement
): void {
  const source: CanvasImageSource =
    layer.outline && outlineCanvas ? outlineCanvas : img;
  const [r, g, b] = hsvToRgb(layer.hue, layer.saturation, layer.brightness);
  const w = img.naturalWidth || SHAPE_NATIVE;
  const h = img.naturalHeight || SHAPE_NATIVE;

  const tint = document.createElement("canvas");
  tint.width = w;
  tint.height = h;
  const tctx = tint.getContext("2d")!;
  tctx.drawImage(source, 0, 0);
  tctx.globalCompositeOperation = "source-in";
  tctx.fillStyle = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},1)`;
  tctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  const scaleX =
    layer.scaleMode === "fixed"
      ? Math.abs(layer.scaleX) * (layer.scaleX < 0 ? -1 : 1)
      : layer.scaleX;
  const scaleY =
    layer.scaleMode === "fixed" ? Math.abs(layer.scaleX) : layer.scaleY;
  ctx.scale(scaleX, scaleY);
  ctx.drawImage(tint, -w / 2, -h / 2);
  ctx.restore();
}

export async function renderEmblem(
  layers: EmblemLayer[],
  size = CANVAS_SIZE
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const sorted = [...layers].sort((a, b) => a.zIndex - b.zIndex);
  for (const layer of sorted) {
    await drawLayer(ctx, layer);
  }
  return canvas;
}

export function clearCanvas(
  ctx: CanvasRenderingContext2D,
  size = CANVAS_SIZE
): void {
  ctx.clearRect(0, 0, size, size);
}

export async function renderToContext(
  ctx: CanvasRenderingContext2D,
  layers: EmblemLayer[],
  size = CANVAS_SIZE
): Promise<void> {
  clearCanvas(ctx, size);
  const sorted = [...layers].sort((a, b) => a.zIndex - b.zIndex);
  for (const layer of sorted) {
    await drawLayer(ctx, layer);
  }
}
