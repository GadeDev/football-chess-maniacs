// ============================================================
// useGameState.ts — ゲーム状態管理フック
// ============================================================

import { useReducer, useCallback, useMemo } from 'react';
import type { GameState, OrderData, PieceData, ActionMode, HexCoord, WsMessage, Team, TurnPhase } from '../types';
import { setBallHolder } from '../utils/ballManager';
import { hexDistance } from '../../engine/movement';

/** 前半/後半の基本ターン数 */
const HALF_TURNS = 15;

type GameAction =
  | { type: 'SELECT_PIECE'; pieceId: string | null }
  | { type: 'SET_ACTION_MODE'; mode: ActionMode }
  | { type: 'ADD_ORDER'; order: OrderData }
  | { type: 'REMOVE_ORDER'; pieceId: string; passIndex?:number }
  | { type: 'UNDO_LAST_ORDER' }
  | { type: 'CLEAR_ORDERS' }
  | { type: 'SET_BOARD'; board: GameState['board']; turn: number; scoreHome: number; scoreAway: number }
  | { type: 'SET_STATUS'; status: GameState['status'] }
  | { type: 'APPLY_PRESET'; preset: 'forward' | 'backward' | 'defend' | 'attack'; myTeam: Team; opponentZocHexes: Set<string> }
  | { type: 'INIT_MATCH'; matchId: string; myTeam: Team; board: GameState['board'] }
  | { type: 'RESOLVE_TURN' }
  | { type: 'NEXT_TURN' }
  | { type: 'RESUME_SECOND_HALF'; board: GameState['board']; turn: number; scoreHome: number; scoreAway: number }
  | { type: 'APPLY_TURN_RESULT'; board: GameState['board']; turn: number; scoreHome: number; scoreAway: number }
  | {
      type: 'APPLY_ENGINE_RESULT';
      pieces: PieceData[];
      scoreHome: number;
      scoreAway: number;
      freeBallHex?: import('../types').HexCoord | null;
      freeBallLastTouchedTeam?: Team | null;
      freeBallLastTouchedPieceId?: string | null;
      freeBallSource?: import('../types').FreeBallSource | null;
      possessionDelay?: GameState['board']['possessionDelay'];
      passiveTacticsTeams?: Team[];
    }
  | { type: 'SET_TURN_PHASE'; phase: TurnPhase }
  | { type: 'SAVE_SNAPSHOT' }
  | { type: 'SET_DISPLAY_PIECES'; pieces: PieceData[] }
  | { type: 'PASS_BALL'; fromPieceId: string; toPieceId: string }
  | { type: 'THROUGH_PASS'; fromPieceId: string; targetHex: HexCoord }
  | { type: 'HALFTIME_SUBSTITUTE'; fieldPieceId: string; benchPieceId: string };

/** ランダムなアディショナルタイム（1〜3） */
function randomAT(): number {
  return Math.floor(Math.random() * 3) + 1;
}

function createInitialState(): GameState {
  return {
    matchId: '',
    turn: 0,
    board: { pieces: [] },
    scoreHome: 0,
    scoreAway: 0,
    myTeam: 'home',
    status: 'waiting',
    turnStartedAt: null,
    orders: new Map(),
    selectedPieceId: null,
    actionMode: null,
    additionalTime1: randomAT(),
    additionalTime2: randomAT(),
    turnPhase: 'TURN_START' as TurnPhase,
    turnStartSnapshot: null,
  };
}

/** §2-7 プリセット行動で対象となるポジション */
const DEFEND_POSITIONS = new Set<string>(['DF', 'SB', 'VO', 'GK']);
const ATTACK_POSITIONS = new Set<string>(['MF', 'OM', 'WG', 'FW']);

