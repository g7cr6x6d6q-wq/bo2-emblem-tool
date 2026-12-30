import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createCanvas,loadImage}=require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const pixels=async path=>{const c=createCanvas(300,300),ctx=c.getContext('2d');ctx.drawImage(await loadImage(path),0,0,300,300);return ctx.getImageData(0,0,300,300).data;};
const target=await pixels('verification/user-source.png'),dark=p=>p[3]>127&&Math.max(...p.slice(0,3))<69;
const tm=Array.from({length:90000},(_,p)=>dark(target.slice(p*4,p*4+4)));
const fraction=(a,b)=>{let count=0,match=0;for(let p=0;p<90000;p++)if(a[p]){count++;let found=false;const x=p%300,y=Math.floor(p/300);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(x+dx>=0&&x+dx<300&&y+dy>=0&&y+dy<300&&b[p+dy*300+dx])found=true;if(found)match++;}return count?match/count:0;};
for(const path of process.argv.slice(2)){const output=await pixels(path),om=Array.from({length:90000},(_,p)=>dark(output.slice(p*4,p*4+4)));const precision=fraction(om,tm),recall=fraction(tm,om);let weightedError=0,weights=0;for(let p=0;p<90000;p++){const w=tm[p]?8:1;weights+=w;for(let c=0;c<3;c++)weightedError+=w*((target[p*4+c]-output[p*4+c])/255)**2;}console.log({path,darkF1:2*precision*recall/(precision+recall),precision,recall,weightedError:weightedError/(weights*3)});}
