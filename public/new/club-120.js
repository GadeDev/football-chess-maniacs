
/*ENGINE-START*/
'use strict';
// ============================================================
// FCMS テスト版エンジン: 本番 FootballChess (GadeDev/football-chess-maniacs)
// src/engine の忠実な移植。数値はすべて本番どおり。
// ============================================================
const COLS = 22, ROWS = 34;
const key = (c, r) => c + ',' + r;
const opp = t => (t === 'home' ? 'away' : 'home');
function toCube(h){ const x=h.col; const z=h.row-((h.col-(h.col&1))/2); return {x, y:-x-z, z}; }
function fromCube(c){ return { col:c.x, row:c.z+((c.x-(c.x&1))/2) }; }
function cubeRound(x,y,z){ let rx=Math.round(x), ry=Math.round(y), rz=Math.round(z); const dx=Math.abs(rx-x), dy=Math.abs(ry-y), dz=Math.abs(rz-z); if(dx>dy&&dx>dz) rx=-ry-rz; else if(dy>dz) ry=-rx-rz; else rz=-rx-ry; return {x:rx,y:ry,z:rz}; }
function hexDistance(a,b){ const A=toCube(a), B=toCube(b); return Math.max(Math.abs(A.x-B.x), Math.abs(A.y-B.y), Math.abs(A.z-B.z)); }
function getNeighbors(h){
  if(h.col & 1) return [ {col:h.col,row:h.row-1},{col:h.col,row:h.row+1},{col:h.col-1,row:h.row},{col:h.col-1,row:h.row+1},{col:h.col+1,row:h.row},{col:h.col+1,row:h.row+1} ];
  return [ {col:h.col,row:h.row-1},{col:h.col,row:h.row+1},{col:h.col-1,row:h.row-1},{col:h.col-1,row:h.row},{col:h.col+1,row:h.row-1},{col:h.col+1,row:h.row} ];
}
const getZocHexes = getNeighbors;
function getZoc2Hexes(h){
  const excluded = new Set([key(h.col,h.row), ...getZocHexes(h).map(n=>key(n.col,n.row))]);
  const seen = new Set(), out = [];
  for(const n1 of getZocHexes(h)) for(const n2 of getZocHexes(n1)){ const k=key(n2.col,n2.row); if(!excluded.has(k)&&!seen.has(k)){ seen.add(k); out.push(n2); } }
  return out;
}
function isValidHex(h){ return h.col>=0 && h.col<COLS && h.row>=0 && h.row<ROWS; }
function hexLinePathRaw(from, to, maxSteps){
  const a=toCube(from), b=toCube(to);
  const n=Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y), Math.abs(a.z-b.z));
  if(n===0) return [];
  const steps = maxSteps!==undefined ? Math.min(n,maxSteps) : n;
  const path=[];
  for(let i=1;i<=steps;i++){ const t=i/n; path.push(fromCube(cubeRound(a.x+(b.x-a.x)*t, a.y+(b.y-a.y)*t, a.z+(b.z-a.z)*t))); }
  return path;
}
// 利き方向の除去 (段階5): 経路は正規方向でのみ計算する。
// 始点の列が盤面中心より右にある場合は 180°回転した盤面で経路を引き、
// 結果を回転して戻す。これで path(ROT(a), ROT(b)) = ROT(path(a, b)) が
// 構成的に成り立つ (cubeRound の同点処理の偏りが方向に依存しなくなる)。
function hexLinePath(from, to, maxSteps){
  const rf = { col: COLS - 1 - from.col, row: ROWS - 1 - from.row };
  if(from.col < rf.col) return hexLinePathRaw(from, to, maxSteps);
  const rt = { col: COLS - 1 - to.col, row: ROWS - 1 - to.row };
  return hexLinePathRaw(rf, rt, maxSteps).map(h => ({ col: COLS - 1 - h.col, row: ROWS - 1 - h.row }));
}
function zoneOf(h){ if(h.row<=5) return 'DG'; if(h.row<=11) return 'D'; if(h.row<=16) return 'MD'; if(h.row<=21) return 'MA'; if(h.row<=27) return 'A'; return 'F'; }
function laneOf(h){ if(h.col<=2) return 'LS'; if(h.col<=6) return 'LH'; if(h.col<=14) return 'C'; if(h.col<=18) return 'RH'; return 'RS'; }
const ZONE_BONUS = { A:['OM'], MD:['VO'], MA:['MF'], F:['FW'], D:['DF'], DG:['DF'], LS:['WG','SB'], RS:['WG','SB'] };
function getMovementRange(piece, isDribbling){
  let range = isDribbling ? 3 : 4;
  if(piece.cost===3) range += 1;
  if(traitOf(piece)==='speedster' && !isDribbling) range += 1;
  if(isDribbling&&traitOf(piece)==='dribbler'&&['LS','RS'].includes(laneOf(piece)))range++;
  const zoneP = piece.team === 'home' ? zoneOf(piece) : zoneOf({ col: piece.col, row: ROWS - 1 - piece.row });
  if((ZONE_BONUS[zoneP]||[]).includes(piece.position) || (ZONE_BONUS[laneOf(piece)]||[]).includes(piece.position)) range += 1;
  return range;
}
function reachableHexes(piece, isDribbling){
  const range = getMovementRange(piece, isDribbling), out = [];
  for(let c=0;c<COLS;c++) for(let r=0;r<ROWS;r++){ const h={col:c,row:r}; const d=hexDistance(piece,h); if(d>=1 && d<=range) out.push(h); }
  return out;
}
function effectiveDiff(x,y){return Math.max(-2,Math.min(2,x-y))}
function makeCalc(components){ const raw=components.reduce((s,c)=>s+c.value,0); const total=Math.max(0,Math.min(100,raw)); return { probability: total, breakdown:{ components, rawTotal: raw, total } }; }
function baseCalc(x,y,omega,posMod,zocMod){ return makeCalc([{key:'base',value:(effectiveDiff(x,y)+3)*omega},{key:'position',value:posMod},{key:'zoc',value:zocMod}]); }
// E4 (コマの特性): 特性による修正を独立した内訳項目 'trait' として足す (土台の数値は変えない)
function addTraitComp(calc, v){ if(!v) return calc; return makeCalc([...calc.breakdown.components, { key:'trait', value: v }]); }
function judge(prob){ const roll=Math.floor(Math.random()*200)/2; return { success: roll<prob, probability: prob, roll }; }
function rollCheck(calc){ const j=judge(calc.probability); return { ...j, breakdown: calc.breakdown }; }
function buildZocMap(pieces, team){ const m=new Map(); for(const p of pieces){ if(p.team!==team) continue; for(const n of getZocHexes(p)){ const k=key(n.col,n.row); if(!m.has(k)) m.set(k,p.id); } } return m; }
function buildZoc2Map(pieces, team){ const m=new Map(); for(const p of pieces){ if(p.team!==team) continue; for(const n of getZoc2Hexes(p)){ const k=key(n.col,n.row); if(!m.has(k)) m.set(k,p.id); } } return m; }
function getZocAdjacency(coord, attackTeam, pieces){
  const ks=new Set(getZocHexes(coord).map(n=>key(n.col,n.row)));
  let a=0, d=0;
  for(const p of pieces){ if(!ks.has(key(p.col,p.row))) continue; if(p.team===attackTeam) a++; else d++; }
  return { attackCount:a, defenseCount:d };
}
const zocMod = (z, perA, perD) => z.attackCount*perA + z.defenseCount*perD;
const clonePiece = p => ({ ...p });
const TACKLE_DEF = { VO:15, DF:20, SB:10 }, TACKLE_DRIB = { MF:-5, WG:-10, OM:-10, SB:-5 };
function resolveTackle(tackler, dribbler, zoc, defBonus){
  const posMod = (TACKLE_DEF[tackler.position]||0) + (TACKLE_DRIB[dribbler.position]||0) + (defBonus||0);
  const traitMod = (traitOf(tackler)==='duelist' ? 10 : 0) + (traitOf(dribbler)==='dribbler' ? -5 : 0);
  const res = rollCheck(addTraitComp(baseCalc(Math.min(tackler.cost,tackler.position==="FW"?1.5:3), dribbler.cost, 18, posMod, zocMod(zoc,-10,5)), traitMod));
  return { ...res, outcome: res.success ? 'tackled' : 'survived' };
}
function resolveCollision(a, b, zoc){
  const d=effectiveDiff(a.cost,b.cost);
  const res=rollCheck(makeCalc([{key:'base',value:50+Math.sign(d)*Math.round(Math.abs(d)*15)}]));
  return { ...res, winner: res.success ? a : b, loser: res.success ? b : a };
}
function isAttackingThird(zone, team){ return team==='home' ? (zone==='A'||zone==='F') : (zone==='D'||zone==='DG'); }
function isInsidePA(coord, team){ if(coord.col<4||coord.col>17) return false; const z=zoneOf(coord); return team==='home' ? z==='F' : z==='DG'; }
function resolveFoul(coord, attackingTeam){
  const zone = zoneOf(coord);
  if(!isAttackingThird(zone, attackingTeam)) return { occurred:false, isPA:false, outcome:'none' };
  const inPA = isInsidePA(coord, attackingTeam);
  const j = judge(25);
  if(!j.success) return { occurred:false, isPA:inPA, outcome:'none' };
  return { occurred:true, isPA:inPA, outcome: inPA ? 'pk' : 'fk' };
}
const CUT1_DEF = { VO:10, DF:10 }, CUT1_PASS = { MF:-10, VO:-5, OM:-15 };
const CUT2_DEF = { VO:15, DF:15 }, CUT2_REC = { MF:-10, VO:-5, OM:-5, FW:-10 };
// Select before rolling. Only the active defender consumes a random draw.
function byStrength(a,b){
  return b.calc.probability-a.calc.probability || a.p.id.localeCompare(b.p.id);
}
function nearest(path,p){
  let gap=Infinity,step=Infinity;
  for(let i=0;i<path.length;i++){
    const d=hexDistance(path[i],p);
    if(d<gap){gap=d;step=i}
  }
  return {gap,step};
}
function findBlockerOnPath(path,team,pieces){
  const candidates=pieces.filter(p=>p.team===team).map(p=>{
    const z=buildZocMap([p],team);
    return {p,index:path.findIndex(h=>z.has(key(h.col,h.row)))};
  }).filter(x=>x.index>=0);
  return candidates.sort((a,b)=>a.index-b.index||b.p.cost-a.p.cost||a.p.id.localeCompare(b.p.id))[0]?.p||null;
}
function findCut2Defenders(receiver,team,pieces){
  return pieces.filter(p=>p.team===team&&hexDistance(receiver,p)===1);
}
function resolvePass(passer,receiver,pieces,defBonus=0){
  const team=opp(passer.team),path=hexLinePath(passer,receiver),attempts=[];
  const play=p=>traitOf(p)==='playmaker'?5:0;
  const first=pieces.filter(p=>p.team===team).map(p=>({p,...nearest(path,p)}))
    .filter(x=>x.gap<=2).map(x=>{
      const p=x.p,z=getZocAdjacency(p,passer.team,pieces);
      const pos=(CUT1_DEF[p.position]||0)+(CUT1_PASS[passer.position]||0)+defBonus;
      const mod=(['destroyer','reader'].includes(traitOf(p))?5:0)-play(passer)-play(receiver);
      const base=addTraitComp(baseCalc(p.cost,passer.cost,15,pos,zocMod(z,-5,10)),mod);
      const calc=makeCalc([...base.breakdown.components,{key:'pathGap',value:-10*x.gap},{key:'special',value:(traitOf(p)==='destroyer'&&x.gap===0||traitOf(p)==='reader'&&x.gap===1)?5:0}]);
      return {...x,calc};
    }).sort((a,b)=>a.gap-b.gap||a.step-b.step||byStrength(a,b))[0];
  function attempt(x,kind){
    const cut={...rollCheck(x.calc),interceptorId:x.p.id,kind,gap:x.gap};
    attempts.push(cut);
    return cut.success?{outcome:kind,cut,attempts}:null;
  }
  if(first){const hit=attempt(first,'cut1');if(hit)return hit}
  const defs=findCut2Defenders(receiver,team,pieces);
  if(defs.length){
    const z={attackCount:getZocAdjacency(receiver,passer.team,pieces).attackCount,defenseCount:defs.length-1};
    const second=defs.map(p=>{
      const pos=(CUT2_DEF[p.position]||0)+(CUT2_REC[receiver.position]||0)+defBonus;
      const mod=(traitOf(p)==='organizer'?10:traitOf(p)==='destroyer'?5:0)-play(receiver);
      return {p,calc:addTraitComp(baseCalc(p.cost,receiver.cost,10,pos,zocMod(z,-5,20)),mod)};
    }).sort(byStrength)[0];
    const hit=attempt(second,'cut2');if(hit)return hit;
  }
  return {outcome:'delivered',attempts};
}
const BLOCK_DEF = { DF:15, SB:10 }, BLOCK_SH = { FW:-10, WG:-5, OM:-5 }, SAVING_SH = { FW:-15, WG:-10, OM:-10 };
function goalCoord(team){ return team==='home' ? { col:10, row:33 } : { col:11, row:0 }; }

function isOnShootCourse(gk, shootPath){
  const ks = new Set(shootPath.map(h=>key(h.col,h.row)));
  if(ks.has(key(gk.col,gk.row))) return true;
  return getZocHexes(gk).some(n=>ks.has(key(n.col,n.row)));
}
function shootContext(pieces, shooter){
  const defTeam = opp(shooter.team), goal = goalCoord(shooter.team);
  const path = hexLinePath(shooter, goal);
  const gkRaw = pieces.find(p=>p.team===defTeam && p.position==='GK') || null;
  const gk = gkRaw && isOnShootCourse(gkRaw, path) ? gkRaw : null;
  const blocker = findBlockerOnPath(path, defTeam, pieces.filter(p=>p.position!=='GK'));
  const sKs = new Set(getZocHexes(shooter).map(n=>key(n.col,n.row)));
  const defInShooterZoc = pieces.filter(p=>p.team===defTeam && sKs.has(key(p.col,p.row))).length;
  const distToGk = gk ? hexDistance(shooter, gk) : 99;
  const defInGkZoc = gk ? pieces.filter(p=>p.team===defTeam && p.id!==gk.id && new Set(getZocHexes(gk).map(n=>key(n.col,n.row))).has(key(p.col,p.row))).length : 0;
  return { gk, blocker, goal, distToGoal: hexDistance(shooter, goal), distToGk, defInGkZoc, defInShooterZoc,
    blockZoc: blocker ? getZocAdjacency(blocker, shooter.team, pieces) : {attackCount:0,defenseCount:0},
    savingZoc: gk ? getZocAdjacency(gk, shooter.team, pieces) : {attackCount:0,defenseCount:0},
    successZoc: getZocAdjacency(shooter, shooter.team, pieces) };
}
function blockCalcOf(ctx, shooter){ const b=ctx.blocker; return addTraitComp(baseCalc(b.cost, shooter.cost, 10, (BLOCK_DEF[b.position]||0)+(BLOCK_SH[shooter.position]||0), zocMod(ctx.blockZoc,-5,10)), traitOf(b)==='duelist' ? 5 : 0); }
function savingCalcOf(ctx, shooter){ const gk=ctx.gk; return makeCalc([ {key:'base',value:(effectiveDiff(gk.cost,shooter.cost)+3)*15}, {key:'position',value:SAVING_SH[shooter.position]||0}, {key:'gk_zoc',value:ctx.defInGkZoc*-10}, {key:'distance',value:(ctx.distToGk-2)*5}, {key:'zoc',value:zocMod(ctx.savingZoc,-5,10)}, {key:'trait',value:traitOf(gk)==='wall'?5:0} ]); }
function successCalcOf(ctx, shooter){ return makeCalc([ {key:'base',value:shooter.cost*5+70}, {key:'distance',value:(ctx.distToGoal-3)*-5}, {key:'zoc',value:zocMod(ctx.successZoc,5,-10)}, {key:'course',value:ctx.defInShooterZoc===0?0:ctx.defInShooterZoc*-15}, {key:'trait',value:traitOf(shooter)==='finisher'?(ctx.distToGoal<=4&&ctx.defInShooterZoc===0?10:5):0} ]); }
function previewShootProbability(pieces, shooter){
  const ctx = shootContext(pieces, shooter);
  const bp = ctx.blocker ? blockCalcOf(ctx, shooter).probability : 0;
  const sp = ctx.gk ? savingCalcOf(ctx, shooter).probability : 0;
  const sc = successCalcOf(ctx, shooter).probability;
  return Math.round(Math.max(0, Math.min(100, (1-bp/100)*(1-sp/100)*sc)));
}
function resolveShootChain(pieces, shooter){
  const ctx = shootContext(pieces, shooter);
  const result = { outcome:'missed' };
  if(ctx.blocker){ const b = { ...rollCheck(blockCalcOf(ctx, shooter)), blockerId: ctx.blocker.id }; result.blockCheck = b; if(b.success){ result.outcome='blocked'; return { result, ctx }; } }
  if(ctx.gk){ const s = rollCheck(savingCalcOf(ctx, shooter)); result.savingCheck = s; if(s.success){ const c = judge(Math.min(100, ctx.gk.cost*30)); result.catchCheck = c; result.outcome = c.success ? 'saved_catch' : 'saved_ck'; return { result, ctx }; } }
  const sc = rollCheck(successCalcOf(ctx, shooter)); result.shootSuccessCheck = sc; result.outcome = sc.success ? 'goal' : 'missed';
  return { result, ctx };
}
const HALF_LINE_ROW = 16;
function getOffsideLine(defSnaps, defenderGoalIsLowRow, ballRow){
  if(defSnaps.length < 2) return defenderGoalIsLowRow ? 0 : 33;
  const nonGk = defSnaps.filter(p=>p.position!=='GK');
  const cand = nonGk.length >= 1 ? nonGk : defSnaps;
  const sorted = [...cand].sort((a,b)=> defenderGoalIsLowRow ? a.row-b.row : b.row-a.row);
  let line = sorted[0].row;
  if(defenderGoalIsLowRow){ if(ballRow!==undefined) line = Math.min(line, ballRow); return Math.min(HALF_LINE_ROW, line); }
  if(ballRow!==undefined) line = Math.max(line, ballRow);
  return Math.max(HALF_LINE_ROW, line);
}
function checkOffside(pieces, snapshot, passer, receiver, source){
  const defTeam = opp(passer.team);
  const receiverSnap = snapshot.find(p=>p.id===receiver.id); if(!receiverSnap) return false;
  const passerSnap = snapshot.find(p=>p.id===passer.id);
  const line = getOffsideLine(snapshot.filter(p=>p.team===defTeam), defTeam==='home', passerSnap ? passerSnap.row : undefined);
  const diff = passer.team==='home' ? receiverSnap.row - line : line - receiverSnap.row;
  let isOff = false, gray = false, grayRoll = null;
  if(diff >= 2) isOff = true;
  else if(diff === 1){ gray = true; const j = judge(50); grayRoll = j.roll; isOff = j.success; }
  if(!isOff) return false;
  pieces.forEach(p=>{ p.hasBall = false; });
  const taker = gkDistTarget(pieces, defTeam) || pieces.find(p=>p.team===defTeam);
  const ev = { type:'OFFSIDE', phase:3, receiverId: receiver.id, passerId: passer.id, source, result:{ isOffside:true, isGrayZone:gray, grayZoneRoll:grayRoll }, awardedTo: taker ? taker.id : null };
  if(taker) taker.hasBall = true;
  return ev;
}
function processMovement(piecesIn, orders, passivePenaltyTeams){
  const events = [];
  const pieces = piecesIn.map(clonePiece);
  const byId = new Map(pieces.map(p=>[p.id,p]));
  const orderMap = new Map(orders.map(o=>[o.pieceId,o]));
  const homeZoc = buildZocMap(pieces,'home'), awayZoc = buildZocMap(pieces,'away');
  const enemyZocOf = t => t==='home' ? awayZoc : homeZoc;
  const intents = new Map();
  for(const piece of pieces){
    const order = orderMap.get(piece.id), start = { col:piece.col, row:piece.row };
    if(!order || !order.target || (order.type!=='move' && order.type!=='dribble')){ intents.set(piece.id, { finalCoord:start, isDribbling:false, zocStoppedBy:null, startCoord:start }); continue; }
    const dribbling = order.type==='dribble';
    const range = getMovementRange(piece, dribbling);
    const path = hexLinePath(piece, order.target, range).filter(isValidHex);
    const eZoc = enemyZocOf(piece.team);
    let finalCoord = start, stoppedBy = null;
    for(const hex of path){ const k = key(hex.col,hex.row); if(eZoc.has(k)){ finalCoord = hex; stoppedBy = eZoc.get(k); break; } finalCoord = hex; }
    intents.set(piece.id, { finalCoord, isDribbling:dribbling, zocStoppedBy:stoppedBy, startCoord:start });
  }
  const hexToPieces = new Map();
  for(const [pid, intent] of intents){ const k = key(intent.finalCoord.col, intent.finalCoord.row); if(!hexToPieces.has(k)) hexToPieces.set(k, []); hexToPieces.get(k).push(pid); }
  const resetToStart = new Set();
  const doTackle = (tackler, dribbler, coord) => {
    const adj = getZocAdjacency(coord, dribbler.team, pieces);
    const res = resolveTackle(tackler, dribbler, adj, passivePenaltyTeams.has(dribbler.team) ? 10 : 0);
    events.push({ type:'TACKLE', phase:1, coord, result:{ ...res, tacklerId:tackler.id, dribblerId:dribbler.id } });
    if(res.success){
      dribbler.hasBall = false; tackler.hasBall = true;
      events.push({ type:'BALL_ACQUIRED', phase:1, pieceId:tackler.id });
      const fr = resolveFoul(coord, dribbler.team);
      if(fr.occurred){ tackler.hasBall = false; dribbler.hasBall = true; events.push({ type:'FOUL', phase:1, coord, tacklerId:tackler.id, result:fr }); }
      return true;
    }
    return false;
  };
  for(const [, ids] of hexToPieces){
    if(ids.length < 2) continue;
    const here = ids.map(id=>byId.get(id));
    const homes = here.filter(p=>p.team==='home'), aways = here.filter(p=>p.team==='away');
    if(!homes.length || !aways.length) continue;
    const A = homes[0], B = aways[0], coord = intents.get(A.id).finalCoord;
    if(A.hasBall || B.hasBall){
      const dribbler = A.hasBall ? A : B, tackler = A.hasBall ? B : A;
      const success = doTackle(tackler, dribbler, coord);
      resetToStart.add(success ? dribbler.id : tackler.id);
    } else {
      const res = resolveCollision(A, B, getZocAdjacency(coord, A.team, pieces));
      events.push({ type:'COLLISION', phase:1, coord, result:{ ...res, winnerId:res.winner.id, loserId:res.loser.id } });
      resetToStart.add(res.loser.id);
    }
  }
  for(const [pid, intent] of intents){
    if(!intent.isDribbling || !intent.zocStoppedBy || resetToStart.has(pid)) continue;
    const dribbler = byId.get(pid), tackler = byId.get(intent.zocStoppedBy);
    if(tackler) doTackle(tackler, dribbler, intent.finalCoord);
  }
  for(const [pid, intent] of intents){
    const piece = byId.get(pid);
    const dest = resetToStart.has(pid) ? intent.startCoord : intent.finalCoord;
    if(dest.col!==intent.startCoord.col || dest.row!==intent.startCoord.row) events.push({ type:'PIECE_MOVED', phase:1, pieceId:pid, from:intent.startCoord, to:dest });
    if(intent.zocStoppedBy && !resetToStart.has(pid)) events.push({ type:'ZOC_STOP', phase:1, pieceId:pid, coord:dest, zocOwnerId:intent.zocStoppedBy });
    piece.col = dest.col; piece.row = dest.row;
  }
  return { pieces, events };
}
function pickByHighestCost(cands){ const max = Math.max(...cands.map(p=>p.cost)); const top = cands.filter(p=>p.cost===max); return top[Math.floor(Math.random()*top.length)]; }
function resolveLooseBall(pieces, freeHex, meta, events){
  const onHex = pieces.filter(p=>p.col===freeHex.col && p.row===freeHex.row);
  let cands = onHex;
  if(!cands.length) cands = pieces.filter(p=>hexDistance(p, freeHex)===1);
  if(!cands.length){ events.push({ type:'LOOSE_BALL', phase:1, coord:freeHex, acquiredBy:null }); return null; }
  const winner = pickByHighestCost(cands);
  winner.hasBall = true;
  events.push({ type:'LOOSE_BALL', phase:1, coord:freeHex, acquiredBy:winner.id });
  events.push({ type:'BALL_ACQUIRED', phase:1, pieceId:winner.id });
  if(meta && meta.source==='throughPass' && meta.lastTouchedTeam && winner.team===meta.lastTouchedTeam){
    const passer = pieces.find(p=>p.id===meta.lastTouchedPieceId);
    if(passer){ const ev = checkOffside(pieces, meta.snapshot, passer, winner, 'freeBall'); if(ev){ events.push(ev); return ev.awardedTo; } }
  }
  return winner.id;
}
function accuratePassRange(piece){ let r = 6; if(piece.cost===3) r += 1; if(piece.position==='OM'||traitOf(piece)==='playmaker') r++;
 if(piece.position==='GK'&&isOwnHalf(piece)) r+=2;
 return r; }