/** 指示に基づいてコマを移動する簡易処理 */
function applyOrders(pieces: PieceData[], orders: Map<string, OrderData>): PieceData[] {
  const moved = pieces.map(p => {
    const order = orders.get(p.id);
    if (order?.action === 'move' && order.targetHex) {
      return { ...p, coord: { col: order.targetHex.col, row: order.targetHex.row } };
    }
    if (order?.action === 'dribble' && order.targetHex) {
      return { ...p, coord: { col: order.targetHex.col, row: order.targetHex.row } };
    }
    if (order?.action === 'pass' && order.targetPieceId && p.hasBall && p.id === order.pieceId) {
      return { ...p, hasBall: false };
    }
    if (order?.action === 'throughPass' && order.targetHex && p.hasBall && p.id === order.pieceId) {
      return { ...p, hasBall: false };
    }
    return p;
  });
  for (const [, order] of orders) {
    if (order.action === 'pass' && order.targetPieceId) {
      const idx = moved.findIndex(p => p.id === order.targetPieceId);
      if (idx !== -1) moved[idx] = { ...moved[idx], hasBall: true };
    }
    // スルーパス: targetHexに最も近い味方コマがボールを受け取る（簡易処理）
    if (order.action === 'throughPass' && order.targetHex) {
      const target = order.targetHex;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < moved.length; i++) {
        const p = moved[i];
        if (p.id === order.pieceId || p.isBench) continue;
        if (p.team !== moved.find(pp => pp.id === order.pieceId)?.team) continue;
        const d = hexDistance(p.coord, target);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      }
      if (bestIdx >= 0 && bestDist <= 2) {
        moved[bestIdx] = { ...moved[bestIdx], hasBall: true };
      }
    }
  }
  return moved;
}

export function gameReducer(state: GameState, action: GameAction): GameState {
  if(action.type==='REMOVE_ORDER' && state.orders.has(action.pieceId)){
    const passes=state.passes??[];
    const current=state.orders.get(action.pieceId)!;
    const cut=action.passIndex ?? (current.action==='pass'?passes.findIndex(p=>p.pieceId===action.pieceId):-1);
    let base=state;
    const history:OrderData[]=[];
    while(base.previousPlan){
      const prior=base.previousPlan;
      for(const [id,o] of base.orders)if(prior.orders.get(id)!==o)history.push(o);
      base=prior;
    }
    let plan:GameState={...state,board:base.board,previousPlan:undefined,passes:undefined,
      orders:new Map(),selectedPieceId:null,actionMode:null};
    // Keep the original input order so undo after editing still follows the user's actions.
    const retained=new Set(passes.slice(0,cut<0?passes.length:cut));
    const sequence=[...base.orders.values(),...history.reverse()];
    // Presets can insert several moves without recording an individual history step.
    for(const order of state.orders.values())if(!sequence.includes(order))sequence.push(order);
    for(const order of sequence){
      if(order.action==='pass'){
        if(retained.has(order))plan=gameReducer(plan,{type:'PASS_BALL',fromPieceId:order.pieceId,toPieceId:order.targetPieceId!});
        continue;
      }
      if(state.orders.get(order.pieceId)!==order || (cut<0 && order.pieceId===action.pieceId))continue;
      if(cut>=0 && ['throughPass','dribble','shoot'].includes(order.action??''))continue;
      if(order.action==='throughPass' && order.targetHex)
        plan=gameReducer(plan,{type:'THROUGH_PASS',fromPieceId:order.pieceId,targetHex:order.targetHex});
      else plan=gameReducer(plan,{type:'ADD_ORDER',order});
    }
    return {...plan,selectedPieceId:action.pieceId};
  }
  if(action.type==='UNDO_LAST_ORDER' && state.previousPlan)
    return {...state.previousPlan,selectedPieceId:null,actionMode:null};
  if(action.type==='CLEAR_ORDERS'){
    while(state.previousPlan)state=state.previousPlan;
  }
  const next=reduceGame(state,action);
  if(next.turn!==state.turn || next.orders.size===0 || action.type==='SET_BOARD')
    return {...next,previousPlan:undefined,passes:undefined};
  if(['PASS_BALL','THROUGH_PASS','ADD_ORDER'].includes(action.type)){
    return {...next, previousPlan:state, passes:action.type==='PASS_BALL' ?
      [...(state.passes??[]),next.orders.get(action.fromPieceId)!] : state.passes};
  }
  return next;
}

