// Offline integration test using the same Edge renderer as verify-studio.mjs.
import { chromium } from '../../Black-Ops-2-Emblem-Master/node_modules/@playwright/test/index.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const dir='verification/eyes/'
const browser=await chromium.launch({channel:'msedge',headless:true})
const page=await browser.newPage({viewport:{width:1440,height:940},offline:true,acceptDownloads:true})
const errors=[]
page.on('pageerror',e=>errors.push(String(e)))
const click=name=>page.getByRole('button',{name,exact:true}).click()
async function save(button,path){
  const pending=page.waitForEvent('download')
  await click(button)
  await (await pending).saveAs(path)
}
const original=JSON.parse(await readFile(dir+'original.json'))
try {
 await page.goto(pathToFileURL(process.env.EMBLEM_HTML||'BO2 Emblem Studio.html').href)
 for(const filename of process.argv.slice(2)){
   if(filename!=='bundled'){
     await page.locator('input[accept=".json,application/json"]').setInputFiles(dir+filename+'.json')
     await page.getByText('Loaded '+filename+'.json',{exact:true}).waitFor({timeout:6000})
   }
   await page.locator('.match').waitFor({timeout:5000})
   const score=await page.locator('.match b').innerText()
   await save('Save PNG',dir+filename+'-actual.png')
   await save('Save JSON',dir+filename+'-actual.json')
   const actual=JSON.parse(await readFile(dir+filename+'-actual.json'))
   assert.equal(actual.layers.length,32)
   assert.equal(actual.sourceImageDataUrl===original.sourceImageDataUrl,true)
   console.log(filename,score,actual.layers.length,actual.fidelity)
   if(filename==='bundled'){
     assert(actual.fidelity>90.7)
     assert.equal(actual.layers.filter(l=>l.protected && l.shapeName==='Full Circle').length,2)
     await page.screenshot({path:dir+'studio.png'})
     await click('Recreation guide')
     await page.locator('.guide-previews img').first().waitFor()
     await save('Download PDF',dir+'rebuild.pdf')
   }
 }
 assert.deepEqual(errors,[])
}finally{await browser.close()}
