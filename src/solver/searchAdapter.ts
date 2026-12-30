import type { EmblemLayer, SolverQuality, SolverProgress, SolverResult } from '../types';
import { MAX_LAYERS } from '../types';
import type { PreparedShape } from './prepare';
import { rgbToHsv255 } from './regions';
import { createLayerId } from '../shapes/renderer';
import { hsvToRgb } from '../shapes/color';
import { getOutlineCanvas, loadShapeImage } from '../shapes/catalog';
import SearchWorker from './search/worker.js?worker&inline';

const outlined = 'outline/';

interface SearchLayer {
  name: string; tab: EmblemLayer['category']; x: number; y: number;
  rotate: number; scalex: number; scaley: number;
  hue: number; saturation: number; brightness: number; alpha: number;
  sourceIndex?: number;
  sceneRole?: EmblemLayer['sceneRole'];
  componentRole?: EmblemLayer['componentRole'];
}

export const SEARCH_SETTINGS = {
  quick: { workRes: 48, timeBudgetMs: 5_000, clusters: 8, randomSeeds: 32 },
  balanced: { workRes: 64, timeBudgetMs: 25_000, clusters: 12, randomSeeds: 80 },
  thorough: { workRes: 112, timeBudgetMs: 50_000, clusters: 20, randomSeeds: 128 },
  maximum: { workRes: 160, timeBudgetMs: 90_000, clusters: 24, randomSeeds: 192 },
} as const;