function throughRange(p){return accuratePassRange(p)+(traitOf(p)==='fantasista'?2:0)}
function shotCell(p,h){return inShootZone(p,'home')&&h.col>=7&&h.col<=14&&h.row>=31}
function resolvePassDeviation(from, to, passer){
  const dist = hexDistance(from, to), range = accuratePassRange(passer);
  if(dist <= range) return { actualTarget: to, deviated:false };
  let chance = Math.min(0.9, (dist-range)*0.3);
  if(traitOf(passer)==='fantasista') chance *= 0.5;
  if(Math.random() >= chance) return { actualTarget: to, deviated:false };
  const valid = getZocHexes(to).filter(isValidHex);
  if(!valid.length) return { actualTarget: to, deviated:false };
  return { actualTarget: valid[Math.floor(Math.random()*valid.length)], deviated:true };
}
function processBall(piecesIn, orders, passivePenaltyTeams, snapshot){
  const events = [];
  const pieces = piecesIn.map(clonePiece);
  const byId = new Map(pieces.map(p=>[p.id,p]));
  let freeBall = null;
  const bonusFor = team => passivePenaltyTeams.has(team) ? 10 : 0;
  const doShoot = shooter => {
    const { result, ctx } = resolveShootChain(pieces, shooter);
    events.push({ type:'SHOOT', phase:2, shooterId:shooter.id, coord:{ col:shooter.col, row:shooter.row }, result, goalCoord: ctx.goal });
    if(result.outcome==='blocked' && ctx.blocker){ shooter.hasBall = false; ctx.blocker.hasBall = true; events.push({ type:'BALL_ACQUIRED', phase:2, pieceId:ctx.blocker.id }); }
    else if(result.outcome==='saved_catch' && ctx.gk){ shooter.hasBall = false; ctx.gk.hasBall = true; events.push({ type:'BALL_ACQUIRED', phase:2, pieceId:ctx.gk.id }); }
    return true;
  };
  const doPass = (passer, receiver, kind) => {
    const res = resolvePass(passer, receiver, pieces, bonusFor(passer.team));
    if(res.outcome==='delivered'){
      passer.hasBall = false; receiver.hasBall = true;
      events.push({ type:'PASS_DELIVERED', phase:2, passerId:passer.id, receiverId:receiver.id, receiverCoord:{ col:receiver.col, row:receiver.row }, kind });
      events.push({ type:'BALL_ACQUIRED', phase:2, pieceId:receiver.id });
      const ev = checkOffside(pieces, snapshot, passer, receiver, kind);
      if(ev){ events.push(ev); return 'offside'; }
      return 'delivered';
    }
    const interceptor = byId.get(res.cut.interceptorId);
    passer.hasBall = false; if(interceptor) interceptor.hasBall = true;
    events.push({ type:'PASS_CUT', phase:2, passerId:passer.id, receiverId:receiver.id, result:res });
    if(interceptor) events.push({ type:'BALL_ACQUIRED', phase:2, pieceId:interceptor.id });
    return 'cut';
  };
  const ballOrders = orders.filter(o=>o.type==='shoot' || o.type==='pass' || o.type==='throughPass');
  for(const order of ballOrders){
    const actor = byId.get(order.pieceId);
    if(!actor || !actor.hasBall) continue;
    if(order.type==='shoot'){ doShoot(actor); break; }
    if(order.type==='pass'){
      let receiver = order.targetPieceId ? byId.get(order.targetPieceId) : null;
      if(!receiver && order.target) receiver = pieces.find(p=>p.team===actor.team && p.id!==actor.id && p.col===order.target.col && p.row===order.target.row) || null;
      if(!receiver) continue;
      const r = doPass(actor, receiver, 'pass');
      if(r !== 'delivered') break;
      continue;
    }
    if(order.type==='throughPass'){
      const tp = resolvePassDeviation(actor, order.target, actor);
      const target = tp.actualTarget; const eventIndex=events.length;
      let receiver = null, best = Infinity;
      for(const p of pieces){ if(p.team!==actor.team || p.id===actor.id) continue; const d = hexDistance(p, target); if(d<best){ best = d; receiver = p; } }
      if(receiver && best <= 2){ doPass(actor, receiver, 'throughPass'); }
      else {
        const atTarget = pieces.filter(p=>p.col===target.col && p.row===target.row && p.id!==actor.id);
        const enemies = atTarget.filter(p=>p.team!==actor.team);
        actor.hasBall = false;
        if(enemies.length){ const w = pickByHighestCost(enemies); w.hasBall = true; events.push({ type:'BALL_ACQUIRED', phase:2, pieceId:w.id }); }
        else { freeBall = { hex: target, lastTouchedTeam: actor.team, lastTouchedPieceId: actor.id, source:'throughPass' }; events.push({ type:'LOOSE_BALL', phase:2, coord: target, acquiredBy: null }); }
      }
      if(events[eventIndex]) events[eventIndex].through={target:order.target,actual:target,deviated:tp.deviated,passer:actor.id};
      break;
    }
  }
  return { pieces, events, freeBall };
}
function isOwnHalf(p){ return p.team==='home' ? p.row<=16 : p.row>=17; }
function applyBattleDelay(pieces, previous, turnStartHolderTeam, events){
  const holder = pieces.find(p=>p.hasBall) || null;
  if(!holder || !isOwnHalf(holder) || holder.team!==turnStartHolderTeam) return null;
  const count = previous && previous.team===holder.team ? previous.count+1 : 1;
  if(count < 3) return { team: holder.team, count };
  const opponentTeam = opp(holder.team);
  pieces.forEach(p=>{ p.hasBall = false; });
  const restart = gkDistTarget(pieces, opponentTeam) || pieces.find(p=>p.team===opponentTeam);
  if(restart) restart.hasBall = true;
  events.push({ type:'BATTLE_DELAY', phase:3, team:holder.team, count, coord:{ col:holder.col, row:holder.row }, awardedToPieceId: restart ? restart.id : null });
  if(restart) events.push({ type:'BALL_ACQUIRED', phase:3, pieceId:restart.id });
  return null;
}
function isPassiveArea(team, coord){ const z = zoneOf(coord); return team==='home' ? (z==='DG'||z==='D') : (z==='F'||z==='A'); }
function detectPassiveTactics(pieces, freeBallHex, events, previous={}){
  const streak={home:0,away:0};
  const teams = [];
  const holder = pieces.find(p=>p.hasBall) || null;
  const ballCoord = holder || freeBallHex;
  for(const team of ['home','away']){
    if(ballCoord && isPassiveArea(team, ballCoord)) continue;
    const n = pieces.filter(p=>p.team===team && isPassiveArea(team, p)).length;
    if(n < 9) continue;
    streak[team]=(previous[team]||0)+1;
    if(streak[team]<3)continue;
    teams.push(team);
    events.push({ type:'PASSIVE_TACTICS', phase:3, team, pieceCount:n });
  }
  return {teams,streak};
}
function validateBallState(pieces, freeBallHex, snapshot){
  const holders = pieces.filter(p=>p.hasBall);
  if(holders.length > 1) for(let i=1;i<holders.length;i++) holders[i].hasBall = false;
  if(holders.length === 0 && !freeBallHex){
    const orig = snapshot.find(p=>p.hasBall);
    const target = (orig && pieces.find(p=>p.id===orig.id)) || pieces.find(p=>p.position==='GK') || pieces[0];
    if(target) target.hasBall = true;
  }
}
function processTurn(board, allOrders){
  const events = [];
  const snapshot = board.pieces.map(clonePiece);
  const turnStartHolder = board.pieces.find(p=>p.hasBall);
  const turnStartHolderTeam = turnStartHolder ? turnStartHolder.team : null;
  const passiveSet = new Set(board.passiveTacticsTeams || []);
  const phase1 = processMovement(board.pieces, allOrders, passiveSet);
  events.push(...phase1.events);
  let freeBallHex = board.freeBallHex || null;
  const fbMeta = board.freeBallHex ? { source: board.freeBallSource || null, lastTouchedTeam: board.freeBallLastTouchedTeam || null, lastTouchedPieceId: board.freeBallLastTouchedPieceId || null, snapshot } : null;
  if(freeBallHex){
    const got = resolveLooseBall(phase1.pieces, freeBallHex, fbMeta, events);
    if(got) freeBallHex = null;
  }
  const phase2 = processBall(phase1.pieces, allOrders, passiveSet, snapshot);
  events.push(...phase2.events);
  if(phase2.freeBall) freeBallHex = phase2.freeBall.hex;
  const finalPieces = phase2.pieces;
  validateBallState(finalPieces, freeBallHex, snapshot);
  if(finalPieces.some(p=>p.hasBall)) freeBallHex = null;
  const fbOut = phase2.freeBall && freeBallHex ? phase2.freeBall : null;
  const possessionDelay = applyBattleDelay(finalPieces, board.possessionDelay || null, turnStartHolderTeam, events);
  const {teams:passiveTacticsTeams,streak:passiveStreak} = detectPassiveTactics(finalPieces, freeBallHex, events, board.passiveStreak);
  const comNotices = recordComPasses(snapshot, events, finalPieces, turnStartHolderTeam);
  return { comNotices, board: { pieces: finalPieces, snapshot, freeBallHex, freeBallLastTouchedTeam: fbOut ? fbOut.lastTouchedTeam : null, freeBallLastTouchedPieceId: fbOut ? fbOut.lastTouchedPieceId : null, freeBallSource: fbOut ? fbOut.source : null, possessionDelay, passiveTacticsTeams, passiveStreak }, events };
}
// ============================================================
// E4: コマの特性 (個性) — 設計書: FCMS_E4_コマ特性_設計_2026-12-09.md
// 特性は「状況限定の小さな修正」として判定の内訳 'trait' に乗り、
// COM AI の評価 (generateAIOrders) でも受け手・シュート判断に効く。
// 土台のルール数値は変えない。本番では特性の割り当て元はキャラクター
// (時代×ポジション、仕様書v12 §24) で、ここは固定編成向けの試作割り当て。
// ============================================================
const TRAIT_INFO = {
  wall:       { name:'鉄壁',         desc:'セーブ +5、自陣で配球距離 +2' },
  duelist:    { name:'対人番長',     desc:'タックル +10／ブロック +5' },
  organizer:  { name:'統率者',       desc:'受け手の隣でカット +10' },
  destroyer:  { name:'潰し屋',       desc:'両カット +5、コース上なら経路カットにさらに +5' },
  speedster:  { name:'韋駄天',       desc:'移動力 +1 (ボール非保持時)' },
  playmaker:  { name:'司令塔',       desc:'パス距離 +1、出すパスの経路・受けるパスの両カット判定 −5' },
  reader:     { name:'読み',         desc:'経路カット +5、1マス横ならさらに +5' },
  fantasista: { name:'ファンタジスタ', desc:'スルーパスは精度範囲の2マス先まで。金枠はずれ率15％・30％' },
  dribbler:   { name:'ドリブラー',   desc:'相手のタックル −5、両端3列でドリブル +1' },
  finisher:   { name:'フィニッシャー', desc:'最終シュート判定 +5、ゴールまで4マス以内で隣に敵がいなければ +10。タックル時のコスト上限1.5' },
};
let TRAITS_ON = true; // 検証用スイッチ (false で特性なしの土台動作に戻る)
const traitOf = p => (TRAITS_ON && p && p.trait) ? p.trait : null;
const TEMPLATE = [
  { position:'GK', cost:1,   col:10, row:1,  trait:'wall' },
  { position:'DF', cost:1,   col:7,  row:5,  trait:'duelist' },
  { position:'DF', cost:1.5, col:13, row:5,  trait:'organizer' },
  { position:'SB', cost:1,   col:4,  row:6,  trait:'speedster' },
  { position:'SB', cost:1,   col:17, row:6,  trait:'speedster' },
  { position:'VO', cost:1,   col:10, row:9,  trait:'destroyer' },
  { position:'MF', cost:1,   col:7,  row:12, trait:'playmaker' },
  { position:'MF', cost:1,   col:14, row:12, trait:'reader' },
  { position:'OM', cost:2,   col:10, row:14, trait:'fantasista' },
  { position:'WG', cost:1.5, col:4,  row:13, trait:'dribbler' },
  { position:'FW', cost:2.5, col:10, row:16, trait:'finisher' },
];
function formationPieces(kickoffTeam){
  const pieces = [];
  for(const team of ['home','away']){
    TEMPLATE.forEach((t, i) => {
      pieces.push({ id: (team==='home'?'h':'a') + String(i+1).padStart(2,'0'), team, position: t.position, cost: t.cost, trait: t.trait || null,
        col: team==='home' ? t.col : 21 - t.col, row: team==='home' ? Math.max(0, Math.min(33, t.row - AI_PARAMS.lineBaseRow)) : Math.max(0, Math.min(33, 33 - t.row + AI_PARAMS.lineBaseRow)), hasBall: false });
    });
  }
  if(activeShape) for(const p of pieces) if(p.team==='home') Object.assign(p,activeShape[kickoffTeam][+p.id.slice(1)-1]);
  const fw = pieces.find(p=>p.team===kickoffTeam && p.position==='FW');
  if(fw) fw.hasBall = true;
  return pieces;
}
function freshBoard(kickoffTeam){
  resetPlansOnKickoff();
  return { pieces: formationPieces(kickoffTeam), freeBallHex: null, freeBallLastTouchedTeam: null, freeBallLastTouchedPieceId: null, freeBallSource: null, possessionDelay: null, passiveTacticsTeams: [] };
}
function deepestOutfield(pieces, team){
  // 最も自陣ゴール寄りのフィールドプレイヤー (再開の蹴り手)
  const goal = team === 'home' ? { col:10, row:0 } : { col:11, row:33 };
  const cands = pieces.filter(p=>p.team===team && p.position!=='GK');
  if(!cands.length) return pieces.find(p=>p.team===team) || null;
  return cands.reduce((a,b)=> hexDistance(a,goal) <= hexDistance(b,goal) ? a : b);
}
function distTargetFrom(pieces, fromPiece){
  // 配球の受け手選び: generateAIOrders のGK配球と同じ評価 (前進量 - リスク + 特性) で
  // fromPiece の通常範囲内から最良の味方を選ぶ
  const team = fromPiece.team, atkDir = team==='home' ? 1 : -1;
  const range = accuratePassRange(fromPiece);
  let best = null, bestScore = -Infinity;
  for(const c of pieces){
    if(c.team!==team || c.id===fromPiece.id) continue;
    if(hexDistance(fromPiece, c) > range) continue;
    const progress = (c.row - fromPiece.row) * atkDir;
    const risk = pieces.filter(e=>e.team!==team && hexDistance(e, c) <= 1).length;
    const traitBonus = (traitOf(c)==='playmaker' ? 8 : 0) + (traitOf(c)==='finisher' ? 2 : 0);
    const score = progress*AI_PARAMS.progressWeight - risk*AI_PARAMS.riskWeight + traitBonus + Math.random()*AI_PARAMS.randomSpread;
    if(score > bestScore){ bestScore = score; best = c; }
  }
  return best;
}
function gkDistTarget(pieces, team){
  // 再開の受け手: GKが通常配球で選ぶはずだった相手
  const gk = pieces.find(p=>p.team===team && p.position==='GK');
  if(!gk) return deepestOutfield(pieces, team);
  return distTargetFrom(pieces, gk) || deepestOutfield(pieces, team);
}
function settleShoot(board, shootEvent){
  const shooter = board.pieces.find(p=>p.id===shootEvent.shooterId);
  if(!shooter) return null;
  const outcome = shootEvent.result.outcome, defTeam = opp(shooter.team);
  if(outcome === 'goal') return 'goal';
  if(outcome === 'missed'){
    board.pieces.forEach(p=>{ p.hasBall = false; });
    // ゴールキックは最も深いDFが蹴る: 受け手はGK配球と同じ評価で選び、通常のパス判定で配る。
    // カットされれば相手ボールになる (従来のGK配球と同じリスクの形を保ち、開始のテンポを落とさない)
    const taker = deepestOutfield(board.pieces, defTeam);
    const target = taker ? distTargetFrom(board.pieces, taker) : null;
    if(taker && target){
      const res = resolvePass(taker, target, board.pieces, 0);
      if(res.outcome==='delivered') target.hasBall = true;
      else { const ic = board.pieces.find(p=>p.id===(res.cut && res.cut.interceptorId)); if(ic) ic.hasBall = true; else taker.hasBall = true; }
    } else if(taker) taker.hasBall = true;
    return 'goalkick';
  }
  if(outcome === 'saved_ck'){
    board.pieces.forEach(p=>{ p.hasBall = false; });
    const corner = { col: shooter.col <= 10 ? 1 : 20, row: shooter.team==='home' ? 32 : 1 };
    const cand = board.pieces.filter(p=>p.team===shooter.team && p.position!=='GK')
      .sort((a,b)=>hexDistance(a,corner)-hexDistance(b,corner))[0];
    if(cand){ cand.col = corner.col; cand.row = corner.row; cand.hasBall = true; }
    return 'corner';
  }
  return null;
}
function inShootZone(piece, team){
  let mod = 0;
  if(['DF','VO','SB'].includes(piece.position)) mod = -1;
  if(['WG','OM','FW'].includes(piece.position)) mod = 1;
  return team==='home' ? piece.row >= 22 - mod : piece.row <= 11 + mod;
}
function stepToward(piece, dest, pieces, avoidZoc){
  const range = getMovementRange(piece, false);
  const enemyZoc = avoidZoc ? buildZocMap(pieces, opp(piece.team)) : new Map();
  let best = null, bestScore = Infinity;
  for(let c=0;c<COLS;c++) for(let r=0;r<ROWS;r++){
    const h = { col:c, row:r }, d = hexDistance(piece, h);
    if(d<1 || d>range) continue;
    const score = hexDistance(h, dest)*10 + (enemyZoc.has(key(c,r)) ? 4 : 0) + Math.random()*0.5;
    if(score < bestScore){ bestScore = score; best = h; }
  }
  return best;
}
// COM AI の評価パラメータ (本番の diffConfig / 時代戦術の受け口に相当する置き場)。
// 既定値は従来の固定値と同一。難易度・時代戦術はこの表を差し替えて実現する
// (定義は FCMS_COM_AI照合_v8とv12_2026-12-09.md §3)。
const AI_PARAMS = { shootThreshold: 29, pressCount: 1, pressDepth: 33, progressWeight: 3, riskWeight: 2, previewWeight: 0.6, dribbleBias: 0, lineStep: 2, lineBaseRow: 0, randomSpread: 1.5 };
// 時代戦術 (com_ai_spec §2-5/§8 の7時代をルールベースのパラメータ表に翻訳。
// 定義の経緯は FCMS_COM_AI照合_v8とv12_2026-12-09.md §3)。AI_BASE が従来値 (既定)。
const AI_BASE = { shootThreshold: 29, pressCount: 1, pressDepth: 33, progressWeight: 3, riskWeight: 2, previewWeight: 0.6, dribbleBias: 0, lineStep: 2, lineBaseRow: 0, randomSpread: 1.5 };
const ERA_PARAMS = {
  '草創期':       { dribbleBias: 1, riskWeight: 1, progressWeight: 2, pressCount: 1, lineStep: 1 },
  '戦間期':       { lineBaseRow: -2, previewWeight: 0.2, riskWeight: 3, pressCount: 1, lineStep: 1 },
  '戦後黄金期':   { dribbleBias: 1, previewWeight: 0.5, shootThreshold: 25 },
  'テレビ・拡張期': { lineStep: 3, lineBaseRow: -1, progressWeight: 4 },
  '近代化期':     { pressDepth: 18, lineStep: 1, riskWeight: 2.5, lineBaseRow: 1, progressWeight: 3.5, shootThreshold: 27 },
  'グローバル期': { riskWeight: 4, progressWeight: 2.5, shootThreshold: 24, previewWeight: 0.45 },
  '現代':         { pressCount: 2, pressDepth: 33, lineStep: 3, lineBaseRow: -1, shootThreshold: 25, progressWeight: 3.5 },
};
let CURRENT_ERA = '標準';
function setEra(name){
  Object.assign(AI_PARAMS, AI_BASE, ERA_PARAMS[name] || {});
  CURRENT_ERA = ERA_PARAMS[name] ? name : '標準';
}

// ============================================================
// COM個性: 監督ペルソナ + 短期警戒 (Neon案×ChatGPT案の融合)
// 仕様: 仕様_COM個性_NeonChatGPT融合_2026-12-09.md
// 確率表・判定には触らず、評価 (generateAIOrders) と観測だけで表現する。
// 監督が未設定 (null) のチームは従来どおりの評価になる。
// ============================================================
const LANE_CENTER = { L: 3, C: 10.5, R: 18 };
const laneKeyOfCol = col => col <= 6 ? 'L' : col <= 14 ? 'C' : 'R';
const LANE_NAME = { L: '左サイド', C: '中央', R: '右サイド' };
const perspLane = (team, col) => { const l = laneKeyOfCol(col); if(team === 'home') return l; return l === 'L' ? 'R' : l === 'R' ? 'L' : 'C'; };
const MANAGERS = {
  adapter:  { type:'対策家',       name:'フリードリヒ・ヴァイスハウプト', desc:'やられた場所をすぐ締める',     laneBias:{},                    riskMul:1.0,  progressMul:1.0,  pressDelta: 0, guardLane:null,   guardPull:0, alert:{ threshold:3, maxPull:3,   mode:'direct',  mul:1.0 } },
  idealist: { type:'頑固な理想家', name:'セバスチャン・ヴァイスハウプト', desc:'相手に合わせず自分の型を通す', laneBias:{ C:2.5 },             riskMul:0.8,  progressMul:1.2,  pressDelta: 0, guardLane:null,   guardPull:0, alert:null },
  reverse:  { type:'裏読み型',     name:'ルドルフ・ヴァイスハウプト',   desc:'相手の裏をかいて先回りする',   laneBias:{},                    riskMul:0.9,  progressMul:1.0,  pressDelta: 0, guardLane:null,   guardPull:0, alert:{ threshold:3, maxPull:3, mode:'reverse', mul:0.9 } },
  central:  { type:'中央攻略型',   name:'ルイス・カブレラ',   desc:'中央を固めて攻め、中央を守る', laneBias:{ C:3, L:-1, R:-1 },    riskMul:1.0,  progressMul:1.05, pressDelta: 0, guardLane:'C',    guardPull:1, alert:{ threshold:3, maxPull:2,   mode:'direct',  mul:0.5 } },
  wide:     { type:'サイド展開型', name:'ディエゴ・フォンセカ',   desc:'幅を使って攻め、外へ追い込む', laneBias:{ L:2.5, R:2.5, C:-1.5 }, riskMul:1.0, progressMul:1.0, pressDelta: 0, guardLane:'side', guardPull:1, alert:{ threshold:3, maxPull:2,   mode:'direct',  mul:0.6 } },
  cautious: { type:'慎重型',       name:'ハロルド・プレストン',   desc:'無理をせず、形を崩さない',     laneBias:{},                    riskMul:1.5,  progressMul:0.85, pressDelta:-1, guardLane:null,   guardPull:0, alert:{ threshold:4, maxPull:2,   mode:'direct',  mul:0.5 } },
};
const MANAGER_IDS = Object.keys(MANAGERS);
const COM_STATE = { managers: { home: null, away: null }, hist: { home: [], away: [] }, total: { home: 0, away: 0 }, alert: { home: null, away: null } };
function managerOf(team){ const id = COM_STATE.managers[team]; return id ? MANAGERS[id] : null; }
function startComMatch(homeId, awayId){
  COM_STATE.managers.home = homeId || null;
  COM_STATE.managers.away = awayId || null;
  COM_STATE.hist = { home: [], away: [] };
  COM_STATE.total = { home: 0, away: 0 };
  COM_STATE.alert = { home: null, away: null };
  PLAN_STATE = newPlanState();
  PLAN_STATS = freshPlanStats();
  PLAN_NOTICES = [];
  INTENT_STATS = freshIntentStats();
  INTENT_LOG = [];
  INTENT_NOTICES = [];
  INTENT_STATE = { home: freshIntentTeam(), away: freshIntentTeam() };
  PLAN_MATCH.lastEndHolder = null;
}
function computeComAlert(defTeam){
  const mgr = managerOf(defTeam);
  if(!mgr || !mgr.alert) return null;
  const oppTeam = opp(defTeam);
  if(COM_STATE.total[oppTeam] < 4) return null;
  const counts = { L: 0, C: 0, R: 0 };
  const histA = COM_STATE.hist[oppTeam];
  for(const l of histA) counts[l]++;
  let lane = null, count = 0, lastIdx = -1;
  for(const l of ['L','C','R']){ const li = histA.lastIndexOf(l); if(counts[l] > count || (counts[l] === count && counts[l] > 0 && li > lastIdx)){ count = counts[l]; lane = l; lastIdx = li; } }
  const a = mgr.alert;
  if(!lane || count < a.threshold) return null;
  const strength = Math.min(1, 0.5 + 0.5 * (count - a.threshold) / Math.max(1, 5 - a.threshold)) * a.mul;
  return { lane, mode: a.mode, strength, pull: Math.round(a.maxPull * strength), count };
}
// 観測専用: 届いたパスの受け手レーンを記録し、警戒の変化を通知文にする。判定には触れない。
function recordComPasses(snapshot, events, finalPieces, turnStartHolderTeam){
  const notices = [];
  const byId = new Map(snapshot.map(p => [p.id, p]));
  for(const e of events){
    if(e.type !== 'PASS_DELIVERED') continue;
    const passer = byId.get(e.passerId);
    if(!passer || !e.receiverCoord) continue;
    const t = passer.team;
    COM_STATE.hist[t].push(laneKeyOfCol(e.receiverCoord.col));
    if(COM_STATE.hist[t].length > 5) COM_STATE.hist[t].shift();
    COM_STATE.total[t]++;
  }
  for(const team of ['home','away']){
    const prev = COM_STATE.alert[team];
    const next = computeComAlert(team);
    COM_STATE.alert[team] = next;
    const mgr = managerOf(team);
    if(!mgr) continue;
    const pk = prev ? prev.lane + ':' + prev.mode : '';
    const nk = next ? next.lane + ':' + next.mode : '';
    if(pk === nk) continue;
    const who = (team === 'away' ? '相手監督' : '自軍監督') + '・' + mgr.name + '（' + mgr.type + '）';
    if(next && next.mode === 'reverse') notices.push(who + 'が' + LANE_NAME[next.lane] + 'の裏を警戒し始めた');
    else if(next) notices.push(who + 'が' + LANE_NAME[next.lane] + 'への警戒を強めた');
    else if(prev) notices.push(who + 'が' + LANE_NAME[prev.lane] + 'への警戒を解いた');
  }
  if(finalPieces) updatePlansAfterTurn(snapshot, events, finalPieces, turnStartHolderTeam);
  if(finalPieces) updateIntentsAfterTurn(snapshot, events, finalPieces, turnStartHolderTeam);
  return [...notices, ...PLAN_NOTICES.splice(0), ...INTENT_NOTICES.splice(0)];
}
function getComAlert(team){ return COM_STATE.alert[team]; }

