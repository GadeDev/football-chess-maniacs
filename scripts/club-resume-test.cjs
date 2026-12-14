const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const code=fs.readFileSync('public/new/club-120.js','utf8');
class E{
 style={setProperty(){}};classList={add(){},remove(){},toggle(){},contains(){return false}};
 options=[];dataset={};children=[];value='';innerText='';
 setAttribute(){}addEventListener(){}querySelector(){return new E}
 appendChild(x){this.children.push(x)}append(...x){this.children.push(...x)}
 replaceChildren(...x){this.children=x}remove(){}before(){}after(){}removeAttribute(){}
}
function boot(store,seed=1){
 const nodes={};let time=0;
 const node=id=>nodes[id]??=new E;
 const math=Object.create(Math);
 math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const ctx=vm.createContext({Math:math,document:{getElementById:node,querySelector:node,querySelectorAll:()=>[],createComment:()=>new E,createElementNS:()=>new E,createElement:()=>new E,addEventListener(){}},window:new E,localStorage:store,Option:E,scrollTo(){},console,structuredClone,requestAnimationFrame(){},setInterval(){},clearInterval(){},setTimeout(f){f()},performance:{now:()=>time},matchMedia:()=>new E,MutationObserver:class{observe(){}},alert(s){throw Error(s)}});
 const run=s=>vm.runInContext(s,ctx);
 run(code);
 run(`
 buildBoard=drawDraft=drawPieces=drawHighlights=camReset=maybeFocus=()=>{};
 SND.play=SND.startAmbience=SND.stopAmbience=()=>{};
 writeFrame=ceremonyText=async()=>{};
 playReplay=async(a,b,r)=>{r.summary='turn'};
 $('kick').value='home';$('mgrSel').value='central';
 `);
 return {run,advance(ms){time+=ms},seed:()=>seed};
}
function storage(){return {getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}}}
async function test(){
 const store=storage();
 let app=boot(store);
 app.run("$('timed').checked=true;activeShape=shapes;initMatch()");
 await Promise.resolve();
 app.run("S.ops=[{type:'pass',pieceId:'h11',targetPieceId:'h07'}];rebuildInput();S.selectedId='h07';S.mode='pass'");
 app.advance(14500);app.run('suspendClub()');app.advance(600000);
 app=boot(store);await app.run('resumeClub()');
 assert.equal(app.run('limit'),75500);assert.equal(app.run('remaining'),3585500);
 assert.equal(app.run('S.displayHolder'), 'h07');assert.equal(app.run('S.mode'),'pass');
 app.run("S.turn=60;playReplay=async()=>new Promise(()=>{});onConfirm()");
 assert.equal(app.run('savedClub().match.phase'),'replay');
 app=boot(store);app.run('resumeClub()');await new Promise(r=>setImmediate(r));
 assert.equal(app.run('S.phase'),'interval');
 app.advance(10000);app.run("shapes.home[0].col=8;suspendClub()");
 app=boot(store);const resumed=app.run('resumeClub()');
 assert.equal(app.run('halfLeftMs()'),170000);
 app.run("$('finishHalf').onclick()");await resumed;
 assert.equal(app.run('activeShape.home[0].col'),8);assert.equal(app.run('S.turn'),61);
 app.run("remaining=0;overtime=true;limit=1000");app.advance(1100);app.run('suspendClub()');
 assert.equal(app.run('hasSave()'),false);
 const a=storage(),b=storage();
 const ref=boot(a);let other=boot(b);
 for(const x of [ref,other])x.run("$('side').value='wide';activeShape=shapes;initMatch()");
 await Promise.resolve();
 for(let turn=1;turn<=120;turn++){
   await ref.run('onConfirm()');
   if(turn%10===1){
     other.run('playReplay=async()=>new Promise(()=>{});onConfirm()');
     other=boot(b,other.seed());await other.run('resumeClub()');
   }else await other.run('onConfirm()');
   const state='JSON.stringify([S.turn,S.phase,S.scoreH,S.scoreA,S.board,COM_STATE,PLAN_STATE,INTENT_STATE,records.length])';
   assert.equal(other.run(state),ref.run(state),'turn '+turn);
 }
 assert.equal(other.run('hasSave()'),false);
 console.log('Clock, draft, halftime, timeout, 120 turns with 12 mid-replay reloads passed');
}
test().catch(e=>{console.error(e);process.exitCode=1});
