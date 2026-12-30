import {readFile,writeFile} from 'node:fs/promises';import {rgbToHsv,srgbDecode} from '../src/solver/search/color.js';
const p=JSON.parse(await readFile(process.argv[2]||'verification/figure/baseline-project.json','utf8'));
const hsvRgb=(h,s,v)=>{const k=h*6,i=Math.floor(k),f=k-i,a=v*(1-s),b=v*(1-f*s),c=v*(1-(1-f)*s);return [[v,c,a],[b,v,a],[a,v,c],[a,b,v],[c,a,v],[v,a,b]][i%6];};
const layers=p.layers.map(l=>{const rgb=hsvRgb(l.hue,l.saturation,l.brightness),[hue,saturation,brightness]=rgbToHsv(...rgb.map(srgbDecode));return {name:l.shapeName,tab:l.category,x:l.x,y:l.y,rotate:l.rotation,scalex:l.scaleX,scaley:l.scaleMode==='fixed'?Math.abs(l.scaleX):l.scaleY,hue,saturation,brightness,alpha:l.opacity,...(l.sceneRole?{sceneRole:l.sceneRole}:{}),...(l.componentRole?{componentRole:l.componentRole}:{}),...(l.protected?{protected:true}:{})};});
await writeFile(process.argv[3]||'verification/figure/baseline.json',JSON.stringify({layers},null,2));
console.log(p.layers.map((l,i)=>({i,name:l.shapeName,x:l.x,y:l.y,rot:l.rotation,sx:l.scaleX,sy:l.scaleY,opacity:l.opacity,rgb:hsvRgb(l.hue,l.saturation,l.brightness).map(v=>Math.round(v*255))})));
