import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {createCanvas,loadImage}=require('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const latest=JSON.parse(await readFile('verification/user-latest.json','utf8'));
const old=JSON.parse(await readFile('verification/user-old.json','utf8'));
const canvas=createCanvas(948,376),ctx=canvas.getContext('2d');
ctx.fillStyle='#11151d';ctx.fillRect(0,0,948,376);
ctx.font='bold 18px sans-serif';ctx.fillStyle='#f2f3f6';
const panels=[['Source from screenshot','user-source.png'],['Previous engine','user-old.png'],['Updated engine','user-latest.png']];
for(let i=0;i<panels.length;i++) {
  const x=12+i*312;
  ctx.fillText(panels[i][0],x,27);
  ctx.drawImage(await loadImage('verification/'+panels[i][1]),x,42,300,300);
}
ctx.font='14px sans-serif';ctx.fillStyle='#bcc5d4';
ctx.fillText('300 × 300 source crop',12,364);
ctx.fillText(`${old.layers.length}/32 layers`,324,364);
ctx.fillText(`${latest.layers.length}/32 layers · ${((1-latest.error/old.error)*100).toFixed(1)}% lower pixel error`,636,364);
await writeFile('verification/user-comparison.png',canvas.toBuffer('image/png'));
const project=JSON.parse(await readFile('verification/user-latest-project.json','utf8'));
project.sourceImageDataUrl='data:image/png;base64,'+(await readFile('verification/user-source.png')).toString('base64');
await writeFile('verification/refined-example.json',JSON.stringify(project,null,2));
console.log(JSON.stringify({oldError:old.error,newError:latest.error,reduction:1-latest.error/old.error,layers:latest.layers.length}));
