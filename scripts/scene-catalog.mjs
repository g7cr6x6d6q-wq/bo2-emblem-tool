import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
const {createCanvas,loadImage}=createRequire(import.meta.url)('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
const shapes=JSON.parse(await readFile('public/shapes.json','utf8')).shapes.filter(s=>s.category==='tools');
const c=createCanvas(1000,Math.ceil(shapes.length/10)*110),ctx=c.getContext('2d');ctx.fillStyle='#323438';ctx.fillRect(0,0,c.width,c.height);ctx.font='10px Arial';
for(let i=0;i<shapes.length;i++){let x=i%10*100,y=Math.floor(i/10)*110;ctx.drawImage(await loadImage('public/shapes/'+shapes[i].file),x+10,y,80,80);ctx.fillStyle='white';ctx.fillText(shapes[i].name,x+1,y+95);}
await writeFile('verification/flat-scene/catalog.png',c.toBuffer('image/png'));
