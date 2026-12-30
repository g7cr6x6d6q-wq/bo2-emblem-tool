import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {loadMaskLibrary} from '../src/solver/search/engine.js';
import {backgroundBands} from '../verification/joint/pass-11/engine-rejected.js';
import {layerScreenRgb,rgbToHsv,srgbDecode} from '../src/solver/search/color.js';
const require=createRequire(import.meta.url);
const {createCanvas,loadImage}=require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const catalog=JSON.parse(await readFile('public/shapes.json','utf8')).shapes;
const images=await Promise.all(catalog.map(s=>loadImage('public/shapes/'+s.file)));
const size=128,alpha=new Uint8Array(catalog.length*size*size),mask=createCanvas(size,size),mc=mask.getContext('2d');
images.forEach((im,i)=>{mc.clearRect(0,0,size,size);mc.drawImage(im,0,0,size,size);const d=mc.getImageData(0,0,size,size).data;for(let p=0;p<size*size;p++)alpha[i*size*size+p]=d[p*4+3];});
const lib=loadMaskLibrary({alpha,res:size,count:catalog.length,names:catalog.map(s=>s.name),tabs:catalog.map(s=>s.category)});
const source=createCanvas(300,300),sc=source.getContext('2d');sc.drawImage(await loadImage('verification/user-source.png'),0,0);
const data=sc.getImageData(0,0,300,300).data,Tp=new Float32Array(270000),Ta=new Float32Array(90000);
for(let p=0;p<90000;p++){Ta[p]=data[p*4+3]/255;for(let c=0;c<3;c++)Tp[p*3+c]=data[p*4+c]/255*Ta[p];}
const bands=backgroundBands(Tp,Ta,300),baseline=JSON.parse(await readFile('verification/continued/baseline.json','utf8'));
const rect=lib.desc[catalog.findIndex(s=>s.name==='Rectangle Medium')],height=300-bands.horizon+6;
const nativeX=Math.hypot(rect.rx*Math.cos(rect.theta),rect.ry*Math.sin(rect.theta));
const nativeY=Math.hypot(rect.rx*Math.sin(rect.theta),rect.ry*Math.cos(rect.theta));
const sx=310/(nativeX*Math.sqrt(12)*128),sy=height/(nativeY*Math.sqrt(12)*128);
const make=(name,x,y,sx,sy,rgb)=>{const [hue,saturation,brightness]=rgbToHsv(...rgb.map(srgbDecode));return {name,tab:'tools',x:Math.round(x),y:Math.round(y),rotate:0,scalex:Math.round(sx/.025)*.025,scaley:Math.round(sy/.025)*.025,hue,saturation,brightness,alpha:1};};
const candidate=[make('Square Full',150,150,2.4,2.4,bands.top),make('Rectangle Medium',150-rect.cx*128*sx,bands.horizon+height/2-rect.cy*128*sy,sx,sy,bands.bottom),...baseline.layers.slice(3)];
const out=createCanvas(300,300),ctx=out.getContext('2d');
for(const l of candidate){const tint=createCanvas(256,256),tc=tint.getContext('2d');tc.drawImage(images[catalog.findIndex(s=>s.name===l.name)],0,0,256,256);tc.globalCompositeOperation='source-in';tc.fillStyle=`rgb(${layerScreenRgb(l).map(v=>Math.round(v*255)).join(',')})`;tc.fillRect(0,0,256,256);ctx.save();ctx.globalAlpha=l.alpha;ctx.translate(l.x,l.y);ctx.rotate(l.rotate*Math.PI/180);ctx.scale(l.scalex,l.scaley);ctx.drawImage(tint,-128,-128);ctx.restore();}
const od=ctx.getImageData(0,0,300,300).data;let error=0;for(let p=0;p<90000;p++)for(let c=0;c<3;c++)error+=((data[p*4+c]-od[p*4+c])/255)**2;error/=450000;
await writeFile('verification/user-joint-pass-13.png',out.toBuffer('image/png'));
await writeFile('verification/user-joint-pass-13.json',JSON.stringify({layers:candidate,error},null,2));
console.log({bands,error,layers:candidate.length});