// ============================================================
// 指し手AI再設計: 攻めの方針層 (TeamAttackPlan)
// 仕様: 仕様_指し手AI再設計_2026-12-09.md
// 確率表・判定には触らず、手の生成・評価・方針の層だけで表現する。
// 方針層は監督の有無にかかわらずCOMの基盤として常時有効 (監督なし=標準)。
// 方針層の関数は相手チームの plan を参照しない (生成順に依存しない)。
// ============================================================
const PLAN_DEFS = {
  P1:{ name:'中央圧殺',           anchor:'C', target:'C', phases:['strike'],               min:2, max:5, w:3 },
  P2:{ name:'左で寄せて右へ展開', anchor:'L', target:'R', phases:['setup','switch','strike'], min:3, max:6, w:2.5 },
  P3:{ name:'右で寄せて左へ展開', anchor:'R', target:'L', phases:['setup','switch','strike'], min:3, max:6, w:2 },
  P4:{ name:'左単独突破',         anchor:'L', target:'L', phases:['strike'],               min:2, max:4, w:2 },
  P5:{ name:'右単独突破',         anchor:'R', target:'R', phases:['strike'],               min:2, max:4, w:1.5 },
  P6:{ name:'幅保持・立て直し',   anchor:null, target:null, phases:['rebuild'],            min:2, max:2, w:1 },
  P7:{ name:'縦速攻',             anchor:null, target:null, phases:['strike'],             min:1, max:3, w:0 },
};
const PLAN_MGR = {
  default:  { weights:{}, durMul:1,   feint:0.2, itemMul:{ A:1,   B:1,   C:1,   D:1   }, eMul:1,   firstOnly:null,        afterLossOnly:null,        setupExtend:0,   variantCentral:false, wideR1:false, aMulWhenTargetC:0 },
  adapter:  { weights:{ P2:1.3, P3:1.3 }, durMul:1,   feint:0.2, itemMul:{ A:1,   B:1,   C:1,   D:1.5 }, eMul:1,   firstOnly:['P1','P6'], afterLossOnly:null,        setupExtend:0,   variantCentral:false, wideR1:false, aMulWhenTargetC:0 },
  idealist: { weights:{ P2:2 },           durMul:1.3, feint:0.1, itemMul:{ A:1.5, B:1,   C:1,   D:0.5 }, eMul:0.5, firstOnly:null,        afterLossOnly:null,        setupExtend:0,   variantCentral:false, wideR1:false, aMulWhenTargetC:0 },
  reverse:  { weights:{ P2:1.6, P3:1.6 }, durMul:1,   feint:0.4, itemMul:{ A:1,   B:1,   C:1.2, D:1.5 }, eMul:1,   firstOnly:null,        afterLossOnly:null,        setupExtend:0.3, variantCentral:false, wideR1:false, aMulWhenTargetC:0 },
  central:  { weights:{ P1:2.5 },         durMul:0.8, feint:0.5, itemMul:{ A:1,   B:0.7, C:1,   D:1   }, eMul:1,   firstOnly:null,        afterLossOnly:null,        setupExtend:0,   variantCentral:true,  wideR1:false, aMulWhenTargetC:1.2 },
  wide:     { weights:{ P2:2, P3:2 },     durMul:1,   feint:0.15, itemMul:{ A:1,  B:1.5, C:1.3, D:1   }, eMul:1,   firstOnly:null,        afterLossOnly:null,        setupExtend:0,   variantCentral:false, wideR1:true,  aMulWhenTargetC:0 },
  cautious: { weights:{ P6:2 },           durMul:0.7, feint:0.3, itemMul:{ A:0.8, B:1,   C:1,   D:1   }, eMul:1,   firstOnly:null,        afterLossOnly:['P6','P1'], setupExtend:0,   variantCentral:false, wideR1:false, aMulWhenTargetC:0 },
};
const PLAN_PARAMS = { adjCap: 9, adjCapDeadline: 5, adjFloor: -6, pickProgressMul: 0.5 };
// 系列圧力 (前進の蓄積): 系列 seqLen 本目以降、前進重みに +min(cap, seqLen-start) を足す。
// 従来は start=3, cap=3 (4本目から最大+3)。最終形は start=1, cap=2 (2本目から最大+2)。
const PLAN_ESC_PARAMS = { start: 1, cap: 2 };
const CARRY_PARAMS = { enabled: true, minDepth: 11, maxDepth: 21, maxProg: 1, minGain: 2, maxCong: 1 };
const PLAN_DEBUG = { adjCalls: 0, capHit: 0, floorHit: 0 };
let PLAN_NOTICES = [];
const PLAN_MATCH = { lastEndHolder: null };
function freshPlanStats(){ return { adopted: {}, strikeReached: 0, switchCompleted: 0, feints: 0, shotsInStrike: 0, plansEnded: 0 }; }
let PLAN_STATS = freshPlanStats();
function freshTeamPlan(){ return { plan: null, ownHist: [], seqLen: 0, plansHist: [], noProgress: 0, justRegained: false, returnPending: [], prevPlanId: null, adoptedCount: 0, possTurns: 0 }; }
function newPlanState(){ return { home: freshTeamPlan(), away: freshTeamPlan() }; }
let PLAN_STATE = newPlanState();
function planMgrParams(team){ const id = COM_STATE.managers[team]; return (id && PLAN_MGR[id]) || PLAN_MGR.default; }
const perspCol = (team, col) => team === 'home' ? col : 21 - col;
const oppLane = l => l === 'L' ? 'R' : l === 'R' ? 'L' : 'C';
function laneCountsPersp(pieces, ofTeam, fromTeam){
  const counts = { L: 0, C: 0, R: 0 };
  for(const p of pieces){ if(p.team !== ofTeam || p.position === 'GK') continue; counts[perspLane(fromTeam, p.col)]++; }
  return counts;
}
function emptiestLane(team, board){
  const counts = laneCountsPersp(board.pieces, opp(team), team);
  let best = 'L', bv = Infinity;
  for(const l of ['L','C','R']) if(counts[l] < bv){ bv = counts[l]; best = l; }
  return best;
}
function selectPlan(team, board){
  const st = PLAN_STATE[team];
  const pm = planMgrParams(team);
  const eligible = [];
  for(const id of Object.keys(PLAN_DEFS)){
    const def = PLAN_DEFS[id];
    let w = def.w;
    if(id === 'P7') w = st.justRegained ? 3 : 0;
    if(pm.weights[id]) w *= pm.weights[id];
    if(pm.firstOnly && st.adoptedCount === 0 && !pm.firstOnly.includes(id)) w = 0;
    if(st.justRegained && pm.afterLossOnly && !pm.afterLossOnly.includes(id)) w = 0;
    if(id === 'P6' && st.prevPlanId === 'P6') w = 0;
    if(st.prevPlanId === id) w *= 0.6;
    if(def.target && st.ownHist.length >= 4){
      const share = st.ownHist.filter(l => l === def.target).length / st.ownHist.length;
      if(share >= 0.7) w *= 0.5;
    }
    if((id === 'P2' || id === 'P3') && st.plansHist.slice(-6).filter(h => h.switched).length >= 3) w /= 3;
    if(st.noProgress >= 2 && (id === 'P1' || id === 'P7')) w *= 1.5;
    if(w > 0) eligible.push([id, w]);
  }
  let pickId = 'P1';
  if(eligible.length){
    const total = eligible.reduce((s, e) => s + e[1], 0);
    let r = Math.random() * total;
    for(const [id, w] of eligible){ r -= w; if(r <= 0){ pickId = id; break; } }
  }
  const def = PLAN_DEFS[pickId];
  const plan = { id: pickId, adoptedId: pickId, anchor: def.anchor, target: def.target, phase: def.phases[0],
    planAge: 0, phaseAge: 0, min: def.min, max: def.max, feintChecked: false, setupExtended: false,
    shot: false, attThird: false, enteredStrike: def.phases[0] === 'strike', strikeCounted: false, shotCounted: false,
    setupPasses: 0, switchLanded: null, viaSwitchPending: false, viaSwitch: false,
    capDeadline: st.noProgress >= 2, variantCentral: !!(pm.variantCentral && (pickId === 'P2' || pickId === 'P3')),
    runnerIds: [], existedAtTurnStart: false, stagnant: 0 };
  if(pickId === 'P7'){ plan.target = emptiestLane(team, board); plan.anchor = plan.target; }
  if(pm.durMul !== 1 && pickId !== 'P6'){ plan.min = Math.max(1, Math.round(def.min * pm.durMul)); plan.max = Math.max(plan.min + 1, Math.round(def.max * pm.durMul)); }
  if(plan.enteredStrike && !plan.strikeCounted){ plan.strikeCounted = true; PLAN_STATS.strikeReached++; }
  st.plan = plan;
  st.adoptedCount++;
  st.justRegained = false;
  PLAN_STATS.adopted[pickId] = (PLAN_STATS.adopted[pickId] || 0) + 1;
  PLAN_NOTICES.push((team === 'away' ? '相手' : '自軍') + 'の攻め方針：' + def.name);
  return plan;
}
function endPlan(team, reason){
  const st = PLAN_STATE[team];
  const plan = st.plan;
  if(!plan) return;
  st.plansHist.push({ id: plan.adoptedId, switched: !!(plan.viaSwitch && plan.enteredStrike) });
  if(st.plansHist.length > 12) st.plansHist.shift();
  if(plan.shot || plan.attThird) st.noProgress = 0; else st.noProgress++;
  if(reason === 'lost') st.returnPending = plan.runnerIds.slice();
  st.prevPlanId = plan.adoptedId;
  st.plan = null;
  PLAN_STATS.plansEnded++;
}
function advancePhase(team, plan, next){
  plan.phase = next;
  plan.phaseAge = 0;
  if(next === 'strike'){
    plan.enteredStrike = true;
    if(!plan.strikeCounted){ plan.strikeCounted = true; PLAN_STATS.strikeReached++; }
    if(plan.viaSwitchPending){ plan.viaSwitch = true; PLAN_STATS.switchCompleted++; }
  }
  if(next === 'switch') PLAN_NOTICES.push((team === 'away' ? '相手' : '自軍') + 'の攻め方針が展開に入った：' + LANE_NAME[plan.target] + 'へ');
}
function doFeint(team, plan){
  PLAN_STATS.feints++;
  if(plan.variantCentral){ plan.target = 'C'; advancePhase(team, plan, 'strike'); }
  else { plan.id = plan.anchor === 'L' ? 'P4' : 'P5'; plan.target = plan.anchor; advancePhase(team, plan, 'strike'); }
}
function completeSwitch(team, plan){
  plan.viaSwitchPending = true;
  if(plan.variantCentral && plan.switchLanded !== 'C') plan.target = plan.switchLanded;
  if(plan.variantCentral && plan.switchLanded === 'C') plan.target = 'C';
  advancePhase(team, plan, 'strike');
}
function resetPlansOnKickoff(){
  for(const team of ['home','away']){
    const st = PLAN_STATE[team];
    st.plan = null;
    st.seqLen = 0;
    st.justRegained = false;
    st.returnPending = [];
    st.possTurns = 0;
  }
}
// ターン確定後の観測フック (recordComPasses から呼ばれる)。状態の書き換えはここだけが行う。
function updatePlansAfterTurn(snapshot, events, finalPieces, turnStartHolderTeam){
  const endHolder = finalPieces.find(p => p.hasBall);
  const endHolderTeam = endHolder ? endHolder.team : null;
  const byId = new Map(snapshot.map(p => [p.id, p]));
  for(const team of ['home','away']){
    const st = PLAN_STATE[team];
    const op = opp(team);
    const plan = st.plan;
    let delivered = 0;
    for(const e of events){
      if(e.type === 'PASS_DELIVERED'){
        const passer = byId.get(e.passerId);
        if(!passer || passer.team !== team || !e.receiverCoord) continue;
        delivered++;
        const lane = perspLane(team, e.receiverCoord.col);
        st.ownHist.push(lane);
        if(st.ownHist.length > 8) st.ownHist.shift();
        st.seqLen++;
        if(plan){
          const depth = team === 'home' ? e.receiverCoord.row : 33 - e.receiverCoord.row;
          if(depth >= 22) plan.attThird = true;
          if(plan.phase === 'setup' && lane === plan.anchor) plan.setupPasses++;
          if(plan.phase === 'switch'){
            if(plan.variantCentral){ if(lane === 'C' || lane === plan.target) plan.switchLanded = lane; }
            else if(lane === plan.target) plan.switchLanded = lane;
          }
        }
      } else if(e.type === 'PASS_CUT'){
        const passer = byId.get(e.passerId);
        if(passer && passer.team === team) st.seqLen = 0;
      } else if(e.type === 'SHOOT'){
        const sh = byId.get(e.shooterId);
        if(sh && sh.team === team){
          st.seqLen = 0;
          if(plan){
            plan.shot = true;
            if(plan.phase === 'strike' && !plan.shotCounted){ plan.shotCounted = true; PLAN_STATS.shotsInStrike++; }
          }
        }
      }
    }
    if(plan){
      if(endHolderTeam === op){
        endPlan(team, 'lost');
      } else {
        const freeOnly = (turnStartHolderTeam === null && endHolderTeam === null);
        if(plan.existedAtTurnStart && !freeOnly){ plan.planAge++; plan.phaseAge++; }
        plan.existedAtTurnStart = false;
        if(turnStartHolderTeam === team && delivered === 0 && !plan.shot) plan.stagnant++; else if(delivered > 0) plan.stagnant = 0;
        const pm = planMgrParams(team);
        let transitioned = false;
        if(plan.phase === 'setup'){
          const counts = laneCountsPersp(finalPieces, op, team);
          const crowded = plan.target ? counts[plan.target] >= 4 : false;
          const centroidCond = plan.target ? (counts[plan.anchor] - counts[plan.target]) >= 2 : false;
          if(plan.setupPasses >= 2 || centroidCond){
            if(!plan.setupExtended && pm.setupExtend && Math.random() < pm.setupExtend){
              plan.setupExtended = true;
            } else if(!plan.feintChecked){
              plan.feintChecked = true;
              if(Math.random() < pm.feint) doFeint(team, plan); else advancePhase(team, plan, 'switch');
              transitioned = true;
            } else { advancePhase(team, plan, 'switch'); transitioned = true; }
          } else if(plan.phaseAge >= (plan.setupExtended ? 4 : 3)){
            if(!crowded){ advancePhase(team, plan, 'switch'); transitioned = true; }
            else endPlan(team, 'crowded');
          }
        } else if(plan.phase === 'switch'){
          if(plan.switchLanded){ completeSwitch(team, plan); transitioned = true; }
          else if(plan.phaseAge >= 2){
            const depth = endHolder && endHolder.team === team ? (team === 'home' ? endHolder.row : 33 - endHolder.row) : 0;
            if(depth >= 11){ advancePhase(team, plan, 'strike'); transitioned = true; }
            else endPlan(team, 'switchFail');
          }
        } else if(plan.phase === 'strike'){
          if(plan.shot) endPlan(team, 'shot');
          else if(plan.phaseAge >= 3) endPlan(team, 'strikeEnd');
        } else if(plan.phase === 'rebuild'){
          if(plan.phaseAge >= 2) endPlan(team, 'rebuildEnd');
        }
        if(st.plan === plan){
          if(plan.planAge >= plan.min && plan.stagnant >= 2) endPlan(team, 'stuck');
          else if(!transitioned && plan.planAge >= plan.max) endPlan(team, 'expired');
        }
      }
    }
    if(endHolderTeam === team && PLAN_MATCH.lastEndHolder === op) st.justRegained = true;
    st.possTurns = endHolderTeam === team ? (st.possTurns || 0) + 1 : 0;
  }
  PLAN_MATCH.lastEndHolder = endHolderTeam;
}
// ============================================================
// 指し手AI再設計・続々: 受け手評価への「幅の基礎項」 (Owner承認 2026-12-09)
// 方針に依らない常時の項。受け手がチームの幅を担う位置 (物理列で外側) に
// いること自体に基礎点を与え、横・やや後ろの受け手でも幅の価値があれば
// 中央の前進パスと競えるようにする。pickScore 側だけ。判定・確率には触れない。
// 物理列で測る (編成は列を鏡映しないため両軍共通の形になる)。
// 局面で効き方を変える:
//   自陣 (保持者の深さ < 11): 横の出口が主役。横は満点、1マス下げは 0.6 倍。
//   中盤 (11〜21): 横は 0.6 倍、1マス下げは 0.3 倍、それ以上の下げは 0。
//   攻撃側 (22以上): 幅は前進とセットでのみ。前進以外は 0。
// ============================================================
const WIDTH_BASE_PARAMS = { strength: 8.0 };
function widthBaseAdj(board, team, holder, c, progress){
  const d = Math.abs(c.col - 10.5);
  let shape = 0;
  if(d >= 6.5) shape = 1;           // col 3,4 / 17,18: SB・WG の幅スロット帯
  else if(d >= 4.5) shape = 0.7;    // col 5,6 / 15,16
  else if(d >= 2.5) shape = 0.4;    // col 7,8 / 13,14: MF・DF の幅スロット帯
  if(shape === 0) return 0;
  const holderDepth = team === 'home' ? holder.row : 33 - holder.row;
  let mul = 1;
  if(holderDepth < 11){
    if(progress < -1) return 0;
    if(progress === -1) mul = 0.6;
  } else if(holderDepth < 22){
    if(progress < -1) return 0;
    if(progress === -1) mul = 0.3;
    else if(progress === 0) mul = 0.6;
  } else {
    if(progress <= 0) return 0;
  }
  // 幅のバランス: 受け手側の自軍が手薄なほど、その受け手が担う幅の価値は高い。
  // (左は構造的に厚く右は薄いため、列だけの形では左ばかりが伸びることへの手当て)
  let cntL = 0, cntR = 0;
  for(const p of board.pieces){
    if(p.team !== team || p.id === holder.id || p.id === c.id || p.position === 'GK') continue;
    if(p.col <= 9) cntL++; else if(p.col >= 12) cntR++;
  }
  const diff = c.col <= 10 ? cntR - cntL : cntL - cntR;  // 相手側 − 受け手側
  let bal = 1;
  if(diff > 0) bal = 1 + Math.min(0.75, 0.25 * diff);
  else if(diff < 0) bal = Math.max(0.6, 1 + 0.1 * diff);
  return WIDTH_BASE_PARAMS.strength * shape * mul * bal;
}
// 評価の追加項 (項A〜E)。pickScore 側だけで使う。土台スコア・判定には触れない。
// ============================================================
// 指し手AI: 経路安全項 (保持の継続) — Owner「お任せ」2026-12-09
// パスの経路が相手の ZOC/ZOC2 を通ると Cut1 迎撃の判定が発生する
// (resolvePass / findCut1Interceptor) が、従来の pickScore は受け手周辺の
// risk しか見ておらず、経路の危険が盲点だった。経路の中間マス (受け手の
// マスは risk/Cut2 側の領分なので除く) が覆われている数を数え、最初の
// 1マスを重く、残りを軽く減点する。pickScore 側だけ。判定・確率には触れない。
// ============================================================
// ※ 減点形 (w>0) は測定で不採用: 安全な循環が増えて到達がむしろ下がった
// (abl_ps: 到達 1.83→1.50)。澄んだ経路は deepClearAdj の加点形でのみ使う。
const PATH_SAFE_PARAMS = { w: 0, extra: 0, extraCap: 2 };
function pathSafetyAdj(holder, c, z1, z2){
  const path = hexLinePath(holder, c);
  let covered = 0;
  for(let i = 0; i < path.length - 1; i++){
    const k = key(path[i].col, path[i].row);
    if(z1.has(k) || z2.has(k)) covered++;
  }
  if(!covered) return 0;
  return -(PATH_SAFE_PARAMS.w + PATH_SAFE_PARAMS.extra * Math.min(covered - 1, PATH_SAFE_PARAMS.extraCap));
}
// 深い受け手への「澄んだ経路」ボーナス (正の項のみ): 受け手が攻撃側3分の1に
// いて、経路の全マス (受け手のマスを含む) が相手 ZOC/ZOC2 に覆われていなければ、
// そのパスは Cut1 迎撃を受けない。汚れた経路を罰するのではなく、澄んだ深い
// パスを持ち上げることで、深いボールの「試行」ではなく「成功」を増やす。
const DEEP_CLEAR_PARAMS = { bonus: 7, minDepth: 22, laneMulC: 0.4 };
function deepClearAdj(team, holder, c, z1, z2){
  const depth = team === 'home' ? c.row : 33 - c.row;
  if(depth < DEEP_CLEAR_PARAMS.minDepth) return 0;
  const path = hexLinePath(holder, c);
  for(const h of path){
    const k = key(h.col, h.row);
    if(z1.has(k) || z2.has(k)) return 0;
  }
  return DEEP_CLEAR_PARAMS.bonus * (perspLane(team, c.col) === 'C' ? DEEP_CLEAR_PARAMS.laneMulC : 1);
}
// ライン越えパスへのボーナス: 自陣 (深さ11未満) の保持者から、中盤の入口
// (深さ15以上) へ一気に届くパスは、攻撃側到達までに必要なパスの本数そのものを
// 減らす。系列が短い (平均1.6本) 現状では「あと何本つなぐか」が到達の上限を
// 決めるため、段階を飛ばす配球を持ち上げる。
// 攻撃側3分の1への到達そのものへの基礎ボーナス (無条件): 深い受け手は捕まり
// やすく risk で引かれるため、到達の試行回数自体が不足していた (診断: 深い候補
// がある保持ターンで実際に深く蹴るのは約半分)。到達を「試す」こと自体を持ち上げる。
const FINAL_THIRD_PARAMS = { bonus: 3, minDepth: 22, laneMulC: 0.4 };
function finalThirdAdj(team, c){
  const depth = team === 'home' ? c.row : 33 - c.row;
  if(depth < FINAL_THIRD_PARAMS.minDepth) return 0;
  return FINAL_THIRD_PARAMS.bonus * (perspLane(team, c.col) === 'C' ? FINAL_THIRD_PARAMS.laneMulC : 1);
}
const LINE_BREAK_PARAMS = { bonus: 4, maxHolderDepth: 11, minRecvDepth: 15, minGain: 5 };
function lineBreakAdj(team, holder, c){
  const hd = team === 'home' ? holder.row : 33 - holder.row;
  if(hd >= LINE_BREAK_PARAMS.maxHolderDepth) return 0;
  const rd = team === 'home' ? c.row : 33 - c.row;
  if(rd < LINE_BREAK_PARAMS.minRecvDepth || rd - hd < LINE_BREAK_PARAMS.minGain) return 0;
  return LINE_BREAK_PARAMS.bonus;
}
function planAdj(board, team, plan, holder, c, progress, risk, rp){
  const pieces = board.pieces, atkDir = team === 'home' ? 1 : -1;
  const pm = planMgrParams(team);
  const lc = perspLane(team, c.col);
  const ph = plan.phase;
  let A = 0, B = 0, C = 0, D = 0, E = 0;
  // 項A: 方針一致
  if(ph === 'setup'){
    if(lc === plan.anchor) A = 4;
    else if(lc === 'C' && plan.anchor !== 'C') A = 2;
    else if(plan.anchor && lc === oppLane(plan.anchor)) A = -2;
  } else if(ph === 'switch'){
    if(plan.variantCentral){ if(lc === 'C' || lc === plan.target) A = 4; else if(lc === plan.anchor) A = -3; }
    else { if(lc === plan.target) A = 4; else if(lc === 'C') A = 5; else if(lc === plan.anchor) A = -3; }
  } else if(ph === 'strike'){
    if(plan.target && lc === plan.target) A = 4;
    else if(plan.target && lc !== oppLane(plan.target)) A = progress === 0 ? 0 : 2;
    else if(plan.target) A = -2;
  } else if(ph === 'rebuild'){
    A = risk === 0 ? 2 : 0;
  }
  // 項B: 前方スペース
  let nB = 0;
  for(const e of pieces){ if(e.team === team) continue; const dr = (e.row - c.row) * atkDir; if(dr >= 1 && dr <= 3 && Math.abs(e.col - c.col) <= 1) nB++; }
  B = Math.max(0, 4 - 2 * nB);
  // 項C: 中継価値 (次の手の広がり)
  const rangeC = accuratePassRange(c);
  const nextLanes = new Set();
  let nextInTarget = false, nextCount = 0;
  for(const t of pieces){
    if(t.team !== team || t.id === holder.id || t.id === c.id) continue;
    if(hexDistance(c, t) > rangeC) continue;
    nextCount++;
    const tl = perspLane(team, t.col);
    nextLanes.add(tl);
    if(plan.target && tl === plan.target) nextInTarget = true;
  }
  if(nextCount === 0) C = -3;
  else { if(nextLanes.size >= 2) C = 3; else if(!nextLanes.has(lc)) C = 1; if(nextInTarget) C += 2; if(C > 5) C = 5; }
  // 項D: 守備重心の裏
  const opps = pieces.filter(p => p.team !== team && p.position !== 'GK');
  if(opps.length){
    const avg = opps.reduce((s, p) => s + p.col, 0) / opps.length;
    const centroidP = team === 'home' ? avg : 21 - avg;
    const recvP = team === 'home' ? c.col : 21 - c.col;
    D = Math.max(0, Math.min(3, (Math.abs(recvP - centroidP) - 4) / 2));
  }
  // 項E: 同レーン飽和
  const hist = PLAN_STATE[team].ownHist;
  let streak = 0;
  for(let i = hist.length - 1; i >= 0; i--){ if(hist[i] === lc) streak++; else break; }
  const depthC = team === 'home' ? c.row : 33 - c.row;
  if(streak >= 2 && depthC < 22 && rp < 20) E = Math.max(-5, -1.5 * (streak - 1));
  // 年齢減衰 (項A・項D)
  if(plan.planAge >= 4){ A = 0; D = 0; } else if(plan.planAge >= 3){ A *= 0.5; D *= 0.5; }
  // 監督倍率
  let aMul = pm.itemMul.A;
  if(plan.target === 'C' && pm.aMulWhenTargetC) aMul = pm.aMulWhenTargetC;
  A *= aMul; B *= pm.itemMul.B; C *= pm.itemMul.C; D *= pm.itemMul.D; E *= pm.eMul;
  // 進み方による適用範囲 (仕様 §11.4)
  let pos = Math.max(0, A) + Math.max(0, B) + Math.max(0, C) + Math.max(0, D);
  const neg = Math.min(0, A) + Math.min(0, C) + E;
  if(progress <= -1) pos = (ph === 'setup' && lc === plan.anchor) ? Math.max(0, A) : 0;
  let adj = pos + neg;
  const cap = plan.capDeadline ? PLAN_PARAMS.adjCapDeadline : PLAN_PARAMS.adjCap;
  if(adj > cap){ adj = cap; PLAN_DEBUG.capHit++; }
  if(adj < PLAN_PARAMS.adjFloor){ adj = PLAN_PARAMS.adjFloor; PLAN_DEBUG.floorHit++; }
  PLAN_DEBUG.adjCalls++;
  return adj;
}
// 走り層: 方針に沿った非保持者の役割 (最大3人/ターン)。移動は既存 stepToward を使う。
function computeRunners(board, team, plan, holder, map){
  const pieces = board.pieces, atkDir = team === 'home' ? 1 : -1;
  const roles = {};
  const pm = planMgrParams(team);
  const used = new Set([holder.id]);
  const pCol = p => team === 'home' ? p.col : 21 - p.col;
  const homePCol = p => { const idx = parseInt(p.id.slice(1), 10) - 1; const t = TEMPLATE[idx]; return t ? (team === 'home' ? t.col : 21 - t.col) : pCol(p); };
  const clampRow = r => Math.max(0, Math.min(33, r));
  const okTarget = (p, t) => {
    if(Math.abs((team === 'home' ? t.col : 21 - t.col) - homePCol(p)) > 5) return false;
    if((t.row - holder.row) * atkDir > 6) return false;
    const behindAfter = pieces.filter(q => q.team === team && q.position !== 'GK' && q.id !== p.id && q.id !== holder.id && (q.row - holder.row) * atkDir < 0).length + ((t.row - holder.row) * atkDir < 0 ? 1 : 0);
    return behindAfter >= 4;
  };
  const wideColPersp = plan.target === 'R' ? 18 : 3;
  // R1: 展開先ランナー (寄せと同時に動き始める)
  const wantR1 = (((plan.id === 'P2' || plan.id === 'P3') && (plan.phase === 'setup' || plan.phase === 'switch')) || (pm.wideR1 && (plan.id === 'P4' || plan.id === 'P5')));
  let r1Piece = null;
  if(wantR1 && (plan.target === 'L' || plan.target === 'R')){
    const cands = pieces.filter(p => p.team === team && !used.has(p.id) && ['MF','WG','OM'].includes(p.position));
    if(cands.length){
      cands.sort((a, b) => Math.abs(pCol(a) - wideColPersp) - Math.abs(pCol(b) - wideColPersp));
      const cand = cands[0];
      const t = { col: team === 'home' ? wideColPersp : 21 - wideColPersp, row: clampRow(holder.row + 2 * atkDir) };
      if(okTarget(cand, t)){ map.set(cand.id, t); used.add(cand.id); r1Piece = cand; roles[cand.id] = 'R1'; }
    }
  }
  // R2: 中継ランナー
  if(plan.phase === 'switch'){
    const cands = pieces.filter(p => p.team === team && !used.has(p.id) && p.position === 'MF');
    if(cands.length){
      cands.sort((a, b) => ((traitOf(b) === 'playmaker' ? 1 : 0) - (traitOf(a) === 'playmaker' ? 1 : 0)) || (hexDistance(a, holder) - hexDistance(b, holder)));
      const cand = cands[0];
      const anchorPt = r1Piece || { col: team === 'home' ? wideColPersp : 21 - wideColPersp, row: holder.row };
      const t = { col: Math.round((holder.col + anchorPt.col) / 2), row: clampRow(Math.round((holder.row + anchorPt.row) / 2)) };
      if(okTarget(cand, t)){ map.set(cand.id, t); used.add(cand.id); roles[cand.id] = 'R2'; }
    }
  }
  // R3: 仕上げランナー
  if(plan.phase === 'strike' && plan.target){
    const cands = pieces.filter(p => p.team === team && !used.has(p.id) && ['FW','WG'].includes(p.position));
    if(cands.length){
      const tc = LANE_CENTER[plan.target];
      cands.sort((a, b) => Math.abs(pCol(a) - tc) - Math.abs(pCol(b) - tc));
      const cand = cands[0];
      const cur = pCol(cand);
      const shift = Math.max(-2, Math.min(2, tc - cur));
      const t = { col: team === 'home' ? cur + shift : 21 - (cur + shift), row: clampRow(cand.row + 3 * atkDir) };
      if(okTarget(cand, t)){ map.set(cand.id, t); used.add(cand.id); roles[cand.id] = 'R3'; }
    }
  }
  // target 側 SB の押し上げ
  if((plan.id === 'P2' || plan.id === 'P3') && (plan.phase === 'setup' || plan.phase === 'switch')){
    const cands = pieces.filter(p => p.team === team && !used.has(p.id) && p.position === 'SB');
    for(const cand of cands){
      const side = pCol(cand) <= 10 ? 'L' : 'R';
      if(side !== plan.target) continue;
      const t = { col: cand.col, row: clampRow(cand.row + (AI_PARAMS.lineStep + 3) * atkDir) };
      if(okTarget(cand, t)){ map.set(cand.id, t); used.add(cand.id); roles[cand.id] = 'SB'; }
      break;
    }
  }
  plan.runnerIds = [...map.keys()];
  plan.runnerRoles = roles;
}
const PLAN_PHASE_NAME = { setup: '寄せ', switch: '展開', strike: '仕上げ', rebuild: '立て直し' };
function getTeamPlanInfo(team){
  const st = PLAN_STATE[team];
  if(!st || !st.plan) return null;
  return PLAN_DEFS[st.plan.adoptedId].name + '（' + PLAN_PHASE_NAME[st.plan.phase] + '）';
}

