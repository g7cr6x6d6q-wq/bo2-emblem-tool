interface ComponentScore { id:number; family:number; size:number; recall:number; boundaryF1?:number }
interface StructureScore { darkF1:number; precision:number; recall:number; weightedError:number; components:ComponentScore[] }
export function scoreStructure(target:ImageData,render:ImageData):StructureScore;
export function compareStructure(target:ImageData,before:ImageData,after:ImageData,beforeError:number,afterError:number):{
  baseline:StructureScore; candidate:StructureScore; gain:number; regressions:ComponentScore[]; keep:boolean;
};
export function keepFigureDetails(structure:ReturnType<typeof compareStructure>,beforeError:number,afterError:number):boolean;
export function keepInkBudget(structure:ReturnType<typeof compareStructure>,beforeError:number,afterError:number,width:number,height:number,beforeLayers:import('../types').EmblemLayer[],afterLayers:import('../types').EmblemLayer[]):boolean;
