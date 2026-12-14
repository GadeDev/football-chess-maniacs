// Run from repository root. Uses production rules without UI, audio or clocks.
const js=require('fs').readFileSync('public/new/club-120.js','utf8')
function part(a,b){
 const i=js.indexOf(a), j=js.indexOf(b,i+1)
 if(i<0||j<0)throw Error(a)
 return js.slice(i,j)
}
const run=new Function('Math','index','retreat','observe',part('/*ENGINE-START*/','/*ENGINE-END*/')+
 part('let S = null','const pieceById')+part('function resolvePK','async function onConfirm')+`
 const watching=true, pairs=[]
 for(let i=0;i<6;i++)for(let j=i+1;j<6;j++)pairs.push([i,j])
 const n=index>>1
 const pair=n<495?pairs[n%15]:[n-495,n-494]
 const [white,black]=(index%2?pair.reverse():pair).map(i=>MANAGER_IDS[i])
 S=newMatchState()
 startComMatch(white,black)
 const goals=[],shots=[],events={},orders={}
 const routes={multi:0,complete:0,through:0,received:0,planned:0,max:0}
 let half,at100,deep=0,penalties=0
 const side=retreat||'home'
 const defensiveShape=formationPieces('home')
 for(;S.turn<=S.totalTurns;S.turn++){
 `+part('const homeOrders = watching','const startPieces = S.board')+`
 if(S.turn===101)at100=[S.scoreH,S.scoreA]
 if(retreat && S.turn>100){
   const list=side==='home'?homeOrders:awayOrders
   for(const order of list){
     if(order.type!=='move')continue
     const p=S.board.pieces.find(v=>v.id===order.pieceId)
     const base=defensiveShape.find(v=>v.id===p.id)
     const row=Math.min(9,Math.round((side==='home'?base.row:33-base.row)*0.58))
     order.target=stepToward(p,{col:base.col,row:side==='home'?row:33-row},S.board.pieces,false)||{col:p.col,row:p.row}
   }
 }
 `+part('const startPieces = S.board.pieces.map(clonePiece);','pendingTurn={startPieces,')+`
 if(observe)observe({startPieces,startFreeHex,result,pk,hexDistance,getMovementRange,goalCoord});
 const seq=[...homeOrders,...awayOrders].filter(o=>['pass','throughPass'].includes(o.type))
 const completed=result.events.filter(e=>e.type==='PASS_DELIVERED')
 if(seq.length>=2){
   routes.multi++
   if(completed.length===seq.length&&!result.events.some(e=>e.type==='OFFSIDE'))routes.complete++
 }
 routes.max=Math.max(routes.max,seq.length)
 if(seq.some(o=>o.type==='throughPass'))routes.planned++
 if(result.events.some(e=>e.through))routes.through++
 if(completed.some(e=>e.kind==='throughPass')&&!result.events.some(e=>e.type==='OFFSIDE'))routes.received++
 if(S.turn>100){
   if(S.board.pieces.filter(p=>p.team===side&&isPassiveArea(side,p)).length>=9)deep++
   penalties+=result.events.filter(e=>e.type==='PASSIVE_TACTICS'&&e.team===side).length
 }
 for(const e of result.events)events[e.type]=(events[e.type]||0)+1
 for(const o of [...homeOrders,...awayOrders])orders[o.type]=(orders[o.type]||0)+1
 if(shootEv)shots.push([S.turn,shootEv.shooterId,shootEv.result?.outcome])
 if(goalTeam)goals.push([S.turn,goalTeam,pk?'pk':'shot'])
 `+part('if(goalTeam && S.turn<S.totalTurns','if(S.turn===1)')+`
 if(S.turn===S.half1Turns){half=[S.scoreH,S.scoreA];S.board=freshBoard(opp(S.firstKickoff))}
 }
 return {routes,index,side,deep,penalties,at100,white,black,kick:S.firstKickoff,half,h:S.scoreH,a:S.scoreA,goals,shots,events,orders}
`)
module.exports=run;
if(require.main===module)for(let i=Number(process.argv[2]||0);i<Number(process.argv[3]||1000);i+=Number(process.argv[4]||1)){
 let seed=Math.imul(i+1,2654435761)>>>0
 const rng=Object.create(Math)
 rng.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 const base=run(rng,i,false)
 if(process.argv[5]==='pair'&&base.at100[0]===base.at100[1]){
   seed=Math.imul(i+1,2654435761)>>>0
   base.homeVariant=run(rng,i,'home')
   seed=Math.imul(i+1,2654435761)>>>0
   base.awayVariant=run(rng,i,'away')
 }
 console.log(JSON.stringify(base))
}