// ============================================================
// 指し手AI再設計・続: 幅の土台 (保持時の基本の動き)
// Owner承認済み (2026-12-09) の仕様範囲を超える変更。
// 方針の走り層 (computeRunners) に該当しないフィールド選手の保持時移動を、
// 「自分の列で前進」から「幅のスロット + 保持者との相対位置」へ変える。
// 狙い: いつでも複数のレーンに受け手候補がいる形を土台として保つ。
// 判定・確率・移動力・到達範囲には触らない (目的地の決め方だけ)。
// GK保持時は従来どおり (配球は対象外)。
// ============================================================
const WIDTH_ROW_OFF = { DF: -4, SB: -2, VO: -1, MF: 1, OM: 3, WG: 3, FW: 5 };
// 保持の蓄積: 保持し続けたターン数 possTurns に応じ、every ターンごとに +1 行、
// 最大 max 行まで、非保持者の目標行アンカーを前へ上げる。失えば possTurns は 0。
const PUSH_PARAMS = { max: 5, every: 1 };
function widthSlotCol(team, p){
  // スロットは視点基準 (自ゴール側から見た列) で返す。段階5 でアウェイ配置が
  // 180°回転 (ROT) になったため、物理列への変換は computeWidthTarget が行う。
  const idx = parseInt(p.id.slice(1), 10) - 1;
  const t = TEMPLATE[idx];
  if(!t) return team === 'home' ? p.col : 21 - p.col;
  const homeP = t.col;
  let slot = homeP;
  if(p.position === 'SB' || p.position === 'WG') slot = homeP <= 10 ? 3 : 18;
  else if(p.position === 'MF') slot = homeP <= 10 ? 7 : 15;
  else if(p.position === 'DF') slot = homeP <= 10 ? 7 : 13;
  else if(p.position === 'VO') slot = 10;
  else if(p.position === 'OM') slot = 11;
  else if(p.position === 'FW') slot = 10;
  return slot;
}
function computeWidthTarget(board, team, p, holder){
  const atkDir = team === 'home' ? 1 : -1;
  const slotP = widthSlotCol(team, p);
  let off = WIDTH_ROW_OFF[p.position] || 0;
  const holderDepth = team === 'home' ? holder.row : 33 - holder.row;
  if(holderDepth < 11 && (p.position === 'SB' || p.position === 'WG' || p.position === 'MF')) off = 3;
  // 行は「前進ドリフト (従来の土台動作)」と「保持者との相対位置」のうち、
  // より攻撃方向にある方を採る。ボールに合わせて下がり直す動きは入れない
  // (深さを保ち、攻撃側の受け手がシュート圏から外れないようにするため)。
  const drift = p.row + AI_PARAMS.lineStep * atkDir;
  const push = Math.min(PUSH_PARAMS.max, Math.floor((PLAN_STATE[team].possTurns || 0) / PUSH_PARAMS.every));
  const anchor = holder.row + (off + push) * atkDir;
  const row = Math.max(0, Math.min(33, atkDir > 0 ? Math.max(drift, anchor) : Math.min(drift, anchor)));
  return { col: team === 'home' ? slotP : 21 - slotP, row };
}
// ============================================================
// 意図層: 段階0 = 記録だけ (ノウハウ_意図を持つ選手AI_FCMS §4.5)
// 現行の動きに意図ラベルを付けて記録する。挙動は変えない。
// ラベルは generateAIOrders の実際の割り当てから付ける (推測ではない)。
// ============================================================
const INTENT_LABEL = { carry:'保持', receive:'受ける', link:'中継', behind:'裏へ抜ける', decoy:'囮', width:'幅取り', finish:'仕上げ到達', cover:'保険', press:'プレス', mark:'マーク', laneBlock:'コース封鎖', line:'ライン維持', chase:'ボール追い', gk:'GK', basic:'基本' };
function freshIntentStats(){ return { turns: 0, kinds: {}, collBefore: 0, collAfter: 0, decoyAssigned: 0, decoyDragged: 0, decoyFree: 0, finishAssigned: 0, finishArrived: 0, promotedReceived: 0 }; }
let INTENT_STATS = freshIntentStats();
let INTENT_LOG = [];
let INTENT_TURN = 0;
function freshIntentTeam(){ return { assign: {}, designatedId: null, promotedId: null, promotedAge: 0, nextDecoyId: null }; }
let INTENT_STATE = { home: freshIntentTeam(), away: freshIntentTeam() };
let INTENT_NOTICES = [];
function runnerRoleLabel(plan, id){
  const r = plan && plan.runnerRoles ? plan.runnerRoles[id] : null;
  return r === 'R1' ? 'receive' : r === 'R2' ? 'link' : r === 'R3' ? 'finish' : r === 'SB' ? 'width' : 'basic';
}
function classifyWidth(board, team, p, holder, coverIds){
  if(coverIds && coverIds.has(p.id)) return 'cover';
  const slot = widthSlotCol(team, p);
  if((p.position === 'SB' || p.position === 'WG') && (slot === 3 || slot === 18)) return 'width';
  return 'basic';
}
function countCollDests(dests){ const seen = new Set(); let c = 0; for(const d of dests){ const k = key(d.col, d.row); if(seen.has(k)) c++; else seen.add(k); } return c; }
function flushIntentRecords(board, team, rec, collBefore, collAfter){
  INTENT_TURN++;
  INTENT_STATS.turns++;
  INTENT_STATS.collBefore += collBefore;
  INTENT_STATS.collAfter += collAfter;
  for(const id in rec) INTENT_STATS.kinds[rec[id]] = (INTENT_STATS.kinds[rec[id]] || 0) + 1;
  INTENT_LOG.push({ turn: INTENT_TURN, team, rec: { ...rec } });
  if(INTENT_LOG.length > 4000) INTENT_LOG.splice(0, INTENT_LOG.length - 4000);
}
// ============================================================
// 意図層: 段階1 = 割当 (保険・幅取り・囮) + 予約
// 保持側の非保持者に意図を割り当て、走り層・意図・幅の土台の目的地を
// 優先度順に予約して味方同士の目的地の重なりを解消する。
// 評価 (pickScore) には触れない。動くのは目的地の決め方だけ。
// ============================================================
const INTENT_PARAMS = { matchBonus: 3, coverBehind: 2, widthLead: 3, decoyLead: 4 };
function assignIntents(board, team, plan, holder, runnerMap, locked, pickPiece){
  const pieces = board.pieces, atkDir = team === 'home' ? 1 : -1;
  const out = new Map(), kinds = {};
  const used = new Set([...runnerMap.keys(), holder.id]);
  for(const id of locked) used.add(id);
  const mine = pieces.filter(p => p.team === team && p.position !== 'GK');
  const depthOfP = p => team === 'home' ? p.row : 33 - p.row;
  const perspColOf = p => team === 'home' ? p.col : 21 - p.col;
  const physCol = c => team === 'home' ? c : 21 - c;
  const clampRow = r => Math.max(0, Math.min(33, r));
  const behindAfter = (p, t) => pieces.filter(q => q.team === team && q.position !== 'GK' && q.id !== p.id && q.id !== holder.id && (q.row - holder.row) * atkDir < 0).length + ((t.row - holder.row) * atkDir < 0 ? 1 : 0);
  // 保険: 最も深い2人 (保持者・受け手・走り層を除く)。幅の土台の目的地を
  // 保持者の2マス後ろまでに抑え、カウンターへの備えを形にする。
  const coverCands = mine.filter(p => !used.has(p.id)).sort((a, b) => depthOfP(a) - depthOfP(b));
  for(const p of coverCands.slice(0, 2)){
    const wt = computeWidthTarget(board, team, p, holder);
    const limit = holder.row - INTENT_PARAMS.coverBehind * atkDir;
    const row = atkDir > 0 ? Math.min(wt.row, limit) : Math.max(wt.row, limit);
    out.set(p.id, { col: wt.col, row: clampRow(row) }); kinds[p.id] = 'cover'; used.add(p.id);
  }
  // 幅取り: 方針の狙いと反対側の SB/WG を遠サイドに固定し、相手の横スライドを遅らせる。
  if(plan && (plan.target === 'L' || plan.target === 'R')){
    const farSide = plan.target === 'L' ? 'R' : 'L';
    const farColP = farSide === 'L' ? 3 : 18;
    const cands = mine.filter(p => !used.has(p.id) && (p.position === 'SB' || p.position === 'WG') && ((perspColOf(p) <= 10) === (farSide === 'L')));
    if(cands.length){
      cands.sort((a, b) => Math.abs(perspColOf(a) - farColP) - Math.abs(perspColOf(b) - farColP));
      const p = cands[0];
      const t = { col: physCol(farColP), row: clampRow(holder.row + INTENT_PARAMS.widthLead * atkDir) };
      if(behindAfter(p, t) >= 3){ out.set(p.id, t); kinds[p.id] = 'width'; used.add(p.id); }
    }
  }
  // 囮: 展開系の方針 (P2/P3) で、寄せ側へ走って相手を引きつける。
  // 本命 (展開先ランナー) と対で出す。相手が近い選手ほど引きつけが成立しやすい。
  // 前ターンに指定受け手として潰された選手は、優先して囮に回す (反転)。
  if(plan && (plan.id === 'P2' || plan.id === 'P3') && (plan.phase === 'setup' || plan.phase === 'switch' || plan.phase === 'strike') && (plan.anchor === 'L' || plan.anchor === 'R')){
    const anchorColP = LANE_CENTER[plan.anchor];
    const oppPieces = pieces.filter(e => e.team !== team && e.position !== 'GK');
    let forced = null;
    if(INTENT_STATE[team].nextDecoyId){
      forced = mine.find(p => p.id === INTENT_STATE[team].nextDecoyId && !used.has(p.id)) || null;
      INTENT_STATE[team].nextDecoyId = null;
    }
    const cands = mine.filter(p => !used.has(p.id) && ['MF', 'OM', 'WG'].includes(p.position) && ((perspColOf(p) <= 10) === (plan.anchor === 'L')));
    let p = forced;
    if(!p && cands.length){
      const nearestOpp = q => Math.min(...oppPieces.map(e => hexDistance(e, q)));
      cands.sort((a, b) => nearestOpp(a) - nearestOpp(b) || depthOfP(b) - depthOfP(a));
      p = cands[0];
    }
    if(p){
      const t = { col: physCol(anchorColP), row: clampRow(p.row + INTENT_PARAMS.decoyLead * atkDir) };
      if(behindAfter(p, t) >= 3){ out.set(p.id, t); kinds[p.id] = 'decoy'; used.add(p.id); INTENT_STATS.decoyAssigned++; }
    }
  }
  // 仕上げ到達: 受け手と対で、1ターン遅れてゴール前の受け所へ入る。
  // 仕上げ段階の方針があるとき、または深い受け手へのパスが選ばれたときに出す。
  const pickDepth = pickPiece ? depthOfP(pickPiece) : -1;
  if((plan && plan.phase === 'strike' && plan.target) || pickDepth >= 22){
    const t = { col: pickPiece ? (pickPiece.col <= 10 ? 13 : 8) : physCol(LANE_CENTER[plan.target]), row: team === 'home' ? 29 : 4 };
    const cands = mine.filter(p => !used.has(p.id) && ['FW', 'WG', 'OM'].includes(p.position) && depthOfP(p) >= 12);
    if(cands.length){
      cands.sort((a, b) => hexDistance(a, t) - hexDistance(b, t));
      const p = cands[0];
      if(behindAfter(p, t) >= 3){ out.set(p.id, t); kinds[p.id] = 'finish'; used.add(p.id); INTENT_STATS.finishAssigned++; }
    }
  }
  return { targets: out, kinds };
}
// 予約: 目的地の重なりを優先度順 (走り層 > 囮 > 幅取り・保険 > 幅の土台) に解消する。
// 重なった側は隣の空きマスへずらす。ずらせない場合はそのまま (残件として数える)。
function resolveTeamTargets(board, team, plan, holder, runnerMap, intentRes, locked){
  const entries = [];
  for(const [id, t] of runnerMap) entries.push({ id, target: t, pri: 30, kind: runnerRoleLabel(plan, id) });
  for(const [id, t] of intentRes.targets) entries.push({ id, target: t, pri: intentRes.kinds[id] === 'decoy' ? 25 : 20, kind: intentRes.kinds[id] });
  const have = new Set(entries.map(e => e.id));
  const mine = board.pieces.filter(p => p.team === team && p.position !== 'GK' && p.id !== holder.id && !locked.has(p.id));
  for(const p of mine){ if(have.has(p.id)) continue; entries.push({ id: p.id, target: computeWidthTarget(board, team, p, holder), pri: 10, kind: classifyWidth(board, team, p, holder, null) }); }
  const before = countCollDests(entries.map(e => e.target));
  entries.sort((a, b) => b.pri - a.pri);
  const reserved = new Set(), finalMap = new Map(), finalKinds = {};
  let after = 0;
  for(const e of entries){
    let t = e.target;
    if(reserved.has(key(t.col, t.row))){
      const alts = getNeighbors(t).filter(h => isValidHex(h) && !reserved.has(key(h.col, h.row)));
      if(alts.length){
        const selfP = board.pieces.find(p => p.id === e.id);
        const canonK = h => { const k1 = key(h.col, h.row), k2 = key(21 - h.col, 33 - h.row); return k1 < k2 ? k1 : k2; };
        alts.sort((a, b) => (hexDistance(selfP, a) - hexDistance(selfP, b)) || (canonK(a) < canonK(b) ? -1 : canonK(a) > canonK(b) ? 1 : 0) || (key(a.col, a.row) < key(b.col, b.row) ? -1 : 1));
        t = alts[0];
      } else after++;
    }
    reserved.add(key(t.col, t.row));
    finalMap.set(e.id, t); finalKinds[e.id] = e.kind;
  }
  return { map: finalMap, kinds: finalKinds, before, after };
}

// 意図層: ターン確定後の観測フック (recordComPasses から呼ばれる)。
// 囮の成立/フリー、仕上げ到達の到着、指定受け手の結果を見て、
// 次ターンの割当に効く状態 (昇格・反転) だけを書き換える。判定には触れない。
function intentPieceLabel(team, piece){
  const lane = perspLane(team, piece.col);
  return (lane === 'L' ? '左' : lane === 'R' ? '右' : '中央') + piece.position;
}
function updateIntentsAfterTurn(snapshot, events, finalPieces, turnStartHolderTeam){
  for(const team of ['home', 'away']){
    const st = INTENT_STATE[team];
    const assign = st.assign || {};
    const lines = []; // [優先度, 文]
    for(const pid of Object.keys(assign)){
      const kind = assign[pid];
      const piece = finalPieces.find(p => p.id === pid);
      if(!piece) continue;
      if(kind === 'decoy'){
        const near = finalPieces.some(e => e.team !== team && e.position !== 'GK' && hexDistance(e, piece) <= 2);
        if(near){ INTENT_STATS.decoyDragged++; lines.push([1, intentPieceLabel(team, piece) + '：囮 → 相手を引きつけ（成立）']); }
        else { INTENT_STATS.decoyFree++; st.promotedId = pid; st.promotedAge = 0; }
      } else if(kind === 'finish'){
        const d = team === 'home' ? piece.row : 33 - piece.row;
        if(events.some(e => e.type === 'SHOOT' && e.shooterId === pid)) lines.push([3, intentPieceLabel(team, piece) + '：仕上げ到達 → シュート']);
        else if(d >= 26){ INTENT_STATS.finishArrived++; lines.push([1, intentPieceLabel(team, piece) + '：仕上げ到達（ゴール前へ到達）']); }
      }
    }
    if(st.designatedId){
      if(events.some(e => e.type === 'PASS_CUT' && e.receiverId === st.designatedId)) st.nextDecoyId = st.designatedId;
      if(events.some(e => e.type === 'PASS_DELIVERED' && e.receiverId === st.designatedId)){
        INTENT_STATS.promotedReceived++;
        const dp = finalPieces.find(p => p.id === st.designatedId);
        if(dp) lines.push([2, intentPieceLabel(team, dp) + '：囮から受け手へ昇格 → パスを受けた']);
      }
      st.designatedId = null;
    }
    if(st.promotedId){ st.promotedAge = (st.promotedAge || 0) + 1; if(st.promotedAge >= 3){ st.promotedId = null; st.promotedAge = 0; } }
    lines.sort((a, b) => b[0] - a[0]);
    for(const [, text] of lines.slice(0, 2)) INTENT_NOTICES.push((team === 'away' ? '相手' : '自軍') + ' ' + text);
  }
}
// Extend a planned pass using only the pre-turn board. A runner may move
// into space on the final leg. Earlier receivers must stay available.
function extendRoute(board, team, ballSeq, locked, orders, previewOf, intentRec){
  if(ballSeq.length!==1 || ballSeq[0].type!=='pass') return;
  const pieces=board.pieces, dir=team==='home'?1:-1;
  const mine=pieces.filter(p=>p.team===team), foes=pieces.filter(p=>p.team!==team);
  const id=COM_STATE.managers[team], risk=managerOf(team)?.riskMul||1;
  const danger=buildZocMap(pieces,opp(team));
  const occupied=new Set(pieces.map(p=>key(p.col,p.row)));
  const depth=h=>team==='home'?h.row:33-h.row;
  let from=mine.find(p=>p.id===ballSeq[0].targetPieceId);
  // Each iteration consumes a different teammate, without a pass count cap.
  while(from && !inShootZone(from,team)){
    const line=getOffsideLine(foes,team==='away',from.row);
    let best=null, top=id==='cautious'?5:3;
    function consider(p,h,run){
      const gain=(h.row-from.row)*dir;
      if(gain<1 || hexDistance(from,h)>(run?throughRange(from):accuratePassRange(from)))return;
      if(run && (occupied.has(key(h.col,h.row)) || danger.has(key(h.col,h.row))))return;
      const path=hexLinePath(from,h);
      const marked=path.filter(c=>danger.has(key(c.col,c.row))).length;
      const central=Math.abs(h.col-10.5)<4;
      const switchWing=(from.col-10.5)*(h.col-10.5)<0;
      const space=Math.min(4,...foes.map(e=>hexDistance(e,h)));
      const style=id==='central'?(central?2:-1):
        id==='wide'?(depth(h)>=19?(central?3:-1):(central?-1:2)):
        id==='reverse'?(switchWing?2:0):
        id==='idealist'?gain*.3:
        id==='adapter'?space*.55:0;
      const score=gain+style+space*.55-marked*2*risk-(run?2*risk:0)
        +(inShootZone(h,team)&&!run?2:0);
      if(score>top){top=score;best={p,h,run}}
    }
    for(const p of mine){
      if(locked.has(p.id)||p.position==='GK'||(p.row-line)*dir>0)continue;
      consider(p,p,false);
      // Probe straight and diagonal runs within the player's movement range.
      const range=getMovementRange(p,false);
      for(let step=2;step<=range;step++)for(const dx of [-1,0,1]){
        const h={col:p.col+dx,row:p.row+dir*step};
        if(h.col<0||h.col>=COLS||h.row<0||h.row>=ROWS||hexDistance(p,h)>range)continue;
        consider(p,h,true);
      }
    }
    if(!best)break;
    const {p,h,run}=best, target={col:h.col,row:h.row};
    locked.add(p.id);
    intentRec[p.id]='receive';
    if(run){
      orders.push({type:'move',pieceId:p.id,target});
      ballSeq.push({type:'throughPass',pieceId:from.id,target});
      break;
    }
    ballSeq.push({type:'pass',pieceId:from.id,target,targetPieceId:p.id});
    if(previewOf(p)>=AI_PARAMS.shootThreshold-(traitOf(p)==='finisher'?5:0)){
      ballSeq.push({type:'shoot',pieceId:p.id,target:goalCoord(team)});
      break;
    }
    from=p;
  }
}
function generateAIOrders(board, team){
  const pieces = board.pieces;
  const intentRec = {}; const intentDest = [];
  const mine = pieces.filter(p=>p.team===team);
  const holder = pieces.find(p=>p.hasBall) || null;
  const atkDir = team==='home' ? 1 : -1;
  const orders = [], ballSeq = [];
  const locked = new Set();
  const mgr = managerOf(team);
  const effPressCount = Math.max(1, Math.min(4, AI_PARAMS.pressCount + (mgr ? mgr.pressDelta : 0)));
  let plan = null;
  const runnerMap = new Map();
  if(holder && holder.team===team){
    const pst = PLAN_STATE[team];
    if(!pst.plan) selectPlan(team, board);
    plan = pst.plan;
    if(plan){ plan.existedAtTurnStart = true; computeRunners(board, team, plan, holder, runnerMap); }
  }
  let designatedId = null;
  if(holder && holder.team === team && INTENT_STATE[team].promotedId){
    designatedId = INTENT_STATE[team].promotedId;
    INTENT_STATE[team].promotedId = null;
    INTENT_STATE[team].designatedId = designatedId;
  }
  if(holder && holder.team===team){
    const previewOf = p => inShootZone(p, team) ? previewShootProbability(pieces, { ...p, hasBall: true }) : -1;
    const myPreview = previewOf(holder);
    const myThresh = AI_PARAMS.shootThreshold - (traitOf(holder)==='finisher' ? 5 : 0);
    const range = accuratePassRange(holder);
    const cands = mine.filter(p=>p.id!==holder.id && hexDistance(holder, p) <= range);
    const riskW = traitOf(holder)==='fantasista' ? AI_PARAMS.riskWeight / 2 : AI_PARAMS.riskWeight;
    const pathZ1 = buildZocMap(pieces, opp(team));
    const pathZ2 = buildZoc2Map(pieces, opp(team));
    let best = null, bestScore = -Infinity, bestPreview = -1;
    let pick = null, pickScore = -Infinity, pickPreview = -1, pickProgress = 0;
    for(const c of cands){
      const progress = (c.row - holder.row) * atkDir;
      const risk = pieces.filter(e=>e.team!==team && hexDistance(e, c) <= 1).length;
      const rp = previewOf(c);
      const traitBonus = (traitOf(c)==='playmaker' ? 8 : 0) + (traitOf(c)==='finisher' ? 2 : 0);
      const rnd = Math.random()*AI_PARAMS.randomSpread;
      const score = progress*AI_PARAMS.progressWeight - risk*riskW + Math.max(0, rp)*AI_PARAMS.previewWeight + traitBonus + rnd;
      if(score > bestScore){ bestScore = score; best = c; bestPreview = rp; }
      const traitPick = (traitOf(c)==='playmaker' ? (risk >= 2 ? 4 : 8) : 0) + (traitOf(c)==='finisher' ? 2 : 0);
      let pScore;
      if(plan || mgr){
        const progW = AI_PARAMS.progressWeight * (mgr ? mgr.progressMul : 1) * PLAN_PARAMS.pickProgressMul + Math.min(PLAN_ESC_PARAMS.cap, Math.max(0, PLAN_STATE[team].seqLen - PLAN_ESC_PARAMS.start));
        pScore = progress*progW - risk*riskW*(mgr ? mgr.riskMul : 1) + Math.max(0, rp)*AI_PARAMS.previewWeight + traitPick + rnd;
        if(plan) pScore += planAdj(board, team, plan, holder, c, progress, risk, rp);
        pScore += widthBaseAdj(board, team, holder, c, progress);
        pScore += pathSafetyAdj(holder, c, pathZ1, pathZ2);
        pScore += deepClearAdj(team, holder, c, pathZ1, pathZ2);
        pScore += lineBreakAdj(team, holder, c);
        pScore += finalThirdAdj(team, c);
        if(COM_STATE.managers[team]==='wide' && Math.abs(holder.col-10.5)>=4
           && (team==='home'?holder.row:33-holder.row)>=18 && Math.abs(c.col-10.5)<4 && rp>=0){
          pScore+=9;
        }
        if(designatedId && c.id === designatedId) pScore += INTENT_PARAMS.matchBonus;
      } else pScore = score;
      if(pScore > pickScore){ pickScore = pScore; pick = c; pickPreview = rp; pickProgress = progress; }
    }
    best = pick; bestPreview = pickPreview;
    // 幅の土台・続: シュート圏の手前にいる保持者は、圏内へ踏み込むドリブルを
    // 横パスより優先する (圏内へ入って初めてシュートの目が生まれるため)。
    let zoneDribTarget = null;
    if(holder.position !== 'GK' && myPreview < myThresh){
      let bz = -Infinity;
      for(const h of reachableHexes(holder, true)){
        const probe = { ...holder, col: h.col, row: h.row, hasBall: true };
        if(!inShootZone(probe, team)) continue;
        const pv = previewShootProbability(pieces, probe);
        const gain = hexDistance(holder, goalCoord(team)) - hexDistance(h, goalCoord(team));
        const s = pv * 10 + gain + Math.random() * 0.9;
        if(s > bz){ bz = s; zoneDribTarget = h; }
      }
    }
    // 運ぶ判断: 中盤 (深さ11〜21) で最善のパスが横・後ろ向き (progress<=1) なら、
    // 前に空きがあるときはドリブルで運ぶ。運んだ分だけ次のパスの出発点が上がり、
    // 到達までに必要なパスの本数が減る。立て直し方針のときは運ばない。
    let carryTarget = null;
    const holderDepthC = team === 'home' ? holder.row : 33 - holder.row;
    if(CARRY_PARAMS.enabled && holder.position !== 'GK' && holderDepthC >= CARRY_PARAMS.minDepth && holderDepthC <= CARRY_PARAMS.maxDepth && pick && pickProgress <= CARRY_PARAMS.maxProg && !(plan && plan.phase === 'rebuild')){
      let bc = -Infinity;
      for(const h of reachableHexes(holder, true)){
        const gain = (h.row - holder.row) * atkDir;
        if(gain < CARRY_PARAMS.minGain) continue;
        const cong = pieces.filter(e => e.team !== team && hexDistance(e, h) <= 1).length;
        if(cong > CARRY_PARAMS.maxCong) continue;
        const s = gain * 3 - cong * 2 - hexDistance(h, goalCoord(team)) * 0.1 + Math.random() * 0.09;
        if(s > bc){ bc = s; carryTarget = h; }
      }
    }
    const passCond = best && bestScore > -2 && (myPreview < 0 || bestPreview > myPreview + 5 || bestScore > 6);
    const pickDeep = best ? ((team === 'home' ? best.row : 33 - best.row) >= 22) : false;
    if(myPreview >= myThresh){
      ballSeq.push({ pieceId: holder.id, type:'shoot', target: goalCoord(team) }); locked.add(holder.id);
    } else if(carryTarget){
      orders.push({ pieceId: holder.id, type:'dribble', target: carryTarget }); locked.add(holder.id);
    } else if(passCond && (pickDeep || !zoneDribTarget)){
      ballSeq.push({ pieceId: holder.id, type:'pass', target:{ col:best.col, row:best.row }, targetPieceId: best.id });
      locked.add(holder.id); locked.add(best.id);
      const recvThresh = AI_PARAMS.shootThreshold - (traitOf(best)==='finisher' ? 5 : 0);
      if(bestPreview >= recvThresh) ballSeq.push({ pieceId: best.id, type:'shoot', target: goalCoord(team) });
    } else if(zoneDribTarget){
      orders.push({ pieceId: holder.id, type:'dribble', target: zoneDribTarget }); locked.add(holder.id);
    } else if(passCond){
      ballSeq.push({ pieceId: holder.id, type:'pass', target:{ col:best.col, row:best.row }, targetPieceId: best.id });
      locked.add(holder.id); locked.add(best.id);
      const recvThresh = AI_PARAMS.shootThreshold - (traitOf(best)==='finisher' ? 5 : 0);
      if(bestPreview >= recvThresh) ballSeq.push({ pieceId: best.id, type:'shoot', target: goalCoord(team) });
    } else {
      const reach = reachableHexes(holder, true);
      let bt = null, bs = Infinity;
      for(const h of reach){ const s = hexDistance(h, goalCoord(team))*10 + (plan && plan.phase==='strike' && plan.target ? Math.abs((team==='home' ? h.col : 21 - h.col) - LANE_CENTER[plan.target]) * 3 : 0) + Math.random(); if(s<bs){ bs = s; bt = h; } }
      const dribbleGain = bt ? hexDistance(holder, goalCoord(team)) - hexDistance(bt, goalCoord(team)) : 0;
      const minGain = traitOf(holder)==='dribbler' ? 0 : 1;
      if(bt && dribbleGain + AI_PARAMS.dribbleBias >= minGain){ orders.push({ pieceId: holder.id, type:'dribble', target: bt }); locked.add(holder.id); }
      else if(myPreview >= 0){ ballSeq.push({ pieceId: holder.id, type:'shoot', target: goalCoord(team) }); locked.add(holder.id); }
      else if(best){ ballSeq.push({ pieceId: holder.id, type:'pass', target:{ col:best.col, row:best.row }, targetPieceId: best.id }); locked.add(holder.id); locked.add(best.id); }
      else locked.add(holder.id);
    }
    extendRoute(board,team,ballSeq,locked,orders,previewOf,intentRec);
  }
  if(holder && holder.team === team){ intentRec[holder.id] = 'carry'; const passOrd = ballSeq.find(o => o.type === 'pass' && o.targetPieceId); if(passOrd) intentRec[passOrd.targetPieceId] = 'receive'; }
  let coverIds0 = new Set();
  if(holder && holder.team === team && holder.position !== 'GK'){
    const depthOfP = p => team === 'home' ? p.row : 33 - p.row;
    coverIds0 = new Set(mine.filter(p => p.position !== 'GK' && !locked.has(p.id) && !runnerMap.has(p.id)).sort((a, b) => depthOfP(a) - depthOfP(b)).slice(0, 2).map(p => p.id));
  }
  let teamTargets = null;
  if(holder && holder.team === team && holder.position !== 'GK'){
    const passOrd2 = ballSeq.find(o => o.type === 'pass' && o.targetPieceId);
    const intentRes = assignIntents(board, team, plan, holder, runnerMap, locked, passOrd2 ? pieces.find(p => p.id === passOrd2.targetPieceId) : null);
    teamTargets = resolveTeamTargets(board, team, plan, holder, runnerMap, intentRes, locked);
    INTENT_STATE[team].assign = { ...teamTargets.kinds };
  } else INTENT_STATE[team].assign = {};
  const freeHex = board.freeBallHex;
  let freeChaser = null;
  if(freeHex && !holder) freeChaser = mine.reduce((a,b)=> hexDistance(a,freeHex) < hexDistance(b,freeHex) ? a : b);
  for(const p of mine){
    if(locked.has(p.id)) continue;
    let target = null;
    if(p.position==='GK'){
      intentRec[p.id] = 'gk';
      const ballColRaw = holder ? holder.col : (freeHex ? freeHex.col : null);
      const ballColP = ballColRaw === null ? 10 : (team === 'home' ? ballColRaw : 21 - ballColRaw);
      const gcP = Math.max(8, Math.min(12, ballColP));
      const gc = team === 'home' ? gcP : 21 - gcP, grow = team==='home' ? 1 : 32;
      if(p.col!==gc || p.row!==grow) target = stepToward(p, { col:gc, row:grow }, pieces, false);
    } else if(freeChaser && p.id===freeChaser.id){
      intentRec[p.id] = 'chase';
      target = (p.col===freeHex.col && p.row===freeHex.row) ? null : stepToward(p, freeHex, pieces, true);
    } else if(holder && holder.team===team){
      if(teamTargets && teamTargets.map.has(p.id)){ intentRec[p.id] = teamTargets.kinds[p.id]; target = stepToward(p, teamTargets.map.get(p.id), pieces, false); }
      else if(runnerMap.has(p.id)){ intentDest.push(runnerMap.get(p.id)); intentRec[p.id] = runnerRoleLabel(plan, p.id); target = stepToward(p, runnerMap.get(p.id), pieces, false); }
      else if(holder.position === 'GK'){ intentRec[p.id] = 'basic'; target = stepToward(p, { col: p.col, row: Math.max(0, Math.min(33, p.row + AI_PARAMS.lineStep*atkDir)) }, pieces, false); }
      else { const wt = computeWidthTarget(board, team, p, holder); intentDest.push(wt); intentRec[p.id] = classifyWidth(board, team, p, holder, coverIds0); target = stepToward(p, wt, pieces, false); }
    } else if(holder){
      const ownGoalRow = team==='home' ? 0 : 33;
      const holderDepth = Math.abs(holder.row - ownGoalRow);
      const pressers = holderDepth > AI_PARAMS.pressDepth ? [] : mine.filter(x=>x.position!=='GK' && !PLAN_STATE[team].returnPending.includes(x.id)).sort((a,b)=> (hexDistance(a,holder) - (traitOf(a)==='destroyer'?2:0)) - (hexDistance(b,holder) - (traitOf(b)==='destroyer'?2:0))).slice(0,effPressCount).map(x=>x.id);
      if(pressers.includes(p.id)){ intentRec[p.id] = 'press'; target = stepToward(p, holder, pieces, false); }
      else {
        intentRec[p.id] = 'line';
        const fbRow = Math.max(0, Math.min(33, p.row - AI_PARAMS.lineStep*atkDir));
        let tcol = p.col;
        if(mgr){
          let shift = 0;
          if(mgr.guardLane){
            // Wide teams still screen the goal. Central teams fan out against a wide ball.
            const centralBall=Math.abs(holder.col-10.5)<4;
            const protectMiddle=mgr.guardLane==='C' ? centralBall||holderDepth<=12
              : holderDepth<=16 && (centralBall||p.position==='DF');
            const gc=protectMiddle?LANE_CENTER.C:(p.col<=10?LANE_CENTER.L:LANE_CENTER.R);
            shift+=Math.max(-mgr.guardPull,Math.min(mgr.guardPull,gc-p.col));
          }
          const al = COM_STATE.alert[team];
          if(al && al.pull > 0){
            let ac;
            if(al.mode === 'reverse'){ const others = ['L','C','R'].filter(x => x !== al.lane).map(x => LANE_CENTER[x]); ac = Math.abs(others[0] - p.col) <= Math.abs(others[1] - p.col) ? others[0] : others[1]; }
            else ac = LANE_CENTER[al.lane];
            shift += Math.max(-al.pull, Math.min(al.pull, ac - p.col));
          }
          shift = Math.max(-5, Math.min(5, shift));
          tcol = Math.max(0, Math.min(21, Math.round(p.col + shift)));
        }
        target = stepToward(p, { col: tcol, row: fbRow }, pieces, false);
      }
    }
    if(target && (target.col!==p.col || target.row!==p.row)) orders.push({ pieceId: p.id, type:'move', target });
  }
  if(holder && holder.team!==team) PLAN_STATE[team].returnPending = [];
  if(teamTargets) flushIntentRecords(board, team, intentRec, teamTargets.before, teamTargets.after);
  else { const c = countCollDests(intentDest); flushIntentRecords(board, team, intentRec, c, c); }
  return [...orders, ...ballSeq];
}
/*ENGINE-END*/

