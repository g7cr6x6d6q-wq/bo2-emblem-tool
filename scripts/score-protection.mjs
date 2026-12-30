import { loadMaskLibrary, solveImage } from '../src/solver/search/engine.js';
import { layerScreenRgb } from '../src/solver/search/color.js';
import * as previous from '../verification/continued/pass-6/engine-before.js';
import { writeFile } from 'node:fs/promises';
const res=16;
const library={alpha:new Uint8Array(64*64).fill(255),res:64,count:1,names:['Square Full'],tabs:['tools']};
const job={workRes:res,Tp:new Float32Array(res*res*3).fill(0.8),Ta:new Float32Array(res*res).fill(1),
  layers:3,timeBudgetMs:250,nonUniform:true,allowFlip:true,refine:true,
  initialLayers:[
    {name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.2,g:0.2,b:0.2,alpha:1,protected:true},
    {name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.1,g:0.1,b:0.1,alpha:0,protected:true},
  ]};
async function score(engine) {
  engine.loadMaskLibrary(library);
  const result=await engine.solveImage(job);
  const keptDark=result.layers.some(l=>l.alpha===1&&Math.abs(layerScreenRgb(l)[0]-0.2)<0.001);
  const keptTransparent=result.layers.some(l=>l.alpha===0);
  return {protectedLayersPreserved:Number(keptDark)+Number(keptTransparent),expectedProtectedLayers:2,totalLayers:result.layers.length};
}
const scores={baseline:await score(previous),current:await score({loadMaskLibrary,solveImage})};
await writeFile('verification/continued/pass-6/scores.json',JSON.stringify(scores,null,2));
console.log(JSON.stringify(scores));
