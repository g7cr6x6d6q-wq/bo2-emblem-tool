/** Public solver API — residual-greedy auto. */
export { runAuto, ensurePrepared, type PipelineOptions, type PipelineResult } from "./pipeline";
export {
  prepareShapes,
  pickAutoShapes,
  scalesForContent,
  type PreparedShape,
  AUTO_SHAPE_NAMES,
} from "./prepare";
export { solveResidualGreedy } from "./residualGreedy";
export { solveRegionFirst } from "./regionSolve";
export { fitShapeAtPoint } from "./solve";
export { imageToImageData, mseAlphaWeighted, fidelityFromError } from "./imageData";
