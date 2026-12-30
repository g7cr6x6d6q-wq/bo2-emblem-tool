import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];
page.on('pageerror',e=>errors.push(String(e)));
async function save(name,kind='JSON') {
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:`Save ${kind}`,exact:true}).click();
  const path=`verification/budget/${name}.${kind==='JSON'?'json':'png'}`;await(await pending).saveAs(path);
  return kind==='JSON'?JSON.parse(await readFile(path,'utf8')):path;
}
const settings=layers=>layers.map(({id:_id,...values})=>values);
try {
  await page.goto(process.env.BO2_TEST_URL||'http://127.0.0.1:5173');
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/budget/baseline-project.json');
  await page.getByText(/Loaded baseline-project.json/).waitFor();
  const before=await save('ui-before');await save('ui-before','PNG');
  await page.locator('select').first().selectOption('maximum');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const after=await save('refined-example');await save('ui-after','PNG');
  assert.equal(after.layers.length,32);assert.equal(after.layers.filter(l=>l.componentRole==='sun-ray').length,1);
  assert.equal(after.layers.filter(l=>l.componentRole==='flag-pole').length,1);
  assert.equal(after.layers.filter(l=>l.componentRole==='ball-seams').length,2);
  assert.equal(after.layers.filter(l=>l.componentRole==='melon-seeds').length,1);
  const unchanged=after.layers.filter(l=>before.layers.some(old=>old.id===l.id));assert.equal(unchanged.length,28);
  for(const layer of unchanged){const {zIndex:_newZ,...current}=layer,{zIndex:_oldZ,...old}=before.layers.find(l=>l.id===layer.id);assert.deepEqual(current,old);}
  assert.equal(after.sourceImageDataUrl,before.sourceImageDataUrl);
  const status=await page.locator('.banner.info').innerText();assert.match(status,/detail agreement/);assert.match(status,/3 sun rays traded for details/);
  await page.screenshot({path:'verification/budget/app.png',fullPage:true});
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/budget/refined-example.json');
  await page.getByText(/Loaded refined-example.json/).waitFor();
  const reloaded=await save('ui-reloaded');assert.deepEqual(settings(reloaded.layers),settings(after.layers));
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const colored=await save('ui-second-refine');
  const withoutColor=layers=>layers.map(({id:_id,hue:_h,saturation:_s,brightness:_v,...geometry})=>geometry);
  assert.deepEqual(withoutColor(colored.layers),withoutColor(reloaded.layers),'Color fitting must preserve every layer and pose');
  await save('refined-example');await save('ui-after','PNG');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  assert.deepEqual((await save('ui-third-refine')).layers,colored.layers,'Repeated refinement must preserve detail roles');
  // With all ray layers and the small pale patch protected, no layer can be donated.
  const protectedProject=JSON.parse(JSON.stringify(before));
  protectedProject.layers.forEach(l=>{l.protected=true;});
  await page.locator('input[accept=".json,application/json"]').setInputFiles({name:'protected-budget.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(protectedProject))});
  await page.getByText(/Loaded protected-budget.json/).waitFor();const protectedBefore=await save('ui-protected-before');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  assert.deepEqual((await save('ui-protected-after')).layers,protectedBefore.layers);
  assert.deepEqual(errors,[]);
  const score={layers:32,unchangedLayersBeforeColorFit:28,allGeometryPreservedByColorFit:true,sunRays:1,flagPole:true,ballSeamLayers:2,seedLayers:1,sourcePreserved:true,jsonRoundTrip:true,repeatStable:true,protectionRespected:true,status,pageErrors:errors};
  await writeFile('verification/budget/ui-scores.json',JSON.stringify(score,null,2));console.log(JSON.stringify(score));
} finally {await browser.close();}
