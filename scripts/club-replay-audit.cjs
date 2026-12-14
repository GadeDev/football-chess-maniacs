// Simulate the production replay's delays without browser rendering or audio.
const league=require('./club-league.cjs');
const js=require('node:fs').readFileSync('public/new/club-120.js','utf8');
const play=new Function('frame',`
 const {startPieces,startFreeHex,result,pk,hexDistance,getMovementRange,goalCoord}=frame;
 const noop=()=>{},camReset=noop,drawPieces=noop,trace=noop,burst=noop,buildLog=noop,showShootInfo=noop;
 let ms=0;
 const sleep=t=>{ms+=t},goalCeremony=()=>sleep(2600);
 const flyBall=(a,b,c,rate)=>sleep(Math.max(300,Math.min(900,Math.round(220+hexDistance(a,b)*(rate||60)))));
 const SND={play:noop},gTrails={},document={createElement:()=>({})},nodes={};
 const $=id=>nodes[id]??={style:{},value:'1',replaceChildren:noop,append:noop};
 `+js.slice(js.indexOf('let startById ='),js.indexOf('function trace('))+
 js.slice(js.indexOf('async function playReplay('),js.indexOf('function resolvePK(')).replaceAll('async ','').replaceAll('await ','')+
 'playReplay(startPieces,startFreeHex,result,{pk});return ms;');
const times=[];
let off=0,wrong=0,shift=0,hidden=0;
for(let i=0;i<30;i++){
 let seed=Math.imul(i+1,2654435761)>>>0;
 const rng=Object.create(Math);
 rng.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 league(rng,i,false,frame=>{
  const {result:r}=frame;
  times.push(play(frame));
  for(const e of r.events){
   if(e.type==='OFFSIDE'){
    off++;
    if(r.events.filter(x=>x.type==='PASS_DELIVERED').length===1 && r.summary.includes('パス成功'))wrong++;
   }
   if(e.through?.deviated){shift++;if(!r.brief.includes('ずれ'))hidden++}
  }
 });
}
times.sort((a,b)=>a-b);
console.log({turns:times.length,off,wrong,shift,hidden,p50:times[1800],p90:times[3240],max:times.at(-1),minutesPerMatch:times.reduce((a,b)=>a+b)/1800000});
if(wrong||hidden)process.exitCode=1;
