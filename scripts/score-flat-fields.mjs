import {createRequire} from 'node:module';import {fieldAgreement} from '../src/solver/search/flatScene.js';
const {createCanvas,loadImage}=createRequire(import.meta.url)('C:/Users/av143/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@napi-rs/canvas');
async function pixels(file){let c=createCanvas(300,300),ctx=c.getContext('2d');ctx.drawImage(await loadImage(file),0,0);return ctx.getImageData(0,0,300,300);}
let target=await pixels('verification/user-source.png');for(let path of process.argv.slice(2))console.log(path,fieldAgreement(target,await pixels(path)));

