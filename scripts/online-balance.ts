// Offline paired trials. No network, ranked accounts, UI, validation or clock.
import {generateRuleBasedOrders} from '../src/ai/rule_based';
import {createInitialBoard,boardContext} from '../src/durable/game_session_helpers';
import {processTurn} from '../src/engine/turn_processor';
import {hexDistance} from '../src/engine/movement';
import type {Team} from '../src/engine/types';

const cap=Number(process.argv[3]??5);
if(!Number.isInteger(cap)||cap<1||cap>11) throw Error('Choose a cap from 1 to 11');
function trial(index:number,limited?:Team){
  let seed=Math.imul(index+1,2654435761)>>>0;
  Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const first=index%2?'away':'home';
  let board=createInitialBoard(first);
  const goals={home:0,away:0},orders={home:0,away:0},taps={home:0,away:0};
  let shots=0,firstGoal:Team|undefined,levelled=false;
  for(let turn=1;turn<=120;turn++){
    if(turn===61)board=createInitialBoard(first==='home'?'away':'home');
    const ball=board.pieces.find(p=>p.hasBall)?.coord??board.freeBallHex;
    const plan=(team:Team)=>{
      let list=generateRuleBasedOrders({pieces:board.pieces,myTeam:team,scoreHome:goals.home,scoreAway:goals.away,
        turn,maxTurn:120,remainingSubs:3,benchPieces:[],maxFieldCost:16,difficulty:'regular'}).orders.filter(o=>o.type!=='stay');
      if(team===limited && list.length>cap && ball){
        const distance=(id:string)=>hexDistance(board.pieces.find(p=>p.id===id)!.coord,ball);
        const nearby=list.filter(o=>o.type==='move').sort((a,b)=>distance(a.pieceId)-distance(b.pieceId));
        const allowed=new Set(nearby.slice(0,Math.max(0,cap-list.length+nearby.length)));
        list=list.filter(o=>o.type!=='move'||allowed.has(o));
      }
      orders[team]+=list.length;
      taps[team]+=1+list.reduce((n,o)=>n+(o.type==='move'?2:3),0);
      return list;
    };
    const r=processTurn(board,plan('home'),plan('away'),boardContext,true);
    board=r.board;
    for(const e of r.events)if(e.type==='SHOOT'){
      shots++;
      if(e.result.outcome==='goal'){
        const side=e.shooterId.startsWith('h')?'home':'away';
        firstGoal??=side;
        goals[side]++;
        if(goals.home===goals.away)levelled=true;
        board=createInitialBoard(side==='home'?'away':'home');
        break;
      }
    }
  }
  return {index,first,cap,limited,goals,orders,taps,shots,firstGoal,levelled};
}
const original=Math.random;
const log=console.log;
console.log=()=>{}; // suppress per-piece AI diagnostics in this standalone runner
try{
  for(let i=0;i<Number(process.argv[2]??30);i++){
    log(JSON.stringify([trial(i),trial(i,'home'),trial(i,'away')]));
  }
}finally{Math.random=original;console.log=log}
