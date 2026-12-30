import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scoreStructure,compareStructure,keepFigureDetails,keepInkBudget} from '../src/solver/structuralScore.js';
function scene(frame=true,object=true,invented=false){
  const width=64,height=64,data=new Uint8ClampedArray(width*height*4);
  const rect=(x,y,w,h,rgb)=>{for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++){const o=(yy*width+xx)*4;data.set([...rgb,255],o);}};
  rect(0,0,64,64,[220,220,220]);rect(22,12,32,24,[0,0,0]);rect(24,14,28,20,[220,220,220]);
  if(!frame)rect(22,32,32,4,[220,220,220]);
  if(object)rect(5,42,20,15,[205,35,30]);
  if(invented)rect(0,0,16,64,[0,0,0]);
  return {width,height,data};
}
test('detail scoring rewards a recovered frame while preserving color components',()=>{
  const target=scene(),before=scene(false),after=scene();
  const decision=compareStructure(target,before,after,.01,.011);
  assert(decision.keep,'A substantial detail gain may outweigh a bounded raw pixel increase');
  assert(decision.gain>.1);assert.deepEqual(decision.regressions,[]);
  assert.equal(scoreStructure(target,after).darkF1,1);
});
test('recovering the frame cannot excuse deleting another colored object',()=>{
  const target=scene(),before=scene(false),after=scene(true,false);
  const decision=compareStructure(target,before,after,.01,.009);
  assert(!decision.keep);assert(decision.regressions.some(c=>c.size===300));
});
test('filling an object bounding box preserves its pixels but cannot erase its contour',()=>{
  const target=scene(),before=scene(false),after=scene();
  // Expand the red object until it merges into a large red slab.
  for(let y=38;y<64;y++)for(let x=0;x<30;x++)after.data.set([205,35,30,255],(y*64+x)*4);
  const decision=compareStructure(target,before,after,.01,.009);
  assert(!decision.keep);assert(decision.regressions.some(c=>c.boundaryF1!==undefined));
});
test('invented dark shapes and excessive raw pixel loss are rejected',()=>{
  const target=scene(),before=scene(false);
  assert(!compareStructure(target,before,scene(true,true,true),.01,.011).keep);
  assert(!compareStructure(target,before,scene(),.01,.0121).keep);
});
test('transparent pixels and image edges do not create phantom dark details',()=>{
  const target=scene();target.data.fill(0);
  assert.equal(scoreStructure(target,target).darkF1,1);
  assert.equal(scoreStructure(target,target).weightedError,0);
  assert.throws(()=>scoreStructure(target,{...target,width:1}),/dimensions/);
});

test('separate same-color objects inside another component bounding box do not penalize a perfect render',()=>{
  const width=64,height=64,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const ring=x>=8&&x<56&&y>=8&&y<56&&(x<14||x>=50||y<14||y>=50);
    const center=x>=26&&x<38&&y>=26&&y<38;
    data.set([...(ring||center?[210,180,30]:[80,150,220]),255],(y*width+x)*4);
  }
  const target={width,height,data},result=scoreStructure(target,target);
  assert(result.components.filter(c=>c.family===5).every(c=>c.boundaryF1===1));
});

test('ray recovery can pass without dark-stroke gain, but cannot erase another object',()=>{
  const width=64,height=64,data=new Uint8ClampedArray(width*height*4);
  for(let p=0;p<width*height;p++)data.set([80,150,220,255],p*4);
  const paint=(im,x,y,w,h,rgb)=>{for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)im.data.set([...rgb,255],(yy*width+xx)*4);};
  const target={width,height,data};paint(target,25,10,24,4,[210,180,30]);paint(target,8,40,18,12,[205,35,30]);
  const before={...target,data:data.slice()};paint(before,25,10,24,4,[80,150,220]);
  const decision=compareStructure(target,before,target,.01,.009);
  assert.equal(decision.gain,0);assert(keepFigureDetails(decision,.01,.009));
  assert(!keepFigureDetails(decision,.01,.0104),'Reject excessive pixel loss');
  const erased={...target,data:data.slice()};paint(erased,8,40,18,12,[80,150,220]);
  assert(!keepFigureDetails(compareStructure(target,before,erased,.01,.009),.01,.009));
  const invented={...target,data:data.slice()};paint(invented,0,0,16,64,[0,0,0]);
  assert(!keepFigureDetails(compareStructure(target,before,invented,.01,.009),.01,.009));
});

test('explicit ray donation can recover ink, but cannot delete other objects or protected layers',()=>{
  const target=scene();
  for(let y=3;y<5;y++)for(let x=34;x<44;x++)target.data.set([210,180,30,255],(y*64+x)*4);
  const before=scene(false);before.data.set(target.data.subarray(0,64*8*4),0);
  const after=scene();
  const oldLayers=[{id:'sky',sceneRole:'sky',x:150},{id:'body',componentRole:'figure-fill'},
    {id:'ray-1',componentRole:'sun-ray'},{id:'ray-2',componentRole:'sun-ray'}];
  const nextLayers=oldLayers.filter(l=>l.id!=='ray-2');
  const accept=(im,old=oldLayers,next=nextLayers,error=.0105)=>keepInkBudget(compareStructure(target,before,im,.01,error),.01,error,64,64,old,next);
  assert(accept(after));assert(!accept(after,oldLayers,nextLayers,.0113));
  assert(!accept(scene(true,false)),'A donated ray cannot excuse deleting the red object');
  assert(!accept(after,oldLayers,nextLayers.filter(l=>l.componentRole!=='sun-ray')),'Retain at least one ray');
  assert(!accept(after,oldLayers,nextLayers.map(l=>l.sceneRole==='sky'?{...l,x:151}:l)),'Preserve the actual sky');
  assert(!accept(after,oldLayers.map(l=>l.id==='ray-2'?{...l,protected:true}:l),nextLayers));
  assert(!accept(after,oldLayers,Array(33).fill(nextLayers[0])));
});