;

'use strict';
// 本番のコマ画像 (public/assets/pieces) を 128px に縮小して埋め込み。
// 試遊サーバは index.html しか配信しないため、外部ファイル参照ではなくデータURIにする。
const PIECE_IMGS = {};

;

'use strict';
// ============================================================
// UI: 本番 FootballChess の流儀 (ヘッダー/ガイド/盤面/行動/金の確定)
// ピッチは縦向き (自軍ゴール下・相手ゴール上)
// ============================================================
const phone=matchMedia('(max-width: 760px), (max-height: 540px) and (orientation: landscape)');
const HS = 11, BW = 379, BH = 672;
const cx = col => HS + 16.5 * col;
const cyRaw = (col, row) => HS * Math.sqrt(3) * (row + 0.5 * (col & 1)) + HS;
const cy = (col, row) => BH - cyRaw(col, row);
const svgNS = 'http://www.w3.org/2000/svg';
function el(name, attrs, parent){ const e = document.createElementNS(svgNS, name); for(const k in attrs) e.setAttribute(k, attrs[k]); if(parent) parent.appendChild(e); return e; }
function hexPoints(c, r){ const x = cx(c), y = cy(c, r), pts = []; for(let i=0;i<6;i++){ const a = Math.PI/180 * (60*i); pts.push((x + HS*Math.cos(a)).toFixed(1) + ',' + (y + HS*Math.sin(a)).toFixed(1)); } return pts.join(' '); }
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// ============================================================
// サウンド: 本番 SoundManager.ts の移植 (WebAudio合成・外部ファイル不要)
// ============================================================
const AMBIENCE_GAIN = 0.055;
const SOUND_DEFS = {
  whistle_start:  { type: 'sine', freq: 2200, duration: 0.3, gain: 0.3 },
  whistle_end:    { type: 'sine', freq: 2200, duration: 0.8, gain: 0.3 },
  goal:           { type: 'noise', duration: 1.0, gain: 0.25 },
  shoot:          { type: 'triangle', freq: 300, duration: 0.15, gain: 0.4 },
  pass:           { type: 'sine', freq: 600, duration: 0.1, gain: 0.2 },
  tackle:         { type: 'square', freq: 150, duration: 0.15, gain: 0.3 },
  foul:           { type: 'sine', freq: 1800, duration: 0.4, gain: 0.25 },
  card:           { type: 'sawtooth', freq: 800, duration: 0.2, gain: 0.2 },
  click:          { type: 'sine', freq: 1000, duration: 0.05, gain: 0.15 },
  turn_confirm:   { type: 'sine', freq: 880, duration: 0.15, gain: 0.2 },
  timer_warning:  { type: 'square', freq: 1200, duration: 0.3, gain: 0.3 },
  pk_goal:        { type: 'noise', duration: 0.5, gain: 0.2 },
  pk_save:        { type: 'triangle', freq: 400, duration: 0.3, gain: 0.25 },
};
class SoundManager {
  constructor(){ this.ctx = null; this.enabled = true; this.volume = 0.8; this.bgmEnabled = true; this.ambience = null; }
  getCtx(){ if(!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)(); if(this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
  setEnabled(e){ this.enabled = e; }
  setVolume(vol){ this.volume = Math.max(0, Math.min(1, vol / 100)); if(this.ambience && this.ctx) this.ambience.gain.gain.setTargetAtTime(AMBIENCE_GAIN * this.volume, this.ctx.currentTime, 0.1); }
  setBgmEnabled(e){ this.bgmEnabled = e; if(!e) this.stopAmbience(); }
  startAmbience(){
    if(!this.bgmEnabled || this.ambience) return;
    try {
      const ctx = this.getCtx();
      const dur = 6;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for(let i = 0; i < data.length; i++){
        const sway = 0.6 + 0.4 * Math.sin((Math.PI * i) / data.length) ** 2;
        data[i] = (Math.random() * 2 - 1) * sway;
      }
      const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
      const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 550; band.Q.value = 0.4;
      const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 1600;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, AMBIENCE_GAIN * this.volume), ctx.currentTime + 1.2);
      src.connect(band); band.connect(low); low.connect(gain); gain.connect(ctx.destination);
      src.start();
      this.ambience = { src, gain };
    } catch(e) { /* Audio not available */ }
  }
  stopAmbience(){
    if(!this.ambience || !this.ctx) return;
    const { src, gain } = this.ambience;
    this.ambience = null;
    try { const t = this.ctx.currentTime; gain.gain.setTargetAtTime(0.001, t, 0.25); src.stop(t + 1); } catch(e) { /* ignore */ }
  }
  playGoalCelebration(durationSec = 2.4, delaySec = 0.32){
    if(!this.enabled) return;
    try {
      const ctx = this.getCtx();
      const t = ctx.currentTime + delaySec;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * durationSec), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for(let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.35;
      const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 2600;
      const gain = ctx.createGain();
      const peak = 0.4 * this.volume;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.18);
      gain.gain.setValueAtTime(peak, t + durationSec * 0.5);
      gain.gain.exponentialRampToValueAtTime(0.001, t + durationSec);
      src.connect(band); band.connect(low); low.connect(gain); gain.connect(ctx.destination);
      src.start(t); src.stop(t + durationSec);
    } catch(e) { /* Audio not available */ }
  }
  play(id){
    if(!this.enabled) return;
    const def = SOUND_DEFS[id];
    if(!def) return;
    try {
      const ctx = this.getCtx();
      const gain = ctx.createGain();
      gain.gain.value = (def.gain ?? 0.2) * this.volume;
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + def.duration);
      if(def.type === 'noise'){
        const bufferSize = Math.floor(ctx.sampleRate * def.duration);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for(let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource(); src.buffer = buffer;
        src.connect(gain); src.start(); src.stop(ctx.currentTime + def.duration);
      } else {
        const osc = ctx.createOscillator();
        osc.type = def.type;
        osc.frequency.value = def.freq ?? 440;
        osc.connect(gain); osc.start(); osc.stop(ctx.currentTime + def.duration);
      }
    } catch(e) { /* Audio not available */ }
  }
}
const SND = new SoundManager();
document.addEventListener('pointerdown', () => { if(S && S.phase !== 'ended') SND.startAmbience(); });

// ============================================================
// カメラ: 本番の流儀 (大きな盤面 + パン/ズーム + 選択時の自動フォーカス)
// 内部座標は変えず、SVGの viewBox だけを動かす
// ============================================================
const CAM = { x: 0, y: 0, w: BW };
let camAnim = null, camMoved = false;
function applyCam(){ $('board').setAttribute('viewBox', `${CAM.x} ${CAM.y} ${CAM.w} ${CAM.w * BH / BW}`); anchorActions(); }
function clampCam(){ const h = CAM.w * BH / BW; CAM.x = Math.max(0, Math.min(BW - CAM.w, CAM.x)); CAM.y = Math.max(0, Math.min(BH - h, CAM.y)); }
function setCam(x, y, w, animate = true){
  w = Math.max(90, Math.min(BW, w));
  const h = w * BH / BW;
  x = Math.max(0, Math.min(BW - w, x)); y = Math.max(0, Math.min(BH - h, y));
  if(camAnim) cancelAnimationFrame(camAnim);
  if(!animate){ CAM.x = x; CAM.y = y; CAM.w = w; applyCam(); return; }
  const from = { x: CAM.x, y: CAM.y, w: CAM.w }, to = { x, y, w };
  const t0 = performance.now(), dur = 450;
  const step = now => { let t = (now - t0) / dur; if(t > 1) t = 1; const e = 1 - Math.pow(1 - t, 3);
    CAM.x = from.x + (to.x - from.x) * e; CAM.y = from.y + (to.y - from.y) * e; CAM.w = from.w + (to.w - from.w) * e; applyCam();
    if(t < 1) camAnim = requestAnimationFrame(step); else camAnim = null; };
  camAnim = requestAnimationFrame(step);
}
function zoomAt(pt, newW){
  newW = Math.max(90, Math.min(BW, newW));
  const oldW = CAM.w, oldH = oldW * BH / BW;
  const fx = (pt.x - CAM.x) / oldW, fy = (pt.y - CAM.y) / oldH;
  CAM.w = newW;
  CAM.x = pt.x - fx * newW; CAM.y = pt.y - fy * (newW * BH / BW);
  clampCam(); applyCam();
}
function focusHex(col, row, w = 165){
  const h = w * BH / BW;
  setCam(cx(col) - w / 2, cy(col, row) - h / 2, w, true);
}
function camReset(animate = true){ setCam(0, 0, BW, animate); }
function maybeFocus(id){
  if(!phone.matches && window.innerWidth > 900) return;
  const p = pieceById(id);
  if(p) focusHex(p.col,p.row,Math.min(CAM.w,phone.matches?190:165));
}
function svgPoint(clientX, clientY){
  const svg = $('board');
  const pt = svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
{
  const svg = $('board');
  const pointers = new Map();
  let dragStart = null, pinchStart = null;
  svg.addEventListener('pointerdown', e => {
    if(camAnim)cancelAnimationFrame(camAnim);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if(pointers.size === 1){ dragStart = { x: e.clientX, y: e.clientY, cam: { x: CAM.x, y: CAM.y } }; camMoved = false; }
    if(pointers.size === 2){ const [a, b] = [...pointers.values()]; pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), w: CAM.w, point:svgPoint((a.x+b.x)/2,(a.y+b.y)/2) };camMoved=true; dragStart = null; }
  });
  window.addEventListener('pointermove', e => {
    if(!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if(pinchStart && pointers.size === 2){
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if(d>0){
        const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
        zoomAt(svgPoint(x,y),pinchStart.w*pinchStart.d/d);
        const mid=svgPoint(x,y);
        CAM.x+=pinchStart.point.x-mid.x; CAM.y+=pinchStart.point.y-mid.y;
        clampCam();applyCam();
      }
      camMoved = true;
      return;
    }
    if(dragStart){
      const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
      if(Math.abs(dx) + Math.abs(dy) > 7) camMoved = true;
      if(camMoved){
        const from=svgPoint(dragStart.x,dragStart.y),to=svgPoint(e.clientX,e.clientY);
        CAM.x=dragStart.cam.x+from.x-to.x;
        CAM.y=dragStart.cam.y+from.y-to.y;
        clampCam(); applyCam();
      }
    }
  });
  const endPointer = e => {
    pointers.delete(e.pointerId);
    if(pointers.size < 2) pinchStart = null;
    if(pointers.size===1 && camMoved){
      const point=[...pointers.values()][0];
      dragStart={...point,cam:{x:CAM.x,y:CAM.y}};
    }
    if(pointers.size === 0) dragStart = null;
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  svg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(svgPoint(e.clientX, e.clientY), CAM.w * (e.deltaY > 0 ? 1.15 : 0.87)); }, { passive: false });
}

