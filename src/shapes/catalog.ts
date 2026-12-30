import type { ShapeCatalog, ShapeMeta } from "../types";

// Only the standalone build supplies a catalog with embedded image URLs.
declare const __EMBEDDED_CATALOG__: ShapeCatalog | undefined;

let catalog: ShapeCatalog | null = null;
const imageCache = new Map<string, HTMLImageElement>();
const outlineCache = new Map<string, HTMLCanvasElement>();
const inflight = new Map<string, Promise<HTMLImageElement>>();

export async function loadCatalog(): Promise<ShapeCatalog> {
  if (catalog) return catalog;
  if (typeof __EMBEDDED_CATALOG__ !== 'undefined') {
    catalog = __EMBEDDED_CATALOG__;
    return catalog;
  }
  const res = await fetch("/shapes.json");
  if (!res.ok) {
    throw new Error(
      "shapes.json missing. Run: node scripts/fetch-shapes.mjs"
    );
  }
  catalog = (await res.json()) as ShapeCatalog;
  return catalog;
}

export function getCatalog(): ShapeCatalog | null {
  return catalog;
}

export function autoShapes(): ShapeMeta[] {
  return catalog?.shapes.filter((s) => s.auto) ?? [];
}

export function allShapes(): ShapeMeta[] {
  return catalog?.shapes ?? [];
}

export function findShape(name: string): ShapeMeta | undefined {
  return catalog?.shapes.find((s) => s.name === name);
}

export function shapeUrl(meta: ShapeMeta): string {
  if (meta.file.startsWith("data:image/png;base64,")) return meta.file;
  return `/shapes/${meta.file}`;
}

export function loadShapeImage(meta: ShapeMeta): Promise<HTMLImageElement> {
  const key = meta.id;
  const cached = imageCache.get(key);
  if (cached?.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  const pending = inflight.get(key);
  if (pending) return pending;

  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      imageCache.set(key, img);
      inflight.delete(key);
      resolve(img);
    };
    img.onerror = () => {
      inflight.delete(key);
      reject(new Error(`Failed to load ${meta.name}`));
    };
    img.src = shapeUrl(meta);
  });
  inflight.set(key, p);
  return p;
}

/** Build a hollow outline version of a shape (alpha edge). */
export function getOutlineCanvas(
  img: HTMLImageElement,
  thickness = 6
): HTMLCanvasElement {
  const key = `${img.src}|${thickness}`;
  const hit = outlineCache.get(key);
  if (hit) return hit;

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const src = document.createElement("canvas");
  src.width = w;
  src.height = h;
  const sctx = src.getContext("2d")!;
  sctx.drawImage(img, 0, 0);
  const data = sctx.getImageData(0, 0, w, h);
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    alpha[i] = data.data[i * 4 + 3] > 32 ? 1 : 0;
  }

  const eroded = new Uint8Array(w * h);
  const r = Math.max(1, Math.floor(thickness / 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let min = 1;
      outer: for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !alpha[ny * w + nx]) {
            min = 0;
            break outer;
          }
        }
      }
      eroded[y * w + x] = min;
    }
  }

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d")!;
  const odata = octx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const ring = alpha[i] && !eroded[i] ? 255 : 0;
    odata.data[i * 4] = 255;
    odata.data[i * 4 + 1] = 255;
    odata.data[i * 4 + 2] = 255;
    odata.data[i * 4 + 3] = ring;
  }
  octx.putImageData(odata, 0, 0);
  outlineCache.set(key, out);
  return out;
}

/** Light preload — only a few shapes so boot stays snappy. */
export async function preloadAutoShapes(
  onProgress?: (n: number, total: number) => void
): Promise<void> {
  const list = autoShapes().slice(0, 16);
  let n = 0;
  for (const m of list) {
    try {
      await loadShapeImage(m);
    } catch {
      /* ignore missing */
    }
    n++;
    onProgress?.(n, list.length);
    if (n % 4 === 0) {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
  }
}
