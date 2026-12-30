import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectFlatScene,compareFlatScene} from '../src/solver/search/flatScene.js';
import {loadMaskLibrary,solveImage,scoreCandidate} from '../src/solver/search/engine.js';

function scene(object=true,correct=true) {
  const width=48,height=48,data=new Uint8ClampedArray(width*height*4),Tp=new Float32Array(width*height*3),Ta=new Float32Array(width*height).fill(1);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    const rgb=y<32?(correct?[90,163,220]:[110,145,175]):[50,133,70];
    const color=object&&x>8&&x<18&&y>35&&y<43?[200,20,20]:rgb,p=y*width+x;
    data.set([...color,255],p*4);for(let c=0;c<3;c++)Tp[p*3+c]=color[c]/255;
  }
  return {width,height,data,Tp,Ta};
}

test('flat-scene detection requires an opaque, continuous horizon on both edges',()=>{
  const target=scene(),detected=detectFlatScene(target.Tp,target.Ta,48);
  assert.equal(detected.horizon,200);
  assert.equal(detectFlatScene(target.Tp,new Float32Array(48*48).fill(.6),48),null);
  for(let y=32;y<48;y++)for(const x of [0,47])target.Tp.set([.35,.64,.86],(y*48+x)*3);
  assert.equal(detectFlatScene(target.Tp,target.Ta,48),null,'A green object inside blue artwork is not a ground band');
});

test('field gains cannot excuse deleting a foreground object or adding a second sky',()=>{
  const target=scene(),before=scene(true,false),after=scene();
  const layers=[{sceneRole:'sky',opacity:1},{sceneRole:'ground',opacity:1}];
  assert(compareFlatScene(target,before,after,layers,.01,.009).keep);
  assert(!compareFlatScene(target,before,scene(false),layers,.01,.009).keep);
  assert(!compareFlatScene(target,before,after,[...layers,layers[0]],.01,.009).keep);
});

test('fragmented saved backgrounds consolidate to one sky and one ground; protection wins',async()=>{
  const target=scene(false),initialLayers=[
    {name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:.4,g:.55,b:.7,alpha:1},
    {name:'Square Full',x:150,y:260,rotate:0,scalex:1.3,scaley:.6,r:50/255,g:133/255,b:70/255,alpha:1},
    {name:'Square Full',x:260,y:90,rotate:0,scalex:.4,scaley:.4,r:90/255,g:163/255,b:220/255,alpha:1},
  ];
  loadMaskLibrary({alpha:new Uint8Array(64*64).fill(255),res:64,count:1,names:['Square Full'],tabs:['tools']});
  const job={workRes:48,Tp:target.Tp,Ta:target.Ta,layers:32,initialLayers,timeBudgetMs:50,sceneRepair:true,nonUniform:true,allowFlip:true,refine:false};
  const result=await solveImage(job);
  assert(result.sceneSimplified);assert.deepEqual(result.layers.map(l=>l.sceneRole),['sky','ground']);
  const fixed=await solveImage({...job,initialLayers:initialLayers.map((l,i)=>({...l,protected:i===0}))});
  assert(!fixed.sceneSimplified);assert(fixed.layers.some(l=>l.sourceIndex===0));
});

test('foreground fitting cannot introduce large gray patches in the sky and ground',()=>{
  const target=scene(),flat=detectFlatScene(target.Tp,target.Ta,48);
  loadMaskLibrary({alpha:new Uint8Array(64*64).fill(255),res:64,count:1,names:['Square Full'],tabs:['tools']});
  const st={res:48,Tp:target.Tp,Ta:target.Ta,P:new Float32Array(target.Tp.length).fill(.4),Pa:target.Ta,scene:flat};
  assert.equal(scoreCandidate({shape:0,x:150,y:150,rot:0,sx:2,sy:2},st,null),null);
});
