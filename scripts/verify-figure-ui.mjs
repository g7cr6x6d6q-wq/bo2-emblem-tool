import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];
page.on('pageerror',e=>errors.push(String(e)));
async function save(name,kind='JSON') {
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:`Save ${kind}`,exact:true}).click();
  const path=`verification/figure/${name}.${kind==='JSON'?'json':'png'}`;
  await(await pending).saveAs(path);return kind==='JSON'?JSON.parse(await readFile(path,'utf8')):path;
}
const settings=layers=>layers.map(({id:_id,...values})=>values);
try {
  await page.goto(process.env.BO2_TEST_URL||'http://127.0.0.1:5173');
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/figure/baseline-project.json');
  await page.getByText(/Loaded baseline-project.json/).waitFor();
  const before=await save('ui-before');await save('ui-before','PNG');
  await page.locator('select').first().selectOption('maximum');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const after=await save('refined-example');await save('ui-after','PNG');
  assert.equal(after.layers.length,32);
  for(const role of ['sky','ground','bush'])assert.equal(after.layers.filter(l=>l.sceneRole===role).length,1,role);
  for(const role of ['figure-fill','figure-outline','sun'])assert.equal(after.layers.filter(l=>l.componentRole===role).length,1,role);
  const rays=after.layers.filter(l=>l.componentRole==='sun-ray');
  assert.equal(rays.length,4);assert(rays.every(l=>l.shapeName==='Rectangle Medium'&&l.opacity===1));
  assert(!after.layers.some(l=>l.shapeName==='Bomb Protector'),'Remove the unwanted hand patch');
  for(const role of ['sky','ground']) {
    const {zIndex:_oldZ,...old}=before.layers.find(l=>l.sceneRole===role);
    const {zIndex:_newZ,...current}=after.layers.find(l=>l.sceneRole===role);
    assert.deepEqual(current,old);
  }
  assert.equal(after.layers.find(l=>l.sceneRole==='bush').shapeName,before.layers.find(l=>l.sceneRole==='bush').shapeName);
  const unchanged=after.layers.filter(l=>before.layers.some(old=>old.id===l.id));
  assert.equal(unchanged.length,24);
  for(const layer of unchanged) {
    const {zIndex:_newZ,...current}=layer,{zIndex:_oldZ,...old}=before.layers.find(l=>l.id===layer.id);
    assert.deepEqual(current,old,'Preserve unrelated layer settings');
  }
  assert.equal(after.sourceImageDataUrl,before.sourceImageDataUrl);
  const status=await page.locator('.banner.info').innerText();assert.match(status,/detail agreement/);
  await page.screenshot({path:'verification/figure/app.png',fullPage:true});
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/figure/refined-example.json');
  await page.getByText(/Loaded refined-example.json/).waitFor();
  const reloaded=await save('ui-reloaded');assert.deepEqual(settings(reloaded.layers),settings(after.layers));
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const twice=await save('ui-second-refine');
  for(const role of ['sky','ground','bush','figure-fill','figure-outline']) {
    const original=reloaded.layers.find(l=>l.sceneRole===role||l.componentRole===role),current=twice.layers.find(l=>l.sceneRole===role||l.componentRole===role);
    const {zIndex:_oldZ,...old}=original,{zIndex:_newZ,...next}=current;assert.deepEqual(next,old);
  }
  assert(twice.layers.length<=32);
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const third=await save('ui-third-refine');
  const geometry=layers=>layers.map(({id:_id,hue:_h,saturation:_s,brightness:_v,...pose})=>pose);
  assert.deepEqual(geometry(third.layers),geometry(twice.layers));
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  assert.deepEqual((await save('ui-fourth-refine')).layers,third.layers,'Do not fragment repaired objects on repeat');
  // A user's protected hand or ray takes precedence over the automatic repair.
  const protectedProject=JSON.parse(JSON.stringify(before));
  const fixed=protectedProject.layers.filter(l=>l.shapeName==='Bomb Protector'||l.id===protectedProject.layers.at(-1).id);
  assert.equal(fixed.length,2);fixed.forEach(l=>{l.protected=true;});
  await page.locator('input[accept=".json,application/json"]').setInputFiles({name:'protected-figure.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(protectedProject))});
  await page.getByText(/Loaded protected-figure.json/).waitFor();
  const protectedBefore=await save('ui-protected-before');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const protectedAfter=await save('ui-protected-after');
  for(const old of protectedBefore.layers.filter(l=>l.protected)) {
    const {zIndex:_oldZ,...oldSettings}=old;
    const current=protectedAfter.layers.find(l=>l.id===old.id);assert(current,'Protected object must survive');
    const {zIndex:_newZ,...newSettings}=current;assert.deepEqual(newSettings,oldSettings);
  }
  assert(protectedAfter.layers.length<=32);assert(!protectedAfter.layers.some(l=>l.componentRole));
  assert.deepEqual(errors,[]);
  const score={layers:32,unchangedLayers:24,singleSceneFills:true,handRemoved:true,outlinedFigure:true,rectangleRays:4,sourcePreserved:true,jsonRoundTrip:true,repeatStable:true,protectedHandAndRayPreserved:true,status,pageErrors:errors};
  await writeFile('verification/figure/ui-scores.json',JSON.stringify(score,null,2));console.log(JSON.stringify(score));
} finally {await browser.close();}
