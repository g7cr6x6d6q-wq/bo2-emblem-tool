import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {compareStructure} from '../src/solver/structuralScore.js';
const require=createRequire(import.meta.url);
const {createCanvas,loadImage}=require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
async function pixels(path){const c=createCanvas(300,300),ctx=c.getContext('2d');ctx.drawImage(await loadImage(path),0,0,300,300);return ctx.getImageData(0,0,300,300);}
const target=await pixels('verification/user-source.png'),before=await pixels(process.argv[2]||'verification/continued/baseline.png'),after=await pixels(process.argv[3]||'verification/user-joint-pass-19.png');
const error=im=>{let sum=0;for(let p=0;p<90000;p++){const o=p*4,ta=target.data[o+3]/255,oa=im.data[o+3]/255;for(let c=0;c<3;c++)sum+=((target.data[o+c]*ta-im.data[o+c]*oa)/255)**2;sum+=2*(ta-oa)**2;}return sum/450000;};
const decision=compareStructure(target,before,after,error(before),error(after));
if(process.argv[4])await writeFile(process.argv[4],JSON.stringify({...decision,beforeError:error(before),afterError:error(after)},null,2));
console.log(JSON.stringify({...decision,baseline:{...decision.baseline,components:undefined},candidate:{...decision.candidate,components:undefined},beforeError:error(before),afterError:error(after)}));
