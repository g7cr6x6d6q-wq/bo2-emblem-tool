/**
 * Canonical auto pipeline: full catalog search in a worker, then real-render scoring.
 */
import type {
  EmblemLayer,
  SolverProgress,
  SolverQuality,
  SolverResult,
} from "../types";
import { CANVAS_SIZE, MAX_LAYERS } from "../types";
import {
  fidelityFromError,
  imageToImageData,
  mseAlphaWeighted,
  yieldToUi,
} from "./imageData";
import { solveSearch } from "./searchAdapter";
import {
  pickAutoShapes,
  prepareShapes,
  type PreparedShape,
} from "./prepare";
import { renderEmblem } from "../shapes/renderer";
import type { ShapeMeta } from "../types";
import { compareStructure, keepFigureDetails, keepInkBudget } from './structuralScore.js';
import { compareFlatScene } from './search/flatScene.js';

export interface PipelineOptions {
  maxLayers?: number;
  quality: SolverQuality;
  onProgress?: (p: SolverProgress) => void;
  cancel?: { cancelled: boolean };
  prepared?: PreparedShape[];
  loadShapeImage: (meta: ShapeMeta) => Promise<HTMLImageElement>;
  catalog: ShapeMeta[];
  initialLayers?: EmblemLayer[];
}

export interface PipelineResult extends SolverResult {
  sunRaysTraded?: number;
  prepared: PreparedShape[];
  softPreviewUrl?: string;
  complexScene?: boolean;
  regionCount?: number;
}

export async function ensurePrepared(
  catalog: ShapeMeta[],
  quality: SolverQuality,
  loadShapeImage: (meta: ShapeMeta) => Promise<HTMLImageElement>,
  prepared?: PreparedShape[],
  onProgress?: (p: SolverProgress) => void,
  cancel?: { cancelled: boolean }
): Promise<PreparedShape[]> {
  const pool = pickAutoShapes(catalog, quality);
  if (prepared && prepared.length===pool.length && prepared.every((s,i)=>s.meta.id===pool[i].id)) return prepared;
  return prepareShapes(pool, loadShapeImage, (n, t) =>
    onProgress?.({
      phase: "prepare",
      layer: 0,
      maxLayers: MAX_LAYERS,
      bestError: 1,
      message: `Loading shapes ${n}/${t}…`,
    }), cancel
  );
}

