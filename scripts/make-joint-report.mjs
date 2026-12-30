import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {scoreImage} from './score-features.mjs';
const require=createRequire(import.meta.url),{createCanvas,loadImage}=require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const canvas=createCanvas(948,410),ctx=canvas.getContext('2d');ctx.fillStyle='#11151d';ctx.fillRect(0,0,948,410);
const structure=JSON.parse(await readFile('verification/joint/browser-structure-scores.json','utf8'));
const paths=['verification/user-source.png','verification/joint/ui-before.png','verification/joint/ui-after.png'];
for(let i=0;i<3;i++){
  const x=12+i*312;ctx.font='bold 18px sans-serif';ctx.fillStyle='#f2f3f6';ctx.fillText(['Source','Previous result','Retained result'][i],x,28);
  ctx.drawImage(await loadImage(paths[i]),x,42,300,300);
  if(i){const s=await scoreImage(paths[i]);ctx.font='15px sans-serif';ctx.fillStyle='#bcc5d4';ctx.fillText(`Dark-detail F1: ${(i===1?structure.baseline:structure.candidate).darkF1.toFixed(3)}`,x,366);ctx.fillText(`Sign F1: ${s.letteringF1.toFixed(3)} · 32 layers`,x,390);}
}
await writeFile('verification/joint/comparison.png',canvas.toBuffer('image/png'));
const project=JSON.parse(await readFile('verification/joint/ui-after.json','utf8'));
// The test protects a ray only to exercise preservation; the delivered example
// restores the original project preference of no artificially protected layers.
project.layers=project.layers.map(({protected:_testProtection,...layer})=>layer);
await writeFile('verification/joint/refined-example.json',JSON.stringify(project,null,2));
