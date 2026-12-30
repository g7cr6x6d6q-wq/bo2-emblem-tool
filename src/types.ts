export type ShapeCategory = "tools" | "type" | "gear" | "ranks" | "emblems";

export type ScaleMode = "fixed" | "free";

export interface ShapeMeta {
  id: string;
  name: string;
  category: ShapeCategory;
  file: string;
  auto: boolean;
}

export interface ShapeCatalog {
  source: string;
  generatedAt: string;
  count: number;
  autoCount: number;
  shapes: ShapeMeta[];
}

/** One BO2 emblem layer (max 32). */
export interface EmblemLayer {
  id: string;
  shapeName: string;
  category: ShapeCategory;
  /** Center X on canvas (0..CANVAS_SIZE) */
  x: number;
  /** Center Y on canvas */
  y: number;
  /** Degrees */
  rotation: number;
  scaleX: number;
  scaleY: number;
  scaleMode: ScaleMode;
  /** 0–1 */
  hue: number;
  saturation: number;
  brightness: number;
  opacity: number;
  outline: boolean;
  /** 0 = bottom, higher = on top */
  zIndex: number;
  /** Preserve this layer during Refine result; manual edits remain available. */
  protected?: boolean;
  /** A single scene fill; automatic fitting preserves it, manual editing stays available. */
  sceneRole?: 'sky' | 'ground' | 'bush';
  componentRole?: 'figure-fill' | 'figure-outline' | 'sun' | 'sun-ray' | 'flag-pole' | 'ball-seams' | 'melon-seeds' | 'melon-rind';
}

export interface EmblemProject {
  version: 1;
  canvasSize: number;
  layers: EmblemLayer[];
  sourceImageName?: string;
  sourceImageDataUrl?: string;
  fidelity?: number;
  createdAt: string;
  layerLimit?: number;
  shapeSet?: ShapeSet;
}

export type ShapeSet = "all" | "basic" | "tools";
export type SolverQuality = "quick" | "balanced" | "thorough" | "maximum";

export interface SolverProgress {
  preview?: EmblemLayer[];
  phase: string;
  layer: number;
  maxLayers: number;
  bestError: number;
  message: string;
}

export interface SolverResult {
  polished?: EmblemLayer[];
  /** A completed overlapping-layer group was rebuilt; validate its real detail score. */
  structureRefined?: boolean;
  sceneSimplified?: boolean;
  detailRefined?: boolean;
  budgetRefined?: boolean;
  detailAgreement?: number;
  detailGain?: number;
  keptPrevious?: boolean;
  layers: EmblemLayer[];
  fidelity: number;
  finalError: number;
  elapsedMs: number;
}

export const CANVAS_SIZE = 300;
export const MAX_LAYERS = 32;
export const SHAPE_NATIVE = 256; // source PNGs are ~256 centered
