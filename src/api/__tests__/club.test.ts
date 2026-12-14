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

import team from '../team';
import {Hono} from 'hono';
it('keeps account formations separate and refuses non-premium slot writes',async()=>{
  const app=new Hono<{Variables:{userId:string}}>();
  app.use('*',async(c,next)=>{c.set('userId',c.req.header('user')!);await next()});
  app.route('/teams',team);
  const map=new Map();
  const env={KV:{put:(k:string,v:string)=>map.set(k,v),get:(k:string)=>JSON.parse(map.get(k)??'null')}};
  const home=Array.from({length:11},(_,col)=>({col,row:16}));
  const data={name:'A',home,away:home.map(p=>({...p,row:1}))};
  const request=(user:string,slot:number,body?:unknown)=>app.request('/teams/club/slots/'+slot,
    {headers:{user},method:body?'PUT':'GET',body:JSON.stringify(body)},env);
  expect((await request('a',3,data)).status).toBe(403);
  expect((await request('a',2,data)).status).toBe(200);
  expect(await (await request('a',2)).json()).toEqual({formation:data});
  expect(await (await request('b',2)).json()).toEqual({formation:null});
});
