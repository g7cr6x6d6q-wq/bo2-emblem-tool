import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findDisc } from '../src/solver/search/disc.js'
import { loadMaskLibrary, solveImage } from '../src/solver/search/engine.js'

test('a partly obscured circular field is estimated from the exposed rim',()=>{
  const size=120
  const rgb=new Float32Array(size*size*3)
  assert.equal(findDisc(rgb,size),null)
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const disc=(x+.5-65)**2+(y+.5-51)**2<41**2
    const color=x<52 && y>29 ? [.1,.1,.13] : disc ? [.16,.35,.75] : [.92,.91,.9]
    rgb.set(color,(y*size+x)*3)
  }
  const found=findDisc(rgb,size)
  assert(found)
  assert(Math.hypot(found.x-162.5,found.y-127.5)<3)
  assert(Math.abs(found.r-102.5)<3)
  assert(found.inside[2]>.7 && found.outside[0]>.9)
})

test('the worker rejects bad limits and refuses to truncate a saved stack',async()=>{
  loadMaskLibrary({alpha:new Uint8Array(256).fill(255),res:16,count:1,names:['Square Full'],tabs:['tools']})
  for(const layers of [0,33,10.5,NaN]) await assert.rejects(solveImage({layers}),/1 to 32/)
  await assert.rejects(solveImage({layers:1,initialLayers:[{},{}]}),/Raise the layer limit/)
})

test('a one-layer cap holds for every preview, including an opaque scene',async()=>{
  const res=32
  const Tp=new Float32Array(res*res*3), Ta=new Float32Array(res*res).fill(1)
  for(let p=0;p<Ta.length;p++) Tp.set(p<res*res*.68 ? [.35,.67,.86] : [.18,.56,.25],p*3)
  loadMaskLibrary({alpha:new Uint8Array(256).fill(255),res:16,count:1,names:['Square Full'],tabs:['tools']})
  const result=await solveImage({workRes:res,Tp,Ta,layers:1,sceneRepair:true,refine:true,
    timeBudgetMs:80,fullTarget:{res,Tp,Ta}},p=>assert(p.layers.length<=1))
  assert.equal(result.layers.length,1)
  assert.equal(result.polished.length,1)
})