function reduceGame(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'SELECT_PIECE':
      return { ...state, selectedPieceId: action.pieceId, actionMode: null };

    case 'SET_ACTION_MODE':
      return { ...state, actionMode: action.mode };

    case 'SET_TURN_PHASE':
      return { ...state, turnPhase: action.phase };

    case 'SAVE_SNAPSHOT':
      return { ...state, turnStartSnapshot: state.board.pieces.map(p => ({ ...p, coord: { ...p.coord } })) };

    case 'SET_DISPLAY_PIECES':
      // 表示用のコマ位置のみ更新（gameState.boardは変えない、アニメーション用）
      return { ...state, board: { ...state.board, pieces: action.pieces } };

    case 'ADD_ORDER': {
      const newOrders = new Map(state.orders);
      newOrders.set(action.order.pieceId, action.order);
      return { ...state, orders: newOrders, selectedPieceId: null, actionMode: null };
    }

    case 'REMOVE_ORDER': {
      const newOrders = new Map(state.orders);
      newOrders.delete(action.pieceId);
      return { ...state, orders: newOrders };
    }

    case 'UNDO_LAST_ORDER': {
      const entries = [...state.orders.entries()];
      if (entries.length === 0) return state;
      const newOrders = new Map(entries.slice(0, -1));
      return { ...state, orders: newOrders };
    }

    case 'CLEAR_ORDERS':
      return { ...state, orders: new Map(), selectedPieceId: null, actionMode: null };

    case 'SET_BOARD':
      return {
        ...state,
        board: action.board,
        turn: action.turn,
        scoreHome: action.scoreHome,
        scoreAway: action.scoreAway,
        orders: new Map(),
        selectedPieceId: null,
        actionMode: null,
        turnStartedAt: Date.now(),
      };

    case 'SET_STATUS':
      return { ...state, status: action.status };

    case 'INIT_MATCH': {
      const at1 = randomAT();
      const at2 = randomAT();
      return {
        ...createInitialState(),
        matchId: action.matchId,
        myTeam: action.myTeam,
        board: action.board,
        status: 'playing',
        turn: 1,
        turnStartedAt: Date.now(),
        additionalTime1: at1,
        additionalTime2: at2,
        turnPhase: 'TURN_START' as TurnPhase,
      };
    }

    case 'RESOLVE_TURN': {
      // 命令を適用してコマを移動、resolving 状態に入る（タイマー停止）
      const resolved = applyOrders(state.board.pieces, state.orders);
      return {
        ...state,
        board: { ...state.board, pieces: resolved },
        status: 'resolving',
        turnStartedAt: null, // タイマー停止
        selectedPieceId: null,
        actionMode: null,
      };
    }

    case 'NEXT_TURN': {
      // safety: resolving以外から呼ばれた場合もフォールバック（リプレイスキップ等）
      if (state.status !== 'resolving' && state.status !== 'playing') {
        console.warn(`[GameState] NEXT_TURN called in unexpected status: ${state.status}`);
      }

      const nextTurn = state.turn + 1;
      const halfEnd = HALF_TURNS + state.additionalTime1;    // 前半終了ターン
      const fullEnd = HALF_TURNS * 2 + state.additionalTime1 + state.additionalTime2; // 後半終了ターン

      // RESOLVE_TURN済み（resolving状態）ならコマ移動済み、それ以外は今ここで適用
      const movedPieces = state.status === 'resolving'
        ? state.board.pieces
        : applyOrders(state.board.pieces, state.orders);

      // 前半終了 → ハーフタイム
      if (state.turn === halfEnd) {
        return {
          ...state,
          turn: nextTurn,
          board: { ...state.board, pieces: movedPieces },
          orders: new Map(),
          selectedPieceId: null,
          actionMode: null,
          status: 'halftime',
          turnStartedAt: null,
          turnPhase: 'TURN_END' as TurnPhase,
        };
      }

      // 試合終了
      if (nextTurn > fullEnd) {
        return { ...state, status: 'finished', orders: new Map(), selectedPieceId: null, actionMode: null,
          turnPhase: 'TURN_END' as TurnPhase,
        };
      }

      return {
        ...state,
        turn: nextTurn,
        board: { ...state.board, pieces: movedPieces },
        orders: new Map(),
        selectedPieceId: null,
        actionMode: null,
        status: 'playing',
        turnStartedAt: Date.now(),
        turnPhase: 'TURN_START' as TurnPhase,
      };
    }

    case 'RESUME_SECOND_HALF':
      return {
        ...state,
        board: action.board,
        turn: action.turn,
        scoreHome: action.scoreHome,
        scoreAway: action.scoreAway,
        orders: new Map(),
        selectedPieceId: null,
        actionMode: null,
        status: 'playing',
        turnStartedAt: Date.now(),
        turnPhase: 'TURN_START' as TurnPhase,
      };

    case 'APPLY_ENGINE_RESULT': {
      // COM対戦: エンジンの processTurn 結果を反映して resolving 状態に入る
      // ボール整合性を保証（エンジン結果にhasBall>1がないか検証）
      const engineHolderId = action.pieces.find(p => p.hasBall)?.id ?? null;
      const engineBall = setBallHolder(action.pieces, engineHolderId, action.freeBallHex ?? null);
      return {
        ...state,
        board: {
          pieces: engineBall.pieces,
          freeBallHex: engineBall.freeBallHex,
          freeBallLastTouchedTeam: engineBall.freeBallHex ? action.freeBallLastTouchedTeam ?? null : null,
          freeBallLastTouchedPieceId: engineBall.freeBallHex ? action.freeBallLastTouchedPieceId ?? null : null,
          freeBallSource: engineBall.freeBallHex ? action.freeBallSource ?? null : null,
          possessionDelay: action.possessionDelay ?? null,
          passiveTacticsTeams: action.passiveTacticsTeams ?? [],
        },
        scoreHome: action.scoreHome,
        scoreAway: action.scoreAway,
        status: 'resolving',
        turnStartedAt: null,
        orders: new Map(),
        selectedPieceId: null,
        actionMode: null,
        turnPhase: 'EXECUTION' as TurnPhase,
      };
    }

    case 'APPLY_TURN_RESULT': {
      // オンライン対戦: サーバーからのターン結果を反映。
      // ハーフタイム/試合終了はサーバー権威（HALFTIME / MATCH_ENDメッセージ）に従う。
      // 旧実装はクライアントローカルの乱数AT（additionalTime1/2）から推定していたため、
      // サーバーのAT値と食い違うと片側だけ早くFULL TIMEになる等の乖離が起きていた。
      // 最終ターンのTURN_RESULTはリプレイ遅延でMATCH_ENDの後に適用されるため、
      // finishedは巻き戻さない（巻き戻すとFULL TIME演出の結果ボタンが消える）
      const isFinished = state.status === 'finished';
      const newStatus: GameState['status'] = isFinished ? 'finished' : 'playing';

      return {
        ...state,
        board: action.board,
        turn: action.turn,
        scoreHome: action.scoreHome,
        scoreAway: action.scoreAway,
        status: newStatus,
        // 確定時に'WAITING'へ移行したturnPhaseを次ターン開始に戻す。
        // これがないとオンライン対戦は2ターン目以降INPUTに戻れず進行不能
        // （TURN_START→INPUT遷移は既存のturnPhase効果が担う）
        turnPhase: isFinished ? state.turnPhase : 'TURN_START',
        orders: new Map(),
        selectedPieceId: null,
        actionMode: null,
        turnStartedAt: newStatus === 'playing' ? Date.now() : null,
      };
    }

    case 'PASS_BALL': {
      // パス命令登録 + ボール表示を受け手に移動（仮表示、setBallHolderで安全に切り替え）
      const newOrders = new Map(state.orders);
      newOrders.set(action.fromPieceId, {
        pieceId: action.fromPieceId, action: 'pass', targetPieceId: action.toPieceId,
      });
      const ball = setBallHolder(state.board.pieces, action.toPieceId, null);
      return {
        ...state,
        orders: newOrders,
        board: {
          ...state.board,
          pieces: ball.pieces,
          freeBallHex: null,
          freeBallLastTouchedTeam: null,
          freeBallLastTouchedPieceId: null,
          freeBallSource: null,
        },
        selectedPieceId: null,
        actionMode: null,
      };
    }

    case 'THROUGH_PASS': {
      // スルーパス: 命令登録 + ボール仮表示（setBallHolderでnull=フリーボール状態）
      const newOrders = new Map(state.orders);
      newOrders.set(action.fromPieceId, {
        pieceId: action.fromPieceId, action: 'throughPass', targetHex: action.targetHex,
      });
      const ball = setBallHolder(state.board.pieces, null, action.targetHex);
      return {
        ...state,
        orders: newOrders,
        board: {
          ...state.board,
          pieces: ball.pieces,
          freeBallHex: ball.freeBallHex,
          freeBallLastTouchedTeam: state.board.pieces.find(p => p.id === action.fromPieceId)?.team ?? null,
          freeBallLastTouchedPieceId: action.fromPieceId,
          freeBallSource: 'throughPass',
        },
        selectedPieceId: null,
        actionMode: null,
      };
    }

    case 'HALFTIME_SUBSTITUTE': {
      // ハーフタイム交代: フィールド↔ベンチを入れ替え（座標・isBenchを交換）
      const fp = state.board.pieces.find(p => p.id === action.fieldPieceId);
      const bp = state.board.pieces.find(p => p.id === action.benchPieceId);
      if (!fp || !bp) return state;
      const newPieces = state.board.pieces.map(p => {
        if (p.id === action.fieldPieceId) {
          return { ...p, coord: bp.coord, isBench: true, hasBall: false };
        }
        if (p.id === action.benchPieceId) {
          return { ...p, coord: fp.coord, isBench: false, hasBall: fp.hasBall };
        }
        return p;
      });
      return { ...state, board: { ...state.board, pieces: newPieces } };
    }

    case 'APPLY_PRESET': {
      const newOrders = new Map(state.orders);
      const myPieces = state.board.pieces.filter(
        (p) => p.team === action.myTeam && !p.isBench,
      );
      const unorderedPieces = myPieces.filter((p) => !newOrders.has(p.id));

      for (const piece of unorderedPieces) {
        const shouldMove = shouldApplyPreset(piece, action.preset);
        if (!shouldMove) continue;

        const target = getPresetTarget(piece.coord, action.preset, action.myTeam);
        if (!target) continue;

        // ZOC圏チェック：移動先がZOC内なら除外
        const hexKey = `${target.col},${target.row}`;
        if (action.opponentZocHexes.has(hexKey)) continue;

        newOrders.set(piece.id, {
          pieceId: piece.id,
          action: 'move',
          targetHex: target,
        });
      }
      return { ...state, orders: newOrders };
    }

    default:
      return state;
  }
}

