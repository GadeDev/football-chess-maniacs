import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome'});
try {
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(15000);
 await page.goto(new URL('/new/index.html',process.env.CLUB_URL||'http://localhost:5197').href);
 const click=selector=>page.locator(selector).click();
 await click('[data-handler="0"]');
 await click('#start');
 await page.selectOption('#pace','2');
 for(const turn of [2,3]){
   await click('#confirmBtn');
   await page.locator('#clockText').getByText('前半 Turn '+turn).waitFor();
 }
 await page.reload();
 await click('[data-handler="2"]');
 await page.locator('#entries button').first().click();
 await click('#reviewNext');
 await click('#reviewAgain');
 await click('#reviewPrev');
 await click('#reviewBack');
 assert.equal(await page.locator('#entries button').count(),2);
 assert.deepEqual(errors,[]);
 console.log('Club: two turns, reload, replay and navigation passed');
} finally {await browser.close()}
