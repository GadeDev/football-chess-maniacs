import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome'});
try {
 const page=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(12000);
 await page.addInitScript(()=>{Math.random=()=>0.25});
 await page.goto(new URL('/new/',process.env.CLUB_URL||'http://127.0.0.1:5298').href);
 const tap=selector=>page.locator(selector).tap();
 await tap('[data-handler="0"]');
 await tap('#start');
 await page.waitForFunction(()=>!document.querySelector('#confirmBtn').disabled);
 await tap('#players');
 assert.equal(await page.locator('#pickList button').count(),11);
 await tap('#pickList .gold');
 for(let n=0;n<2;n++){
   await tap('#actions button:first-child');
   await tap('#players');
   await tap('#pickList button:first-child');
 }
 const guide=page.locator('#guide');
 assert.match(await guide.innerText(),/11 → \d+ → \d+/);
 await tap('#undoBtn');
 assert.match(await guide.innerText(),/^11 → \d+$/);
 await page.setViewportSize({width:740,height:360});
 await tap('#actions button:first-child');
 await tap('#players');
 await tap('#pickList button:first-child');
 await tap('#confirmBtn');
 await page.locator('#clockText').getByText('前半 Turn 2').waitFor();
 console.log(await guide.innerText());
 await tap('#last');
 assert.ok(await page.locator('#story span').count()>=2);
 console.log(await page.locator('#story').innerText());
 assert.deepEqual(errors,[]);
} finally {await browser.close()}