function shouldApplyPreset(piece: PieceData, preset: 'forward' | 'backward' | 'defend' | 'attack'): boolean {
  switch (preset) {
    case 'forward':
    case 'backward':
      return true;
    case 'defend':
      return DEFEND_POSITIONS.has(piece.position);
    case 'attack':
      return ATTACK_POSITIONS.has(piece.position);
  }
}

function getPresetTarget(coord: HexCoord, preset: 'forward' | 'backward' | 'defend' | 'attack', myTeam: Team): HexCoord | null {
  // home は row 増加が前方（ゴール=row33）、away は row 減少が前方（ゴール=row0）
  const dir = (preset === 'forward' || preset === 'attack') ? 1 : -1;
  const teamDir = myTeam === 'home' ? dir : -dir;
  const newRow = coord.row + teamDir;
  if (newRow < 0 || newRow > 33) return null;
  return { col: coord.col, row: newRow };
}

export function useGameState() {
  const [state, dispatch] = useReducer(gameReducer, undefined, createInitialState);

  const myPieces = useMemo(
    () => state.board.pieces.filter((p) => p.team === state.myTeam && !p.isBench),
    [state.board.pieces, state.myTeam],
  );

  const myBenchPieces = useMemo(
    () => state.board.pieces.filter((p) => p.team === state.myTeam && p.isBench),
    [state.board.pieces, state.myTeam],
  );

  const opponentPieces = useMemo(
    () => state.board.pieces.filter((p) => p.team !== state.myTeam),
    [state.board.pieces, state.myTeam],
  );

  const orderedCount = state.orders.size;
  const totalFieldPieces = myPieces.length;

  const selectedPiece = useMemo(
    () => state.selectedPieceId ? state.board.pieces.find((p) => p.id === state.selectedPieceId) ?? null : null,
    [state.selectedPieceId, state.board.pieces],
  );

  /** WebSocketメッセージ処理 */
  const handleWsMessage = useCallback((msg: WsMessage) => {
    switch (msg.type) {
      case 'TURN_RESULT':
        dispatch({ type: 'SET_BOARD', board: msg.board, turn: msg.turn, scoreHome: msg.scoreHome, scoreAway: msg.scoreAway });
        break;
      case 'MATCH_END':
        dispatch({ type: 'SET_STATUS', status: 'finished' });
        break;
      case 'RECONNECT':
        dispatch({ type: 'SET_BOARD', board: msg.state.board, turn: msg.state.turn, scoreHome: msg.state.scoreHome, scoreAway: msg.state.scoreAway });
        break;
    }
  }, []);

  return {
    state,
    dispatch,
    myPieces,
    myBenchPieces,
    opponentPieces,
    orderedCount,
    totalFieldPieces,
    selectedPiece,
    handleWsMessage,
  };
}
