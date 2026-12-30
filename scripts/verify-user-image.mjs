import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadMaskLibrary, solveImage } from '../src/solver/search/engine.js';
import { layerScreenRgb, rgbToHsv } from '../src/solver/search/color.js';
const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const mode = process.argv[2] || 'new';
await mkdir('verification', { recursive: true });
const source = createCanvas(300, 300);
// The source panel in the user-provided screenshot, not the surrounding UI.
const screenshotPath='C:/Users/av143/AppData/Local/Temp/codex-clipboard-bc89c137-59ed-47bb-8b14-0ae338e91624.png';
if(existsSync(screenshotPath)) {
  source.getContext('2d').drawImage(await loadImage(screenshotPath),42,304,533,533,0,0,300,300);
} else {
  const saved=JSON.parse(await readFile('verification/joint/refined-example.json','utf8'));
  source.getContext('2d').drawImage(await loadImage(Buffer.from(saved.sourceImageDataUrl.split(',')[1],'base64')),0,0,300,300);
}
await writeFile('verification/user-source.png', source.toBuffer('image/png'));
const catalog = JSON.parse(await readFile('public/shapes.json', 'utf8'));
const maskRes = 128, shapes = catalog.shapes;
const alpha = new Uint8Array(shapes.length * maskRes * maskRes);
const mask = createCanvas(maskRes, maskRes), mctx = mask.getContext('2d');
const images = [];
for (let si = 0; si < shapes.length; si++) {
  const image = await loadImage('public/shapes/' + shapes[si].file); images.push(image);
  mctx.clearRect(0,0,maskRes,maskRes); mctx.drawImage(image,0,0,maskRes,maskRes);
  const data = mctx.getImageData(0,0,maskRes,maskRes).data;
  for(let i=0;i<maskRes*maskRes;i++) alpha[si*maskRes*maskRes+i]=data[i*4+3];
}
if(process.env.BO2_FIXTURE) {
  const fixtures = {
    heart:[{name:'Heart',x:140,y:160,rotate:27,scalex:0.8,scaley:0.55,r:0.85,g:0.17,b:0.25,alpha:1}],
    letter:[{name:'Letter R',x:145,y:145,rotate:315,scalex:-0.8,scaley:0.9,r:0.18,g:0.65,b:0.9,alpha:1}],
    logo:[{name:'Square Full',x:150,y:150,rotate:0,scalex:2,scaley:2,r:0.15,g:0.15,b:0.15,alpha:1},
      {name:'Full Circle',x:150,y:150,rotate:0,scalex:0.9,scaley:0.9,r:0.95,g:0.65,b:0.1,alpha:1},
      {name:'Triangle Wide',x:145,y:160,rotate:25,scalex:0.45,scaley:0.45,r:0.08,g:0.5,b:0.8,alpha:1}],
    opacity:[{name:'Half Circle',x:165,y:140,rotate:67,scalex:0.9,scaley:0.65,r:0.3,g:0.75,b:0.22,alpha:0.6}],
  };
  const ctx=source.getContext('2d'); ctx.clearRect(0,0,300,300);
  for(const l of fixtures[process.env.BO2_FIXTURE]) {
    const tinted=createCanvas(256,256),tc=tinted.getContext('2d');
    tc.drawImage(images[shapes.findIndex(s=>s.name===l.name)],0,0,256,256);
    tc.globalCompositeOperation='source-in';tc.fillStyle=`rgb(${l.r*255},${l.g*255},${l.b*255})`;tc.fillRect(0,0,256,256);
    ctx.save();ctx.globalAlpha=l.alpha;ctx.translate(l.x,l.y);ctx.rotate(l.rotate*Math.PI/180);ctx.scale(l.scalex,l.scaley);ctx.drawImage(tinted,-128,-128);ctx.restore();
  }
}
const workRes = Number(process.env.BO2_WORK_RES || 80);
const small = createCanvas(workRes,workRes); small.getContext('2d').drawImage(source,0,0,workRes,workRes);
const data = small.getContext('2d').getImageData(0,0,workRes,workRes).data;
const Tp = new Float32Array(workRes*workRes*3), Ta = new Float32Array(workRes*workRes);
for(let i=0;i<Ta.length;i++) { Ta[i]=data[i*4+3]/255; for(let c=0;c<3;c++) Tp[i*3+c]=data[i*4+c]/255*Ta[i]; }
const engine = process.env.BO2_ENGINE_FILE
  ? await import(pathToFileURL(resolve(process.env.BO2_ENGINE_FILE)).href)
  : mode==='old' ? await import('../verification/baseline/engine.js') : {loadMaskLibrary,solveImage};
