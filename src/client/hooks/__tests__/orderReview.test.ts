import {it,expect} from 'vitest';
import {gameReducer} from '../useGameState';
import type {GameState} from '../../types';

function route(){
  let state=gameReducer({} as GameState,{type:'INIT_MATCH',matchId:'test',myTeam:'home',board:{
    pieces:['h01','h02','h03'].map((id,i)=>({id,team:'home',position:'MF',cost:1,isBench:false,moveRange:3,coord:{col:i,row:5},hasBall:i===0}))
  }});
  state=gameReducer(state,{type:'ADD_ORDER',order:{pieceId:'h03',action:'move',targetHex:{col:2,row:7}}});
  for(const [a,b] of [['h01','h02'],['h02','h01'],['h01','h02']])
    state=gameReducer(state,{type:'PASS_BALL',fromPieceId:a,toPieceId:b});
  return gameReducer(state,{type:'THROUGH_PASS',fromPieceId:'h02',targetHex:{col:1,row:8}});
}
it('keeps unrelated runs and earlier passes when editing a repeated passer',()=>{
  const s=gameReducer(route(),{type:'REMOVE_ORDER',pieceId:'h01',passIndex:2});
  expect(s.passes?.map(o=>o.pieceId)).toEqual(['h01','h02']);
  expect(s.board.pieces.filter(p=>p.hasBall).map(p=>p.id)).toEqual(['h01']);
  expect(s.board.freeBallHex).toBeNull();
  expect(s.orders.get('h03')?.action).toBe('move');
  const prev=gameReducer(s,{type:'UNDO_LAST_ORDER'});
  expect(prev.board.pieces[1].hasBall).toBe(true);
});
it('removing a run preserves all passes and the terminal through ball',()=>{
  const s=gameReducer(route(),{type:'REMOVE_ORDER',pieceId:'h03'});
  expect(s.passes).toHaveLength(3);
  expect(s.board.freeBallHex).toEqual({col:1,row:8});
  expect(s.orders.has('h03')).toBe(false);
  expect(gameReducer(s,{type:'CLEAR_ORDERS'}).board.pieces[0].hasBall).toBe(true);
});
