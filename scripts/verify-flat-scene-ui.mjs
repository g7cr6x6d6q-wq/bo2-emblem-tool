import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];
page.on('pageerror',e=>errors.push(String(e)));
async function save(name,kind='JSON'){
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:`Save ${kind}`,exact:true}).click();
  const path=`verification/flat-scene/${name}.${kind==='JSON'?'json':'png'}`;await(await pending).saveAs(path);
  return kind==='JSON'?JSON.parse(await readFile(path,'utf8')):path;
}
const settings=layers=>layers.map(({id:_id,...values})=>values);
try {
  await page.goto(process.env.BO2_TEST_URL||'http://127.0.0.1:5173');
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/joint/refined-example.json');
  await page.getByText(/Loaded refined-example.json/).waitFor();
  await page.getByRole('checkbox',{name:'Protect during refinement'}).check();
  const before=await save('ui-before');await save('ui-before','PNG');
  await page.locator('select').first().selectOption('maximum');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const after=await save('ui-after');await save('ui-after','PNG');
  assert.equal(after.layers.length,30);
  for(const role of ['sky','ground','bush'])assert.equal(after.layers.filter(l=>l.sceneRole===role).length,1,role);
  assert(['Major','Lt. Colonel'].includes(after.layers.find(l=>l.sceneRole==='bush').shapeName),'Use a single oak-leaf rank silhouette');
  const unchanged=after.layers.filter(l=>before.layers.some(old=>old.id===l.id));
  assert.equal(unchanged.length,27,'Keep all 27 other foreground layers exactly');
  for(const l of unchanged){const {zIndex:_newZ,...newValues}=l,{zIndex:_oldZ,...oldValues}=before.layers.find(old=>old.id===l.id);assert.deepEqual(newValues,oldValues);}
  assert(after.layers.some(l=>l.protected),'Protected layer must survive consolidation');
  assert.match(await page.locator('.banner.info').innerText(),/Scene fills simplified/);
  await page.screenshot({path:'verification/flat-scene/app.png',fullPage:true});
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/flat-scene/ui-after.json');
  await page.getByText(/Loaded ui-after.json/).waitFor();
  const reloaded=await save('ui-reloaded');
  assert.deepEqual(settings(reloaded.layers),settings(after.layers));
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const twice=await save('ui-second-refine');await save('ui-second-refine','PNG');
  for(const role of ['sky','ground','bush'])assert.equal(twice.layers.filter(l=>l.sceneRole===role).length,1,role);
  for(const layer of reloaded.layers.filter(l=>l.protected))assert.deepEqual(twice.layers.find(l=>l.id===layer.id),layer);
  assert(twice.layers.length<=32,'A subsequent body repair must respect the layer budget');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const third=await save('ui-third-refine');
  for(const role of ['sky','ground','bush'])assert.equal(third.layers.filter(l=>l.sceneRole===role).length,1);
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const fourth=await save('ui-fourth-refine');
  const geometry=layers=>layers.map(({id:_id,hue:_h,saturation:_s,brightness:_v,...pose})=>pose);
  assert.deepEqual(geometry(fourth.layers),geometry(third.layers));
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  assert.deepEqual((await save('ui-fifth-refine')).layers,fourth.layers,'Repeated refinement cannot fragment repaired objects');
  assert.deepEqual(errors,[]);
  const score={layers:30,unchangedLayers:27,singleSky:true,singleGround:true,singleBush:true,exactEditorValuesPreserved:true,protectedLayerPreserved:true,sourcePreserved:!!after.sourceImageDataUrl,jsonRoundTrip:true,repeatStable:true,pageErrors:errors};
  await writeFile('verification/flat-scene/ui-scores.json',JSON.stringify(score,null,2));console.log(JSON.stringify(score));
} finally {await browser.close();}
