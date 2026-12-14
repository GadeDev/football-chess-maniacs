// Exercise the production replay function with deterministic events, no timers or canvas.
const assert=require('node:assert/strict');
const js=require('node:fs').readFileSync('public/new/club-120.js','utf8');
const nodes={};
const $=id=>nodes[id]??={style:{},value:'1',replaceChildren(){this.rows=[]},append(el){this.rows.push(el.textContent)}};
const replay=new Function('$',`
 const noop=()=>{},sleep=noop,camReset=noop,drawPieces=noop,trace=noop,burst=noop,
 flyBall=noop,buildLog=noop,hexDistance=(a,b)=>Math.abs(a.row-b.row);
 const SND={play:noop},gTrails={},document={createElement:()=>({})};
 `+js.slice(js.indexOf('let startById ='),js.indexOf('function trace('))+
 js.slice(js.indexOf('async function playReplay('),js.indexOf('function resolvePK('))+';return playReplay')($);
const pieces=['h08','h10','a04'].map((id,i)=>({id,col:10,row:10+i,hasBall:i===0}));
const pass={pieceId:'h08',type:'pass',targetPieceId:'h10'};
async function run(events,userPlan,owner){
 const result={userPlan,events,board:{pieces:pieces.map(p=>({...p,hasBall:p.id===owner})),freeBallHex:owner?null:{col:10,row:14}}};
 const before=JSON.stringify(result.board);
 await replay(pieces,null,result);
 assert.equal(JSON.stringify(result.board),before);
 return [result.brief,...$('story').rows].join(' / ');
}
(async()=>{
 const cut=await run([{type:'PASS_CUT',passerId:'h08',receiverId:'h10',result:{cut:{interceptorId:'a04'}}}],[pass,{type:'shoot',pieceId:'h10'}],'a04');
 assert.match(cut,/黒4番がカット.*黒4番が保持.*白10番のシュートは未実行/);
 const target={col:10,row:13};
 const loose=await run([{type:'LOOSE_BALL',phase:2,through:{passer:'h08',target,actual:{col:10,row:14},deviated:true}}],[{pieceId:'h08',type:'throughPass',target}],null);
 assert.match(loose,/1マスずれた.*受け手なし.*フリーボール/);
 assert.doesNotMatch(loose,/未実行/);
 const off=await run([{type:'PASS_DELIVERED',passerId:'h08',receiverId:'h10'},{type:'BALL_ACQUIRED',pieceId:'h10'},{type:'OFFSIDE',receiverId:'h10',awardedTo:'a04'}],[pass,{type:'pass',pieceId:'h10',targetPieceId:'h08'}],'a04');
 assert.doesNotMatch(off,/パス成功/);
 assert.match(off,/オフサイド.*白10番 → 白8番は未実行/);
 const pair=await run([{type:'PASS_DELIVERED',passerId:'h08',receiverId:'h10'},{type:'BALL_ACQUIRED',pieceId:'h10'},
   {type:'PASS_DELIVERED',passerId:'h10',receiverId:'h08'},{type:'BALL_ACQUIRED',pieceId:'h08'}],
   [pass,{type:'pass',pieceId:'h10',targetPieceId:'h08'}],'h08');
 assert.match(pair,/2本連続成功.*白8番が保持/);
 const deflected=await run([{type:'PASS_CUT',passerId:'h08',receiverId:'h10',result:{cut:{interceptorId:'a04'}},
   through:{passer:'h08',target,actual:{col:10,row:14},deviated:true}}],[{pieceId:'h08',type:'throughPass',target}],'a04');
 assert.match(deflected,/1マスずれた.*黒4番がカット.*黒4番が保持/);
 console.log(cut,loose,off,pair,deflected);
})().catch(e=>{console.error(e);process.exitCode=1});
