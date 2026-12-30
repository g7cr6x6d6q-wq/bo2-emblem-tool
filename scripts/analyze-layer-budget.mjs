import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {scoreStructure} from '../src/solver/structuralScore.js';
import {scoreImage} from './score-features.mjs';
import {rgbToHsv,srgbDecode} from '../src/solver/search/color.js';
const {createCanvas,loadImage}=createRequire(import.meta.url)('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const project=JSON.parse(await readFile('verification/budget/baseline-project.json','utf8')),catalog=JSON.parse(await readFile('public/shapes.json','utf8')).shapes;
const hsvRgb=(h,s,v)=>{const k=h*6,i=Math.floor(k),f=k-i,a=v*(1-s),b=v*(1-f*s),c=v*(1-(1-f)*s);return [[v,c,a],[b,v,a],[a,v,c],[a,b,v],[c,a,v],[v,a,b]][i%6];};
const raw=project.layers.map(l=>{const [hue,saturation,brightness]=rgbToHsv(...hsvRgb(l.hue,l.saturation,l.brightness).map(srgbDecode));return {name:l.shapeName,tab:l.category,x:l.x,y:l.y,rotate:l.rotation,scalex:l.scaleX,scaley:l.scaleMode==='fixed'?Math.abs(l.scaleX):l.scaleY,hue,saturation,brightness,alpha:l.opacity,...(l.sceneRole?{sceneRole:l.sceneRole}:{}),...(l.componentRole?{componentRole:l.componentRole}:{}),...(l.protected?{protected:true}:{})};});
await writeFile('verification/budget/baseline.json',JSON.stringify({layers:raw},null,2));
const tinted=await Promise.all(project.layers.map(async l=>{const c=createCanvas(256,256),ctx=c.getContext('2d');ctx.drawImage(await loadImage('public/shapes/'+catalog.find(s=>s.name===l.shapeName).file),0,0,256,256);ctx.globalCompositeOperation='source-in';ctx.fillStyle=`rgb(${hsvRgb(l.hue,l.saturation,l.brightness).map(v=>Math.round(v*255)).join(',')})`;ctx.fillRect(0,0,256,256);return c;}));
const source=createCanvas(300,300);source.getContext('2d').drawImage(await loadImage('verification/user-source.png'),0,0);const target=source.getContext('2d').getImageData(0,0,300,300);
function render(skip=-1){const c=createCanvas(300,300),ctx=c.getContext('2d');project.layers.forEach((l,i)=>{if(i===skip)return;ctx.save();ctx.translate(l.x,l.y);ctx.rotate(l.rotation*Math.PI/180);ctx.scale(l.scaleX,l.scaleY);ctx.globalAlpha=l.opacity;ctx.drawImage(tinted[i],-128,-128);ctx.restore();});return c;}
const error=c=>{const data=c.getContext('2d').getImageData(0,0,300,300).data;let sum=0;for(let p=0;p<90000;p++)for(let k=0;k<3;k++)sum+=((data[p*4+k]-target.data[p*4+k])/255)**2;return sum/450000;};
const baseline=render(),baselineError=error(baseline),baselineScore=scoreStructure(target,baseline.getContext('2d').getImageData(0,0,300,300));
const scores=project.layers.map((l,i)=>{const c=render(i),s=scoreStructure(target,c.getContext('2d').getImageData(0,0,300,300));return {i,name:l.shapeName,role:l.componentRole||l.sceneRole,errorCost:error(c)-baselineError,darkCost:baselineScore.darkF1-s.darkF1};}).sort((a,b)=>a.errorCost-b.errorCost);
await writeFile('verification/budget/layer-costs.json',JSON.stringify(scores,null,2));
console.log(JSON.stringify({baselineError,features:await scoreImage('verification/budget/baseline.png'),layerCosts:scores.slice(0,12)}));
const sheet=createCanvas(1320,Math.ceil(catalog.length/12)*100),ctx=sheet.getContext('2d');ctx.fillStyle='#3c485c';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.font='9px Arial';
for(let i=0;i<catalog.length;i++){const x=i%12*110,y=Math.floor(i/12)*100;ctx.drawImage(await loadImage('public/shapes/'+catalog[i].file),x+17,y+2,76,76);ctx.fillStyle='#fff';ctx.fillText(catalog[i].name,x+2,y+92,106);}
await writeFile('verification/budget/catalog.png',sheet.toBuffer('image/png'));
