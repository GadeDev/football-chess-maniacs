import {it, expect} from 'vitest';
import {validHalf} from '../team';
import {buildRankEntries} from '../ranking';
it('allows any 11 distinct own-half cells',()=>{
  const team=Array.from({length:11},(_,col)=>({col,row:16}));
  expect(validHalf(team)).toBe(true);
  for (const p of [team[1],{col:0,row:17},{col:22,row:0},{col:.1,row:0},null])
    expect(validHalf([p,...team.slice(1)])).toBe(false);
  expect(validHalf(team.slice(1))).toBe(false);
});
it('rewards attacking for wins over ten draws',()=>{
  const score=(wins:number,draws:number,losses:number)=>buildRankEntries([{user_id:'A',rating:1000,wins,draws,losses}])[0].points;
  expect(score(2,0,8)).toBe(-4);
  expect(score(0,10,0)).toBe(-10);
});
