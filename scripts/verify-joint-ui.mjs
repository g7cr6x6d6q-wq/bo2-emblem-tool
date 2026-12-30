import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require('../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test');
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];
page.on('pageerror',e=>errors.push(String(e)));
const directory='verification/flat-scene/joint';await mkdir(directory,{recursive:true});
async function save(name,kind='JSON'){
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:`Save ${kind}`,exact:true}).click();
  const path=`${directory}/${name}.${kind==='JSON'?'json':'png'}`;await(await pending).saveAs(path);
  return kind==='JSON'?JSON.parse(await readFile(path,'utf8')):path;
}
try {
  await page.goto(process.env.BO2_TEST_URL||'http://127.0.0.1:5173');
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/iteration-2/refined-example.json');
  await page.getByText(/Loaded refined-example.json/).waitFor();
  await page.getByRole('checkbox',{name:'Protect during refinement'}).check();
  const before=await save('ui-before');await save('ui-before','PNG');
  await page.locator('select').first().selectOption('maximum');
  await page.getByRole('button',{name:'Refine result',exact:true}).click();
  await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
  const after=await save('ui-after');await save('ui-after','PNG');
  assert([30,32].includes(after.layers.length));
  const unchanged=after.layers.filter(l=>before.layers.some(old=>old.id===l.id));
  assert.equal(unchanged.length,after.layers.length===30?27:30,'Only the scene fills or paired panel may change');
  for(const l of unchanged){const {zIndex:_newZ,...newValues}=l,{zIndex:_oldZ,...oldValues}=before.layers.find(old=>old.id===l.id);assert.deepEqual(newValues,oldValues);}
  assert(after.layers.some(l=>l.protected),'Protected layer must survive the joint rebuild');
  const status=await page.locator('.banner.info').innerText();
  if(after.layers.length===30) {
    assert.match(status,/Scene fills simplified/);
    for(const role of ['sky','ground','bush'])assert.equal(after.layers.filter(l=>l.sceneRole===role).length,1);
  } else assert.match(status,/detail agreement 8\d% \(\+1\d points\)/);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:"verification/flat-scene/joint/app.png",fullPage:true});
  await page.locator('input[accept=".json,application/json"]').setInputFiles('verification/flat-scene/joint/ui-after.json');
  await page.getByText(/Loaded ui-after.json/).waitFor();
  const reloaded=await save('ui-reloaded');
  // Loading intentionally generates fresh editor IDs; the layer settings persist.
  const settings=layers=>layers.map(({id:_id,...values})=>values);
  assert.deepEqual(settings(reloaded.layers),settings(after.layers));
  if(process.env.BO2_REPEAT_REFINE==='true') {
    let previous=reloaded,stable=false,frameImproved=/detail agreement 8\d%/.test(status);
    for(let i=2;i<=6;i++) {
      await page.getByRole('button',{name:'Refine result',exact:true}).click();
      await page.locator('.solving-overlay').waitFor({state:'hidden',timeout:120000});
      const next=await save(`ui-refine-${i}`);await save(`ui-refine-${i}`,'PNG');
      const message=await page.locator('.banner.info').innerText();
      frameImproved ||= /detail agreement 8\d%/.test(message);
      console.log(JSON.stringify({refinement:i,layers:next.layers.length,message}));
      if(previous.layers.some(l=>l.sceneRole))for(const role of ['sky','ground','bush'])assert.equal(next.layers.filter(l=>l.sceneRole===role).length,1);
      for(const layer of previous.layers.filter(l=>l.protected)) {
        const {zIndex:_oldZ,...old}=layer,{zIndex:_newZ,...current}=next.layers.find(l=>l.id===layer.id);assert.deepEqual(current,old);
      }
      assert(next.layers.length<=32);
      if(JSON.stringify(next.layers)===JSON.stringify(previous.layers)){stable=true;break;}
      previous=next;
    }
    assert(frameImproved,'Legacy projects must still reach the accepted frame repair');assert(stable,'Refinement must settle without fragmenting repaired objects');
    console.log('Repeated refinement retained the frame and preserved the accepted scene.');
  }
  const score={layers:after.layers.length,unchangedLayers:unchanged.length,exactEditorValuesPreserved:true,protectedLayerPreserved:true,sourcePreserved:!!after.sourceImageDataUrl,jsonRoundTrip:true,pageErrors:errors};
  await writeFile('verification/flat-scene/joint/ui-scores.json',JSON.stringify(score,null,2));console.log(JSON.stringify(score));
} finally {await browser.close();}

