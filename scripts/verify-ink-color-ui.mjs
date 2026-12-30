import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({acceptDownloads:true});
async function save(name,kind='JSON'){const pending=page.waitForEvent('download');await page.getByRole('button',{name:`Save ${kind}`,exact:true}).click();const path=`verification/budget/pass-4/${name}.${kind==='JSON'?'json':'png'}`;await(await pending).saveAs(path);return kind==='JSON'?JSON.parse(await readFile(path,'utf8')):path;}
try{
  await page.goto('http://127.0.0.1:5173');await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/budget/pass-4/baseline-project.json');await page.getByText(/Loaded baseline-project.json/).waitFor();
  await save('ui-before','PNG');const before=await save('ui-before');
  await page.locator('select').first().selectOption('maximum');await page.getByRole('button',{name:'Refine result',exact:true}).click();await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  await save('ui-after','PNG');const after=await save('ui-after');assert.equal(after.layers.length,32);
  const changed=after.layers.filter(l=>!before.layers.some(old=>old.id===l.id));
  for(const l of changed){const old=before.layers.find(old=>old.shapeName===l.shapeName&&old.x===l.x&&old.y===l.y&&old.rotation===l.rotation);assert(old);assert.deepEqual([l.scaleX,l.scaleY,l.opacity,l.outline,l.zIndex],[old.scaleX,old.scaleY,old.opacity,old.outline,old.zIndex]);}
  console.log(JSON.stringify({changed:changed.map(l=>l.shapeName),status:await page.locator('.banner.info').innerText()}));
}finally{await browser.close();}
