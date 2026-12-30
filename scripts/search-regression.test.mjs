import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duplicateIndex, loadMaskLibrary, solveImage } from '../src/solver/search/engine.js';
import { layerScreenRgb } from '../src/solver/search/color.js';

test('protected layers survive recoloring, refinement and redundant-layer pruning', async () => {
  const res=16;
  loadMaskLibrary({alpha:new Uint8Array(64*64).fill(255),res:64,count:1,names:['Square Full'],tabs:['tools']});
  const Tp=new Float32Array(res*res*3).fill(0.8),Ta=new Float32Array(res*res).fill(1);
  const initialLayers=[
    {name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.2,g:0.2,b:0.2,alpha:1,protected:true},
    {name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.1,g:0.1,b:0.1,alpha:0,protected:true},
  ];
  const result=await solveImage({workRes:res,Tp,Ta,layers:3,timeBudgetMs:250,initialLayers,nonUniform:true,allowFlip:true,refine:true});
  const fixed=result.layers.filter(l=>l.sourceIndex!==undefined);
  assert.equal(fixed.length,2,'Even a redundant protected layer must survive');
  assert.deepEqual(fixed.map(l=>l.sourceIndex),[0,1]);
  assert.equal(fixed[1].alpha,0);
  assert(Math.abs(layerScreenRgb(fixed[0])[0]-0.2)<0.001,'The protected color must not be refitted');
  assert(result.layers.length<=3);
  assert(result.layers.some(l=>l.sourceIndex===undefined),'Remaining slots must still improve');
});

test('crossing strokes and mirrored curves remain separate layers',()=>{
  const cand={shape:0,x:150,y:150,sx:0.5,sy:0.5,rot:0};
  const stack=[{cand}];
  assert.equal(duplicateIndex({...cand,rot:Math.PI/2},stack),-1);
  assert.equal(duplicateIndex({...cand,sx:-0.5},stack),-1);
  assert.equal(duplicateIndex({...cand,rot:Math.PI*2},stack),0);
});

test('continuation preserves a full layer budget and cancellation exits',async()=>{
  const res=16;
  loadMaskLibrary({alpha:new Uint8Array(64*64).fill(255),res:64,count:1,names:['Square Full'],tabs:['tools']});
  const Tp=new Float32Array(res*res*3).fill(0.4),Ta=new Float32Array(res*res).fill(1);
  const initialLayers=Array.from({length:32},()=>({name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.4,g:0.4,b:0.4,alpha:1}));
  const start=performance.now();
  const result=await solveImage({workRes:res,Tp,Ta,layers:32,timeBudgetMs:1000,initialLayers,nonUniform:true,allowFlip:true,refine:true},()=>{},()=>true);
  assert.equal(result.layers.length,32);
  assert(performance.now()-start<1000);
  assert(result.layers.every(l=>Number.isFinite(l.x) && Number.isFinite(l.alpha)));
});