// Engine exports the older editor's linear-light HSV. This editor tints in sRGB.
function convertLayer(layer: SearchLayer, zIndex: number): EmblemLayer {
  const h = layer.hue * 6, i = Math.floor(h), f = h - i;
  const v = layer.brightness, s = layer.saturation;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const rgb = [[v,t,p], [q,v,p], [p,v,t], [p,q,v], [t,p,v], [v,p,q]][i % 6];
  const encode = (c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  const hsv = rgbToHsv255(...rgb.map((c) => encode(c) * 255) as [number, number, number]);
  const fixed = Math.abs(Math.abs(layer.scalex) - layer.scaley) < 1e-6;
  return {
    id: createLayerId(), shapeName: layer.name.replace(/^outline\//, ''), category: layer.tab,
    x: layer.x, y: layer.y, rotation: layer.rotate,
    scaleX: layer.scalex, scaleY: layer.scaley, scaleMode: fixed ? 'fixed' : 'free',
    hue: hsv.h, saturation: hsv.s, brightness: hsv.v,
    opacity: layer.alpha, outline: layer.name.startsWith(outlined), zIndex, ...(layer.sceneRole?{sceneRole:layer.sceneRole}:{}), ...(layer.componentRole?{componentRole:layer.componentRole}:{}),
  };
}

export async function solveSearch(
  target: ImageData, shapes: PreparedShape[], quality: SolverQuality,
  onProgress?: (p: SolverProgress) => void, cancel?: { cancelled: boolean },
  initialLayers?: EmblemLayer[],
  sceneRepair = true,
  detailRepair = true,
  maxLayers = MAX_LAYERS,
): Promise<SolverResult> {
  const started = performance.now();
  if (!shapes.length) throw new Error('No catalog shapes are available.');
  if (initialLayers?.some(l=>!shapes.some(s=>s.meta.name===l.shapeName))) {
    throw new Error('Choose a shape set that includes your current layers, or start a new conversion.');
  }
  const restore = (layer: SearchLayer, zIndex: number) => {
    const previous = layer.sourceIndex === undefined ? undefined : initialLayers?.[layer.sourceIndex];
    return previous ? { ...previous, zIndex } : convertLayer(layer, zIndex);
  };
  const settings = SEARCH_SETTINGS[quality];
  const res = settings.workRes;
  // Canvas downsamples premultiplied alpha, avoiding dark fringes on transparent art.
  const full = document.createElement('canvas');
  full.width = target.width; full.height = target.height;
  full.getContext('2d')!.putImageData(target, 0, 0);
  const small = document.createElement('canvas');
  small.width = res; small.height = res;
  small.getContext('2d')!.drawImage(full, 0, 0, res, res);
  const pixels = small.getContext('2d')!.getImageData(0, 0, res, res).data;
  function premultiply(data: Uint8ClampedArray, size: number) {
    const Tp = new Float32Array(size * size * 3), Ta = new Float32Array(size * size);
    for (let i = 0; i < Ta.length; i++) {
      Ta[i] = data[i * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) Tp[i * 3 + c] = data[i * 4 + c] / 255 * Ta[i];
    }
    return {Tp, Ta, res:size};
  }
  const {Tp,Ta} = premultiply(pixels,res);
  const fullTarget = premultiply(target.data,target.width);
  // Outlines are alternate masks of the same catalog item. Match sparse art
  // against outlined tools, and use exact masks for existing outline layers.
  const masks = shapes.map(s=>({name:s.meta.name,tab:s.meta.category,canvas:s.baseCanvas}));
  const sparse = Ta.reduce((n,a)=>n+a,0) < Ta.length*.16;
  for (const s of shapes) {
    if ((sparse && s.meta.category==='tools') || initialLayers?.some(l=>l.outline && l.shapeName===s.meta.name)) {
      masks.push({name:outlined+s.meta.name,tab:s.meta.category,canvas:getOutlineCanvas(await loadShapeImage(s.meta))});
    }
  }
  const maskRes = 128;
  const alpha = new Uint8Array(masks.length * maskRes * maskRes);
  const mask = document.createElement('canvas'); mask.width = maskRes; mask.height = maskRes;
  const ctx = mask.getContext('2d', { willReadFrequently: true })!;
  masks.forEach((shape, index) => {
    ctx.clearRect(0, 0, maskRes, maskRes);
    ctx.drawImage(shape.canvas, 0, 0, maskRes, maskRes);
    const d = ctx.getImageData(0, 0, maskRes, maskRes).data;
    for (let i = 0; i < maskRes * maskRes; i++) alpha[index * maskRes * maskRes + i] = d[i * 4 + 3];
  });
  const worker = new SearchWorker();
  let cancelSent = false;
  const timer = window.setInterval(() => {
    if (cancel?.cancelled && !cancelSent) {
      cancelSent = true; worker.postMessage({ type: 'cancel' });
    }
  }, 50);
  try {
    return await new Promise<SolverResult>((resolve, reject) => {
      worker.onerror = (event) => reject(new Error(event.message || 'Shape search worker failed.'));
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') {
          if (cancel?.cancelled) {
            resolve({ layers: [], fidelity: 0, finalError: 1, elapsedMs: performance.now() - started });
            return;
          }
          worker.postMessage({ type: 'solve', job: {
            ...settings, layers: maxLayers, seed: 1, nonUniform: true, fullTarget,
            allowFlip: true, refine: true, Tp, Ta,
            groupRepair: quality==='maximum'||quality==='thorough',
            sceneRepair,
            detailRepair: detailRepair&&(quality==='maximum'||quality==='thorough'),
            budgetRepair: detailRepair&&(quality==='maximum'||quality==='thorough'),
            initialLayers: initialLayers?.map(l => {
              const [r,g,b]=hsvToRgb(l.hue,l.saturation,l.brightness);
              return { name:(l.outline?outlined:'')+l.shapeName,x:l.x,y:l.y,rotate:l.rotation,scalex:l.scaleX,
                scaley:l.scaleMode==='fixed'?Math.abs(l.scaleX):l.scaleY,r,g,b,alpha:l.opacity,protected:!!l.protected,outline:l.outline,sceneRole:l.sceneRole,componentRole:l.componentRole };
            }),
          } }, [Tp.buffer, Ta.buffer, fullTarget.Tp.buffer, fullTarget.Ta.buffer]);
        } else if (data.type === 'progress') {
          const p = data.progress;
          onProgress?.({ phase: p.phase, layer: p.layer, maxLayers, preview:p.layers?.length ? p.layers.map(restore) : undefined,
            bestError: 10 ** (-p.psnr / 10),
            message: `${p.phase === 'match' ? `Matching details ${p.matched ?? 0}/${p.regions ?? '…'}` : p.phase === 'polish' ? 'Checking full-resolution details' : p.phase === 'refine' ? 'Refining the layer stack' : p.phase==='joint' ? 'Rebuilding overlapping layers' : p.phase==='scene' ? 'Fitting scene layers' : p.phase==='figure' ? 'Fitting the figure and straight rays' : p.phase==='ink' ? 'Reallocating layers for missing details' : 'Searching shapes'} · ${p.layer}/${maxLayers} layers · ${((performance.now() - started) / 1000).toFixed(1)}s`,
          });
        } else if (data.type === 'error') reject(new Error(data.message));
        else if (data.type === 'done') resolve({
          layers: data.result.layers.map(restore), polished:data.result.polished?.map(restore), fidelity: 0,
          finalError: 10 ** (-data.result.psnr / 10), elapsedMs: performance.now() - started,
          structureRefined: !!data.result.structureRefined,
          sceneSimplified: !!data.result.sceneSimplified,
          detailRefined: !!data.result.detailRefined,
          budgetRefined: !!data.result.budgetRefined,
        });
      };
      worker.postMessage({ type: 'init', alpha, res: maskRes, count: masks.length,
        names: masks.map((s) => s.name), tabs: masks.map((s) => s.tab),
      }, [alpha.buffer]);
    });
  } finally { clearInterval(timer); worker.terminate(); }
}
