import {it,expect,vi,afterEach} from 'vitest';
import {GameSession} from '../game_session';
import {createBoardFromFormation,boardContext} from '../game_session_helpers';
import {processTurn} from '../../engine/turn_processor';
vi.mock('cloudflare:workers',()=>({DurableObject:class{
  constructor(public ctx:unknown,public env:unknown){}
}}));
afterEach(()=>vi.useRealTimers());

async function room(shape?:unknown){
  vi.useFakeTimers();
  const map=new Map(),messages:any[]=[],queue:any[]=[];
  const storage={
    get:(k:string)=>structuredClone(map.get(k)),
    put:(k:string,v:unknown)=>map.set(k,structuredClone(v)),
    list:()=>new Map([...map].filter(([key])=>key.startsWith('turn:'))),
    getAlarm:()=>map.get('alarm'),
    setAlarm:(t:number)=>map.set('alarm',t),
    transaction:(fn:Function)=>fn(storage),
  };
  const seats=['home','away'].map(team=>({deserializeAttachment:()=>({userId:team,team}),send:(m:string)=>messages.push({...JSON.parse(m),seat:team})}));
  const session=new GameSession({storage,getWebSockets:()=>seats,blockConcurrencyWhile:(fn:Function)=>fn()} as any,
    {KV:{get:async()=>shape},MATCH_RESULT_QUEUE:{send:(msg:unknown)=>queue.push(msg)},R2:{put:(k:string,s:string)=>map.set(k,JSON.parse(s))}} as any);
  const r=await session.fetch(new Request('https://game/init',{method:'POST',body:JSON.stringify({matchId:'test',homeUserId:'home',awayUserId:'away'})}));
  expect(r.status).toBe(200);
  const play=(i:number,t:number)=>session.webSocketMessage(seats[i] as any,JSON.stringify({type:'TURN_INPUT',turn:t,match_id:'test',player_id:'',orders:[],timestamp:Date.now(),sequence:t-1,nonce:i+'-'+t,client_hash:''}));
  return {session,map,messages,queue,play,seats};
}
it('plays 120 turns with independent clocks, one half time and an external scorebook',async()=>{
  const {map,messages,queue,play}=await room();
  for(let turn=1;turn<=120;turn++){
    const start=map.get('gameState').turnStartedAt;
    vi.setSystemTime(start+12000);await play(0,turn);
    vi.setSystemTime(start+28000);await play(1,turn);
    expect(map.get('gameState').turn).toBe(turn+1);
  }
  expect(map.get('gameState').banks).toEqual({home:2160000,away:240000});
  expect(messages.filter(m=>m.type==='HALFTIME').map(m=>m.turn)).toEqual([61,61]);
  expect(queue).toHaveLength(1);
  expect(queue[0].externalLog).toBe(true);
  expect(map.get('pending/test.json')).toHaveLength(120);
});
it('locks expired main time, waits for the other player, then enforces byo-yomi',async()=>{
  const {session,map,queue,play}=await room();
  const state=map.get('gameState');
  state.banks.home=10000;
  vi.setSystemTime(state.turnStartedAt+10000);
  await session.alarm();
  expect(map.get('gameState').turn).toBe(1);
  await play(1,1);
  vi.setSystemTime(map.get('alarm'));
  await session.alarm();
  expect(queue[0]).toMatchObject({reason:'timeout',disconnectLoser:'home'});
});
it('uses the receiving player’s instruction through repeated return passes',()=>{
  const b=createBoardFromFormation(null,null,'home');
  const [a,c,d]=b.pieces.filter(p=>p.team==='home').slice(1,4);
  b.pieces.forEach(p=>p.hasBall=p===a);
  const result=processTurn(b,Array.from({length:15},(_,i)=>({pieceId:[a,c,d][i%3].id,type:'pass',targetPieceId:[c,d,a][i%3].id})),[],boardContext,true);
  expect(result.events.filter(e=>e.type==='PASS_DELIVERED')).toHaveLength(15);
});
it('keeps orders private and charges a player only once',async()=>{
  const {map,play,messages}=await room();
  vi.setSystemTime(map.get('gameState').turnStartedAt+1000);
  await play(0,1);
  vi.advanceTimersByTime(5000);
  await play(0,1);
  expect(messages.map(m=>[m.seat,m.type])).toEqual([['home','INPUT_ACCEPTED'],['home','INPUT_REJECTED']]);
  expect(map.get('gameState').banks.home).toBe(3599000);
  await play(1,1);
  const results=messages.filter(m=>m.type==='TURN_RESULT');
  expect(results).toHaveLength(2);
  expect(results[0].board).toEqual(results[1].board);
});
it('does not restart the disconnect grace period on repeated close',async()=>{
  const {map,session,seats,queue}=await room();
  const start=map.get('gameState').turnStartedAt;
  vi.setSystemTime(start);
  await session.webSocketError(seats[0] as any,null);
  vi.advanceTimersByTime(15000);
  await session.webSocketClose(seats[0] as any,1006,'',false);
  expect(map.get('alarm')).toBe(start+30000);
  vi.setSystemTime(start+30000);
  await session.alarm();
  expect(queue[0]).toMatchObject({reason:'disconnect',disconnectLoser:'home'});
});
it('switches the two layouts at half time and mirrors the away coordinates',async()=>{
  const line=(row:number)=>Array.from({length:11},(_,col)=>({col,row}));
  const {map,play}=await room({home:line(14),away:line(8)});
  const state=map.get('gameState');
  const homeStarts=state.kickoffTeam==='home';
  expect(state.board.pieces[0].coord).toEqual({col:0,row:homeStarts?14:8});
  expect(state.board.pieces[11].coord).toEqual({col:21,row:homeStarts?25:19});
  state.halfTimeTurn=1;
  vi.setSystemTime(state.turnStartedAt+1000);
  await play(0,1);await play(1,1);
  const second=map.get('gameState').board;
  expect(second.pieces[0].coord.row).toBe(homeStarts?8:14);
  expect(second.pieces[11].coord.row).toBe(homeStarts?19:25);
});
it('only penalises three consecutive deep blocks, clearing on a ball return',()=>{
  let b=createBoardFromFormation(null,null,'away');
  b.pieces.filter(p=>p.team==='home').forEach((p,col)=>p.coord={col,row:3});
  b.pieces.forEach(p=>p.hasBall=false);
  b.freeBallHex={col:18,row:16};
  const advance=()=>b=processTurn(b,[],[],boardContext,true).board;
  expect(advance().passiveTacticsTeams).not.toContain('home');
  expect(advance().passiveTacticsTeams).not.toContain('home');
  expect(advance().passiveTacticsTeams).toContain('home');
  b.freeBallHex={col:18,row:4};
  expect(advance().passiveStreak?.home).toBe(0);
  expect(b.passiveTacticsTeams).not.toContain('home');
});