// ============================================================
// 式典: 本番 CeremonyLayer / GoalCeremony の流儀
// KICK OFF 2500ms / HALF TIME 3000ms / SECOND HALF 1500ms / GOAL 2600ms
// ============================================================
function ceremonyText(main, sub, score, totalMs, anim){
  return new Promise(res => {
    const cer = $('ceremony');
    cer.innerHTML = '<div class="backdrop"></div><div class="ctext"><div class="cmain"></div><div class="csub"></div><div class="cscore"></div></div>';
    cer.style.display = 'flex';
    requestAnimationFrame(() => cer.classList.add('on'));
    const mainEl = cer.querySelector('.cmain');
    mainEl.textContent = main;
    if(main === 'HALF TIME') mainEl.style.color = '#FFD700';
    cer.querySelector('.csub').textContent = sub || '';
    cer.querySelector('.cscore').textContent = score || '';
    if(anim === 'cutin'){
      mainEl.style.animation = 'cerCutIn 250ms cubic-bezier(0.16,1,0.3,1) both';
      setTimeout(() => { mainEl.style.animation = 'cerCutOut 200ms cubic-bezier(0.7,0,0.84,0) both'; }, Math.max(300, totalMs - 450));
    } else {
      const wrap = cer.querySelector('.ctext');
      wrap.style.animation = 'cerScaleIn 600ms ease-out both';
      if(anim === 'scaleShake') mainEl.style.animation = 'cerShake 500ms ease-out 600ms both';
    }
    setTimeout(() => { cer.style.display = 'none'; cer.classList.remove('on'); cer.innerHTML = ''; res(); }, totalMs);
  });
}
const GOAL_PALETTES = {
  home: { main: '#2e7dff', hi: '#9cc4ff', bandA: '#143a8a', confetti: ['#2e7dff', '#9cc4ff', '#ffffff', '#ffd24a'] },
  away: { main: '#ff3d3d', hi: '#ffb3a6', bandA: '#7e1410', confetti: ['#ff3d3d', '#ffb3a6', '#ffffff', '#ffd24a'] },
};
function goalCeremony(team){
  return new Promise(res => {
    const pal = GOAL_PALETTES[team];
    const cer = $('ceremony');
    cer.innerHTML = '<div class="backdrop"></div><div class="flash"></div><div class="band"></div><div class="ctext"><div class="cmain">GOOAL!</div><div class="cscore"></div></div>';
    cer.style.display = 'flex';
    cer.querySelector('.backdrop').style.background = 'radial-gradient(ellipse 90% 55% at 50% 45%, transparent 26%, rgba(2,4,7,.82) 100%)';
    requestAnimationFrame(() => cer.classList.add('on'));
    const flash = cer.querySelector('.flash');
    flash.style.background = pal.hi;
    flash.style.animation = 'gcFlash .55s ease-out 320ms both';
    const band = cer.querySelector('.band');
    band.style.background = `linear-gradient(100deg, transparent 0%, ${pal.bandA} 12%, ${pal.main} 50%, ${pal.bandA} 88%, transparent 100%)`;
    band.style.boxShadow = `0 0 60px ${pal.main}aa`;
    band.style.animation = 'gcBandIn .28s cubic-bezier(.2,.9,.2,1) 320ms both';
    const mainEl = cer.querySelector('.cmain');
    mainEl.style.fontStyle = 'italic';
    mainEl.style.textShadow = `0 0 26px ${pal.hi}, 4px 4px 0 #06090c, 8px 8px 0 rgba(0,0,0,.35)`;
    mainEl.style.animation = 'gcSlam .42s cubic-bezier(.15,1.6,.3,1) 390ms both';
    const sc = cer.querySelector('.cscore');
    sc.textContent = 'HOME ' + S.scoreH + ' - ' + S.scoreA + ' AWAY';
    sc.style.opacity = '0';
    sc.style.animation = 'cerFadeIn .3s ease-out 620ms both';
    for(let i = 0; i < 90; i++){
      const c = document.createElement('div');
      c.className = 'confetti';
      c.style.left = (8 + Math.random() * 84) + '%';
      c.style.background = pal.confetti[i % pal.confetti.length];
      cer.appendChild(c);
      const dx = (Math.random() - 0.5) * 160;
      c.animate([
        { transform: 'translate(0,-30px) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx}px, 105vh) rotate(${540 + Math.random() * 540}deg)`, opacity: 0.9 },
      ], { duration: 1700 + Math.random() * 1100, delay: 420 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' });
    }
    SND.play('goal');
    SND.playGoalCelebration(2.4, 0.32);
    setTimeout(() => { cer.style.display = 'none'; cer.classList.remove('on'); cer.innerHTML = ''; res(); }, 2600);
  });
}
function showShootInfo(e){
  const r = e.result;
  let h = '<b>シュート判定の内訳</b>';
  h += judgeLine('ブロック', r.blockCheck, 'ブロックされた', 'ブロックされず');
  h += judgeLine('GKセービング', r.savingCheck, 'セーブされた', 'セーブされず');
  if(r.catchCheck) h += judgeLine('GKキャッチ', r.catchCheck, 'キャッチ', 'はじいた（CK）');
  h += judgeLine('シュート成功', r.shootSuccessCheck, 'ゴール', '枠外');
  h += '<div class="judge">結果：<b>' + ({ goal: 'GOAL!!', blocked: 'ブロック', saved_catch: 'GKキャッチ', saved_ck: 'セーブ（CKへ）', missed: '枠外（ゴールキックへ）' })[r.outcome] + '</b></div>';
  const box = $('shootInfo');
  box.innerHTML = h;
  box.style.display = 'block';
}

const label = p => (p.team==='home' ? '白' : '黒') + p.position + '★' + p.cost;

let S = null; let activeShape=null;
function newMatchState(){
  const full = true;


  const half1 = full ? 60 : 5;
  const total = half1 + (full ? 60 : 5);
  const kickoff = Math.random() < 0.5 ? 'home' : 'away';
  return { board: freshBoard(kickoff), turn: 1, half1Turns: half1, totalTurns: total, full,
    scoreH: 0, scoreA: 0, firstKickoff: kickoff, phase: 'input',
    selectedId: null, mode: null, ops: [], orders: new Map(), ballSeq: [], locked: new Set(),
    displayHolder: null, displayFreeHex: null, lastReplay: null, replayDirty: true };
}
const pieceById = id => S.board.pieces.find(p=>p.id===id);
const realHolder = () => S.board.pieces.find(p=>p.hasBall) || null;
function orderedSet(){ const s = new Set([...S.orders.keys()]); for(const o of S.ballSeq) s.add(o.pieceId); return s; }
const isOrdered = id => orderedSet().has(id);

function rebuildInput(){
  S.orders = new Map(); S.ballSeq = []; S.locked = new Set();
  const rh = realHolder();
  S.displayHolder = rh ? rh.id : null;
  S.displayFreeHex = S.board.freeBallHex || null;
  for(const op of S.ops){
    if(op.type==='move' || op.type==='dribble'){ S.orders.set(op.pieceId, { pieceId: op.pieceId, type: op.type, target: op.target }); }
    else if(op.type==='pass'){
      const recv = pieceById(op.targetPieceId);
      S.ballSeq.push({ pieceId: op.pieceId, type: 'pass', targetPieceId: op.targetPieceId, target: recv ? { col: recv.col, row: recv.row } : null });
      S.orders.delete(op.pieceId);
      S.displayHolder = op.targetPieceId; S.displayFreeHex = null;
    }
    else if(op.type==='throughPass'){
      S.ballSeq.push({ pieceId: op.pieceId, type: 'throughPass', target: op.target });
      S.orders.delete(op.pieceId);
      S.displayHolder = null; S.displayFreeHex = op.target;
    }
    else if(op.type==='shoot'){
      S.ballSeq.push({ pieceId: op.pieceId, type: 'shoot', target: goalCoord('home') });
      S.orders.delete(op.pieceId);
    }
  }
  for(const o of [...S.orders.values(), ...S.ballSeq]) S.locked.add(o.pieceId);
}
function resetInput(){ chainPass=false;$('pickChain').setAttribute('aria-pressed','false'); S.ops = []; S.selectedId = null; S.mode = null; rebuildInput(); }

// ---------- 盤面描画 ----------
let gHex, gHl, gArrows, gTrails, gFree, gPieces, gBursts, gFly, gShootPrev, ballShadow = null, pieceEls = new Map();
const pieceLastPos = new Map();
function buildBoard(){
  const svg = $('board'); svg.innerHTML = ''; pieceEls = new Map(); pieceLastPos.clear();
  svg.innerHTML=gradients; gHex = el('g', {class:'grass'}, svg);
  const zoneFill = { DG:'#14532d', D:'#166534', MD:'#15803d', MA:'#15803d', A:'#166534', F:'#14532d' };
  for(let c=0;c<COLS;c++) for(let r=0;r<ROWS;r++){
    el('polygon', { points: hexPoints(c,r), fill: zoneFill[zoneOf({col:c,row:r})], stroke: 'rgba(255,255,255,0.07)', 'stroke-width': 0.6 }, gHex);
  }
  // PA・ハーフライン・ゴール
  const lineAttrs = { stroke: 'rgba(255,255,255,0.4)', 'stroke-width': 1.4, fill: 'none' };
  el('rect', { x: cx(4)-HS, y: cy(17,33)-HS, width: cx(17)-cx(4)+2*HS, height: cy(17,28)-cy(17,33)+2*HS, ...lineAttrs }, gHex);
  el('rect', { x: cx(4)-HS, y: cy(17,5)-HS, width: cx(17)-cx(4)+2*HS, height: cy(17,0)-cy(17,5)+2*HS, ...lineAttrs }, gHex);
  el('line', { x1: 4, y1: BH/2, x2: BW-4, y2: BH/2, stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 1.4 }, gHex);
  el('rect', { x: cx(9)-4, y: 1, width: cx(11)-cx(9)+8, height: 9, fill: '#d4af37' }, gHex);
  el('rect', { x: cx(9)-4, y: BH-10, width: cx(11)-cx(9)+8, height: 9, fill: '#d4af37' }, gHex);
  gHl = el('g', {}, svg); gArrows = el('g', {}, svg); gTrails = el('g', {}, svg); gFree = el('g', {}, svg); gPieces = el('g', {}, svg); gBursts = el('g', {}, svg);
  ballShadow = el('ellipse', { rx: 7.5, ry: 2.8, fill: '#000', opacity: 0 }, svg);
  gFly = el('g', { id:'flyBall', opacity: 0 }, svg);
  el('circle', { r: 7, fill: '#fff', stroke: '#222', 'stroke-width': 1.4 }, gFly);
  el('circle', { r: 2.2, fill: '#222' }, gFly);
  gShootPrev = el('g', {}, svg);
  // クリック層
  const gClick = el('g', {}, svg);
  for(let c=0;c<COLS;c++) for(let r=0;r<ROWS;r++){
    const p = el('polygon', { points: hexPoints(c,r), fill: 'transparent' }, gClick);
    p.addEventListener('click', () => onHexTap(c, r));
  }
}
function offsetsFor(pieces){
  const byHex = new Map();
  for(const p of pieces){ const k = key(p.col, p.row); if(!byHex.has(k)) byHex.set(k, []); byHex.get(k).push(p.id); }
  const off = new Map();
  for(const [, ids] of byHex){
    if(ids.length === 1) off.set(ids[0], [0,0]);
    else if(ids.length === 2){ off.set(ids[0], [-7,0]); off.set(ids[1], [7,0]); }
    else ids.forEach((id, i) => { const a = 2*Math.PI*i/ids.length; off.set(id, [Math.cos(a)*9, Math.sin(a)*9]); });
  }
  return off;
}
function drawPieces(pieces, holderId, freeHex){
  const off = offsetsFor(pieces);
  const seen = new Set();
  for(const p of pieces){
    seen.add(p.id);
    let g = pieceEls.get(p.id);
    if(!g){
      g = el('g', { class: 'pieceG' }, gPieces);
      const white=p.team==='home';
      el('circle',{r:10,fill:white?'url(#cream)':'url(#oak)',stroke:'#af9059','stroke-width':0.6},g);
      el('text',{transform:'rotate(-90)',y:4,'text-anchor':'middle',fill:white?'#251509':'#fff4dc','font-size':12},g).textContent=Number(p.id.slice(1));
      el('circle', { class:'pulseRing', r: 21, fill:'none', stroke:'rgba(255,255,255,0.45)', 'stroke-width': 1.6, opacity: 0 }, g);
      const ring = el('circle', { class:'selRing', r: 12, fill:'none', stroke:'#facc15', 'stroke-width': 2.4, opacity: 0 }, g);
      const ball = el('g', { class:'ballMark', opacity: 0 }, g);
      el('circle', { cx: 13, cy: 13, r: 6, fill:'#fff', stroke:'#222', 'stroke-width': 1.2 }, ball);
      el('circle', { cx: 13, cy: 13, r: 1.8, fill:'#222' }, ball);
      const badge = el('g', { class:'ordBadge', opacity: 0 }, g);
      el('circle', { cx: -13, cy: 13, r: 6.5, fill: '#888', stroke: '#111', 'stroke-width': 1 }, badge);
      const bt = el('text', { x: -13, y: 16.5, 'text-anchor':'middle', fill:'#fff', 'font-size': 9, 'font-weight': 900, class: 'badgeGlyph' }, badge); bt.textContent = '✓';
      pieceEls.set(p.id, g);
      g.addEventListener('click', ev => { ev.stopPropagation(); onPieceTap(p.id); });
    }
    const [ox, oy] = off.get(p.id) || [0,0];
    const tx = cx(p.col) + ox, ty = cy(p.col, p.row) + oy;
    // 本番の距離連動: 3ms/px (本番盤面1035px幅換算 = テスト盤面では約8.19ms/px), 下限300ms・上限800ms
    const last = pieceLastPos.get(p.id);
    let moveDur = 0;
    if(last){ const dpx = Math.hypot(tx - last[0], ty - last[1]); if(dpx > 0.5) moveDur = Math.max(300, Math.min(800, Math.round(dpx * 8.19))); }
    g.style.transition = moveDur ? `transform ${moveDur}ms ease-in-out` : 'none';
    g.setAttribute('transform', `translate(${tx},${ty})`);
    pieceLastPos.set(p.id, [tx, ty]);
    g.querySelector('.ballMark').setAttribute('opacity', holderId === p.id ? 1 : 0);
    const ordered = S && S.phase==='input' && p.team==='home' && isOrdered(p.id);
    const badge = g.querySelector('.ordBadge');
    badge.setAttribute('opacity', ordered ? 1 : 0);
    if(ordered){ const o = orderOf(p.id); badge.querySelector('circle').setAttribute('fill', o ? BADGE_COLORS[o.type] || '#888' : '#888'); const bt = badge.querySelector('.badgeGlyph'); if(bt && o) bt.textContent = BADGE_GLYPHS[o.type] || '✓'; }
    const ring = g.querySelector('.selRing');
    ring.setAttribute('opacity', S && S.selectedId === p.id ? 1 : 0);
    const pring = g.querySelector('.pulseRing');
    const showPulse = !!(S && S.phase==='input' && p.team==='home' && !isOrdered(p.id) && S.selectedId !== p.id);
    pring.setAttribute('opacity', showPulse ? 1 : 0);
    pring.classList.toggle('breatheRing', showPulse);
  }
  // シュート成功率プレビュー: 保持中は盤面の保持コマ近くに常時表示 (本番の流儀)
  if(gShootPrev){
    gShootPrev.innerHTML = '';
    if(S && S.phase === 'input' && holderId){
      const hp = S.board.pieces.find(p=>p.id===holderId);
      const dp = pieces.find(p=>p.id===holderId);
      if(hp && dp && inShootZone(hp, hp.team)){
        const prob = previewShootProbability(S.board.pieces, hp);
        const [ox2, oy2] = off.get(dp.id) || [0,0];
        const g = el('g', { transform: `translate(${cx(dp.col)+ox2},${cy(dp.col, dp.row)+oy2 - 32})` }, gShootPrev);
        el('rect', { x: -54, y: -11, width: 108, height: 20, rx: 9, fill: 'rgba(0,0,0,0.72)', stroke: '#f5d76e', 'stroke-width': 1 }, g);
        const t = el('text', { y: 4.5, 'text-anchor': 'middle', fill: '#ffe9a8', 'font-size': 10.5, 'font-weight': 800 }, g);
        t.textContent = 'シュート成功率 ' + prob + '%';
      }
    }
  }
  gFree.innerHTML = '';
  if(freeHex){
    const g = el('g', { transform: `translate(${cx(freeHex.col)},${cy(freeHex.col,freeHex.row)})` }, gFree);
    el('circle', { r: 8, fill:'#fff', stroke:'#d4af37', 'stroke-width': 2.4 }, g);
    const t = el('text', { y: -12, 'text-anchor':'middle', fill:'#f5d76e', 'font-size': 9, 'font-weight': 900 }, g); t.textContent = 'FREE';
  }
}
function orderOf(id){ return S.orders.get(id) || S.ballSeq.find(o=>o.pieceId===id) || null; }
function orderColor(type){ return { move:'#51d88a', dribble:'#51d88a', pass:'#3d9bff', throughPass:'#39d5e8', shoot:'#ff5a5a' }[type] || '#888'; }
// 本番 PieceIcon の命令バッジ (色と字形)
const BADGE_COLORS = { move:'#44aa44', dribble:'#44aa44', pass:'#4488cc', throughPass:'#00cccc', shoot:'#cc4444' };
const BADGE_GLYPHS = { move:'→', dribble:'→', pass:'⚽', throughPass:'⇝', shoot:'🥅' };
// 本番 pieceAssetPath のランク対応 (コスト→ファイル名帯)
const RANK_BAND = { '1':'cost1', '1.5':'cost1plus', '2':'cost2', '2.5':'cost2plus', '3':'ss' };
function pieceImgSrc(p){
  const band = RANK_BAND[String(p.cost)] || 'cost1';
  const k = (p.team==='home' ? 'ally' : 'enemy') + '_' + p.position.toLowerCase() + '_' + band;
  return (typeof PIECE_IMGS !== 'undefined' && PIECE_IMGS[k]) || null;
}
function predictedStop(piece, target, isDrib){
  const range = getMovementRange(piece, isDrib);
  const path = hexLinePath(piece, target, range).filter(isValidHex);
  const eZoc = buildZocMap(S.board.pieces, opp(piece.team));
  let stop = { col: piece.col, row: piece.row }, stopped = false;
  for(const h of path){ if(eZoc.has(key(h.col,h.row))){ stop = h; stopped = true; break; } stop = h; }
  return { stop, stopped };
}
function drawHighlights(){
  gHl.innerHTML = ''; gArrows.innerHTML = '';
  if(S.phase !== 'input' || !S.selectedId) { drawArrows(); return; }
  const sel = pieceById(S.selectedId);
  if(!sel || sel.team !== 'home' || isOrdered(sel.id)){ drawArrows(); return; }
  const eZoc = buildZocMap(S.board.pieces, 'away');
  if(S.mode === 'pass' && sel.id === S.displayHolder){
    const range = accuratePassRange(sel);
    for(const mate of S.board.pieces){
      if(mate.team!=='home' || mate.id===sel.id) continue;
      if(hexDistance(sel, mate) > range) continue;
      el('circle', { cx: cx(mate.col), cy: cy(mate.col, mate.row), r: 17, fill: 'none', stroke: '#3d9bff', 'stroke-width': 3 }, gHl);
    }
    const occupied = new Set(S.board.pieces.map(p=>key(p.col,p.row)));
    for(let c=0;c<COLS;c++) for(let r=0;r<ROWS;r++){
      const h = { col:c, row:r };
      const gap=hexDistance(sel,h)-range; if(hexDistance(sel,h)>throughRange(sel)||occupied.has(key(c,r)))continue;
      if(shotCell(sel,h))continue;
      el('polygon', { points: hexPoints(c,r), fill: gap>0?'#cc9b4255':'rgba(57,213,232,0.3)', stroke:gap>0?'#efc275':'none','stroke-dasharray':gap===2?'3 2':'none' }, gHl);
    }
    if(inShootZone(sel, 'home')){
      for(let c=7;c<=14;c++) for(let r=31;r<=33;r++) el('polygon', { points: hexPoints(c,r), fill: 'rgba(255,90,90,0.35)' }, gHl);
    }
  } else if(sel.id === S.displayHolder ? S.mode === 'dribble' : true){
    const isDrib = sel.id === (realHolder() || {}).id;
    for(const h of reachableHexes(sel, isDrib)){
      const inZoc = eZoc.has(key(h.col, h.row));
      el('polygon', { points: hexPoints(h.col, h.row), fill: 'rgba(250,204,21,0.33)', stroke: inZoc ? '#ff9f2e' : 'none', 'stroke-width': inZoc ? 2 : 0 }, gHl);
    }
  }
  drawArrows();
}
function drawArrows(){
  gArrows.innerHTML = '';
  if(S.phase !== 'input') return;
  const all = [...S.orders.values(), ...S.ballSeq];
  for(const o of all){
    const p = pieceById(o.pieceId); if(!p) continue;
    let to = o.target;
    if(o.type === 'pass'){ const r = pieceById(o.targetPieceId); if(r) to = { col: r.col, row: r.row }; }
    if(!to) continue;
    el('line', { x1: cx(p.col), y1: cy(p.col, p.row), x2: cx(to.col), y2: cy(to.col, to.row), stroke: orderColor(o.type), 'stroke-width': 2.6, 'stroke-dasharray': '5 4', opacity: 0.9 }, gArrows);
    el('circle', { cx: cx(to.col), cy: cy(to.col, to.row), r: 4, fill: orderColor(o.type) }, gArrows);
  }
}
// ---------- 入力 ----------
let chainPass=false;
function receivePass(id){
  S.selectedId=id;
  S.mode=phone.matches&&chainPass?'pass':null;
  renderAll();maybeFocus(id);
}
function onPieceTap(id){if(watching)return;
  if(camMoved) return;
  if(!S || S.phase !== 'input') return;
  const p = pieceById(id); if(!p) return;
  SND.play('click');
  const sel = S.selectedId ? pieceById(S.selectedId) : null;
  if(S.mode === 'pass' && sel && sel.id === S.displayHolder && p.team === 'home' && p.id !== sel.id && hexDistance(sel, p) <= accuratePassRange(sel)){
    addOp({ type:'pass', pieceId: sel.id, targetPieceId: p.id });
    receivePass(p.id); return;
  }
  if(phone.matches && S.mode==='pass' && sel && p.id!==sel.id){
    $('guide').textContent=p.team==='home'?'届きません。「受け手」から選択':'相手の選手です。味方を選択';
    return;
  }
  S.selectedId = id; S.mode = null; renderAll(); maybeFocus(id);
}
function onHexTap(c, r){if(watching)return;
  if(camMoved) return;
  if(!S || S.phase !== 'input') return;
  SND.play('click');
  const hex = { col: c, row: r };
  const atHex = S.board.pieces.filter(p=>p.col===c && p.row===r);
  const own = atHex.find(p=>p.team==='home');
  const sel = S.selectedId ? pieceById(S.selectedId) : null;
  // パスモード
  if(S.mode === 'pass' && sel && sel.id === S.displayHolder){
    const range = accuratePassRange(sel);
    if(own && own.id !== sel.id && hexDistance(sel, own) <= range){ addOp({ type:'pass', pieceId: sel.id, targetPieceId: own.id }); receivePass(own.id); return; }
    const occupied = new Set(S.board.pieces.map(p=>key(p.col,p.row)));
    if(!occupied.has(key(c,r)) && hexDistance(sel,hex)<=throughRange(sel)&&!shotCell(sel,hex)){ addOp({ type:'throughPass', pieceId: sel.id, target: hex }); S.selectedId = null; S.mode = null; renderAll(); return; }
    if(inShootZone(sel, 'home') && c>=7 && c<=14 && r>=31){ addOp({ type:'shoot', pieceId: sel.id }); S.selectedId = null; S.mode = null; renderAll(); return; }
    if(phone.matches && own?.id!==sel.id){$('guide').textContent='範囲内の味方か空きマスを選択';return}
    if(own){ S.selectedId = own.id; S.mode = null; renderAll(); maybeFocus(own.id); }
    return;
  }
  // ドリブルモード
  if(S.mode === 'dribble' && sel && sel.id === S.displayHolder){
    if(reachableHexes(sel, true).some(h=>h.col===c && h.row===r)){ addOp({ type:'dribble', pieceId: sel.id, target: hex }); advanceSelection(); renderAll(); return; }
  }
  // コマ選択
  if(own){ S.selectedId = own.id; S.mode = null; renderAll(); maybeFocus(own.id); return; }
  // 移動 (ボール非保持の選択中コマ)
  if(sel && sel.team==='home' && !isOrdered(sel.id) && sel.id !== S.displayHolder){
    if(reachableHexes(sel, false).some(h=>h.col===c && h.row===r)){ addOp({ type:'move', pieceId: sel.id, target: hex }); advanceSelection(); renderAll(); return; }
  }
  const enemy = atHex.find(p=>p.team==='away');
  if(enemy){ S.selectedId = enemy.id; S.mode = null; renderAll(); return; }
  S.selectedId = null; S.mode = null; renderAll();
}
function addOp(op){
  // パス系をしたコマは移動できない: 既存の移動指示は rebuildInput で無効化される
  S.ops.push(op); rebuildInput(); S.replayDirty = true;
}
function advanceSelection(){
  // 自動案内は未指示のフィールドプレイヤーだけを対象にする (GK は候補から外す)。
  // GK は手動タップ/一覧から従来どおり選べる。未指示FPがいなければ選択解除。
  const next = S.board.pieces.find(p=>p.team==='home' && p.position!=='GK' && !isOrdered(p.id));
  S.selectedId = next ? next.id : null; S.mode = null;
}
function cancelOpsFor(id){
  const idx = S.ops.findIndex(o=>o.pieceId===id && (o.type==='pass'||o.type==='throughPass'||o.type==='shoot'));
  if(idx >= 0) S.ops = S.ops.filter((o, i) => i < idx || o.type==='move');
  else S.ops = S.ops.filter(o=>o.pieceId!==id);
  rebuildInput(); S.replayDirty = true;
}
// ---------- 画面の部品 ----------
function renderChrome(){
  const leave=document.querySelector('[data-handler="8"]');
  leave.textContent=liveClub&&S.phase!=='ended'?'中断してタイトルへ':'‹ タイトル';
  leave.disabled=liveClub&&S.phase==='ceremony';
  if(liveClub&&S.phase==='ended')endSave();
  $('app').dataset.phase=S.phase;
  $('app').classList.toggle('spectating',watching);
  $('app').classList.toggle('choosing',!!S.mode);
  if(S.phase!=='input' && $('picker').open)$('picker').close();
  if(S.phase!=='input')$('unorderedList').style.display='none';
  if(S.phase!=='input' && $('sheet').open)$('sheet').close();
  $('scoreText').textContent = S.scoreH + ' - ' + S.scoreA;
  const half = S.turn <= S.half1Turns ? 1 : 2;
  const tih = half === 1 ? S.turn : S.turn - S.half1Turns;
  let clock = (half===1 ? '前半' : '後半') + ' Turn ' + tih;
  if(S.full) clock+=' / 60　'+clockTextFor((S.turn-1)*45000);
  $('clockText').textContent = S.phase==='ended' ? '試合終了' : clock;
  $('pickNext').disabled=orderedSet().size===11;
  $('last').textContent=S.lastReplay?.result?.brief?.match(/未実行|ずれた|カット|オフサイド|受け手なし/)?'経過!':'経過';
  $('ordersCount').textContent = '指示 ' + orderedSet().size + '/11';
  $('guide').innerHTML = guideText();
  $('chip').innerHTML = chipText();
  renderActions();
  if(phone.matches){
    const p=S.selectedId && pieceById(S.selectedId);
    $('players').textContent=watching||S.phase!=='input'?'情報':S.mode==='pass'?'受け手':'選手';
    if(S.phase==='input'){
      if(S.mode==='pass') $('guide').textContent=routeLine()+(chainPass?'　連続パス中':'　味方か空きマスへ');
      else if(!p && !S.ops.length && S.lastReplay?.result?.brief) $('guide').textContent=S.lastReplay.result.brief;
      else if(S.ballSeq.length && (!p||p.id===S.displayHolder)) $('guide').textContent=routeLine();
    }
    $('guide').innerHTML=$('guide').innerHTML.replace('（取り消すときは下のボタン）','');
    requestAnimationFrame(anchorActions);
  }
  $('confirmBtn').disabled = S.phase !== 'input';
  $('confirmBtn').textContent=watching?'次の手を見る':'指示確定';
  $('resetBtn').disabled=S.phase!=='input'&&S.phase!=='ended';
  if(S.phase==='input'){startClock();saveClub()}
  $('undoBtn').disabled = S.phase !== 'input' || !S.ops.length;
  $('clearBtn').disabled = S.phase !== 'input' || !S.ops.length;
  $('replayBtn').disabled = S.phase !== 'input' || !S.lastReplay || S.replayDirty;
}
function guideText(){
  if(watching&&S.phase==='input')return '観戦中　｜　次の手を見る、または自動再生を選択';
  if(S.phase === 'replay') return '解決を再生しています…';
  if(S.phase === 'ended') return '試合が終わりました';
  const remaining = 11 - orderedSet().size;
  const sel = S.selectedId ? pieceById(S.selectedId) : null;
  if(!sel) return 'コマまたはボールを選んでください <span class="sub">（あと' + remaining + '人）</span>';
  if(sel.team !== 'home') return '相手のコマです。自分のコマを選んでください';
  if(isOrdered(sel.id) && sel.id!==S.displayHolder) return 'このコマは指示済みです <span class="sub">（取り消すときは下のボタン）</span>';
  if(sel.id === S.displayHolder){
    if(S.mode === 'pass') return '味方へパス ／ 空きマスへスルーパス'+(throughRange(sel)>accuratePassRange(sel)?'　金の実線はずれ率15％、破線は30％':'')+(inShootZone(sel,'home')?' ／ 赤はシュート':'');
    if(S.mode === 'dribble') return 'ドリブルの移動先をタップ';
    return '⚽パス / 🏃ドリブル を選んでください' + (inShootZone(sel, 'home') ? ' <span class="sub">シュートもできます</span>' : '');
  }
  if(S.board.freeBallHex && !realHolder()) return 'フリーボール！ コマを移動させて拾いましょう';
  return '移動先をタップ <span class="sub">（オレンジ枠は敵の陣地に入って止まるマス）</span>';
}
function chipText(){
  const sel = S.selectedId ? pieceById(S.selectedId) : null;
  if(!sel) return 'コマを選んでください';
  let t = '<b>' + label(sel) + '</b>（コスト' + sel.cost + '）';
  t+='　移動 '+getMovementRange(sel,false)+'　ドリブル '+getMovementRange(sel,true)+'　パス '+accuratePassRange(sel)+'　スルー '+throughRange(sel);
  if(sel.trait && TRAIT_INFO[sel.trait]) t += ' ／ 特性：' + TRAIT_INFO[sel.trait].name + '（' + TRAIT_INFO[sel.trait].desc + '）';
  if(sel.id === (realHolder()||{}).id || sel.id === S.displayHolder) t += '<span class="badge" style="background:#fff">⚽ ボール保持</span>';
  if(isOrdered(sel.id)){ const o = orderOf(sel.id); t += '<span class="badge" style="background:' + orderColor(o.type) + '">指示済み：' + ({move:'移動',dribble:'ドリブル',pass:'パス',throughPass:'スルーパス',shoot:'シュート'})[o.type] + '</span>'; }
  if(sel.team==='home' && sel.id===S.displayHolder && inShootZone(sel,'home')) t += ' ／ シュート成功率の目安 ' + previewShootProbability(S.board.pieces, sel) + '%';
  return t;
}
function renderActions(){
  const box = $('actions'); box.innerHTML = '';
  if(S.phase !== 'input' || !S.selectedId) return;
  const sel = pieceById(S.selectedId);
  if(!sel || sel.team !== 'home') return;
  if(isOrdered(sel.id) && !(sel.id===S.displayHolder && S.ballSeq.at(-1)?.type==='pass')){
    const b = document.createElement('button'); b.textContent = 'このコマの指示を取り消す';
    b.onclick = () => { cancelOpsFor(sel.id); renderAll(); };
    box.appendChild(b); return;
  }
  if(sel.id === S.displayHolder){
    const bp = document.createElement('button'); bp.textContent = '⚽ パス'; bp.className = S.mode==='pass' ? 'on' : '';
    bp.onclick = () => { S.mode = S.mode==='pass' ? null : 'pass'; renderAll(); };
    const bd = document.createElement('button'); bd.textContent = '🏃 ドリブル'; bd.className = S.mode==='dribble' ? 'on' : '';
    bd.onclick = () => { S.mode = S.mode==='dribble' ? null : 'dribble'; renderAll(); };
    box.appendChild(bp); box.appendChild(bd);
    if(inShootZone(sel, 'home')){
      const bs = document.createElement('button');
      bs.textContent = '🥅 シュート ' + previewShootProbability(S.board.pieces, sel) + '%';
      bs.onclick = () => { addOp({ type:'shoot', pieceId: sel.id }); S.selectedId = null; S.mode = null; renderAll(); };
      box.appendChild(bs);
    }
  }
}
function renderAll(){
  renderChrome();
  drawHighlights();
  drawPieces(S.board.pieces, S.displayHolder, S.displayFreeHex);
}
// ---------- 再生 ----------
function showOverlay(html, ms, color){
  const ov = $('overlay'), tx = $('overlayText');
  tx.innerHTML = html; tx.style.color = color || '#fff';
  ov.style.display = 'flex';
  setTimeout(() => { ov.style.display = 'none'; }, ms);
}
function burst(c, r, color){
  const b = el('g', {}, gBursts);
  const ring = el('circle', { cx: cx(c), cy: cy(c, r), r: 4, fill: 'none', stroke: color || '#fff', 'stroke-width': 2.6 }, b);
  ring.innerHTML = '<animate attributeName="r" from="4" to="24" dur="0.6s" fill="freeze"/><animate attributeName="opacity" from="1" to="0" dur="0.6s" fill="freeze"/>';
  for(let i=0;i<6;i++){ const a = Math.PI/3*i; el('line', { x1: cx(c), y1: cy(c,r), x2: cx(c)+Math.cos(a)*16, y2: cy(c,r)+Math.sin(a)*16, stroke: color || '#ffd76e', 'stroke-width': 2 }, b); }
  setTimeout(() => b.remove(), 700);
}
function flyBall(from, to, color, perHex){
  // 本番の流儀: ボールは弧を描いて飛ぶ。時間は距離連動 (perHex = 1マスあたりms)
  return new Promise(res => {
    trace(from,to,color);
    const x1 = cx(from.col), y1 = cy(from.col, from.row), x2 = cx(to.col), y2 = cy(to.col, to.row);
    const distHex = hexDistance(from, to);
    const dur = Math.max(300, Math.min(900, Math.round(220 + distHex * (perHex || 60))));
    const arc = 0;
    const g = gFly;
    g.setAttribute('opacity', 1);
    if(ballShadow) ballShadow.setAttribute('opacity', 0.35);
    const t0 = performance.now();
    const step = now => {
      let t = (now - t0) * Number($('pace').value||1) / dur; if(t > 1) t = 1;
      const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
      const s = Math.sin(Math.PI * t);
      g.setAttribute('transform', `translate(${x},${y - s * arc}) scale(${1 + s * 0.55})`);
      if(ballShadow){ ballShadow.setAttribute('cx', x); ballShadow.setAttribute('cy', y + 6); }
      if(t < 1) requestAnimationFrame(step);
      else { g.setAttribute('opacity', 0); if(ballShadow) ballShadow.setAttribute('opacity', 0); res(); }
    };
    requestAnimationFrame(step);
  });
}
const BD_LABEL = { special:'得意な局面',pathGap:'経路距離', base:'基礎', position:'位置', zoc:'ZOC', distance:'距離', course:'コース', gk_zoc:'GK周り', trait:'特性' };
function bdText(bd){ if(!bd) return ''; return ' <span class="bd">（' + bd.components.filter(c=>c.value!==0).map(c=>BD_LABEL[c.key]+(c.value>0?'+':'')+c.value).join(' ') + '）</span>'; }
function judgeLine(name, chk, okWord, ngWord){
  if(!chk) return '';
  return '<div class="judge">' + name + '：確率' + chk.probability + '%／出目' + chk.roll + ' → <span class="' + (chk.success?'ok':'ng') + '">' + (chk.success?okWord:ngWord) + '</span>' + bdText(chk.breakdown) + '</div>';
}
function buildLog(events){
  const byIdMap = new Map(S.board.pieces.map(p=>[p.id,p]));
  const L = id => { const p = byIdMap.get(id) || startById.get(id); return p ? label(p) : id; };
  let h = '';
  for(const e of events){
    if(e.type==='COLLISION') h += judgeLine('競合 ' + L(e.result.winnerId) + ' vs ' + L(e.result.loserId), e.result, '勝ち', '負け');
    if(e.type==='TACKLE') h += judgeLine('タックル ' + L(e.result.tacklerId) + ' → ' + L(e.result.dribblerId), e.result, '成功（ボール奪取）', '失敗（抜かれた）');
    if(e.type==='FOUL') h += '<div class="judge">ファウル判定：確率25% → ' + (e.result.occurred ? '<span class="ng">' + (e.result.outcome==='pk'?'PK':'FK') + '</span>' : 'なし') + '</div>';
    if(e.type==='PASS_CUT'){
      for(const a of e.result.attempts) h += judgeLine((a.kind==='cut1'?'パスカット1 ':'パスカット2 ') + L(a.interceptorId), a, 'カット成功', 'カット失敗');
      h += '<div class="judge">' + L(e.passerId) + ' のパスはカットされました</div>';
    }
    if(e.type==='PASS_DELIVERED') h += '<div class="judge">' + (e.kind==='throughPass'?'スルーパス ':'パス ') + L(e.passerId) + ' → ' + L(e.receiverId) + ' 受け手に到達</div>';
    if(e.type==='SHOOT'){
      const r = e.result;
      h += judgeLine('シュートブロック', r.blockCheck, 'ブロックされた', 'ブロックされず');
      h += judgeLine('GKセービング', r.savingCheck, 'セーブされた', 'セーブされず');
      if(r.catchCheck) h += '<div class="judge">GKキャッチ判定：確率' + r.catchCheck.probability + '%／出目' + r.catchCheck.roll + ' → ' + (r.catchCheck.success ? '<span class="ok">キャッチ</span>' : 'はじいた（CK）') + '</div>';
      h += judgeLine('シュート成功判定', r.shootSuccessCheck, 'ゴール', '枠外');
      h += '<div class="judge">結果：<b>' + ({ goal:'GOAL!!', blocked:'ブロック', saved_catch:'GKキャッチ', saved_ck:'セーブ（CKへ）', missed:'枠外（ゴールキックへ）' })[r.outcome] + '</b></div>';
    }
    if(e.type==='OFFSIDE') h += '<div class="judge"><span class="ng">オフサイド</span> ' + L(e.receiverId) + (e.result.isGrayZone ? '（グレーゾーン50%／出目' + e.result.grayZoneRoll + '）' : '（確定）') + '</div>';
    if(e.type==='LOOSE_BALL') h += '<div class="judge">フリーボール争奪：' + (e.acquiredBy ? L(e.acquiredBy) + ' が取得' : '誰も拾えず継続') + '</div>';
    if(e.type==='BATTLE_DELAY') h += '<div class="judge"><span class="ng">遅延行為</span>：自陣保持が3ターン続いたため、ボールは相手GKへ</div>';
    if(e.type==='PASSIVE_TACTICS') h += '<div class="judge">自陣深くに9人以上が3手以上続いたため消極的戦術：' + (e.team==='home'?'白':'黒') + ' は次ターン、相手のタックル・パスカットが +10 になります</div>';
    if(e.type==='ZOC_STOP') h += '<div class="judge">' + L(e.pieceId) + ' は ' + L(e.zocOwnerId) + ' のZOCで停止</div>';
  }
  return h || '<div class="judge">このターンは判定がありませんでした</div>';
}
let startById = new Map();
const shirt=id=>id?(id.startsWith('h')?'白':'黒')+Number(id.slice(1))+'番':'保持者なし';
const gold='#f4d991',jade='#83f3cf',red='#ff9879';
function trace(a,b,color,dashed=false){
 if(!a||!b)return;
 el('line',{x1:cx(a.col),y1:cy(a.col,a.row),x2:cx(b.col),y2:cy(b.col,b.row),stroke:color,'stroke-width':dashed?1.8:2.5,'stroke-dasharray':dashed?'4 3':'none'},gTrails);
 el('circle',{cx:cx(b.col),cy:cy(b.col,b.row),r:dashed?7:12,stroke:color,'stroke-width':1.7,'stroke-dasharray':dashed?'3 2':'none',fill:'none'},gTrails);
}
async function playReplay(startPieces,startFreeHex,result,extra){
 const evs=result.events,orders=result.userPlan||[];
 startById=new Map(startPieces.map(p=>[p.id,p]));
 const disp=new Map(startPieces.map(p=>[p.id,{...p}]));
 let holder=startPieces.find(p=>p.hasBall)?.id,free=startFreeHex;
 const draw=()=>drawPieces([...disp.values()],holder,free);
 const take=id=>{holder=id;free=null;draw()};
 const clear=()=>{gTrails.innerHTML=''};
 const notes=[];
 const say=(s,color=gold)=>{$('caption').textContent=s;$('caption').style.color=color};
 const wait=ms=>sleep(ms/Number($('pace').value||1));
 const note=async(s,color=gold,ms=1150)=>{notes.push(s);say(s,color);await wait(ms)};
 const aim=(a,b)=>trace(a,b,gold,true);
 const ball=async(a,b,target,color)=>{
   clear();take(null);if(target)aim(a,target);SND.play('pass');await flyBall(a,b,color);
 };
 const spot=id=>disp.get(id);
 camReset(false);clear();draw();$('story').textContent='';$('holding').textContent='';
 say('同時移動　｜　金の点線は指示したコース');
 for(const o of orders)if(o.target||o.targetPieceId)aim(spot(o.pieceId),o.target||spot(o.targetPieceId));
 await wait(750);clear();
 for(const m of evs.filter(e=>e.type==='PIECE_MOVED')){
   const p=spot(m.pieceId);if(p.team==='home')trace(p,m.to,'#eadabe69');
   Object.assign(p,{col:m.to.col,row:m.to.row});
 }
 draw();await wait(720);clear();
 // All movement resolves together. Show one pause, keeping every matchup in the log.
 const stops=evs.filter(e=>e.type==='ZOC_STOP'&&e.pieceId.startsWith('h')&&!evs.some(t=>t.type==='TACKLE'&&t.result.dribblerId===e.pieceId&&t.result.success));
 for(const e of stops){
   const o=orders.find(o=>o.pieceId===e.pieceId&&o.target);
   aim(startById.get(e.pieceId),o?.target);trace(startById.get(e.pieceId),e.coord,red);
   trace(spot(e.zocOwnerId),spot(e.zocOwnerId),red);
   notes.push(shirt(e.pieceId)+'は'+shirt(e.zocOwnerId)+'の守備範囲に入り停止');
 }
 if(stops.length){
   say(stops.length===1?notes[0]:'白の'+stops.length+'人が相手の守備範囲で停止。詳細は「経過」へ',red);
   await wait(stops.length===1?1150:1450);
 }
 for(let i=0;i<evs.length;i++){
  const e=evs[i],r=e.result||{},next=evs[i+1],a=spot(e.passerId),b=spot(e.receiverId);
  const tp=e.through,shift=tp?.deviated?'精度範囲を超え、狙いから1マスずれた。':'';
  if(e.type==='COLLISION'){
   clear();aim(startById.get(r.loserId),e.coord);trace(e.coord,spot(r.loserId),red);
   await note(shirt(r.loserId)+'は同じマスで'+shirt(r.winnerId)+'に競り負け、元の位置に残った',red);
  }
  if(e.type==='TACKLE'){
   clear();SND.play('tackle');burst(e.coord.col,e.coord.row,gold);
   const foul=r.success&&evs[i+2]?.type==='FOUL'&&evs[i+2].tacklerId===r.tacklerId;
   const id=r.success&&!foul?r.tacklerId:r.dribblerId;
   take(id);trace(e.coord,spot(id),r.success?red:jade);
   await note(foul?shirt(r.tacklerId)+'の反則で奪取は無効。'+shirt(id)+'が保持':r.success?shirt(id)+'がタックルで'+shirt(r.dribblerId)+'から奪取':shirt(id)+'が'+shirt(r.tacklerId)+'のタックルをかわした',r.success?red:jade);
  }
  if(e.type==='FOUL'){SND.play('foul');await note(shirt(e.tacklerId)+'の反則　｜　'+(r.outcome==='pk'?'PK':'フリーキック'))}
  if(e.type==='LOOSE_BALL'&&e.phase===1){
   clear();holder=e.acquiredBy;free=holder?null:e.coord;draw();trace(e.coord,spot(holder)||e.coord,gold);
   await note(holder?shirt(holder)+'がこぼれ球を回収':'こぼれ球に誰も届かず、保持者なし');
  }
  if(e.type==='PASS_DELIVERED'||e.type==='PASS_CUT'){
   const cut=e.type==='PASS_CUT',to=cut?spot(r.cut.interceptorId):b;
   const target=tp?.target||startById.get(b.id);
   say(shirt(a.id)+' → '+(tp?'スペースへ':shirt(b.id))+'　｜　'+(tp?'スルーパス':'パス'));
   const ruling=next?.type==='BALL_ACQUIRED'&&next.pieceId===b.id?evs[i+2]:next;
   const offside=!cut&&ruling?.type==='OFFSIDE'&&ruling.receiverId===b.id;
   await ball(a,to,target,cut?red:offside?gold:jade);
   if(tp?.deviated && !cut)trace(tp.target,tp.actual,red);
   if(cut){SND.play('tackle');burst(to.col,to.row,red)}
   take(to.id);
   const moved=!tp&&hexDistance(target,b)>0;
   const adjust=tp&&hexDistance(tp.actual,b)>0?'落下点から2マス以内の'+shirt(b.id)+'が受け手。':moved?'受け手の移動先へ。':'';
   const message=shift+adjust+(cut?shirt(a.id)+' → '+shirt(b.id)+'へのパスを'+shirt(to.id)+'がカット':shirt(a.id)+' → '+shirt(b.id)+(offside?'　オフサイド':'　パス成功'));
   await note(message,cut?red:offside?gold:jade,Math.max(cut||shift||adjust?1750:680,Math.min(3200,message.length*48)));
  }
  if(tp&&(e.type==='LOOSE_BALL'||e.type==='BALL_ACQUIRED')){
   const from=spot(tp.passer);say(shirt(from.id)+'のスルーパス');await ball(from,tp.actual,tp.target,red);
   if(tp.deviated)trace(tp.target,tp.actual,red);
   holder=e.pieceId||null;free=holder?null:tp.actual;draw();
   await note(shift+'落下点から2マス以内に受け手なし。'+(holder?shirt(holder)+'が回収':'フリーボール'),red,1850);
  }
  if(e.type==='OFFSIDE'||e.type==='BATTLE_DELAY'){
   clear();const off=e.type==='OFFSIDE',id=off?e.awardedTo:e.awardedToPieceId;
   take(id);if(id)trace(spot(id),spot(id),gold);
   await note((off?shirt(e.receiverId)+'のオフサイド':'自陣での保持が続き遅延判定')+(id?'　｜　'+shirt(id)+'から再開':''),red);
  }
  if(e.type==='SHOOT'){
   const sh=spot(e.shooterId),end=next?.type==='BALL_ACQUIRED'?spot(next.pieceId):null;
   const defender=end||[...disp.values()].find(p=>p.team!==sh.team&&p.position==='GK'&&r.outcome==='saved_ck');
   clear();take(null);showShootInfo(e);SND.play('shoot');say(shirt(sh.id)+'のシュート');
   aim(sh,e.goalCoord);await flyBall(sh,defender||e.goalCoord,red,42);if(end)take(end.id);
   const desc={blocked:(end?shirt(end.id)+'が':'')+'ブロック',saved_catch:(end?shirt(end.id):'GK')+'がキャッチ',saved_ck:'GKがはじき、CKへ',missed:'枠外、ゴールキックへ',goal:'ゴール'};
   await note(shirt(sh.id)+'のシュート　｜　'+(desc[r.outcome]||r.outcome));
   if(r.outcome==='goal')await goalCeremony(sh.team);
  }
  if(e.type==='PASSIVE_TACTICS')await note((e.team==='home'?'白':'黒')+'が自陣深くに9人以上で3手以上。次の手は相手のタックル・パスカットに＋10');
 }
 for(const o of orders){
  if(!['move','dribble'].includes(o.type)||!o.target)continue;
  const x=spot(o.pieceId),start=startById.get(o.pieceId);
  if(!x||!hexDistance(x,o.target)||evs.some(e=>e.type==='ZOC_STOP'&&e.pieceId===o.pieceId||e.type==='COLLISION'&&e.result.loserId===o.pieceId))continue;
  const duel=evs.find(e=>e.type==='TACKLE'&&(e.result.success?e.result.dribblerId:e.result.tacklerId)===o.pieceId);
  const why=duel?'タックルの競り合いで移動できず':orders.some(y=>y.pieceId===o.pieceId&&y!==o)?'同じ選手への別の指示が優先された':hexDistance(start,o.target)>getMovementRange(start,o.type==='dribble')?'移動可能な距離を超えた':'指定地点には届かず';
  clear();aim(start,o.target);trace(start,x,red);await note(shirt(o.pieceId)+'　'+why,red);
 }
 if(extra?.pk){const pk=extra.pk;clear();take(null);say(shirt(pk.kickerId)+'のPK');await flyBall(pk.spot,goalCoord(pk.team),gold,42);await note(pk.outcome==='goal'?'PK成功':'PK失敗')}
 clear();
 const final=result.board,now=final.pieces.find(p=>p.hasBall)?.id;
 const state=now?shirt(now)+'が保持':final.freeBallHex?'フリーボール':'保持者なし';
 const finish=evs.some(e=>e.type==='SHOOT'&&e.result.outcome==='goal')||extra?.outcome==='goal'||extra?.pk?.outcome==='goal';
 const status=finish?'ゴール　｜　キックオフへ':state;
 drawPieces(final.pieces,now||null,final.freeBallHex);
 const planned=orders.filter(o=>['pass','throughPass','shoot'].includes(o.type));
 const missed=[],skipped=[];
 const done=evs.filter(e=>e.type==='SHOOT'||e.type==='PASS_CUT'||e.type==='PASS_DELIVERED'||e.through);
 for(const o of planned){
   const idx=done.findIndex(e=>(e.passerId||e.shooterId||e.through?.passer)===o.pieceId);
   if(idx>=0){done.splice(idx,1);continue}
   const stop=evs.find(e=>e.type==='PASS_CUT'||e.type==='OFFSIDE')||evs.find((e,i)=>e.type==='TACKLE'&&e.result.success&&evs[i+2]?.type!=='FOUL');
   const why=stop?.type==='PASS_CUT'?'先のパスがカットされた':stop?.type==='OFFSIDE'?'オフサイドで中断':stop?.type==='TACKLE'?'タックル後にボールが渡らず':'保持できず';
   const action=shirt(o.pieceId)+(o.type==='shoot'?'のシュート':o.type==='throughPass'?'のスルーパス':' → '+shirt(o.targetPieceId));
   missed.push(action);
   skipped.push(action+'は未実行（'+why+'）');
 }
 if(!finish&&now!==holder&&now)notes.push('プレー再開後　｜　'+state);
 $('holding').textContent='直前の手　｜　'+status;
 const stopEvent=evs.find(e=>e.type==='PASS_CUT'||e.type==='OFFSIDE'||e.type==='BATTLE_DELAY');
 const tackle=evs.find((e,i)=>e.type==='TACKLE'&&e.result.success&&evs[i+2]?.type!=='FOUL');
 const shot=evs.find(e=>e.type==='SHOOT');
 const shotText={saved_ck:'GKがはじきCK',saved_catch:'GKがキャッチ',blocked:'シュートブロック',missed:'枠外'};
 const deviation=evs.some(e=>e.through?.deviated);
 const delivered=evs.filter(e=>e.type==='PASS_DELIVERED').length;
 const summary=finish?'ゴール':extra?.pk?'PK失敗':shot?shotText[shot.result.outcome]:stopEvent?.type==='PASS_CUT'?shirt(stopEvent.result.cut.interceptorId)+'がカット':
   stopEvent?.type==='OFFSIDE'?shirt(stopEvent.receiverId)+'がオフサイド':
   stopEvent?.type==='BATTLE_DELAY'?'遅延判定':deviation?'スルーパスが1マスずれた':
   evs.some(e=>e.through&&['BALL_ACQUIRED','LOOSE_BALL'].includes(e.type))?'受け手なし':
   delivered?(delivered===1?'パス成功':delivered+'本連続成功'):tackle?shirt(tackle.result.tacklerId)+'が奪取':'';
 const headline=(deviation&&!summary?.includes('ずれ')?'1マスずれた　':'')+(summary||'');
 result.brief=[headline,missed.length?missed.length+'件未実行':'',finish?'キックオフへ':state].filter(Boolean).join('　');
 notes.unshift(...skipped);
 if(missed.length){say((summary||'ボールが届かず')+'　｜　未実行　'+missed[0]+(missed.length>1?' ほか'+(missed.length-1)+'件':''),red);await wait(1800)}
 say(result.brief);
 const story=$('story');
 story.replaceChildren();
 for(const line of [result.brief,...notes]){
   const row=document.createElement('span');
   row.textContent=line;
   if(/未実行|ずれた|カット|オフサイド|受け手なし/.test(line))row.className='interrupted';
   story.append(row);
 }
 $('log').innerHTML=buildLog(evs);
 result.summary=[result.brief,...notes].join('　／　');
}
// ---------- ターン確定 ----------
function resolvePK(events, foulEv){
  const idx = events.indexOf(foulEv);
  const tEv = events.slice(0, idx).filter(e=>e.type==='TACKLE').pop();
  if(!tEv) return null;
  const kicker = S.board.pieces.find(p=>p.id===tEv.result.dribblerId);
  if(!kicker) return null;
  const team = kicker.team;
  const spot = { ...kicker, col: team==='home' ? 10 : 11, row: team==='home' ? 29 : 4, hasBall: true };
  const piecesForPK = S.board.pieces.map(p=>({ ...p, hasBall: p.id===kicker.id }));
  const { result } = resolveShootChain(piecesForPK, spot);
  if(result.outcome==='saved_catch' || result.outcome==='blocked'){
    S.board.pieces.forEach(p=>{ p.hasBall = false; });
    const id = result.outcome==='saved_catch' ? S.board.pieces.find(p=>p.team!==team && p.position==='GK')?.id : result.blockCheck?.blockerId;
    const bp = S.board.pieces.find(p=>p.id===id); if(bp) bp.hasBall = true;
  } else if(result.outcome==='saved_ck' || result.outcome==='missed'){
    settleShoot(S.board, { shooterId: kicker.id, result });
  }
  return { team, kickerId: kicker.id, spot: { col: spot.col, row: spot.row }, result, outcome: result.outcome };
}
async function onConfirm(){
  if(S.phase!=='input')return;
  if(!settleClock())return;
  if(S.phase !== 'input') return;
  SND.play('turn_confirm');
  $('shootInfo').style.display = 'none';
  const homeOrders = watching ? generateAIOrders(S.board,'home') : [...S.orders.values(), ...S.ballSeq];
  const awayOrders = generateAIOrders(S.board, 'away');
  const startPieces = S.board.pieces.map(clonePiece);
  const startFreeHex = S.board.freeBallHex || null;
  const result = processTurn(S.board, [...homeOrders, ...awayOrders]);
  result.userPlan=watching&&startPieces.some(p=>p.team==='away'&&p.hasBall)?awayOrders:homeOrders; S.board = result.board;
  let goalTeam = null;
  const shootEv = result.events.find(e=>e.type==='SHOOT');
  if(shootEv){
    const st = settleShoot(S.board, shootEv);
    if(st === 'goal'){ goalTeam = shootEv.shooterId.startsWith('h') ? 'home' : 'away'; if(goalTeam==='home') S.scoreH++; else S.scoreA++; }
  }
  let pk = null;
  const pkFoul = result.events.find(e=>e.type==='FOUL' && e.result.outcome==='pk');
  if(pkFoul && !goalTeam){
    pk = resolvePK(result.events, pkFoul);
    if(pk && pk.outcome==='goal'){ goalTeam = pk.team; if(pk.team==='home') S.scoreH++; else S.scoreA++; }
  }
  pendingTurn={startPieces,startFreeHex,result,pk,goalTeam};
  await replayCommitted(pendingTurn);
}
async function replayCommitted({startPieces,startFreeHex,result,pk,goalTeam}){
  S.phase = 'replay'; S.selectedId = null; S.mode = null;
  saveClub();
  renderChrome(); drawHighlights();
  await playReplay(startPieces, startFreeHex, result, { pk });
  if(result.comNotices && result.comNotices.length){
    $('log').innerHTML = result.comNotices.map(n => '<div class="judge"><b>監督</b> ' + n + '</div>').join('') + $('log').innerHTML;
  }
  updateMgrInfo();
  pendingTurn=null;
  S.lastReplay = { startPieces, startFreeHex, result, pk };
  S.replayDirty = false;
  if(goalTeam && S.turn<S.totalTurns && S.turn!==S.half1Turns) S.board = freshBoard(opp(goalTeam));
  if(S.turn===1) {
    records=[];
    archiveId=Date.now();archivePlayers={...COM_STATE.managers};
  }
  const frame={...S.lastReplay,scoreH:S.scoreH,scoreA:S.scoreA};
  writeFrame(archiveId,S.turn,frame).catch(()=>{$('mgrInfo').textContent='映像を保存できませんでした。'});
  records.push($('clockText').textContent+'　'+S.scoreH+' − '+S.scoreA+'　'+result.summary+'　'+($('log').innerText||''));
  try{localStorage.fcmsClubHistory=JSON.stringify({id:archiveId,records,players:archivePlayers})}catch{}
  const finishedTurn = S.turn;
  S.turn++;
  if(finishedTurn === S.totalTurns){
    S.phase = 'ended';
    $('resultText').textContent = '試合終了 ' + S.scoreH + ' - ' + S.scoreA + '　' + (S.scoreH>S.scoreA ? 'HOMEの勝ち！' : S.scoreH<S.scoreA ? 'AWAYの勝ち' : '引き分け');
    resetInput(); renderAll();
    SND.play('whistle_end'); SND.stopAmbience();
    await ceremonyText('FULL TIME', '', S.scoreH + ' - ' + S.scoreA, 2600, 'scaleShake');
    $('result').style.display = 'block';
    return;
  }
  await advanceClub(finishedTurn,goalTeam);
}
async function advanceClub(finishedTurn,goalTeam,intervalSave){
  let ceremonyAfter = null;
  if(finishedTurn === S.half1Turns){
    const ko = S.firstKickoff === 'home' ? 'away' : 'home';
    if(!watching){S.phase='interval';renderChrome();await halfTime(ko,intervalSave)}
    S.board = freshBoard(ko);
    ceremonyAfter = 'secondhalf';
  } else if(goalTeam){
    ceremonyAfter = 'kickoff';
  }
  resetInput(); S.phase='input';
  if(ceremonyAfter){saveClub();S.phase='ceremony'}
  renderAll();
  if(ceremonyAfter){
    S.phase = 'ceremony'; renderChrome();
    if(ceremonyAfter === 'secondhalf'){
      SND.play('whistle_end');
      await ceremonyText('HALF TIME', '', S.scoreH + ' - ' + S.scoreA, 3000, 'scale');
      await ceremonyText('SECOND HALF', '', '', 1500, 'scale');
      SND.play('whistle_start');
      await ceremonyText('KICK OFF', '後半', '', 2500, 'cutin');
    } else {
      SND.play('whistle_start');
      await ceremonyText('KICK OFF', '', '', 1600, 'cutin');
    }
    S.phase = 'input'; renderAll();
  }
}
// ---------- 初期化 ----------
function updateMgrInfo(){
  const box = $('mgrInfo');
  if(!box) return;
  const m = managerOf('away');
  if(!m){ box.textContent = ''; return; }
  let t = 'COM監督：' + m.name + '（' + m.type + '）― ' + m.desc;
  const al = getComAlert('away');
  if(al) t += '　｜　' + (al.mode === 'reverse' ? '裏読み警戒中：' : '警戒中：') + LANE_NAME[al.lane];
  const pi = getTeamPlanInfo('away');
  if(pi) t += '　｜　攻め：' + pi;
  box.textContent = t;
}
function initMatch(){
  chainPass=false;$('pickChain').setAttribute('aria-pressed','false');
  liveClub=true;pendingTurn=null;halfState=null;
  $('review').hidden=true;$('replayBtn').hidden=false;
  resetTimer();
  S = newMatchState();
  const mv = $('mgrSel') ? $('mgrSel').value : 'random';
  startComMatch($('side').value||null, mv === 'random' ? MANAGER_IDS[Math.floor(Math.random() * MANAGER_IDS.length)] : mv);
  showDuel($('duel'),COM_STATE.managers);
  updateMgrInfo();
  buildBoard();
  resetInput();
  $('result').style.display = 'none';
  $('log').textContent = 'まだありません';
  $('holding').textContent=''; $('story').textContent=''; $('caption').textContent = '';
  $('shootInfo').style.display = 'none';
  camReset(false);
  S.phase = 'input';saveClub();S.phase = 'ceremony';
  renderAll();
  SND.play('whistle_start');
  SND.startAmbience();
  ceremonyText('KICK OFF', '前半　' + (S.firstKickoff==='home' ? 'HOME' : 'AWAY') + ' ボール', '', 2500, 'cutin')
    .then(() => { if(S && S.phase === 'ceremony'){ S.phase = 'input'; renderAll(); } });
}
$('confirmBtn').addEventListener('click', onConfirm);
$('undoBtn').addEventListener('click', () => { const old=S.ops.pop(); rebuildInput();
  const resume=phone.matches&&old&&old.pieceId===S.displayHolder&&['pass','throughPass','shoot'].includes(old.type);
  S.selectedId=resume?old.pieceId:null; S.mode=null; S.replayDirty=!!S.ops.length;
  renderAll(); if(resume)maybeFocus(old.pieceId); });
$('clearBtn').addEventListener('click', () => { S.ops = []; rebuildInput(); S.selectedId = null; S.mode = null; S.replayDirty = false; renderAll(); });
$('resetBtn').addEventListener('click',()=>{if(confirm('対局を最初からやり直しますか？'))initMatch()});
$('againBtn').addEventListener('click', initMatch);
$('eraSel').addEventListener('change', ev => { setEra(ev.target.value); $('caption').textContent = 'COMの時代を「' + CURRENT_ERA + '」に切り替えました（配置の違いは次のキックオフから）'; });
$('mgrSel').addEventListener('change', ev => { const m = MANAGERS[ev.target.value]; $('caption').textContent = m ? 'COMの監督は次の試合から ' + m.name + '（' + m.type + '）になります' : 'COMの監督は次の試合でランダムに決まります'; });
$('ordersCount').addEventListener('click', () => {
  if(!S||watching||S.phase!=='input')return;
  if(phone.matches)return reviewClub();
  const box = $('unorderedList');
  if(box.style.display === 'block'){ box.style.display = 'none'; return; }
  box.innerHTML = '';
  const unordered = S.board.pieces.filter(p=>p.team==='home' && !isOrdered(p.id));
  unordered.sort((a, b) => (a.position==='GK' ? 1 : 0) - (b.position==='GK' ? 1 : 0)); // GK は一覧の最後に回す (FP は編成順のまま)
  for(const p of unordered){
    const b = document.createElement('button'); b.textContent = label(p);
    b.onclick = () => { S.selectedId = p.id; S.mode = null; box.style.display = 'none'; renderAll(); };
    box.appendChild(b);
  }
  if(!box.children.length) box.textContent = '全員に指示済みです';
  box.style.display = 'block';
});
$('camIn').addEventListener('click', () => { zoomAt({ x: CAM.x + CAM.w / 2, y: CAM.y + (CAM.w * BH / BW) / 2 }, CAM.w * 0.68); });
$('camOut').addEventListener('click', () => { zoomAt({ x: CAM.x + CAM.w / 2, y: CAM.y + (CAM.w * BH / BW) / 2 }, CAM.w * 1.45); });
$('camAll').addEventListener('click', () => camReset(true));
$('sndBtn').addEventListener('click', ev => {
  const on = !SND.enabled;
  SND.setEnabled(on); SND.setBgmEnabled(on);
  if(on) SND.startAmbience(); else SND.stopAmbience();
  ev.target.textContent = on ? '🔊 音 ON' : '🔇 音 OFF';
});
$('replayBtn').addEventListener('click', async () => {
  if(!S.lastReplay || S.phase !== 'input'||!pauseClock()) return;
  const { startPieces, startFreeHex, result, pk } = S.lastReplay;
  saveClub();S.phase = 'replay'; renderChrome();
  await playReplay(startPieces, startFreeHex, result, { pk });
  S.phase = 'input'; renderAll();
});

const gradients='<defs><radialGradient id="cream" cx=".32" cy=".25" r=".82"><stop stop-color="#fff4d9"/><stop offset="1" stop-color="#d5b381"/></radialGradient><radialGradient id="oak"><stop stop-color="#433126"/><stop offset="1" stop-color="#130f0e"/></radialGradient></defs>';
function show(id){for(const k of ['home','editor','rivals','app','records'])$(k).hidden=k!==id;scrollTo(0,0)}
const standardShape=()=>TEMPLATE.map(({col,row})=>({col,row}));
let shapes={home:standardShape(),away:standardShape()},draft=shapes.home,pick=7,steps=[],book=new Map(),records=[];
let archiveId=null,archivePlayers=null;
try{book=new Map(JSON.parse(localStorage.fcmsClubFormations||'[]'));const h=JSON.parse(localStorage.fcmsClubHistory||'[]');records=Array.isArray(h)?h:h.records||[];archiveId=h.id||null;archivePlayers=h.players||null}catch{}
function syncShape(){shapes[$('kick').value]=draft}
$('kick').onchange=()=>{draft=shapes[$('kick').value];steps=[];drawDraft()};
function editShape(){show('editor');drawDraft()}
function drawDraft(){syncShape();if(halfState)saveClub();$('notice').textContent='';
 const field=$('field');field.replaceChildren();
 for(let c=0;c<22;c++)for(let r=0;r<17;r++){
 const cell=el('polygon',{points:hexPoints(c,r),stroke:'#baae844d','stroke-width':.6,fill:hexDistance(draft[pick],{col:c,row:r})===1?'#396447':'#103d32'},field);
 cell.onclick=()=>{steps.push(structuredClone(draft));draft[pick]={col:c,row:r};$('notice').textContent='編集中';drawDraft()};
 }
 el('path',{d:'M3 344H376V669H3Z M78 669V560H301V669 M153 344a36 36 0 0 0 72 0',fill:'none',stroke:'#eee4bf','pointer-events':'none'},field);
 draft.forEach(({col,row},i)=>{
 const g=el('g',{transform:'translate('+cx(col)+','+cy(col,row)+')'},field);
 el('circle',{r:9,fill:'#efdbb3',stroke:i===pick?'#ffb932':'#ad8952','stroke-width':i===pick?2:.6},g);
 el('text',{'text-anchor':'middle',y:4,fill:'#342519','font-size':12},g).textContent=i+1;
 g.onclick=()=>{pick=i;drawDraft()};
 });
 $('who').textContent=String(pick+1).padStart(2,'0')+'　'+TEMPLATE[pick].position;
 const p={...TEMPLATE[pick],...draft[pick],team:'home'};
 const info=TRAIT_INFO[p.trait];
 $('ability').innerHTML='<strong>'+info.name+'</strong>移動 '+getMovementRange(p,false)+'　ドリブル '+getMovementRange(p,true)+'<br>パス '+accuratePassRange(p)+'　スルー '+throughRange(p)+'<small>'+info.desc+'</small>';
 $('undo').disabled=!steps.length;
}
$('undo').onclick=()=>{if(steps.length){draft=steps.pop();drawDraft()}};
$('standard').onclick=()=>{steps.push(draft);draft=standardShape();drawDraft()};
function fillChoices(){$('choices').replaceChildren(new Option('保存した布陣を開く',''),...[...book.keys()].map(n=>new Option(n,n)))}
fillChoices();
$('choices').onchange=e=>{let n=e.target.value;if(book.has(n)){const v=structuredClone(book.get(n));shapes=Array.isArray(v)?{home:v,away:structuredClone(v)}:v;draft=shapes[$('kick').value];steps=[];$('fname').value=n;drawDraft();$('notice').textContent='読み込みました'}e.target.value=''};
$('save').onclick=()=>{
 let n=$('fname').value.trim();if(!n)return $('notice').textContent='布陣名を入力してください';
 if(book.has(n)&&!confirm('同じ名前の布陣を上書きしますか？'))return;
 book.set(n,structuredClone(shapes));fillChoices();
 try{localStorage.fcmsClubFormations=JSON.stringify([...book]);$('notice').textContent='保存しました。別名で保存すると複製できます。'}catch{$('notice').textContent='この画面を閉じるまで保持します'}
};
let chosen='central';
const castOrder=['cautious','central','wide','adapter','idealist','reverse'];
function portrait(id){
  const img=document.createElement('img');
  img.src='/new/portraits/'+id+'.webp';
  img.alt='';
  return img;
}
function showDuel(container,players){
  container.replaceChildren();
  if(!players || !MANAGER_IDS.includes(players.away))return;
  for(const team of ['home','away']){
    const id=players[team],entry=document.createElement('span');
    const npc=MANAGER_IDS.includes(id);
    if(npc)entry.append(portrait(id));
    entry.append((team==='home'?'白　':'黒　')+(npc?MANAGERS[id].name:'あなた'));
    container.append(entry);
  }
}
for(const id of castOrder){
  const b=document.createElement('button'),m=MANAGERS[id];
  const title=document.createElement('strong'),style=document.createElement('span');
  title.textContent=m.name;
  style.textContent=m.type;
  b.append(portrait(id),title,style);
  b.setAttribute('aria-pressed',String(id===chosen));
  b.onclick=()=>{$('opponent').value=id;$('opponent').onchange()};
  $('cards').append(b);
}
$('start').onclick=()=>{if(hasSave()&&!confirm('新しい対局を始めると、中断中の1局を上書きします。始めますか？'))return;syncShape();activeShape=structuredClone(shapes);$('mgrSel').value=$('opponent').value;show('app');initMatch()};
function backHome(){
  if(!liveClub){location.reload();return}
  if(!confirm('このブラウザに1局保存して中断しますか？ タイトルの「続きから」で再開できます。中断中は時計も止まります。'))return;
  if(!saveClub()){alert('保存できなかったため対局を続けます。');return}
  liveClub=false;autoPlay=false;since=null;location.reload();
}
$('pauseHalf').onclick=backHome;


document.querySelector('[data-handler="0"]').onclick=()=>{show('rivals')};
document.querySelector('[data-handler="1"]').onclick=()=>{editShape()};
document.querySelector('[data-handler="2"]').onclick=()=>{historyView()};
document.querySelector('[data-handler="3"]').onclick=()=>{show('home')};
document.querySelector('[data-handler="4"]').onclick=()=>{show('rivals')};
document.querySelector('[data-handler="5"]').onclick=()=>{show('home')};
document.querySelector('[data-handler="6"]').onclick=()=>{editShape()};
document.querySelector('[data-handler="7"]').onclick=()=>{show('home')};
document.querySelector('[data-handler="8"]').onclick=()=>{backHome()};
for(const o of $('mgrSel').options){
 $('opponent').append(new Option(o.textContent,o.value));
 if(o.value!=='random')$('side').append(new Option(o.textContent,o.value));
}
$('opponent').value=chosen;
$('opponent').onchange=()=>{
 chosen=$('opponent').value;
 Array.from($('cards').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(castOrder[i]===chosen)));
};
$('side').onchange=()=>{
 $('timed').disabled=!!$('side').value;
 $('start').textContent=$('side').value?'観戦する':'対局へ ›';
};
let watching=false,autoPlay=false,clockEnabled=false,remaining=0,limit=0,since=null,turnNo=0,overtime=false;
const clockTextFor=ms=>[Math.floor(Math.ceil(ms/1000)/60),Math.ceil(ms/1000)%60].map(x=>String(x).padStart(2,'0')).join(':');
function resetTimer(){
 watching=!!$('side').value;autoPlay=false;
 $('auto').hidden=!watching;$('auto').textContent='自動再生';
 clockEnabled=!watching&&$('timed').checked;remaining=3600000;since=null;turnNo=0;
 $('matchMode').textContent=watching?'NPC対局　観戦中':clockEnabled?'持ち時間 60:00':'時間制限なし';
}
function displayClock(dt=0){
 $('matchMode').textContent=(overtime?'秒読み ':('持ち時間 '+clockTextFor(Math.max(0,remaining-dt))+'　この手 '))+clockTextFor(Math.max(0,limit-dt));
}
function startClock(){
 if(!clockEnabled||since!==null||document.hidden)return;
 if(turnNo!==S.turn){
   turnNo=S.turn;overtime=remaining<=0;
   limit=overtime?30000:Math.min(90000,remaining);
 }
 since=performance.now();displayClock();
}
function settleClock(){
 if(!clockEnabled||since===null)return true;
 const elapsed=Math.min(limit,Math.max(0,performance.now()-since));
 limit-=elapsed;remaining=Math.max(0,remaining-elapsed);since=null;
 if(overtime&&limit<=0){
   S.phase='ended';$('resultText').textContent='秒読み時間切れ　黒の勝利';
   $('result').style.display='block';SND.stopAmbience();renderChrome();return false;
 }
 return true;
}
function pauseClock(){
 if(!settleClock())return false;
 if(clockEnabled&&limit<=0){onConfirm();return false}
 return true;
}
$('auto').onclick=()=>{autoPlay=!autoPlay;$('auto').textContent=autoPlay?'この手の後で停止':'自動再生'};
setInterval(()=>{
 if(!S||S.phase!=='input')return;
 if(watching&&autoPlay&&!document.hidden){onConfirm();return}
 if(!clockEnabled||since===null)return;
 const dt=performance.now()-since;
 displayClock(dt);
 if(dt>=limit)onConfirm();
},200);

function halfTime(ko,saved){
 return new Promise(resolve=>{
   halfState={left:saved?.left??180000,since:document.hidden?null:performance.now()};
   const editor=$('editor');
   const finish=$('finishHalf');
   editor.classList.add('interval');
   shapes=structuredClone(saved?.shapes||activeShape);
   $('kick').value=saved?.kick||ko;
   $('kick').onchange();
   editShape();
   function close(apply){
     clearInterval(id);
     if(apply&&halfLeftMs()>0)activeShape=structuredClone(shapes);
     halfState=null;
     shapes=structuredClone(activeShape);
     draft=shapes[ko];steps=[];
     editor.classList.remove('interval');
     finish.onclick=null;$('keepHalf').onclick=null;
     show('app');resolve();
   }
   function update(){
     const left=halfLeftMs();
     if(left<=0){close(false);return}
     $('halfLeft').textContent='ハーフタイム　'+S.scoreH+' − '+S.scoreA+'　残り '+clockTextFor(left)+'　時間切れは変更前の布陣で再開';
   }
   const id=setInterval(update,250);
   finish.onclick=()=>close(true);$('keepHalf').onclick=()=>close(false);update();
 });
}

// One local scorebook. Store complete results so replays never reroll a check.
let archiveDb;
function openArchive(){
  if(!archiveDb) archiveDb=new Promise((resolve,reject)=>{
    const req=indexedDB.open('fcms-scorebook',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('turns');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  return archiveDb;
}
async function writeFrame(id,turn,frame){
  const db=await openArchive();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('turns','readwrite'),store=tx.objectStore('turns');
    if(turn===1)store.clear();
    store.put({id,frame},turn);
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
async function readFrame(turn){
  const db=await openArchive();
  return new Promise((resolve,reject)=>{
    const req=db.transaction('turns').objectStore('turns').get(turn);
    req.onsuccess=()=>resolve(req.result?.id===archiveId?req.result.frame:null);
    req.onerror=()=>reject(req.error);
  });
}
let reviewing=false,reviewTurn=1;
function historyView(){
  show('records');
  $('entries').textContent=records.length?'':'まだ確定したターンはありません。';
  if(archivePlayers){
    const heading=document.createElement('div');
    heading.className='duel';
    showDuel(heading,archivePlayers);
    $('entries').append(heading);
  }
  records.forEach((line,index)=>{
    const p=document.createElement('p');
    p.textContent=line;
    if(archiveId){
      const button=document.createElement('button');
      button.textContent='▶ '+(index+1)+'手目';
      button.onclick=()=>reviewFrame(index+1,button);
      p.prepend(button);
    }
    $('entries').append(p);
  });
}
async function reviewFrame(turn,button){
  if(reviewing||turn<1||turn>records.length)return;
  reviewing=true;
  const buttons=['reviewBack','reviewPrev','reviewNext','reviewAgain'];
  buttons.forEach(id=>$(id).disabled=true);
  try{
    const frame=await readFrame(turn);
    if(!frame)throw Error('missing');
    reviewTurn=turn;
    const {startPieces,startFreeHex,result,pk,scoreH,scoreA}=frame;
    watching=true;autoPlay=false;clockEnabled=false;
    S={...newMatchState(),phase:'replay',board:result.board,turn,scoreH,scoreA};
    show('app');$('result').style.display='none';$('review').hidden=false;$('replayBtn').hidden=true;
    $('auto').hidden=true;$('mgrInfo').textContent='';
    showDuel($('duel'),archivePlayers);
    $('matchMode').textContent='棋譜再生　'+turn+' / '+records.length;
    buildBoard();resetInput();camReset(false);renderChrome();
    await playReplay(startPieces,startFreeHex,result,{pk});
  }catch{
    if(button)button.textContent='再生できません';
    else $('matchMode').textContent='この手の映像を読み込めませんでした。';
  }finally{
    reviewing=false;
    buttons.forEach(id=>$(id).disabled=false);
    $('reviewPrev').disabled=reviewTurn===1;
    $('reviewNext').disabled=reviewTurn===records.length;
  }
}
$('inspect').onclick=historyView;
$('reviewBack').onclick=()=>{$('review').hidden=true;$('replayBtn').hidden=false;historyView()};
$('reviewPrev').onclick=()=>reviewFrame(reviewTurn-1);
$('reviewNext').onclick=()=>reviewFrame(reviewTurn+1);
$('reviewAgain').onclick=()=>reviewFrame(reviewTurn);

async function clubSlot(path,formation){
  const token=localStorage.getItem('fcms_token');
  if(!token)throw Error('login');
  const res=await fetch('/api/teams/club/slots'+path,{
    method:formation?'PUT':'GET',cache:'no-store',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:formation?JSON.stringify(formation):undefined
  });
  if(!res.ok)throw Error(String(res.status));
  return res.json();
}
async function useSlot(save){
  const path='/'+$('slot').value;
  const name=$('fname').value.trim()||'Formation '+$('slot').value;
  const copy=structuredClone(shapes);
  if(save&&!confirm('会員枠 '+$('slot').value+' に「'+name+'」を保存します。既存の布陣は上書きされます。'))return;
  $('upload').disabled=$('download').disabled=true;
  const interval=$('editor').classList.contains('interval');
  try{
    const {formation}=await clubSlot(path,save?{name,...copy}:undefined);
    if(save){$('notice').textContent='会員枠に保存しました。別端末への反映には少し時間がかかります。';return}
    if(!formation){$('notice').textContent='空き枠です。';return}
    if($('editor').hidden||interval!==$('editor').classList.contains('interval'))return;
    shapes={home:formation.home,away:formation.away};
    $('fname').value=formation.name;
    $('kick').onchange();
    $('notice').textContent='会員枠から読み込みました。';
  }catch{$('notice').textContent='会員枠を利用できません。ログイン状態と通信をご確認ください。'}
  finally{$('upload').disabled=$('download').disabled=false}
}
async function setOnlineShape(reset){
  if(!confirm(reset?'対人戦でチーム本来の配置に戻しますか？':'次回以降のオンライン対人戦に、攻守両方の配置を適用しますか？ 選手は対人戦の登録順で配置されます。'))return;
  syncShape();
  $('onlineShape').disabled=$('resetShape').disabled=true;
  try{
    await clubSlot('/online',reset?{reset:true}:{...shapes,name:$('fname').value.trim()||'Online'});
    $('notice').textContent=(reset?'適用を解除しました。':'対人戦の布陣を登録しました。')+'反映には少し時間がかかります。進行中の対局には影響しません。';
  }catch{$('notice').textContent='変更できません。ログイン状態と通信をご確認ください。'}
  finally{$('onlineShape').disabled=$('resetShape').disabled=false}
}
$('onlineShape').onclick=()=>setOnlineShape(false);
$('resetShape').onclick=()=>setOnlineShape(true);
$('upload').onclick=()=>useSlot(true);
$('download').onclick=()=>useSlot(false);
try{
  if(localStorage.getItem('fcms_token'))clubSlot('').then(({slots})=>{
    for(let i=1;i<=slots;i++)$('slot').append(new Option('No. '+i,String(i)));
    $('cloud').hidden=false;
  }).catch(()=>{$('notice').textContent='会員枠の取得に失敗しました。'});
}catch{}

// Use the current SVG transform, including zoom, for the piece menu.
function anchorActions(){
  if(!phone.matches||!S?.selectedId||S.phase!=='input'||S.mode)return;
  const menu=$('actions'),piece=pieceEls.get(S.selectedId);
  if(!piece||!menu.childElementCount)return;
  const r=piece.querySelector('circle').getBoundingClientRect();
  const b=$('board').getBoundingClientRect();
  const x=r.left+r.width/2,y=r.top+r.height/2;
  const visible=x>=b.left && x<=b.right && y>=b.top && y<=b.bottom;
  menu.style.visibility=visible?'visible':'hidden';
  menu.style.left=Math.round(Math.max(b.left+2,Math.min(b.right-menu.offsetWidth-2,x-menu.offsetWidth/2)))+'px';
  menu.style.top=Math.round(y>(b.top+b.bottom)/2?r.top-menu.offsetHeight-12:r.bottom+12)+'px';
}
const panelNodes=[document.querySelector('#app .brand'),$('duel'),$('mgrInfo'),$('chip'),
  $('shootInfo'),$('replayBtn'),...document.querySelectorAll('#app > details'),$('matchbar'),$('sndBtn')];
const panelHomes=panelNodes.map(node=>{
  const marker=document.createComment('desktop');
  node.before(marker);return marker;
});
function layoutClub(){
  if($('picker').open)$('picker').close();
  if($('sheet').open)$('sheet').close();
  if(phone.matches){
    $('sheetBody').append(...panelNodes);
  }else{
    panelNodes.forEach((node,i)=>panelHomes[i].after(node));
    $('actions').removeAttribute('style');
  }
  requestAnimationFrame(anchorActions);
}
function openSheet(node){
  if(node.tagName==='DETAILS')node.open=true;
  $('sheet').showModal();
  $('sheetBody').scrollTop=Math.max(0,node.offsetTop-$('sheetBody').offsetTop-8);
}
$('more').onclick=()=>openSheet(panelNodes[0]);
function routeLine(){
  const route=S.ballSeq.map(o=>Number(o.pieceId.slice(1)));
  const last=S.ballSeq.at(-1);
  route.push(last?.type==='shoot'?'シュート':last?.type==='throughPass'?'スペース':
    S.displayHolder?Number(S.displayHolder.slice(1)):'');
  return (route.length>5?'… → ':'')+route.slice(-5).join(' → ');
}
function reviewClub(){
  const box=$('pickList');
  box.replaceChildren();
  $('pickTools').hidden=false;
  $('pickInfo').hidden=true;
  $('pickTitle').textContent='指示確認　'+orderedSet().size+' / 11';
  $('pickRoute').textContent='番号を選ぶと盤面へ。パスの修正はその先のボール操作も取り消します。';
  const add=(text,fn,kind)=>{
    const b=document.createElement('button');
    b.className=kind;b.textContent=text;
    b.onclick=()=>{ $('picker').close();if(S.phase==='input')fn() };
    box.append(b);
  };
  const focus=id=>{S.selectedId=id;S.mode=null;renderAll();maybeFocus(id)};
  for(const p of S.board.pieces.filter(p=>p.team==='home')){
    const done=isOrdered(p.id);
    add((done?'✓ ':'○ ')+shirt(p.id)+' '+p.position,()=>focus(p.id),done?'planned':'');
  }
  const names={move:'移動',pass:'パス',throughPass:'スルーパス',shoot:'シュート',dribble:'ドリブル'};
  for(const o of [...S.ballSeq,...S.orders.values()]){
    const dest=o.targetPieceId?shirt(o.targetPieceId):o.target?'('+o.target.col+', '+o.target.row+')':'';
    const step=S.ballSeq.indexOf(o);
    add(shirt(o.pieceId)+'　'+names[o.type]+' → '+dest+'　修正',()=>{
      if(step<0)S.ops=S.ops.filter(x=>x.type!==o.type||x.pieceId!==o.pieceId);
      else {
        let n=0;
        S.ops=S.ops.filter(x=>x.type==='move'||(x.type!=='dribble'&&n++<step));
      }
      rebuildInput();S.replayDirty=true;focus(o.pieceId);
    },'reviewLine');
  }
  $('picker').showModal();
}
$('pickNext').onclick=()=>{
  const list=S.board.pieces.filter(p=>p.team==='home');
  const pos=list.findIndex(p=>p.id===S.selectedId);
  const next=list.slice(pos+1).concat(list.slice(0,pos+1)).find(p=>!isOrdered(p.id));
  if(!next||S.phase!=='input')return;
  $('picker').close();S.selectedId=next.id;S.mode=null;renderAll();maybeFocus(next.id);
};
$('pickChain').onclick=()=>{
  chainPass=!chainPass;
  $('pickChain').setAttribute('aria-pressed',String(chainPass));
  $('picker').close();
  if(chainPass&&pieceById(S.displayHolder)?.team==='home'&&!S.orders.has(S.displayHolder)&&!['shoot','throughPass'].includes(S.ballSeq.at(-1)?.type)){
    S.selectedId=S.displayHolder;S.mode='pass';
  }else if(!chainPass&&S.mode==='pass')S.mode=null;
  renderAll();
};
$('players').onclick=()=>{
  if(watching||S.phase!=='input')return openSheet($('duel'));
  const sel=pieceById(S.selectedId),pass=S.mode==='pass'&&sel&&sel.id===S.displayHolder;
  const choices=S.board.pieces.filter(p=>p.team==='home'&&
    (!pass||(p.id!==sel.id&&hexDistance(sel,p)<=accuratePassRange(sel))));
  $('pickTools').hidden=false;
  $('pickTitle').textContent=pass?shirt(sel.id)+'からのパス':'白の選手を選択';
  $('pickRoute').textContent=pass&&!choices.length?'範囲内に味方がいません。盤面の空きマスへパスできます。':
    S.ballSeq.length?'指示中　'+routeLine():pass?'受け手を選択':'背番号を選ぶと盤面で拡大します';
  $('pickInfo').hidden=!sel;
  $('pickInfo').onclick=()=>{$('picker').close();openSheet($('chip'))};
  $('pickList').replaceChildren();
  for(const p of choices){
    const btn=document.createElement('button');
    btn.textContent=Number(p.id.slice(1))+' '+p.position;
    const label=document.createElement('small');
    label.textContent=pass?hexDistance(sel,p)+'マス':p.id===S.displayHolder?'ボール':isOrdered(p.id)?'指示済み':'未指示';
    btn.append(label);
    if(p.id===S.displayHolder)btn.className='gold';
    btn.onclick=()=>{
      $('picker').close();
      if(S.phase!=='input')return;
      camMoved=false;
      onPieceTap(p.id);
    };
    $('pickList').append(btn);
  }
  $('picker').showModal();
};
$('last').onclick=()=>{$('story').parentElement.open=true;openSheet($('replayBtn'))};
$('sheet').onclick=e=>{if(e.target===$('sheet'))$('sheet').close()};
$('board').addEventListener('click',()=>{$('unorderedList').style.display='none'},true);
phone.addEventListener('change',layoutClub);
window.addEventListener('resize',()=>requestAnimationFrame(anchorActions));
layoutClub();

// One local, unranked club match. Store instructions, never the derived Maps.
// An adjudicated turn is persisted before its first animation frame.
const resumeKey='fcmsClubResumeV1';
let liveClub=false,pendingTurn=null,halfState=null,lastSnapshot=null;
const halfLeftMs=()=>Math.max(0,halfState.left-(halfState.since===null?0:performance.now()-halfState.since));
function hasSave(){
  try{return !!localStorage.getItem(resumeKey)}catch{return false}
}
function savedClub(){
  const raw=localStorage.getItem(resumeKey);
  if(!raw)return null;
  const data=JSON.parse(raw,(key,v)=>{
    if(key==='__proto__'||key==='constructor'||key==='prototype'||(typeof v==='string'&&v.includes('<')))throw Error('invalid data');
    return v;
  });
  const m=data.match;
  if(data.version!==1||!Number.isInteger(m.turn)||m.turn<1||m.turn>120||
    !Array.isArray(m.ops)||m.board.pieces.length!==22||!MANAGER_IDS.includes(data.com.managers.away)||
    !['input','interval','replay'].includes(m.phase)||!!data.pending!==(m.phase==='replay')||
    !!data.interval!==(m.phase==='interval'))throw Error('invalid match');
  return data;
}
function refreshResume(){
  const b=$('resume');
  try{
    const save=savedClub();b.hidden=!save;
    if(!save)return;
    const m=save.match;
    const phase=save.interval?'ハーフタイム':(m.turn<=60?'前半 ':'後半 ')+((m.turn-1)%60+1)+'手目';
    b.textContent=(save.watching?'観戦の続き':'続きから')+'　'+phase+'　'+m.scoreH+' − '+m.scoreA;
  }catch{b.hidden=!hasSave();b.textContent='中断データを読み込めません'}
}
function saveClub(){
  if(!liveClub||!S||S.phase==='ended')return false;
  if(S.phase==='ceremony'||(S.phase==='replay'&&!pendingTurn))return !!lastSnapshot&&$('saveError').hidden;
  try{
    const elapsed=since===null?0:Math.max(0,Math.min(limit,performance.now()-since));
    const {orders,locked,ballSeq,lastReplay,...match}=S;
    const snapshot=JSON.stringify({
      version:1,match,activeShape,watching,clockEnabled,turnNo,overtime,
      remaining:Math.max(0,remaining-elapsed),limit:Math.max(0,limit-elapsed),
      com:COM_STATE,plans:PLAN_STATE,planMatch:PLAN_MATCH,intents:INTENT_STATE,
      era:CURRENT_ERA,pace:$('pace').value,archiveId,
      pending:pendingTurn,previous:pendingTurn?null:lastReplay,
      interval:halfState?{left:halfLeftMs(),shapes,kick:$('kick').value}:null
    });
    if(lastSnapshot!==null&&localStorage.getItem(resumeKey)!==lastSnapshot)throw Error('stale tab');
    localStorage.setItem(resumeKey,snapshot);
    lastSnapshot=snapshot;$('saveError').hidden=true;
    return true;
  }catch{$('saveError').hidden=false;return false}
}
function endSave(){
  liveClub=false;
  try{if(lastSnapshot!==null&&localStorage.getItem(resumeKey)===lastSnapshot)localStorage.removeItem(resumeKey)}catch{}
  lastSnapshot=null;
}
async function resumeClub(){
  let d;
  try{d=savedClub()}catch{}
  if(!d){alert('この中断データは再開できません。');return}
  lastSnapshot=localStorage.getItem(resumeKey);
  $('resume').disabled=true;
  const managers=d.com.managers;
  $('side').value=managers.home||'';$('side').onchange();
  $('opponent').value=$('mgrSel').value=managers.away;
  $('timed').checked=d.clockEnabled;
  $('eraSel').value=d.era;setEra(d.era);
  $('pace').value=d.pace;
  resetTimer();
  remaining=d.remaining;limit=d.limit;turnNo=d.turnNo;overtime=d.overtime;
  if(clockEnabled)displayClock();
  startComMatch(managers.home,managers.away);
  Object.assign(COM_STATE,d.com);Object.assign(PLAN_MATCH,d.planMatch);
  PLAN_STATE=d.plans;INTENT_STATE=d.intents;
  activeShape=d.activeShape;shapes=structuredClone(activeShape);draft=shapes[$('kick').value];
  S={...d.match,lastReplay:d.previous};
  if(S.turn>1){
    const history=JSON.parse(localStorage.getItem('fcmsClubHistory')||'null');
    archiveId=d.archiveId;archivePlayers={...managers};
    records=history?.id===archiveId?history.records.slice(0,S.turn-1):[];
  }
  liveClub=true;pendingTurn=d.pending;
  $('review').hidden=true;$('replayBtn').hidden=false;$('result').style.display='none';
  show('app');showDuel($('duel'),managers);updateMgrInfo();
  buildBoard();rebuildInput();camReset(false);
  $('story').replaceChildren();
  for(const text of (d.previous?.result.summary||'').split('　／　').filter(Boolean)){
    const row=document.createElement('span');row.textContent=text;
    if(/未実行|ずれた|カット|オフサイド|受け手なし/.test(text))row.className='interrupted';
    $('story').append(row);
  }
  $('holding').textContent=d.previous?.result.brief||'';
  $('caption').textContent='';$('log').textContent=d.previous?.result.summary||'まだありません';
  if(pendingTurn){await replayCommitted(pendingTurn);return}
  if(d.interval){await advanceClub(S.half1Turns,null,d.interval);return}
  renderAll();
  if(S.selectedId)maybeFocus(S.selectedId);
}
$('resume').onclick=resumeClub;
function suspendClub(){
  if(!liveClub)return;
  if(halfState){halfState.left=halfLeftMs();halfState.since=null}
  if(S.phase==='input'&&!settleClock())return;
  saveClub();
}
function returnClub(){
  if(!liveClub){refreshResume();return}
  try{
    if(lastSnapshot!==null&&localStorage.getItem(resumeKey)!==lastSnapshot){
      liveClub=false;location.reload();return;
    }
  }catch{}
  if(halfState&&halfState.since===null)halfState.since=performance.now();
  if(S.phase==='input')startClock();
}
document.addEventListener('visibilitychange',()=>document.hidden?suspendClub():returnClub());
window.addEventListener('pagehide',suspendClub);
window.addEventListener('pageshow',returnClub);
window.addEventListener('storage',e=>{
  if(e.key!==resumeKey)return;
  if(!liveClub){refreshResume();return}
  try{
    if(lastSnapshot!==null&&localStorage.getItem(resumeKey)!==lastSnapshot){
      liveClub=false;location.reload();return;
    }
  }catch{}
  if(e.newValue===lastSnapshot)return;
  liveClub=false;since=null;autoPlay=false;
  alert('別のタブで対局が更新されたため、タイトルへ戻ります。');
  location.reload();
});
setInterval(()=>{
 if(liveClub&&!document.hidden&&(halfState||(clockEnabled&&S.phase==='input')))saveClub();
},5000);
refreshResume();