/** Primary Auto convert: geometry, color, opacity, and joint layer refinement. */
export async function runAuto(
  source: CanvasImageSource,
  options: PipelineOptions
): Promise<PipelineResult> {
  const t0 = performance.now();
  const limit = options.maxLayers ?? MAX_LAYERS;

  const prepared = await ensurePrepared(
    options.catalog,
    options.quality,
    options.loadShapeImage,
    options.prepared,
    options.onProgress, options.cancel
  );

  if (options.cancel?.cancelled) {
    return {
      layers: [],
      fidelity: 0,
      finalError: 1,
      elapsedMs: performance.now() - t0,
      prepared,
    };
  }

  options.onProgress?.({
    phase: "greedy",
    layer: 0,
    maxLayers: MAX_LAYERS,
    bestError: 1,
    message: `Searching ${prepared.length} shapes…`,
  });
  await yieldToUi();

  const target = imageToImageData(source, CANVAS_SIZE);
  let result = await solveSearch(
    target,
    prepared,
    options.quality,
    options.onProgress,
    options.cancel,
    options.initialLayers,
    true, true, limit,
  );

  let fidelity = result.fidelity;
  let detailMessage = '';
  let detailAgreement:number|undefined,detailGain:number|undefined;
  let keptPrevious=false;
  let sceneSimplified=false;
  let sunRaysTraded=0;
  let finalError = result.finalError;
  let previewCanvas: HTMLCanvasElement;
  {
    const canvas = await renderEmblem(result.layers, CANVAS_SIZE);
    previewCanvas = canvas;
    const comp = canvas
      .getContext("2d")!
      .getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    finalError = mseAlphaWeighted(target, comp);
    if (result.polished && !options.cancel?.cancelled) {
      const candidate = await renderEmblem(result.polished, CANVAS_SIZE);
      const error = mseAlphaWeighted(target, candidate.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE));
      if (error < finalError) {
        finalError = error;
        previewCanvas = candidate;
        result.layers = result.polished;
      }
    }
    fidelity = fidelityFromError(finalError);
  }

  // Continuing a result must not replace it with a worse actual rendering.
  let resultLayers=result.layers;
  if (options.initialLayers?.length) {
    const previous=await renderEmblem(options.initialLayers,CANVAS_SIZE);
    const previousError=mseAlphaWeighted(target,previous.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE));
    // Older stacks may rely on backdrop patches for foreground details. If a
    // scene cleanup fails its real-render checks, still try the existing pair repair.
    if(result.sceneSimplified&&!options.cancel?.cancelled&&!compareFlatScene(target,
      previous.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),
      previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),result.layers,previousError,finalError).keep) {
      result=await solveSearch(target,prepared,options.quality,options.onProgress,options.cancel,options.initialLayers,false,false,limit);
      resultLayers=result.layers;previewCanvas=await renderEmblem(result.layers,CANVAS_SIZE);
      finalError=mseAlphaWeighted(target,previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE));
      fidelity=fidelityFromError(finalError);
    }
    const structureCheck=!result.sceneSimplified&&(result.structureRefined||options.initialLayers.some(l=>l.sceneRole)
      ||(options.initialLayers.length===MAX_LAYERS&&(options.quality==='maximum'||options.quality==='thorough')));
    let structure=structureCheck ? compareStructure(target,
      previous.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),
      previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),previousError,finalError) : undefined;
    if((result.detailRefined||result.budgetRefined)&&structure) {
      structure.keep=result.budgetRefined?keepInkBudget(structure,previousError,finalError,target.width,target.height,options.initialLayers,result.layers)
        :keepFigureDetails(structure,previousError,finalError);
      // A rejected figure attempt must not starve the existing panel repair.
      // Retry once from the original stack with both scene repairs disabled.
      if(!structure.keep&&!options.cancel?.cancelled) {
        result=await solveSearch(target,prepared,options.quality,options.onProgress,options.cancel,options.initialLayers,false,false,limit);
        resultLayers=result.layers;previewCanvas=await renderEmblem(result.layers,CANVAS_SIZE);
        finalError=mseAlphaWeighted(target,previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE));
        fidelity=fidelityFromError(finalError);
        structure=compareStructure(target,
          previous.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),
          previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),previousError,finalError);
      }
    }
    const scene=result.sceneSimplified?compareFlatScene(target,
      previous.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),
      previewCanvas.getContext('2d')!.getImageData(0,0,CANVAS_SIZE,CANVAS_SIZE),result.layers,previousError,finalError):undefined;
    if((scene&&!scene.keep)||(result.structureRefined&&structure&&!structure.keep)||(!result.budgetRefined&&!!structure?.regressions.length)
      ||(!result.structureRefined&&!result.sceneSimplified&&previousError<finalError)) {
      resultLayers=options.initialLayers;
      keptPrevious=true;
      finalError=previousError; fidelity=fidelityFromError(finalError); previewCanvas=previous;
    } else if(result.sceneSimplified) {
      sceneSimplified=true;detailMessage=' · single scene fills';
    } else if(result.structureRefined&&structure) {
      detailAgreement=Math.round(structure.candidate.darkF1*100);detailGain=Math.round(structure.gain*100);
      detailMessage=` · detail agreement ${detailAgreement}% (+${detailGain} points)`;
      if(result.budgetRefined) {
        sunRaysTraded=options.initialLayers.filter(l=>l.componentRole==='sun-ray').length-resultLayers.filter(l=>l.componentRole==='sun-ray').length;
        if(sunRaysTraded)detailMessage+=` · ${sunRaysTraded} sun rays traded for details`;
      }
    }
  }

  let softPreviewUrl: string | undefined;
  try {
    softPreviewUrl = previewCanvas.toDataURL("image/png");
  } catch {
    softPreviewUrl = undefined;
  }

  options.onProgress?.({
    phase: "done",
    layer: resultLayers.length,
    maxLayers: MAX_LAYERS,
    bestError: finalError,
    message: `Search [${options.quality}]: ${resultLayers.length} layers · pixel agreement ${fidelity}%${detailMessage} · ${((performance.now() - t0) / 1000).toFixed(1)}s`,
  });

  return {
    detailAgreement,detailGain,keptPrevious,sceneSimplified,sunRaysTraded,
    layers: resultLayers,
    fidelity,
    finalError,
    elapsedMs: performance.now() - t0,
    prepared,
    softPreviewUrl,
    complexScene: fidelity < 85 || resultLayers.length >= 28,
    regionCount: resultLayers.length,
  };
}

export const runHybridPipeline = runAuto;

export type { EmblemLayer, PreparedShape };