engine.loadMaskLibrary({alpha,res:maskRes,count:shapes.length,names:shapes.map(s=>s.name),tabs:shapes.map(s=>s.category)});
if(process.env.BO2_TRACE_ONLY) {
  const {strokeProposals}=await import('../src/solver/search/engine.js');
  mctx.clearRect(0,0,maskRes,maskRes);
  const current=createCanvas(workRes,workRes),cc=current.getContext('2d');cc.drawImage(await loadImage(process.env.BO2_TRACE_ONLY),0,0,workRes,workRes);
  const pixels=cc.getImageData(0,0,workRes,workRes).data,P=new Float32Array(Tp.length);
  for(let p=0;p<Ta.length;p++) for(let c=0;c<3;c++) P[p*3+c]=pixels[p*4+c]/255*pixels[p*4+3]/255;
  const {seeds}=strokeProposals({res:workRes,Tp,Ta,P},{initialLayers:Array(32),layers:32,nonUniform:true,allowFlip:true},shapes.map((_,i)=>i));
  console.log(JSON.stringify(seeds.map(c=>({...c,name:shapes[c.shape].name})),null,2));process.exit(0);
}
const started = performance.now();
let cancelChecks = 0;
const result = await engine.solveImage({ workRes, Tp, Ta, layers:32, seed:1,
  timeBudgetMs: Number(process.env.BO2_BUDGET_MS || 50000), clusters:Number(process.env.BO2_CLUSTERS || 16),randomSeeds:Number(process.env.BO2_RANDOM_SEEDS || 128),nonUniform:true,allowFlip:true,refine:true,
  restart: process.env.BO2_RESTART==='true',
  retain: process.env.BO2_RETAIN==='true',
  strokeRepair: process.env.BO2_STROKE_REPAIR==='true',
  groupRepair: process.env.BO2_GROUP_REPAIR==='true',
  sceneRepair: process.env.BO2_SCENE_REPAIR==='true',
  detailRepair: process.env.BO2_DETAIL_REPAIR==='true',
  budgetRepair: process.env.BO2_INK_BUDGET==='true',
  silhouetteRepair: process.env.BO2_SILHOUETTE_REPAIR==='true',
  initialLayers: process.env.BO2_REFINE_FILE ? JSON.parse(await readFile(process.env.BO2_REFINE_FILE,'utf8')).layers.map(l=>{
    const [r,g,b]=layerScreenRgb(l); return {...l,r,g,b};
  }) : undefined,
}, p => { if(p.phase!=='match'||p.matched%16===0) console.log(`${p.phase}: ${p.layer} layers, ${(performance.now()-started).toFixed(0)}ms${p.pair ? ' '+JSON.stringify({pair:p.pair,trials:p.trials,before:p.before,after:p.after}) : p.retained ? ' '+JSON.stringify(p.retained) : ''}`); },
  process.env.BO2_CANCEL_CHECKS ? () => ++cancelChecks >= Number(process.env.BO2_CANCEL_CHECKS) : undefined);
const output = createCanvas(300,300), ctx = output.getContext('2d');
for(const l of result.layers) {
  const image = images[shapes.findIndex(s=>s.name===l.name)];
  const tinted=createCanvas(256,256), tc=tinted.getContext('2d'); tc.drawImage(image,0,0,256,256);
  const [r,g,b]=layerScreenRgb(l).map(v=>Math.round(v*255));
  tc.globalCompositeOperation='source-in'; tc.fillStyle=`rgb(${r},${g},${b})`; tc.fillRect(0,0,256,256);
  ctx.save(); ctx.globalAlpha=l.alpha; ctx.translate(l.x,l.y); ctx.rotate(l.rotate*Math.PI/180);
  ctx.scale(l.scalex,l.scaley); ctx.drawImage(tinted,-128,-128); ctx.restore();
}
const td=source.getContext('2d').getImageData(0,0,300,300).data, od=ctx.getImageData(0,0,300,300).data;
let error=0;
for(let i=0;i<td.length;i+=4) { const ta=td[i+3]/255, oa=od[i+3]/255;
  for(let c=0;c<3;c++) error+=((td[i+c]*ta-od[i+c]*oa)/255)**2;
  error+=2*(ta-oa)**2;
}
error/=300*300*5;
assert(result.layers.length>0 && result.layers.length<=32);
if(process.env.BO2_FIXTURE) {
  assert(error<0.006,'Synthetic reconstruction error is excessive');
  if(process.env.BO2_FIXTURE==='letter') assert(result.layers.some(l=>l.name==='Letter R'));
  if(process.env.BO2_FIXTURE==='logo') {
    assert(result.layers.length<=10,'Simple artwork must retain a reasonably short guide');
    for(const name of ['Square Full','Full Circle','Triangle Wide']) assert(result.layers.some(l=>l.name===name));
  }
}
const elapsedMs=performance.now()-started;
await writeFile(`verification/user-${mode}.png`, output.toBuffer('image/png'));
await writeFile(`verification/user-${mode}.json`, JSON.stringify({...result,error,elapsedMs},null,2));
const project={version:1,canvasSize:300,sourceImageName:'user-source.png',createdAt:new Date().toISOString(),
  layers:result.layers.map((l,zIndex)=>{
    const [hue,saturation,brightness]=rgbToHsv(...layerScreenRgb(l));
    return {id:`layer-${zIndex}`,shapeName:l.name,category:l.tab,x:l.x,y:l.y,rotation:l.rotate,
      scaleX:l.scalex,scaleY:l.scaley,scaleMode:Math.abs(Math.abs(l.scalex)-l.scaley)<1e-6?'fixed':'free',
      hue,saturation,brightness,opacity:l.alpha,outline:false,zIndex,...(l.sceneRole?{sceneRole:l.sceneRole}:{}),...(l.componentRole?{componentRole:l.componentRole}:{})};
  })};
await writeFile(`verification/user-${mode}-project.json`,JSON.stringify(project,null,2));
console.log(JSON.stringify({mode,error,layers:result.layers.length,elapsedMs,shapes:result.layers.map(l=>l.name)}));





