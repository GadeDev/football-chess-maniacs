// ============================================================
// Battle.tsx — 対戦画面（メイン）
// スマホ: §2 全項目 / PC: §3 全項目
// デバイスに応じて完全にUIを切り替える。
// ============================================================

import React, { useCallback, useState, useEffect, useRef, useMemo } from 'react';
import './orderReview.css';
import {IntervalEditor, type IntervalData} from './IntervalEditor';
import type { Page, GameEvent, HexCoord, ActionMode, PieceData, GameMode, Team, WsMessage, FormationData, MatchEndData, TurnPhase, TurnSnapshot, OrderData } from '../types';
import CenterOverlay, { type OverlayItem } from '../components/CenterOverlay';
import { soundManager } from '../audio/SoundManager';
import { useSettings } from '../contexts/SettingsContext';
import { useAuth } from '../contexts/AuthContext';
import { fcmsFetch } from '../platform/authClient';
import type { BallTrail } from '../components/board/Overlay';
import { type FlyingBallData } from '../components/FlyingBall';
import { POSITION_COLORS, getWsBaseUrl, MAX_ROW } from '../types';
import type { PresetTeam } from '../../data/presetTeams';
import { useDeviceType } from '../hooks/useDeviceType';
import { useGameState } from '../hooks/useGameState';
import { useWebSocket } from '../hooks/useWebSocket';
import HexBoard from '../components/board/HexBoard';
import Timer from '../components/ui/Timer';
import ActionBar from '../components/ui/ActionBar';
import { LeftPanel, RightPanel } from '../components/ui/SidePanel';
import { generateRuleBasedOrders } from '../../ai/rule_based';
import { processTurn, createBoardContext, hasGoal, getFoulEvent } from '../../engine/turn_processor';
import { hexKey, hexDistance, buildZocMap, buildZoc2Map } from '../../engine/movement';
import { previewShootChainProbability } from '../../engine/ball';
import { getOffsideLine } from '../../engine/offside';
import type { BurstKind } from '../components/board/ImpactBurst';
import type { OffsideFlash } from '../components/board/overlay_renderers';
import type {
  Piece as EnginePiece, Board as EngineBoard, Order as EngineOrder,
  ShootEvent, FoulEvent as EngineFoulEvent, GameEvent as EngineGameEvent,
  CollisionEvent, TackleEvent, PassCutEvent, OffsideEvent, PassDeliveredEvent,
  BallAcquiredEvent, BattleDelayEvent,
} from '../../engine/types';
import FKGame from '../components/minigame/FKGame';
import CKGame from '../components/minigame/CKGame';
import PKGame from '../components/minigame/PKGame';
import hexMapData from '../data/hex_map.json';
import { setBallHolder } from '../utils/ballManager';
import CeremonyLayer from './Battle/CeremonyLayer';
import TurnIndicator from './Battle/TurnIndicator';
import { t, tn } from '../i18n';
import {
  // Constants
  DEFAULT_MOVE_RANGE, HALF_TURNS, HALF_LINE_ROW, MAX_SUBSTITUTIONS, MAX_FIELD_COST,
  MINUTES_PER_TURN, HALFTIME_MINUTE, FULLTIME_MINUTE,
  KICKOFF_CEREMONY_MS, HALFTIME_CEREMONY_MS, SECONDHALF_CEREMONY_MS,
  FULLTIME_RESULT_BTN_DELAY_MS, GOAL_CEREMONY_MS, CUTIN_HOLD_MS, CUTIN_IN_MS,
  RECONNECT_BANNER_MS, SAFETY_TIMEOUT_MS, REPLAY_DURATION,
  MINIGAME_COUNTDOWN_INTERVAL_MS, MINIGAME_FK_PK_COUNTDOWN, MINIGAME_CK_COUNTDOWN,
  GOALKICK_WIPE_TOTAL_MS, GOALKICK_WIPE_COVER_MS,
  SHOOT_ZONE_HOME_MIN_ROW, SHOOT_ZONE_AWAY_MAX_ROW,
  GOAL_COL_MIN, GOAL_COL_MAX, GOAL_ROW_RANGE,
  PHASE_TIMINGS, TOTAL_ANIMATION_MS,
  // Types
  type MiniGameState, type CeremonyPhase, type GoalCelebrationInfo,
  // Functions
  createInitialPieces, createGoalRestartPieces, createSetPieceRestartPieces, toEnginePiece,
  clientOrderToEngine, enginePiecesToClient, calcPieceMoveDurationMs,
  getMissedShootRestart, pickHeadingChanceReceiver, isStrongShoot,
  OFFSIDE_FLASH_MS, BOARD_SHAKE_MS,
  type SetPieceRestartType,
  computeReachableHexes, isShootZoneForPiece, getAccuratePassRange,
  getMatchTimeLabel, computeStats, computeMvp,
} from './Battle/battleUtils';

const reducedMotion =
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface BattleProps {
  onNavigate: (page: Page) => void;
  matchId?: string;
  gameMode?: GameMode;
  authToken?: string;
  myTeam?: Team;
  formationData?: FormationData | null;
  onMatchEnd?: (data: MatchEndData) => void;
  comDifficulty?: 'beginner' | 'regular' | 'maniac';
  /** COM対戦の対戦相手（NPC_TEAMSから選出、なければ固定4-4-2） */
  opponent?: PresetTeam | null;
}

export default function Battle({ onNavigate, matchId, gameMode, authToken, myTeam: propMyTeam, formationData, onMatchEnd, comDifficulty = 'regular', opponent }: BattleProps) {
  const device = useDeviceType();
  const { settings } = useSettings();
  const animSpeed = settings.animationSpeed || 1;
  const isMobile = device === 'mobile' || device === 'tablet';

  // サウンド設定の結線（SFX/BGM/音量）。BGM=スタジアム環境音は試合中のみループ再生
  useEffect(() => {
    soundManager.setEnabled(settings.sfxEnabled);
    soundManager.setVolume(settings.volume);
    soundManager.setBgmEnabled(settings.bgmEnabled);
    if (settings.bgmEnabled) soundManager.startAmbience();
  }, [settings.sfxEnabled, settings.volume, settings.bgmEnabled]);

  useEffect(() => {
    return () => soundManager.stopAmbience();
  }, []);
  const {
    state,
    dispatch,
    myPieces,
    myBenchPieces,
    opponentPieces,
    orderedCount,
    totalFieldPieces,
    selectedPiece,
    handleWsMessage,
  } = useGameState();

  const [events, setEvents] = useState<GameEvent[]>([]);
  const [disconnectBanner, setDisconnectBanner] = useState<string | null>(null);
  // バナーの色トーン(再接続成功=緑 / 切断・警告=オレンジ)。翻訳文字列に依存させない
  const [disconnectBannerPositive, setDisconnectBannerPositive] = useState(false);
  /** 全ターンの累積イベントログ（スタッツ集計用） */
  const cumulativeEventsRef = useRef<GameEvent[]>([]);
  /** リプレイ録画: 各ターン解決後のスナップショット */
  const replayTurnsRef = useRef<TurnSnapshot[]>([]);

  // クライアントCOM対戦の戦績報告用（Phase 1-3補完）。ログイン時のみ試合終了後に送信
  const { userId: platformUserId, isLoggedIn } = useAuth();
  const comTurnLogRef = useRef<Array<{
    turn: number;
    inputs: Record<string, { player_id: string; nonce: string; timestamp: number; orders: unknown[] }>;
    events: unknown[];
    goalScoredBy: 'home' | 'away' | null;
    timestamp: number;
  }>>([]);
  const matchStartedAtRef = useRef<string>(new Date().toISOString());
  const comReportSentRef = useRef(false);

  // サーバーサイドCOM: matchIdが server_com_ で始まる場合はDO経由（WebSocket接続）
  // クライアントサイドCOM: matchIdが com_ で始まる場合は従来のローカル処理
  const isServerCom = !!matchId?.startsWith('server_com_');
  const isComVsCom = gameMode === 'comVsCom';
  const isCom = !isServerCom && (gameMode === 'com' || gameMode === 'comVsCom' || matchId?.startsWith('com_'));

  // ── ハーフタイム交代管理 ──
  const [halftimeSubsUsed, setHalftimeSubsUsed] = useState(0);
  const [halftimeCountdown, setHalftimeCountdown] = useState(30);
  const [halftimeReady, setHalftimeReady] = useState(false);
  // インゲーム交代の使用数（ハーフタイム交代と合算で MAX_SUBSTITUTIONS を上限とする）
  const [inGameSubsUsed, setInGameSubsUsed] = useState(0);

  // ── リプレイタイマー管理（cleanup用） ──
  const replayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replaySafetyRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** リプレイ中のタイマーをすべてクリア */
  const clearReplayTimers = useCallback(() => {
    if (replayTimerRef.current) { clearTimeout(replayTimerRef.current); replayTimerRef.current = null; }
    if (replaySafetyRef.current) { clearTimeout(replaySafetyRef.current); replaySafetyRef.current = null; }
  }, []);

  // cleanup on unmount
  useEffect(() => {
    return () => clearReplayTimers();
  }, [clearReplayTimers]);

  // ── エンジン用 BoardContext（1回だけ生成） ──
  const boardContext = useMemo(
    () => createBoardContext(hexMapData as Array<{ col: number; row: number; zone: string; lane: string }>),
    [],
  );

  // ── ゴール追跡 ──
  const goalScoredRef = useRef<{ scored: boolean; scorerTeam: Team | null }>({ scored: false, scorerTeam: null });

  // ── オンライン対戦: sequence/nonce管理 ──
  const sequenceRef = useRef(0);
  // sequence違反時の自動再送は1ターンに1回だけ（無限再送防止。TURN_RESULTでリセット）
  const seqRetryRef = useRef(false);

  // ── オンライン対戦: WS メッセージ処理 ──
  // showOverlay はこの下で宣言されるため ref 経由で参照（handleConfirmRef と同じパターン）
  const showOverlayRef = useRef<((text: string, opts?: { subText?: string; duration?: number; color?: string; fontSize?: number; glow?: boolean }) => void) | null>(null);
  const [clock,setClock]=useState<{turn:number;start:number;duration:number;bank:number;locked:boolean}>();
  const [outcome,setOutcome]=useState<{reason:'timeout'|'disconnect';forfeit:Team}>();
  const [intervalData,setIntervalData]=useState<IntervalData>();
  const replayGeneration = useRef(0);
  const draftKey = matchId && !isCom && !isServerCom
    ? 'fcms:orders:'+matchId+':'+(propMyTeam ?? 'home') : '';
  useEffect(()=>{
    if (!draftKey || !clock || clock.turn!==state.turn || state.matchId!==matchId) return;
    try {
      if (clock.locked || state.status==='finished') sessionStorage.removeItem(draftKey);
      else if (state.status==='playing') {
        const planned=[...state.orders.values()];
        const orders=state.passes?.length ? [...state.passes,...planned.filter(o=>o.action!=='pass')] : planned;
        sessionStorage.setItem(draftKey,JSON.stringify({turn:state.turn,orders}));
      }
    } catch { /* Storage may be unavailable in private browsing. */ }
  },[clock,draftKey,matchId,state.matchId,state.turn,state.orders,state.passes,state.status]);
  const handleOnlineMessage = useCallback((msg: unknown) => {
    const data = msg as WsMessage;
    switch (data.type) {
      case 'HALF_INVALID':
        setIntervalData(prev=>prev && {...prev,invalid:true});
        break;
      case 'HALF_EDIT':
        setIntervalData({...data,until:Date.now()+data.left});
        break;
      case 'CLUB_CLOCK':
        setClock({turn:data.turn,start:Date.now()+data.delay,duration:data.left-data.delay,bank:data.bank,locked:data.locked});
        if(data.locked) dispatch({type:'SET_STATUS',status:'waiting_opponent'});
        break;
      case 'TURN_RESULT': {
        const generation=++replayGeneration.current;
        seqRetryRef.current = false; // ターンが進んだらsequence再送ガードをリセット
        // リプレイ録画: サーバーのturnは次ターンに進んだ値なので、解決済みターン = turn - 1。
        // リロード再接続時はそれ以前のターンが欠落する（既知の制限）
        const resolvedPieces = ((data.board?.pieces ?? []) as PieceData[]).filter(p => !p.isBench);
        replayTurnsRef.current.push({
          turn: Math.max(1, data.turn - 1),
          pieces: resolvedPieces,
          events: (data.events ?? []) as GameEvent[],
          scoreHome: data.scoreHome,
          scoreAway: data.scoreAway,
        });
        // リプレイアニメーション（ローカル命令適用）→ 2.5秒後にサーバー状態を反映
        dispatch({ type: 'RESOLVE_TURN' });
        setTimeout(() => {
          if (generation!==replayGeneration.current) return;
          dispatch({
            type: 'APPLY_TURN_RESULT',
            board: data.board,
            turn: data.turn,
            scoreHome: data.scoreHome,
            scoreAway: data.scoreAway,
          });
          if (data.events) {
            setEvents(data.events);
          }
        }, REPLAY_DURATION);
        break;
      }

      case 'INPUT_ACCEPTED':
        setClock(c=>c?.turn===data.turn ? {...c,locked:true} : c);
        dispatch({ type: 'SET_STATUS', status: 'waiting_opponent' });
        break;

      case 'INPUT_REJECTED': {
        console.warn('[Battle] Input rejected:', JSON.stringify(data.violations));
        const violations = Array.isArray(data.violations)
          ? data.violations as Array<{ rule?: number; code?: string }>
          : [];
        const isSeqViolation = violations.some(v => v.code === 'INVALID_SEQUENCE' || v.rule === 2);
        const rejectionMessage = t(isSeqViolation ? 'battle.input_resyncing' : 'battle.input_rejected');
        setDisconnectBannerPositive(false);
        setDisconnectBanner(rejectionMessage);
        setTimeout(() => {
          setDisconnectBanner(current => current === rejectionMessage ? null : current);
        }, RECONNECT_BANNER_MS);
        // sequenceのズレはサーバーの期待値に再同期して自己回復する
        const expected = (data as { expectedSequence?: number }).expectedSequence;
        if (typeof expected === 'number') {
          sequenceRef.current = expected;
        }
        dispatch({ type: 'SET_STATUS', status: 'playing' });
        // WAITINGのままだと再確定できず詰むため、INPUTに戻して再試行可能にする
        dispatch({ type: 'SET_TURN_PHASE', phase: 'INPUT' });
        // sequence違反（rule 2）はリロード復帰直後に必ず1回起きる（クライアントのsequenceが0に戻るため）。
        // 再同期後に1回だけ自動再送してユーザーの再確定操作を不要にする
        if (isSeqViolation && typeof expected === 'number' && !seqRetryRef.current) {
          seqRetryRef.current = true;
          setTimeout(() => handleConfirmRef.current?.(), 150);
        }
        break;
      }

      case 'OPPONENT_DISCONNECTED':
        setDisconnectBannerPositive(false);
        setDisconnectBanner(tn('battle.opponent_disconnected', data.graceSeconds, { sec: data.graceSeconds }));
        break;

      case 'HALFTIME': {
        if(data.resume){
          replayGeneration.current++;
          setIntervalData(undefined);
          setDisconnectBanner(null);
          dispatch({...data,type:'SET_BOARD'});
          dispatch({type:'SET_STATUS',status:'playing'});
          dispatch({type:'SET_TURN_PHASE',phase:'TURN_START'});
          break;
        }
        const generation=replayGeneration.current;
        // サーバー権威のハーフタイム通知（後半キックオフの盤面リセットを同梱）。
        // TURN_RESULTの反映（REPLAY_DURATION遅延）の後に適用されるよう同じ遅延+マージンで処理。
        // オンラインではサーバーがターンタイマーを止めないため、交代パネル等の
        // インタラクティブなハーフタイムUIは出さず演出のみ（ハーフタイム交代はオンライン未対応）
        const ht = data as unknown as {
          board: { pieces: PieceData[] }; turn: number; scoreHome: number; scoreAway: number;
        };
        setTimeout(() => {
          if (generation!==replayGeneration.current) return;
          showOverlayRef.current?.(t('ceremony.half_time'), {
            subText: `${ht.scoreHome} - ${ht.scoreAway}`,
            duration: 2000, color: '#FFD700', fontSize: 48,
          });
          dispatch({
            type: 'SET_BOARD',
            board: ht.board,
            turn: ht.turn,
            scoreHome: ht.scoreHome,
            scoreAway: ht.scoreAway,
          });
        }, REPLAY_DURATION + 200);
        break;
      }

      case 'MATCH_END':
        setIntervalData(undefined);
        if(data.disconnectLoser)setOutcome({reason:data.reason==='timeout'?'timeout':'disconnect',forfeit:data.disconnectLoser});
        dispatch({ type: 'SET_STATUS', status: 'finished' });
        setDisconnectBanner(null);
        break;

      case 'RECONNECT':
        setIntervalData(undefined);
        replayGeneration.current++;
        if(data.nextSequence!==undefined) sequenceRef.current=data.nextSequence;
        seqRetryRef.current=false;
        dispatch({
          type: 'SET_BOARD',
          board: data.state.board,
          turn: data.state.turn,
          scoreHome: data.state.scoreHome,
          scoreAway: data.state.scoreAway,
        });
        dispatch({ type: 'SET_STATUS', status: 'playing' });
        if(draftKey && !data.locked) {
          try {
            const draft=JSON.parse(sessionStorage.getItem(draftKey) || 'null');
            if(draft?.turn===data.state.turn && Array.isArray(draft.orders)){
              for(const order of draft.orders as OrderData[]){
                if(!data.state.board.pieces.some(p=>p.id===order.pieceId && p.team===(propMyTeam??'home')))continue;
                if(order.action==='pass' && order.targetPieceId)
                  dispatch({type:'PASS_BALL',fromPieceId:order.pieceId,toPieceId:order.targetPieceId});
                else if(order.action==='throughPass' && order.targetHex)
                  dispatch({type:'THROUGH_PASS',fromPieceId:order.pieceId,targetHex:order.targetHex});
                else dispatch({type:'ADD_ORDER',order});
              }
            }
          } catch { /* Keep the server board if a saved draft is unreadable. */ }
        }
        dispatch({ type: 'SET_TURN_PHASE', phase:'TURN_START' });
        setDisconnectBanner(null);
        break;

      case 'RATE_LIMIT_WARNING':
        console.warn('[Battle] Rate limit warning');
        break;
    }
  }, [dispatch,draftKey,propMyTeam]);

  // ── WebSocket接続（オンライン対戦用） ──
  const wsUrl = matchId ? `${getWsBaseUrl()}/match/${matchId}/ws` : '';
  const { connect: wsConnect, disconnect: wsDisconnect, send: wsSend, status: wsStatus } = useWebSocket({
    url: wsUrl,
    token: authToken ?? '',
    onMessage: handleOnlineMessage,
    onDisconnect: () => {
      if (!isCom || isServerCom) {
        setDisconnectBannerPositive(false);
        setDisconnectBanner(t('battle.server_disconnected'));
      }
    },
    onReconnect: () => {
      setDisconnectBannerPositive(true);
      setDisconnectBanner(t('battle.connection_restored'));
      setTimeout(() => setDisconnectBanner(null), RECONNECT_BANNER_MS);
    },
    autoReconnect: true,
  });

  // ── オンライン対戦 / サーバーサイドCOM: WS接続 + ゲーム初期化 ──
  // authToken の「値」ではなく「有無」を依存に取る。値を依存にすると refresh による
  // トークン更新（約14分ごと）のたびに試合中のWSが切断→再接続される（Issue #36）。
  const hasAuthToken = !!authToken;
  useEffect(() => {
    if (isCom && !isServerCom) return;
    if (!matchId) return;
    // オンライン対戦はauthToken必須、サーバーサイドCOMはauthTokenなしでも接続可能
    if (!isServerCom && !hasAuthToken) return;

    wsConnect();

    // 初期コマ配置（サーバーからTURN_RESULTまたはRECONNECTが来るまでの暫定表示）
    const pieces = createInitialPieces(formationData);
    dispatch({
      type: 'INIT_MATCH',
      matchId,
      myTeam: propMyTeam ?? 'home',
      board: { pieces },
    });

    return () => wsDisconnect();
  }, [isCom, isServerCom, matchId, hasAuthToken, wsConnect, wsDisconnect, dispatch, propMyTeam]);

  // ── COM対戦: ゲーム状態を即座に初期化 ──
  // ── 1st Halfキックオフチーム（ランダム決定、2nd Halfは逆） ──
  const firstHalfKickoffRef = useRef<Team>(Math.random() < 0.5 ? 'home' : 'away');

  // refガードなし: StrictModeの再マウントでも正常に初期化する
  useEffect(() => {
    if (!isCom) return;

    const kickoffTeam = firstHalfKickoffRef.current;
    const pieces = createInitialPieces(formationData, kickoffTeam, opponent);
    console.log(`[Battle] COM init: 1st half kickoff = ${kickoffTeam}, opponent = ${opponent?.name ?? '(default)'}`);
    replayTurnsRef.current = []; // リプレイ録画リセット（再戦時に前試合分が混ざらないように）
    comTurnLogRef.current = [];
    matchStartedAtRef.current = new Date().toISOString();
    comReportSentRef.current = false;
    dispatch({
      type: 'INIT_MATCH',
      matchId: matchId ?? `com_${Date.now()}`,
      myTeam: 'home',
      board: { pieces },
    });
  }, [isCom, matchId, dispatch, formationData, opponent]);

  // ── 演出フェーズ管理 ──
  const [ceremony, setCeremony] = useState<CeremonyPhase>(null);
  const [goalCelebration, setGoalCelebration] = useState<GoalCelebrationInfo | null>(null);
  const [showResultBtn, setShowResultBtn] = useState(false);

  // キックオフ演出（試合開始時）
  useEffect(() => {
    if (state.turn !== 1 || state.status !== 'playing') return;
    setCeremony('kickoff');
    // E2: カットイン入りが完了して文字が静止する瞬間に笛を同期
    const whistle = setTimeout(() => soundManager.play('whistle_start'), CUTIN_IN_MS);
    const timer = setTimeout(() => setCeremony(null), KICKOFF_CEREMONY_MS);
    return () => { clearTimeout(timer); clearTimeout(whistle); };
  }, [state.turn, state.status]);

  // ハーフタイム: HALF TIME演出(3秒) → 交代パネル表示(30秒カウントダウン) → 後半開始
  useEffect(() => {
    if (state.status !== 'halftime') return;
    setCeremony('halftime');
    setHalftimeReady(false);
    // COM vs COM: 交代パネルをスキップして即後半開始
    if (isComVsCom) {
      const t1 = setTimeout(() => setHalftimeReady(true), HALFTIME_CEREMONY_MS);
      return () => clearTimeout(t1);
    }
    setHalftimeCountdown(30);
    // 3秒後に交代パネルへ遷移
    const t1 = setTimeout(() => setCeremony('halftime_sub'), HALFTIME_CEREMONY_MS);
    return () => clearTimeout(t1);
  }, [state.status, isComVsCom]);

  // ハーフタイム交代パネルのカウントダウン
  useEffect(() => {
    if (ceremony !== 'halftime_sub') return;
    // COM観戦: 交代パネルを即スキップ
    if (isComVsCom) {
      setHalftimeReady(true);
      return;
    }
    if (halftimeCountdown <= 0) {
      setHalftimeReady(true);
      return;
    }
    const t = setTimeout(() => setHalftimeCountdown(prev => prev - 1), 1000);
    return () => clearTimeout(t);
  }, [ceremony, halftimeCountdown, isComVsCom]);

  // 「後半開始」ボタン or カウントダウン完了 → SECOND HALF演出 → 後半開始
  const secondHalfTriggeredRef = useRef(false);
  useEffect(() => {
    if (!halftimeReady || state.status !== 'halftime') {
      // halftimeを抜けたらリセット
      if (state.status !== 'halftime') secondHalfTriggeredRef.current = false;
      return;
    }
    // 二重トリガー防止
    if (secondHalfTriggeredRef.current) return;
    secondHalfTriggeredRef.current = true;

    const capturedTurn = state.turn;
    const capturedScoreHome = state.scoreHome;
    const capturedScoreAway = state.scoreAway;
    const capturedPieces = state.board.pieces; // キャプチャして依存を切る
    const secondHalfKickoff: Team = firstHalfKickoffRef.current === 'home' ? 'away' : 'home';

    const buildSecondHalfPieces = () => {
      const resetPieces = createGoalRestartPieces(formationData, secondHalfKickoff, undefined, opponent);
      const updatedReset = resetPieces.map(rp => {
        const current = capturedPieces.find(cp => cp.id === rp.id);
        if (current) {
          return { ...rp, isBench: current.isBench, position: current.position, cost: current.cost };
        }
        return rp;
      }).filter(p => !p.isBench);
      const benchPieces = capturedPieces.filter(cp => cp.isBench);
      const allPieces = [...updatedReset, ...benchPieces];
      const fw = allPieces.find(p => p.team === secondHalfKickoff && p.position === 'FW' && !p.isBench);
      if (fw) {
        for (const p of allPieces) p.hasBall = false;
        fw.hasBall = true;
      }
      return allPieces;
    };

    setCeremony('secondhalf');
    const t1 = setTimeout(() => {
      const allPieces = buildSecondHalfPieces();
      dispatch({ type: 'SET_DISPLAY_PIECES', pieces: allPieces });
      setCeremony('kickoff2nd');
    }, SECONDHALF_CEREMONY_MS);
    // E2: 後半KICK OFFカットインの文字静止と同時に笛
    const whistle = setTimeout(() => soundManager.play('whistle_start'), SECONDHALF_CEREMONY_MS + CUTIN_IN_MS);
    const t2 = setTimeout(() => {
      const allPieces = buildSecondHalfPieces();
      setCeremony(null);
      setHalftimeReady(false);
      dispatch({
        type: 'RESUME_SECOND_HALF',
        board: { pieces: allPieces },
        turn: capturedTurn,
        scoreHome: capturedScoreHome,
        scoreAway: capturedScoreAway,
      });
    }, SECONDHALF_CEREMONY_MS + KICKOFF_CEREMONY_MS);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(whistle); };
  }, [halftimeReady, state.status, dispatch, formationData]);

  // タイムアップ演出（試合終了時）
  useEffect(() => {
    if (state.status !== 'finished') return;
    setCeremony('fulltime');
    const t = setTimeout(() => setShowResultBtn(true), FULLTIME_RESULT_BTN_DELAY_MS);
    return () => clearTimeout(t);
  }, [state.status]);

  // クライアントCOM対戦の戦績報告（Phase 1-3補完）。ログイン時のみfire-and-forget。
  // オンライン/サーバーCOM（server_com_）はDO→Queue経由で送信済みのため対象外。
  // アクセストークン（900秒失効）は1試合（15分超）の間にほぼ確実に切れるが、
  // fcmsFetchが送信前のrefreshと401時の1回リトライを担う（Issue #36）。
  useEffect(() => {
    if (state.status !== 'finished' || comReportSentRef.current) return;
    if (!isCom || isComVsCom || !state.matchId?.startsWith('com_')) return;
    if (!isLoggedIn || !platformUserId || comTurnLogRef.current.length === 0) return;
    comReportSentRef.current = true;
    const body = JSON.stringify({
      matchId: state.matchId,
      scoreHome: state.scoreHome,
      scoreAway: state.scoreAway,
      startedAt: matchStartedAtRef.current,
      finishedAt: new Date().toISOString(),
      turnLog: comTurnLogRef.current,
    });
    void (async () => {
      try {
        const res = await fcmsFetch('/match/com-report', { method: 'POST', body });
        if (!res.ok) {
          console.warn(`[Battle] com-report rejected: HTTP ${res.status}`);
        }
      } catch (e) {
        // 送信失敗はゲーム進行に影響させない（戦績はPlatform側の複製データ）
        console.warn('[Battle] com-report failed:', e);
      }
    })();
  }, [state.status, state.matchId, state.scoreHome, state.scoreAway, isCom, isComVsCom, isLoggedIn, platformUserId]);

  // リプレイ中 or 相手待ちフラグ（操作不可）
  const isResolving = state.status === 'resolving';
  const isWaiting = state.status === 'waiting_opponent';
  const isInputDisabled = !!intervalData || isResolving || isWaiting || state.turnPhase !== 'INPUT';

  // ── CenterOverlay キュー管理 ──
  const [overlayQueue, setOverlayQueue] = useState<OverlayItem[]>([]);
  const overlayIdCounter = useRef(0);

  const showOverlay = useCallback((text: string, opts?: { subText?: string; duration?: number; color?: string; fontSize?: number; glow?: boolean }) => {
    const id = `ov_${++overlayIdCounter.current}`;
    setOverlayQueue(prev => [...prev, {
      id, text, duration: opts?.duration ?? CUTIN_HOLD_MS,
      subText: opts?.subText, color: opts?.color, fontSize: opts?.fontSize, glow: opts?.glow,
    }]);
    return id;
  }, []);

  showOverlayRef.current = showOverlay;

  const handleOverlayComplete = useCallback((id: string) => {
    setOverlayQueue(prev => prev.filter(item => item.id !== id));
  }, []);

  // ── E2E検証用フック（DEVビルドのみ・本番には含まれない） ──
  // __fcmsBoard: 2クライアント間の盤面同期をPlaywrightから比較するためのダイジェスト
  // __fcmsAddOrder: UI座標計算を介さず命令を注入するテスト用ディスパッチ
  useEffect(() => {
    const isDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    if (!isDev) return;
    const w = window as unknown as { __fcmsBoard?: unknown; __fcmsAddOrder?: (order: OrderData) => void };
    w.__fcmsBoard = {
      turn: state.turn,
      turnPhase: state.turnPhase,
      status: state.status,
      myTeam: state.myTeam,
      scoreHome: state.scoreHome,
      scoreAway: state.scoreAway,
      pieces: state.board.pieces
        .filter(p => !p.isBench)
        .map(p => ({ id: p.id, team: p.team, col: p.coord.col, row: p.coord.row, hasBall: p.hasBall }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
    w.__fcmsAddOrder = (order: OrderData) => dispatch({ type: 'ADD_ORDER', order });
  }, [state.turn, state.turnPhase, state.status, state.myTeam, state.scoreHome, state.scoreAway, state.board.pieces, dispatch]);

  // ── turnPhase 遷移管理 ──
  const phaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPhaseTimeout = useCallback(() => {
    if (phaseTimeoutRef.current) { clearTimeout(phaseTimeoutRef.current); phaseTimeoutRef.current = null; }
  }, []);

  // TURN_START → INPUT
  useEffect(() => {
    if (state.turnPhase !== 'TURN_START' || state.status !== 'playing') return;
    clearPhaseTimeout();
    // Turn X の表示は TurnIndicator（時間ラベル横の小さなフェード）に一本化（E1）
    const normalDelay = isComVsCom ? 500 : (state.turn === 1 ? KICKOFF_CEREMONY_MS : 1000);
    phaseTimeoutRef.current = setTimeout(() => {
      dispatch({ type: 'SAVE_SNAPSHOT' });
      dispatch({ type: 'SET_TURN_PHASE', phase: 'INPUT' });
    }, normalDelay);
    // 安全弁: 通常の2倍
    const safetyDelay = normalDelay * 2;
    const safety = setTimeout(() => {
      if (state.turnPhase === 'TURN_START') dispatch({ type: 'SET_TURN_PHASE', phase: 'INPUT' });
    }, safetyDelay);
    return () => { clearPhaseTimeout(); clearTimeout(safety); };
  }, [state.turnPhase, state.status, state.turn, dispatch, clearPhaseTimeout, showOverlay, isComVsCom]);

  // ── ボール整合性チェック（INPUT開始時） ──
  useEffect(() => {
    if (state.turnPhase !== 'INPUT' || state.status !== 'playing') return;
    const holders = state.board.pieces.filter(p => p.hasBall && !p.isBench);
    if (holders.length === 0 && !state.board.freeBallHex) {
      console.error('[Battle] BALL SAFETY: No ball at INPUT start, restoring to GK');
      const gk = state.board.pieces.find(p => p.position === 'GK' && p.team === state.myTeam && !p.isBench);
      const fallback = gk ?? state.board.pieces.find(p => p.team === state.myTeam && !p.isBench);
      if (fallback) {
        const fixed = state.board.pieces.map(p => p.id === fallback.id ? { ...p, hasBall: true } : p);
        dispatch({ type: 'SET_DISPLAY_PIECES', pieces: fixed });
      }
    }
  }, [state.turnPhase, state.status, state.board.pieces, state.board.freeBallHex, state.myTeam, dispatch]);

  // ── COM観戦: handleConfirmの最新参照を保持（useEffect内でstale closureを避ける） ──
  const handleConfirmRef = useRef<(() => void) | undefined>(undefined);

  // EXECUTION → EVENT → TURN_END は handleConfirm のsetTimeoutチェーンで管理（既存）
  // EXECUTION 安全弁: 8秒（既存の replaySafetyRef）
  // TURN_END → 次ターン: NEXT_TURN dispatch で TURN_START に戻る

  // WAITING 安全弁（COM用: 10秒）
  useEffect(() => {
    if (state.turnPhase !== 'WAITING' || !isCom) return;
    const safety = setTimeout(() => {
      if (state.turnPhase === 'WAITING') dispatch({ type: 'SET_TURN_PHASE', phase: 'EXECUTION' });
    }, 10000);
    return () => clearTimeout(safety);
  }, [state.turnPhase, isCom, dispatch]);

  useEffect(() => {
    return () => clearPhaseTimeout();
  }, [clearPhaseTimeout]);

  // ── A8: オフサイドライン表示トグル ──
  // オフサイドライン表示は無効化（判定ロジックはエンジン側で維持）

  // ── A7: ミニゲーム状態 ──
  const [miniGame, setMiniGame] = useState<MiniGameState>(null);
  const [miniGameCountdown, setMiniGameCountdown] = useState(5);

  // ── A10: フェーズ演出 ──
  const [resolvingPhase, setResolvingPhase] = useState(-1); // -1 = not in animation
  const [phaseEffects, setPhaseEffects] = useState<Array<{ coord: HexCoord; icon: string; color: string; text?: string; burst?: BurstKind }>>([]);
  const [ballTrails, setBallTrails] = useState<BallTrail[]>([]);
  // C5b: OFFSIDEイベント時のオフサイドライン点滅
  const [offsideFlash, setOffsideFlash] = useState<OffsideFlash | null>(null);
  const [flyingBall, setFlyingBall] = useState<FlyingBallData | null>(null);
  const flyingBallResolveRef = useRef<(() => void) | null>(null);
  const resolvingEventsRef = useRef<EngineGameEvent[]>([]);

  // ── A2: 移動範囲（selectedPiece の移動可能HEX） ──
  const highlightHexes = useMemo(() => {
    if (!selectedPiece || isInputDisabled) return [];
    // ボール操作モード中は移動範囲（緑）を出さない（選択中の行動ハイライトに集中）
    if (state.actionMode === 'pass' || state.actionMode === 'shoot' || state.actionMode === 'throughPass') return [];
    const ep = toEnginePiece(selectedPiece);
    const isDribbling = selectedPiece.hasBall;
    return computeReachableHexes(ep, isDribbling, boardContext);
  }, [selectedPiece, isInputDisabled, boardContext, state.actionMode]);

  // ── パスモード: パス可能な味方コマ（青リング） ──
  const passTargetHexes = useMemo(() => {
    if (!selectedPiece || isInputDisabled || state.actionMode !== 'pass') return [];
    const accurateRange = getAccuratePassRange(selectedPiece);
    return state.board.pieces
      .filter(
        (p) =>
          p.team === state.myTeam &&
          p.id !== selectedPiece.id &&
          !p.isBench &&
          hexDistance(selectedPiece.coord, p.coord) <= accurateRange,
      )
      .map((p) => ({ col: p.coord.col, row: p.coord.row }));
  }, [selectedPiece, isInputDisabled, state.actionMode, state.board.pieces, state.myTeam]);

  // ── スルーパスモード: スルーパス可能な空きHEX（シアン） ──
  const throughPassHexes = useMemo(() => {
    if (!selectedPiece || isInputDisabled || state.actionMode !== 'throughPass') return [];
    const accurateRange = getAccuratePassRange(selectedPiece);
    const occupied = new Set(
      state.board.pieces.filter((p) => !p.isBench).map((p) => `${p.coord.col},${p.coord.row}`),
    );
    const pos = selectedPiece.position;
    const result: HexCoord[] = [];
    const { col: sc, row: sr } = selectedPiece.coord;
    for (let col = sc - accurateRange; col <= sc + accurateRange; col++) {
      for (let row = sr - accurateRange; row <= sr + accurateRange; row++) {
        const coord = { col, row };
        if (!boardContext.isValidHex(coord)) continue;
        if (occupied.has(`${col},${row}`)) continue;
        if (hexDistance(selectedPiece.coord, coord) > accurateRange) continue;
        if (isShootZoneForPiece(coord, state.myTeam, pos)) continue;
        result.push(coord);
      }
    }
    return result;
  }, [selectedPiece, isInputDisabled, state.actionMode, state.board.pieces, state.myTeam, boardContext]);

  // ── A3: ZOC表示（選択コマがある時のみ） ──
  const zocHexes = useMemo(() => {
    if (!state.selectedPieceId) return { own: [] as HexCoord[], opponent: [] as HexCoord[] };
    const fieldPieces = state.board.pieces.filter(p => !p.isBench).map(toEnginePiece);
    const myTeam = state.myTeam;
    const enemyTeam: Team = myTeam === 'home' ? 'away' : 'home';
    const ownZocMap = buildZocMap(fieldPieces, myTeam);
    const oppZocMap = buildZocMap(fieldPieces, enemyTeam);
    const own: HexCoord[] = [];
    const opponent: HexCoord[] = [];
    for (const key of ownZocMap.keys()) {
      const [col, row] = key.split(',').map(Number);
      own.push({ col, row });
    }
    for (const key of oppZocMap.keys()) {
      const [col, row] = key.split(',').map(Number);
      opponent.push({ col, row });
    }
    return { own, opponent };
  }, [state.selectedPieceId, state.board.pieces, state.myTeam]);

  // ── A8: オフサイドライン計算（GK除外 + ハーフライン制約 + ボール位置制約） ──
  // オフサイドライン表示は無効化（常にnull）
  const offsideLine = null;

  // ── A4: シュート可能範囲HEX（シュートモード時に表示） ──
  const shootRangeHexes = useMemo(() => {
    if (!selectedPiece) return [];
    if (state.actionMode !== 'shoot') return [];
    // highlightHexes（移動可能範囲）のうちシュートゾーンに入るHEXを返す
    // + 現在位置がシュートゾーンなら現在位置のゴール方向HEXも含める
    const pos = selectedPiece.position;
    const team = state.myTeam;
    // 現在位置からシュート可能なら、ゴール周辺のHEXをハイライト
    if (!isShootZoneForPiece(selectedPiece.coord, team, pos)) return [];
    const goalRow = team === 'home' ? MAX_ROW : 0;
    const result: HexCoord[] = [];
    for (let col = GOAL_COL_MIN; col <= GOAL_COL_MAX; col++) {
      for (let r = Math.max(0, goalRow - GOAL_ROW_RANGE); r <= Math.min(MAX_ROW, goalRow + GOAL_ROW_RANGE); r++) {
        if (boardContext.isValidHex({ col, row: r })) {
          result.push({ col, row: r });
        }
      }
    }
    return result;
  }, [selectedPiece, state.actionMode, state.myTeam, boardContext]);

  // ── Phase A2: シュート事前成功率プレビュー（ボール保持中は常に現在盤面ベースで算出） ──
  const shootGoalProbability = useMemo(() => {
    if (!selectedPiece?.hasBall || isInputDisabled) return null;
    return previewShootChainProbability(state.board.pieces, selectedPiece.id);
  }, [selectedPiece, isInputDisabled, state.board.pieces]);

  // ── A4/A9: ロングパス警告 ──
  const longPassWarnings = useMemo(() => {
    const warns = new Map<string, number>();
    for (const [pid, order] of state.orders) {
      if (order.action !== 'pass' || !order.targetPieceId) continue;
      const passer = state.board.pieces.find(p => p.id === pid);
      const receiver = state.board.pieces.find(p => p.id === order.targetPieceId);
      if (!passer || !receiver) continue;
      const dist = hexDistance(passer.coord, receiver.coord);
      const accurateRange = getAccuratePassRange(passer);
      if (dist > accurateRange) {
        warns.set(pid, dist);
      }
    }
    return warns.size > 0 ? warns : undefined;
  }, [state.orders, state.board.pieces]);

  // ── 試合時間ラベル ──
  const turnInfo = useMemo(
    () => clock ? {label:Math.floor((state.turn-1)*.75)+':'+String(((state.turn-1)*45)%60).padStart(2,'0'),isAT:false} : getMatchTimeLabel(state.turn, state.additionalTime1, state.additionalTime2),
    [clock,state.turn, state.additionalTime1, state.additionalTime2],
  );

  // スマホ: 未指示コマ一覧展開（§2-2 指示カウントタップ）
  const [chain,setChain]=useState(false);
  const [autoNext,setAutoNext]=useState(false);
  const [showUnorderedList, setShowUnorderedList] = useState(false);

  // スマホ: 相手コマ情報ポップアップ（§2-3）
  const [opponentPopup, setOpponentPopup] = useState<PieceData | null>(null);

  // PC: 右クリックコンテキストメニュー（§3-2）
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; pieceId: string;
  } | null>(null);

  // PC: マウスオーバーZOC表示用（§3-2）
  const [hoverZocPieceId, setHoverZocPieceId] = useState<string | null>(null);

  // PC: マウスオーバー相手コマツールチップ（§3-2）
  const [tooltip, setTooltip] = useState<{
    piece: PieceData; x: number; y: number;
  } | null>(null);

  const boardRef = useRef<HTMLDivElement>(null);

  // ================================================================
  // §3-3 キーボードショートカット（PCのみ）
  // ================================================================
  useEffect(() => {
    if (isMobile) return;

    const handleKey = (e: KeyboardEvent) => {
      // テキスト入力中は無視
      if ((e.target as HTMLElement).tagName === 'INPUT') return;

      // 1-9, 0, - でコマ選択（§3-3）
      const numKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'];
      const idx = numKeys.indexOf(e.key);
      if (idx !== -1 && idx < myPieces.length) {
        dispatch({ type: 'SELECT_PIECE', pieceId: myPieces[idx].id });
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'd': // ドリブルモード
          if (selectedPiece?.hasBall) {
            dispatch({ type: 'SET_ACTION_MODE', mode: state.actionMode === 'dribble' ? null : 'dribble' });
          }
          break;
        case 'q': // パスモード
          if (selectedPiece?.hasBall) {
            dispatch({ type: 'SET_ACTION_MODE', mode: state.actionMode === 'pass' ? null : 'pass' });
          }
          break;
        case 't': // スルーパスモード
          if (selectedPiece?.hasBall) {
            dispatch({ type: 'SET_ACTION_MODE', mode: state.actionMode === 'throughPass' ? null : 'throughPass' });
          }
          break;
        case 'w': // シュートモード
          if (selectedPiece?.hasBall) {
            dispatch({ type: 'SET_ACTION_MODE', mode: state.actionMode === 'shoot' ? null : 'shoot' });
          }
          break;
        case 'e': // 交代メニュー
          dispatch({ type: 'SET_ACTION_MODE', mode: state.actionMode === 'substitute' ? null : 'substitute' });
          break;
        case 'z': // Undo (Shift+Z = 全取消)
          if (e.shiftKey) {
            dispatch({ type: 'CLEAR_ORDERS' });
          } else {
            dispatch({ type: 'UNDO_LAST_ORDER' });
          }
          break;
        case ' ': // ターン確定
          e.preventDefault();
          handleConfirm();
          break;
        case 'tab': // 次の未指示コマ
          e.preventDefault();
          selectNextUnordered();
          break;
        case 'escape': // 選択解除
          dispatch({ type: 'SELECT_PIECE', pieceId: null });
          setContextMenu(null);
          break;
        case 'f': // ボード全体表示
          // HexBoard のダブルクリックと同じ効果 → synthetic event dispatch
          boardRef.current?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
          break;
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isMobile, myPieces, state.orders, state.actionMode, selectedPiece, dispatch]);

  // コンテキストメニューを閉じる
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  // ================================================================
  // 共通コールバック
  // ================================================================

  useEffect(()=>{setShowUnorderedList(false);setChain(false)},[state.turn,state.status]);
  const selectNextUnordered = useCallback((skip?:string) => {
    const index=myPieces.findIndex(p=>p.id===state.selectedPieceId);
    const unordered = [...myPieces.slice(index+1),...myPieces.slice(0,index+1)]
      .find(p=>p.id!==skip && !state.orders.has(p.id));
    if (unordered) dispatch({ type: 'SELECT_PIECE', pieceId: unordered.id });
  }, [myPieces, state.orders, state.selectedPieceId, dispatch]);

  const handleSelectPiece = useCallback(
    (pieceId: string | null) => {
      if (state.turnPhase !== 'INPUT') return;

      // §2-3 相手コマタップで情報ポップアップ
      if (pieceId && isMobile) {
        const op = opponentPieces.find((p) => p.id === pieceId);
        if (op) {
          setOpponentPopup(op);
          return;
        }
      }

      setOpponentPopup(null);
      setShowUnorderedList(false);

      if (pieceId) {
        const p = state.board.pieces.find(pp => pp.id === pieceId);

        // ボール保持者も通常選択。行動はコマ周囲のラジアルメニューから明示選択する。
        if (p?.hasBall && p.team === state.myTeam && !state.orders.has(pieceId)) {
          dispatch({ type: 'SELECT_PIECE', pieceId });
          if (isMobile && navigator.vibrate) navigator.vibrate(30);
          return;
        }

        dispatch({ type: 'SELECT_PIECE', pieceId });
      } else {
        dispatch({ type: 'SELECT_PIECE', pieceId: null });
      }

      if (isMobile && pieceId && navigator.vibrate) navigator.vibrate(30);
    },
    [dispatch, isMobile, opponentPieces, state.board.pieces, state.myTeam, state.turnPhase, state.orders],
  );

  /** ボールアイコンをタッチ → handleSelectPiece と同じ */
  const handleBallClick = useCallback(
    (pieceId: string) => handleSelectPiece(pieceId),
    [handleSelectPiece],
  );

  const handleHexClick = useCallback(
    (coord: HexCoord) => {
      if (state.turnPhase !== 'INPUT') return;
      if (!state.selectedPieceId) {
        dispatch({ type: 'SELECT_PIECE', pieceId: null });
        return;
      }

      const selPiece = state.board.pieces.find(p => p.id === state.selectedPieceId);
      if (!selPiece) return;
      const hasBall = selPiece?.hasBall ?? false;
      const isInHexes = (hexes: HexCoord[]) => hexes.some((h) => h.col === coord.col && h.row === coord.row);

      // ── パスモード: 青リングの味方のみ反応 ──
      if (state.actionMode === 'pass') {
        if (!isInHexes(passTargetHexes)) return;
        const teammate = state.board.pieces.find(
          (p) => p.coord.col === coord.col && p.coord.row === coord.row
            && p.team === state.myTeam && p.id !== state.selectedPieceId && !p.isBench,
        );
        if (teammate) {
          // 味方コマ → パス: ボールを即座に移動し、パス元を命令済みに
          dispatch({ type: 'PASS_BALL', fromPieceId: state.selectedPieceId, toPieceId: teammate.id });
          if(isMobile && clock && chain){
            dispatch({type:'SELECT_PIECE',pieceId:teammate.id});
            dispatch({type:'SET_ACTION_MODE',mode:'pass'});
          }
        } else {
          return;
        }
      } else if (state.actionMode === 'shoot') {
        if (!isInHexes(shootRangeHexes)) return;
        dispatch({ type: 'ADD_ORDER', order: { pieceId: state.selectedPieceId, action: 'shoot', targetHex: coord } });
      } else if (state.actionMode === 'dribble') {
        if (!hasBall || !isInHexes(highlightHexes)) return;
        dispatch({ type: 'ADD_ORDER', order: { pieceId: state.selectedPieceId, action: 'dribble', targetHex: coord } });
      } else if (state.actionMode === 'move') {
        if (hasBall || !isInHexes(highlightHexes)) return;
        dispatch({ type: 'ADD_ORDER', order: { pieceId: state.selectedPieceId, action: 'move', targetHex: coord } });
      } else if (state.actionMode === 'throughPass') {
        if (!hasBall || !isInHexes(throughPassHexes)) return;
        dispatch({ type: 'THROUGH_PASS', fromPieceId: state.selectedPieceId, targetHex: coord });
      } else if (hasBall) {
        // ボール保持者 + モード未選択では誤操作防止のため予約しない。
        return;
      } else {
        // ボール非保持者 → 移動
        if (!isInHexes(highlightHexes)) return;
        dispatch({ type: 'ADD_ORDER', order: { pieceId: state.selectedPieceId, action: 'move', targetHex: coord } });
      }

      if(isMobile && clock && autoNext && !hasBall) selectNextUnordered(selPiece.id);
      if (isMobile && navigator.vibrate) navigator.vibrate(20);
    },
    [
      state.selectedPieceId,
      state.actionMode,
      state.board.pieces,
      state.myTeam,
      dispatch,
      isMobile,
      state.turnPhase,
      passTargetHexes, chain, clock, autoNext, selectNextUnordered,
      shootRangeHexes,
      highlightHexes,
      throughPassHexes,
    ],
  );

  // ── HEX座標→ピクセル座標変換（hex_mapデータを使用、flipY対応） ──
  const hexToPixel = useCallback((coord: HexCoord): { x: number; y: number } => {
    const displayRow = state.myTeam === 'home' ? MAX_ROW - coord.row : coord.row;
    const cell = (hexMapData as Array<{ col: number; row: number; x: number; y: number }>)
      .find(c => c.col === coord.col && c.row === displayRow);
    return cell ? { x: cell.x, y: cell.y } : { x: 500, y: 900 };
  }, [state.myTeam]);

  // ── ボール飛行時間（距離比例）— FlyingBall と軌跡線(D1)で共有 ──
  const flightDurationMs = useCallback((from: HexCoord, to: HexCoord): number => {
    const fromPx = hexToPixel(from);
    const toPx = hexToPixel(to);
    const dist = Math.hypot(toPx.x - fromPx.x, toPx.y - fromPx.y);
    return Math.round(Math.max(200, Math.min(500, dist * 0.8)) / animSpeed);
  }, [hexToPixel, animSpeed]);

  // ── D1: 軌跡線をボール飛行に同期させる flight 情報 ──
  const trailFlight = useCallback((from: HexCoord, to: HexCoord) => ({
    startedAt: performance.now(),
    durationMs: flightDurationMs(from, to),
  }), [flightDurationMs]);

  // ── ボール飛行 → Promise ──
  const launchFlyingBall = useCallback((from: HexCoord, to: HexCoord, type: FlyingBallData['type']): Promise<void> => {
    const fromPx = hexToPixel(from);
    const toPx = hexToPixel(to);
    return new Promise<void>(resolve => {
      flyingBallResolveRef.current = resolve;
      setFlyingBall({ fromX: fromPx.x, fromY: fromPx.y, toX: toPx.x, toY: toPx.y, type, durationMs: flightDurationMs(from, to) });
    });
  }, [hexToPixel, flightDurationMs]);

  const handleFlyingBallComplete = useCallback(() => {
    setFlyingBall(null);
    flyingBallResolveRef.current?.();
    flyingBallResolveRef.current = null;
  }, []);

  // ── C3: 強シュート着弾時のカメラ微振動 ──
  // HexBoard の外側ラッパーにアニメーションを直接当てる（パン/ズームのtransformとは別レイヤーで干渉しない）。
  // FlyingBall と同じ「animation=none→reflow→再設定」方式で連続発火にも対応。
  const boardShakeRef = useRef<HTMLDivElement>(null);
  const triggerBoardShake = useCallback(() => {
    if (reducedMotion) return; // reduced-motion時はカメラ振動を完全スキップ
    const el = boardShakeRef.current;
    if (!el) return;
    el.style.animation = 'none';
    el.getBoundingClientRect(); // reflow で animation リセットを確定
    el.style.animation = `fcms-board-shake ${BOARD_SHAKE_MS}ms ease-out`;
  }, []);

  // ── セットプレー再配置（CK守備クリア / G1枠外シュート / FK・PK失敗で共用） ──
  // ワイプが画面を覆った瞬間に動的配置（Phase H: アンカー+状況シフト+揺らぎ）へ再配置し、
  // ワイプ明けにNEXT_TURN。COM観戦はワイプを省略して即再配置。
  // 呼び出し元のフェイルセーフ（.catch / 8秒安全弁）の管轄内で await すること
  // （clearReplayTimersは最後に行うため安全弁は再配置完了まで有効）。
  const performGoalKickRestart = useCallback(async (args: {
    currentPieces: PieceData[]; defenseTeam: Team; restartType: SetPieceRestartType;
    turn: number; scoreHome: number; scoreAway: number; maxTurn: number;
  }) => {
    // ワイプはCSSアニメーション（固定時間）と同期するためanimSpeedでは割らない
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    const gkPieces = createSetPieceRestartPieces({
      currentPieces: args.currentPieces,
      defenseTeam: args.defenseTeam,
      restartType: args.restartType,
      formationData,
      opponent,
      seed: args.turn,
      scoreHome: args.scoreHome,
      scoreAway: args.scoreAway,
      turn: args.turn,
      maxTurn: args.maxTurn,
    });
    const applyBoard = () => dispatch({
      type: 'SET_BOARD',
      board: { pieces: gkPieces, freeBallHex: null },
      turn: args.turn, scoreHome: args.scoreHome, scoreAway: args.scoreAway,
    });
    if (isComVsCom) {
      applyBoard();
    } else {
      setCeremony('goalkick');
      await wait(GOALKICK_WIPE_COVER_MS); // ワイプが画面を覆い切る瞬間まで待つ
      applyBoard();
      await wait(GOALKICK_WIPE_TOTAL_MS - GOALKICK_WIPE_COVER_MS);
      setCeremony(null);
    }
    setBallTrails([]);
    clearReplayTimers();
    dispatch({ type: 'NEXT_TURN' });
  }, [dispatch, isComVsCom, clearReplayTimers, formationData, opponent]);

  const handleConfirm = useCallback(async () => {
    if (intervalData || state.status !== 'playing' || state.turnPhase !== 'INPUT') return;

    // フェーズをWAITINGに移行
    dispatch({ type: 'SET_TURN_PHASE', phase: 'WAITING' });

    if (isCom) {
      try {
        // 1. プレイヤー命令をエンジン形式に変換
        // ※ hasBallをスナップショット（ターン開始時）から復元してエンジンに渡す
        // PASS_BALL/THROUGH_PASSがクライアント側でhasBallを変更しているが、
        // エンジンはhasBallを見てパス/スルーパスを判定するため元の状態が必要
        const snapshotBallMap = new Map<string, boolean>();
        if (state.turnStartSnapshot) {
          for (const sp of state.turnStartSnapshot) snapshotBallMap.set(sp.id, sp.hasBall);
        }
        const fieldPieces = state.board.pieces.filter(p => !p.isBench).map(p => ({
          ...p,
          hasBall: snapshotBallMap.get(p.id) ?? p.hasBall,
        }));
        // エンジン形式に変換（home AI生成 + away AI生成で共有）
        const enginePieces = fieldPieces.map(toEnginePiece);
        const maxTurn = HALF_TURNS * 2 + state.additionalTime1 + state.additionalTime2;

        let homeOrders: EngineOrder[];

        if (isComVsCom) {
          // COM観戦: home側もAIが命令を生成
          const homeResult = generateRuleBasedOrders({
            pieces: enginePieces, myTeam: 'home',
            scoreHome: state.scoreHome, scoreAway: state.scoreAway,
            turn: state.turn, maxTurn,
            remainingSubs: MAX_SUBSTITUTIONS, benchPieces: [], maxFieldCost: MAX_FIELD_COST,
            difficulty: comDifficulty,
          });
          homeOrders = homeResult.orders;
          console.log(`[Battle] COM vs COM home AI: strategy=${homeResult.strategy}, orders=${homeOrders.length}`);
        } else {
          homeOrders = [...state.orders.values()]
            .map(o => clientOrderToEngine(o, fieldPieces));
        }

        // away側 COM AI命令生成（ルールベース）
        const comResult = generateRuleBasedOrders({
          pieces: enginePieces, myTeam: 'away',
          scoreHome: state.scoreHome, scoreAway: state.scoreAway,
          turn: state.turn, maxTurn,
          remainingSubs: MAX_SUBSTITUTIONS, benchPieces: [], maxFieldCost: MAX_FIELD_COST,
          difficulty: comDifficulty,
        });
        const awayOrders: EngineOrder[] = comResult.orders;
        console.log(`[Battle] COM AI (away): strategy=${comResult.strategy}, orders=${awayOrders.length}`);

        // 3. エンジン Board 構築
        // THROUGH_PASS入力時のfreeBallHexはUI仮表示なので、エンジンには渡さない。
        // 前ターンから残った本物のフリーボールだけをPhase1.5で争奪させる。
        const hasPendingThroughPass = [...state.orders.values()].some(o => o.action === 'throughPass');
        // ベンチコマもエンジンに渡す（交代命令の投入元）
        const benchEnginePieces = state.board.pieces.filter(p => p.isBench).map(toEnginePiece);
        const board: EngineBoard = {
          pieces: enginePieces,
          snapshot: [],
          bench: benchEnginePieces,
          freeBallHex: hasPendingThroughPass ? null : state.board.freeBallHex ?? null,
          freeBallLastTouchedTeam: hasPendingThroughPass ? null : state.board.freeBallLastTouchedTeam ?? null,
          freeBallLastTouchedPieceId: hasPendingThroughPass ? null : state.board.freeBallLastTouchedPieceId ?? null,
          freeBallSource: hasPendingThroughPass ? null : state.board.freeBallSource ?? null,
          possessionDelay: state.board.possessionDelay ?? null,
          passiveTacticsTeams: state.board.passiveTacticsTeams ?? [],
        };

        // 4. processTurn 実行（Phase0〜3: 移動→タックル→ファウル→シュート→パスカット→オフサイド）
        const turnResult = processTurn(board, homeOrders, awayOrders, boardContext);

        // 5. ゴール判定 → スコア更新
        const goalScored = hasGoal(turnResult.events);
        let newScoreHome = state.scoreHome;
        let newScoreAway = state.scoreAway;
        let scorerTeam: Team | null = null;

        if (goalScored) {
          const shootEv = turnResult.events.find(
            (e): e is ShootEvent => e.type === 'SHOOT' && e.result.outcome === 'goal',
          );
          if (shootEv) {
            const shooter = fieldPieces.find(p => p.id === shootEv.shooterId);
            if (shooter?.team === 'home') { newScoreHome++; scorerTeam = 'home'; }
            else { newScoreAway++; scorerTeam = 'away'; }
          }
        }
        goalScoredRef.current = { scored: goalScored, scorerTeam };

        // 6. エンジン結果をクライアント形式に変換
        // 交代でベンチ↔盤面が入れ替わり得るため、isBench は結果のfield/benchで上書きする。
        const newFieldPieces = enginePiecesToClient(turnResult.board.pieces, state.board.pieces)
          .map(p => ({ ...p, isBench: false }));
        const newBenchPieces = enginePiecesToClient(turnResult.board.bench ?? [], state.board.pieces)
          .map(p => ({ ...p, isBench: true }));
        const newPieces = [...newFieldPieces, ...newBenchPieces];

        // 実際に成立した交代数を使用済みに加算（試合通算の予算）
        const appliedSubs = turnResult.events.filter(e => e.type === 'SUBSTITUTION').length;
        if (appliedSubs > 0) setInGameSubsUsed(n => n + appliedSubs);

        // リプレイ録画: このターンの結果スナップショットを記録
        replayTurnsRef.current.push({
          turn: state.turn,
          pieces: newFieldPieces,
          events: turnResult.events as unknown as GameEvent[],
          scoreHome: newScoreHome,
          scoreAway: newScoreAway,
        });

        // 戦績報告用turnLog（サーバーDOのTurnLogEntry互換）。processTurnは同期処理のため
        // ここでのDate.now()は確定時刻とほぼ同一（思考時間の近似はサーバーCOM経路と同じ意味論）
        if (platformUserId && !isComVsCom) {
          comTurnLogRef.current.push({
            turn: state.turn,
            inputs: {
              [platformUserId]: {
                player_id: platformUserId,
                nonce: `client_${state.turn}`,
                timestamp: Date.now(),
                orders: homeOrders as unknown[],
              },
            },
            events: turnResult.events as unknown[],
            goalScoredBy: goalScored ? scorerTeam : null,
            timestamp: Date.now(),
          });
        }

        // 7. イベントログ保存
        setEvents(turnResult.events as unknown as GameEvent[]);
        cumulativeEventsRef.current = [...cumulativeEventsRef.current, ...(turnResult.events as unknown as GameEvent[])];
        resolvingEventsRef.current = turnResult.events;

        // 7b. ボール軌跡用のデータ準備（Phase3再生で段階的に表示）
        const postPieces = turnResult.board.pieces;
        const prePieces = fieldPieces; // 移動前のコマ配列
        const trails: BallTrail[] = [];
        // 初期軌跡はPhase3で段階的に追加するため、ここではクリア
        setBallTrails([]);

        // 8. スナップショットに巻き戻し → EXECUTION再生
        if (state.turnStartSnapshot) {
          dispatch({ type: 'SET_DISPLAY_PIECES', pieces: state.turnStartSnapshot });
        }
        dispatch({ type: 'SET_TURN_PHASE', phase: 'EXECUTION' });

        clearReplayTimers();
        const evts = turnResult.events;

        // === 非同期イベント再生 ===
        const wait = (ms: number) => new Promise<void>(r => { replayTimerRef.current = setTimeout(r, Math.round(ms / animSpeed)); });

        (async () => {
          // テスト用フォールト注入（DEVビルドのみ有効）
          const viteDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
          if (viteDev && (window as unknown as { __fcmsForceReplayError?: boolean }).__fcmsForceReplayError) {
            throw new Error('__fcms_test_replay_error');
          }
          // Phase0: 全コマ同時移動（0.3秒待ち → APPLY_ENGINE_RESULT → 距離連動CSS transition）
          setResolvingPhase(0);
          await wait(300);
          // D2: 最長移動距離のコマに合わせて待機時間を算出
          // （Piece.tsxのtransitionと同じcalcPieceMoveDurationMsを使い、フェーズ演出とコマ移動を同期）
          let maxMoveMs = 0;
          for (const np of newFieldPieces) {
            const pp = prePieces.find(p => p.id === np.id);
            if (!pp || (pp.coord.col === np.coord.col && pp.coord.row === np.coord.row)) continue;
            const fromPx = hexToPixel(pp.coord);
            const toPx = hexToPixel(np.coord);
            maxMoveMs = Math.max(maxMoveMs, calcPieceMoveDurationMs(Math.hypot(toPx.x - fromPx.x, toPx.y - fromPx.y)));
          }
          dispatch({
            type: 'APPLY_ENGINE_RESULT',
            pieces: newPieces,
            scoreHome: newScoreHome,
            scoreAway: newScoreAway,
            freeBallHex: turnResult.board.freeBallHex ?? null,
            freeBallLastTouchedTeam: turnResult.board.freeBallLastTouchedTeam ?? null,
            freeBallLastTouchedPieceId: turnResult.board.freeBallLastTouchedPieceId ?? null,
            freeBallSource: turnResult.board.freeBallSource ?? null,
            possessionDelay: turnResult.board.possessionDelay ?? null,
            passiveTacticsTeams: turnResult.board.passiveTacticsTeams ?? [],
          });
          if (maxMoveMs > 0) await wait(maxMoveMs); // CSS transition完了を待つ（D2: 距離連動）

          // ドリブル軌跡を追加（移動完了後に表示）
          for (const ev of evts) {
            if (ev.type === 'PIECE_MOVED') {
              const movedEv = ev as import('../../engine/types').PieceMovedEvent;
              const prePiece = prePieces.find(pp => pp.id === movedEv.pieceId);
              if (prePiece && prePiece.hasBall) {
                trails.push({ from: movedEv.from, to: movedEv.to, type: 'dribble', result: 'success' });
              }
            }
          }
          if (trails.length > 0) setBallTrails([...trails]);

          // Phase1: 競合・タックル
          setResolvingPhase(1);
          const p1Effects: typeof phaseEffects = [];
          for (const ev of evts) {
            if (ev.type === 'COLLISION') {
              const ce = ev as CollisionEvent;
              p1Effects.push({ coord: ce.coord, icon: '💪', color: '#fff', text: '', burst: 'dust' });
              p1Effects.push({ coord: ce.coord, icon: '💫', color: '#aaa', text: '' });
            }
            if (ev.type === 'TACKLE') {
              const te = ev as TackleEvent;
              if (te.result.success) {
                p1Effects.push({ coord: te.coord, icon: '⚔', color: '#fff', text: t('battle.effect_tackle_short'), burst: 'impact' });
                const tkr = te.result.tackler;
                showOverlay(t('battle.effect_tackle'), {
                  subText: `${tkr.position} \u2605${tkr.cost}`,
                  duration: 1000, color: '#F97316', fontSize: 48,
                });
                soundManager.play('tackle');
              } else {
                // C4: タックルを振り切った突破の瞬間のみ砂煙（通常ドリブルでは出さない=メリハリ）
                p1Effects.push({ coord: te.coord, icon: '💨', color: '#00cccc', text: t('battle.effect_break_short'), burst: 'dust' });
                showOverlay(t('battle.effect_breakthrough'), { duration: 800, color: '#00dddd', fontSize: 40 });
              }
            }
          }
          setPhaseEffects(p1Effects);
          if (p1Effects.length > 0) await wait(500);

          // Phase2: ファウル
          setResolvingPhase(2);
          const p2Effects: typeof phaseEffects = [];
          for (const ev of evts) {
            if (ev.type === 'FOUL') {
              const fe = ev as EngineFoulEvent;
              p2Effects.push({ coord: fe.coord, icon: '🟨', color: '#ffcc00', text: t('battle.effect_foul_short') });
              showOverlay(t('battle.effect_foul'), {
                subText: fe.result.outcome === 'pk' ? 'PK' : 'FK',
                duration: 1500, color: '#FACC15', fontSize: 48,
              });
              soundManager.play('foul');
            }
          }
          setPhaseEffects(p2Effects);
          if (p2Effects.length > 0) await wait(500);

          // Phase3: ボール移動（パス/シュート）— FlyingBall で順番に再生
          setResolvingPhase(3);
          setPhaseEffects([]);
          // オフサイドイベントを先に検索（パス直後に表示するため）
          const offsideEv = evts.find((e): e is OffsideEvent => e.type === 'OFFSIDE');
          for (const ev of evts) {
            if (ev.type === 'PASS_DELIVERED') {
              const pe = ev as PassDeliveredEvent;
              const passer = postPieces.find(pp => pp.id === pe.passerId);
              if (passer) {
                // 軌跡を先に表示（D1: flightでボール飛行進捗と同期して線が伸びる）
                trails.push({ from: passer.coord, to: pe.receiverCoord, type: 'pass', result: 'success', flight: trailFlight(passer.coord, pe.receiverCoord) });
                setBallTrails([...trails]);
                soundManager.play('pass');
                // ボール飛行アニメーション
                await launchFlyingBall(passer.coord, pe.receiverCoord, 'pass');
                // パス直後にオフサイド判定結果を表示（同ターン内で即時）
                if (offsideEv) {
                  const receiver = turnResult.board.pieces.find(p => p.id === offsideEv.receiverId);
                  const coord = receiver?.coord ?? { col: 10, row: 16 };
                  setPhaseEffects([{ coord, icon: '🚩', color: '#ffcc00', text: t('battle.effect_offside_short') }]);
                  // C5b: 判定に使われたオフサイドラインをスナップショットから再構成して点滅表示
                  // （エンジンと同じ getOffsideLine を同じ入力=ターン開始時スナップショットで呼ぶ）
                  const attackTeam: Team = offsideEv.receiverId.startsWith('h') ? 'home' : 'away';
                  const offsideDefTeam: Team = attackTeam === 'home' ? 'away' : 'home';
                  const snaps = state.turnStartSnapshot ?? [];
                  const defenderSnaps = snaps.filter(sp => sp.team === offsideDefTeam && !sp.isBench);
                  const passerSnap = snaps.find(sp => sp.id === offsideEv.passerId);
                  if (defenderSnaps.length > 0) {
                    const lineRow = getOffsideLine(
                      defenderSnaps as unknown as EnginePiece[],
                      offsideDefTeam === 'home', // 守備側homeのゴールはrow 0（低い側）
                      passerSnap?.coord.row,
                    );
                    setOffsideFlash({ row: lineRow, startedAt: performance.now(), durationMs: OFFSIDE_FLASH_MS });
                  }
                  showOverlay(t('battle.effect_offside'), { duration: 1200, color: '#FACC15', fontSize: 48 });
                  await wait(800);
                  setPhaseEffects([]);
                  // G2: 審判がボールを守備側GKへ戻す飛行（瞬間移動の解消。軌跡線は残さない）
                  const acquired = evts.find((e): e is BallAcquiredEvent =>
                    e.type === 'BALL_ACQUIRED' && (e as BallAcquiredEvent).phase === 3);
                  const restartHolder = acquired
                    ? turnResult.board.pieces.find(p => p.id === acquired.pieceId) : undefined;
                  if (restartHolder) {
                    await launchFlyingBall(pe.receiverCoord, restartHolder.coord, 'pass');
                  }
                }
                await wait(150);
              }
            }
            if (ev.type === 'SHOOT') {
              const se = ev as ShootEvent;
              const shooter = postPieces.find(pp => pp.id === se.shooterId);
              if (shooter) {
                const goalRow = shooter.team === 'home' ? 33 : 0;
                const isMissed = se.result.outcome === 'missed';
                // G1: 枠外シュートは着弾点をゴール枠（col 7-14）の左右外側にずらす
                const goalCoord = isMissed
                  ? { col: Math.random() < 0.5 ? 5 : 16, row: goalRow }
                  : { col: 10, row: goalRow };
                // C3: 強シュート判定（コスト or ゴール至近。通常シュートは演出を変えない=メリハリ）
                const strong = isStrongShoot(shooter.cost, hexDistance(shooter.coord, { col: 10, row: goalRow }));
                const result = se.result.outcome === 'goal' ? 'goal' as const
                  : se.result.outcome === 'blocked' ? 'blocked' as const
                  : (se.result.outcome === 'saved_catch' || se.result.outcome === 'saved_ck') ? 'saved' as const
                  : isMissed ? 'missed' as const
                  : 'success' as const;
                // 軌跡を先に表示（D1: flightでボール飛行進捗と同期して線が伸びる / C3: strongは太線+グロー）
                trails.push({ from: shooter.coord, to: goalCoord, type: 'shoot', result, strong, flight: trailFlight(shooter.coord, goalCoord) });
                setBallTrails([...trails]);
                soundManager.play('shoot');
                // ボール飛行アニメーション
                await launchFlyingBall(shooter.coord, goalCoord, 'shoot');
                // C3: 強シュートのみ着弾の瞬間にカメラ微振動 + 衝撃波リング
                if (strong) {
                  triggerBoardShake();
                  setPhaseEffects(prev => [...prev, { coord: goalCoord, icon: '', color: '#fff', burst: 'impact' }]);
                }
                // 結果演出
                if (se.result.outcome === 'goal') {
                  soundManager.play('goal');
                } else if (isMissed) {
                  showOverlay(t('battle.effect_missed'), { duration: 1000, color: '#FACC15', fontSize: 44 });
                } else if (se.result.outcome === 'blocked') {
                  showOverlay(t('battle.effect_blocked'), { duration: 800, fontSize: 44 });
                } else if (se.result.outcome === 'saved_catch') {
                  const gk = postPieces.find(pp => pp.position === 'GK' && pp.team !== shooter.team);
                  showOverlay(t('battle.effect_gk_catch'), { duration: 800, color: '#22C55E', fontSize: 40 });
                } else if (se.result.outcome === 'saved_ck') {
                  const gk = postPieces.find(pp => pp.position === 'GK' && pp.team !== shooter.team);
                  showOverlay(t('battle.effect_great_save'), {
                    subText: gk ? `GK \u2605${gk.cost}` : undefined,
                    duration: 1200, color: '#22C55E', fontSize: 48,
                  });
                }
                await wait(400);
              }
            }
          }

          // Phase4: パスカット/オフサイド
          setResolvingPhase(4);
          const p4Effects: typeof phaseEffects = [];
          for (const ev of evts) {
            if (ev.type === 'PASS_CUT') {
              const pc = ev as PassCutEvent;
              const passer = postPieces.find(pp => pp.id === pc.passerId);
              const interceptorId = pc.result.cut1?.interceptor?.id ?? pc.result.cut2?.interceptor?.id;
              const interceptor = interceptorId ? turnResult.board.pieces.find(p => p.id === interceptorId) : null;
              if (passer && interceptor) {
                // 軌跡を先に表示 → ボール飛行（D1: flightで飛行進捗と同期）
                trails.push({ from: passer.coord, to: interceptor.coord, type: 'passCut', result: 'cut', flight: trailFlight(passer.coord, interceptor.coord) });
                setBallTrails([...trails]);
                await launchFlyingBall(passer.coord, interceptor.coord, 'pass');
              }
              const coord = interceptor?.coord ?? { col: 10, row: 16 };
              // C5a: インターセプト地点にオレンジの火花（reduced-motion時はImpactBurst側で自動省略されアイコンのみ）
              p4Effects.push({ coord, icon: '✋', color: '#ff8800', text: t('battle.effect_intercepted_short'), burst: 'spark' });
              showOverlay(t('battle.effect_ball_cut'), {
                subText: interceptor ? `${interceptor.position} \u2605${interceptor.cost}` : undefined,
                duration: 1200, color: '#ff8800', fontSize: 48,
              });
              soundManager.play('tackle');
            }
            // オフサイドはPhase3（パス直後）で表示済み
          }
          setPhaseEffects(p4Effects);
          if (p4Effects.length > 0) await wait(500);

          // フリーボール発生チェック
          for (const ev of evts) {
            if (ev.type === 'LOOSE_BALL') {
              showOverlay(t('battle.effect_loose_ball'), { duration: 1000, fontSize: 40 });
              await wait(400);
            }
          }

          // 遅延行為 / 消極的戦術
          for (const ev of evts) {
            if (ev.type === 'BATTLE_DELAY') {
              showOverlay(t('battle.effect_delay'), { duration: 1200, color: '#FACC15', fontSize: 44 });
              await wait(500);
              // G2: 審判がボールを相手GKへ戻す飛行（瞬間移動の解消。軌跡線は残さない）
              const de = ev as BattleDelayEvent;
              const awarded = de.awardedToPieceId
                ? turnResult.board.pieces.find(p => p.id === de.awardedToPieceId) : undefined;
              if (awarded) {
                await launchFlyingBall(de.coord, awarded.coord, 'pass');
              }
            }
            if (ev.type === 'PASSIVE_TACTICS') {
              showOverlay(t('battle.effect_passive_tactics'), { duration: 1200, color: '#FB7185', fontSize: 38 });
              await wait(500);
            }
          }

          // 全フェーズ完了
          setResolvingPhase(-1);
          setPhaseEffects([]);

          // 軌跡を1秒表示してからクリア
          await wait(800);
          setBallTrails([]);
          setOffsideFlash(null);

          // A7: FK/PK ミニゲーム遷移
          const foulEv = evts.find((e): e is EngineFoulEvent => e.type === 'FOUL');
          if (foulEv && foulEv.result.occurred) {
            // ファウルしたのはtackler側 → ファウルされた側（ドリブラー側）がキッカー
            const tacklerTeam: Team = foulEv.tacklerId.startsWith('h') ? 'home' : 'away';
            const fouledTeam: Team = tacklerTeam === 'home' ? 'away' : 'home';
            const isMyTeamFouled = fouledTeam === state.myTeam;

            const kickerPiece = fieldPieces.find(p =>
              p.team === fouledTeam && p.hasBall,
            ) ?? fieldPieces.find(p => p.team === fouledTeam && p.position === 'FW')
              ?? fieldPieces.find(p => p.team === fouledTeam && !p.isBench)
              ?? fieldPieces[0];
            const gkPiece = fieldPieces.find(p =>
              p.team === tacklerTeam && p.position === 'GK',
            ) ?? fieldPieces.find(p => p.team === tacklerTeam && !p.isBench)
              ?? fieldPieces[0];

            // COM vs COM: ミニゲームUIを表示せず即座に解決
            if (isComVsCom) {
              const attackerZone = Math.floor(Math.random() * 6);
              const gkZone = Math.floor(Math.random() * 6);
              const guessedRight = attackerZone === gkZone;
              const isPK = foulEv.result.outcome === 'pk';
              const baseRate = isPK
                ? (guessedRight ? kickerPiece.cost * 0.10 : Math.min(0.95, kickerPiece.cost * 0.15 + 0.40))
                : (guessedRight ? kickerPiece.cost * 0.15 : Math.min(0.95, kickerPiece.cost * 0.20 + 0.30));
              const kickSuccess = Math.random() < baseRate;

              if (kickSuccess) {
                if (fouledTeam === 'home') newScoreHome++; else newScoreAway++;
                goalScoredRef.current = { scored: true, scorerTeam: fouledTeam };
                showOverlay(t('battle.effect_goal'), {
                  subText: `${isPK ? 'PK' : 'FK'} ${newScoreHome} - ${newScoreAway}`,
                  duration: 2000, color: '#FFD700', fontSize: 64, glow: true,
                });
                await wait(2000);
                const kickoff = fouledTeam === 'home' ? 'away' : 'home';
                const resetPieces = createGoalRestartPieces(formationData, kickoff, state.board.pieces, opponent);
                goalScoredRef.current = { scored: false, scorerTeam: null };
                dispatch({
                  type: 'SET_BOARD',
                  board: { pieces: resetPieces },
                  turn: state.turn,
                  scoreHome: newScoreHome,
                  scoreAway: newScoreAway,
                });
              } else {
                showOverlay(guessedRight ? t('battle.effect_save') : t('battle.effect_miss'), { duration: 1200, fontSize: 48 });
                await wait(1200);
                // Phase H: GKがボールを得て動的配置で仕切り直し（COM観戦は演出なしで盤面整合のみ）
                const defenseTeam: Team = fouledTeam === 'home' ? 'away' : 'home';
                const restartPieces = createSetPieceRestartPieces({
                  currentPieces: state.board.pieces, defenseTeam,
                  restartType: isPK ? 'pk_fail' : 'fk_fail',
                  formationData, opponent, seed: state.turn,
                  scoreHome: newScoreHome, scoreAway: newScoreAway,
                  turn: state.turn, maxTurn,
                });
                dispatch({
                  type: 'SET_BOARD',
                  board: { pieces: restartPieces, freeBallHex: null },
                  turn: state.turn,
                  scoreHome: newScoreHome,
                  scoreAway: newScoreAway,
                });
              }
              setBallTrails([]);
              clearReplayTimers();
              dispatch({ type: 'NEXT_TURN' });
              return;
            }

            if (foulEv.result.outcome === 'pk') {
              setMiniGame({
                type: 'pk', coord: foulEv.coord,
                kickerPiece: kickerPiece ?? fieldPieces[0],
                gkPiece: gkPiece ?? fieldPieces[0],
                isKicker: isMyTeamFouled,
                fouledTeam,
              });
              setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
              clearReplayTimers(); // 安全タイムアウトをキャンセル
              return;
            } else if (foulEv.result.outcome === 'fk') {
              setMiniGame({
                type: 'fk', coord: foulEv.coord,
                kickerPiece: kickerPiece ?? fieldPieces[0],
                gkPiece: gkPiece ?? fieldPieces[0],
                isAttacker: isMyTeamFouled,
                fouledTeam,
              });
              setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
              clearReplayTimers(); // 安全タイムアウトをキャンセル
              return;
            }
          }

          // A7: CK遷移
          const ckShoot = evts.find(
            (e): e is ShootEvent => e.type === 'SHOOT' && e.result.outcome === 'saved_ck',
          );
          if (ckShoot) {
            const ckAttackTeam: Team = ckShoot.shooterId.startsWith('h') ? 'home' : 'away';

            // COM vs COM: CKミニゲームも即座に解決
            if (isComVsCom) {
              const defenseTeam: Team = ckAttackTeam === 'home' ? 'away' : 'home';
              // 簡易CK解決: 攻撃側が50%でボール獲得
              const attackerWon = Math.random() < 0.5;
              showOverlay(attackerWon ? t('battle.ck_attack_success') : t('battle.ck_defense_clear'), { duration: 800, fontSize: 36 });
              await wait(800);
              let boardPieces: PieceData[];
              let freeBallHex: HexCoord | null = null;
              if (attackerWon) {
                // G3: 相手ゴールに最も近い非GKへ（距離第一・FW優先はタイブレーク）
                const holder = pickHeadingChanceReceiver(state.board.pieces, ckAttackTeam);
                const ballState = setBallHolder(state.board.pieces, holder?.id ?? null);
                boardPieces = ballState.pieces;
                freeBallHex = ballState.freeBallHex;
              } else {
                // 守備クリア = ゴールキック: 動的配置で再配置（COM観戦はワイプ演出を省略）
                boardPieces = createSetPieceRestartPieces({
                  currentPieces: state.board.pieces, defenseTeam, restartType: 'goalkick',
                  formationData, opponent, seed: state.turn,
                  scoreHome: newScoreHome, scoreAway: newScoreAway,
                  turn: state.turn, maxTurn,
                });
              }
              dispatch({
                type: 'SET_BOARD',
                board: { pieces: boardPieces, freeBallHex },
                turn: state.turn,
                scoreHome: newScoreHome,
                scoreAway: newScoreAway,
              });
              setBallTrails([]);
              clearReplayTimers();
              dispatch({ type: 'NEXT_TURN' });
              return;
            }

            const isMyAttack = ckAttackTeam === state.myTeam;
            const attackPieces = fieldPieces
              .filter(p => p.team === ckAttackTeam && p.position !== 'GK')
              .slice(0, 5);
            setMiniGame({ type: 'ck', isAttacker: isMyAttack, pieces: attackPieces, attackTeam: ckAttackTeam });
            setMiniGameCountdown(MINIGAME_CK_COUNTDOWN);
            clearReplayTimers(); // 安全タイムアウトをキャンセル
            return;
          }

          // G1: 枠外シュート（missed）→ 守備側ゴールキック
          // エンジンはmissedをフェーズ外処理としてhasBallをシューターに残すため、
          // ここで検出してゴールキック再配置に遷移させる（放置するとボールが足元にワープして攻撃続行）
          const missedRestart = getMissedShootRestart(evts as unknown as GameEvent[]);
          if (missedRestart) {
            await performGoalKickRestart({
              currentPieces: newPieces,
              defenseTeam: missedRestart.defenseTeam,
              restartType: 'goalkick',
              turn: state.turn,
              scoreHome: newScoreHome,
              scoreAway: newScoreAway,
              maxTurn,
            });
            return;
          }

          // A6: ゴール判定
          dispatch({ type: 'SET_TURN_PHASE', phase: 'EVENT' });
          // リプレイ正常完了 → 安全タイマーをクリア（二重NEXT_TURN防止）
          clearReplayTimers();
          if (goalScoredRef.current.scored) {
            setGoalCelebration({
              team: goalScoredRef.current.scorerTeam ?? 'home',
              scoreHome: newScoreHome,
              scoreAway: newScoreAway,
            });
            soundManager.playGoalCelebration();
            setCeremony('goal');
            await wait(GOAL_CEREMONY_MS);
            setCeremony(null);
            const kickoff = goalScoredRef.current.scorerTeam === 'home' ? 'away' : 'home';
            const resetPieces = createGoalRestartPieces(formationData, kickoff, state.board.pieces, opponent);
            goalScoredRef.current = { scored: false, scorerTeam: null };
            dispatch({
              type: 'SET_BOARD',
              board: { pieces: resetPieces },
              turn: state.turn,
              scoreHome: newScoreHome,
              scoreAway: newScoreAway,
            });
            dispatch({ type: 'NEXT_TURN' });
          } else {
            dispatch({ type: 'SET_TURN_PHASE', phase: 'TURN_END' });
            await wait(500);
            dispatch({ type: 'NEXT_TURN' });
          }
        })().catch((e) => {
          // フェイルセーフ: 再生チェーンのどこで例外が出てもターン進行を復旧させる。
          // 特にゴール演出はclearReplayTimers()後のため、ここが無いと8秒安全弁も効かず
          // turnPhaseがEXECUTION/EVENTのまま暗転ブロッカーが永久に残る。
          console.error('[Battle] replay chain error: forcing turn recovery', e);
          goalScoredRef.current = { scored: false, scorerTeam: null };
          setResolvingPhase(-1);
          setPhaseEffects([]);
          setBallTrails([]);
          setOffsideFlash(null);
          setFlyingBall(null);
          setCeremony(null);
          setGoalCelebration(null);
          clearReplayTimers();
          dispatch({ type: 'NEXT_TURN' });
        });

        // 安全タイムアウト（async再生が何らかの理由で止まった場合）
        replaySafetyRef.current = setTimeout(() => {
          console.warn(`[Battle] Safety timeout (${SAFETY_TIMEOUT_MS}ms): forcing NEXT_TURN`);
          replaySafetyRef.current = null;
          goalScoredRef.current = { scored: false, scorerTeam: null };
          setResolvingPhase(-1);
          setPhaseEffects([]);
          setBallTrails([]);
          setOffsideFlash(null);
          setFlyingBall(null);
          setMiniGame(null);
          clearReplayTimers();
          dispatch({ type: 'NEXT_TURN' });
        }, SAFETY_TIMEOUT_MS);

      } catch (e) {
        console.error('[Battle] processTurn error:', e);
        dispatch({ type: 'NEXT_TURN' });
        clearReplayTimers();
      }
    } else {
      // ── オンライン対戦: TURN_INPUT をWebSocket送信 ──
      const currentSeq = sequenceRef.current;

      const planned=[...state.orders.values()];
      const route=clock && state.passes?.length
        ? [...state.passes,...planned.filter(o=>o.action!=='pass')] : planned;
      const rawOrders = route.map(order => ({
        piece_id: order.pieceId,
        action: order.action ?? 'move',
        target_hex: order.targetHex ? [order.targetHex.col, order.targetHex.row] as [number, number] : undefined,
        target_piece: order.targetPieceId,
        bench_piece: order.benchPieceId,
      }));

      const turnInput = {
        type: 'TURN_INPUT',
        match_id: matchId ?? '',
        turn: state.turn,
        player_id: '', // サーバーが認証済みWS attachment.userId で上書きするため空で送る
        sequence: currentSeq,
        // 同一ミリ秒の二重送信でも衝突しないよう sequence + 乱数を含める
        // （旧形式 matchId_turn_ms は二重確定で Duplicate nonce 拒否の原因になっていた）
        nonce: `${matchId}_${state.turn}_${currentSeq}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        orders: rawOrders,
        client_hash: '', // 盤面ハッシュ(任意のアンチチート用途)。現状サーバー未検証のため空
        timestamp: Date.now(),
      };

      const sent = wsSend(turnInput);
      if (sent) {
        // sequenceは送信に成功した時だけ消費する
        // （再接続中のsend破棄でsequenceだけ進むと、以後の入力が全拒否される原因になっていた）
        sequenceRef.current++;
      } else {
        // 送信できなかったらINPUTに戻して再試行可能にする
        dispatch({ type: 'SET_TURN_PHASE', phase: 'INPUT' });
      }
    }
    if (isMobile && navigator.vibrate) {
      navigator.vibrate([50, 30, 50]);
    }
  }, [intervalData,clock,isCom, isComVsCom, matchId, state, dispatch, isMobile, wsSend, boardContext, formationData, clearReplayTimers, comDifficulty, performGoalKickRestart, platformUserId]);

  // COM観戦用: handleConfirmの最新参照を保持
  handleConfirmRef.current = handleConfirm;

  // COM vs COM 自動ターン進行: INPUTフェーズになったら自動でhandleConfirm
  useEffect(() => {
    if (!isComVsCom) return;
    if (state.turnPhase !== 'INPUT' || state.status !== 'playing') return;
    const timer = setTimeout(() => {
      handleConfirmRef.current?.();
    }, 300);
    return () => clearTimeout(timer);
  }, [isComVsCom, state.turnPhase, state.status]);

  const handleTimeout = useCallback(() => {
    handleConfirm();
  }, [handleConfirm]);

  const handleSetMode = useCallback(
    (mode: ActionMode) => {
      if(mode!=='pass')setChain(false);
      dispatch({ type: 'SET_ACTION_MODE', mode });
    },
    [dispatch],
  );

  // 交代の残り回数: 上限(MAX_SUBSTITUTIONS) − ハーフタイム使用 − インゲーム使用 − 今ターンの保留交代命令
  const pendingSubOrders = [...state.orders.values()].filter(o => o.action === 'substitute').length;
  const remainingSubs = Math.max(
    0,
    MAX_SUBSTITUTIONS - halftimeSubsUsed - inGameSubsUsed - pendingSubOrders,
  );
  const remainingSubsRef = useRef(remainingSubs);
  remainingSubsRef.current = remainingSubs;

  const handleSubstitute = useCallback(
    (fieldPieceId: string, benchPieceId: string) => {
      if (remainingSubsRef.current <= 0) return; // 上限到達 → 交代命令を追加しない
      dispatch({
        type: 'ADD_ORDER',
        order: { pieceId: fieldPieceId, action: 'substitute', benchPieceId },
      });
    },
    [dispatch],
  );

  // ── A7: ミニゲームカウントダウン ──
  useEffect(() => {
    if (!miniGame) return;
    if (miniGameCountdown <= 0) return;
    const t = setTimeout(() => setMiniGameCountdown(prev => prev - 1), MINIGAME_COUNTDOWN_INTERVAL_MS);
    return () => clearTimeout(t);
  }, [miniGame, miniGameCountdown]);

  // ── COM GKのゾーン選択AI（ランダムではなく傾向バイアス付き） ──
  const comGkHistory = useRef<number[]>([]);
  const ZONE_LABELS_6 = [
    t('course.top_left'), t('course.top_center'), t('course.top_right'),
    t('course.bottom_left'), t('course.bottom_center'), t('course.bottom_right'),
  ];

  /** COMのGKゾーン選択: プレイヤーの過去選択を学習し、頻出ゾーンに寄せる */
  const pickComGkZone = useCallback((): number => {
    const history = comGkHistory.current;
    if (history.length < 2) {
      // 最初の2回は中央寄りバイアス（上下の中央を50%で選ぶ）
      if (Math.random() < 0.5) return Math.random() < 0.5 ? 1 : 4; // 中上 or 中下
      return Math.floor(Math.random() * 6);
    }
    // 過去のプレイヤー選択から頻度を計算
    const freq = [0, 0, 0, 0, 0, 0];
    for (const z of history) freq[z]++;
    // 頻出ゾーンに重み付け（頻度+1をベースに抽選）
    const weights = freq.map(f => f + 1);
    // 難易度による精度: beginnerは重み均等化、maniacはより鋭い
    const sharpness = comDifficulty === 'beginner' ? 0.3 : comDifficulty === 'maniac' ? 1.5 : 1.0;
    const adjusted = weights.map(w => Math.pow(w, sharpness));
    const total = adjusted.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < 6; i++) {
      r -= adjusted[i];
      if (r <= 0) return i;
    }
    return 5;
  }, [comDifficulty]);

  // ── A7: FK/PKミニゲーム完了ハンドラ（ゾーン対決を解決してボール所持者を設定） ──
  const handleFKComplete = useCallback((data: import('../components/minigame/FKGame').FKInput) => {
    if (!miniGame || miniGame.type !== 'fk') return;
    const { kickerPiece, gkPiece, fouledTeam } = miniGame;
    const defenseTeam: Team = fouledTeam === 'home' ? 'away' : 'home';

    // COM守備のゾーン選択（学習型AI）
    const comZone = pickComGkZone();
    if (!isComVsCom) comGkHistory.current.push(data.zone); // プレイヤーの選択を記録（COM vs COMでは不要）
    const attackerZone = data.zone;
    const gkGuessedRight = attackerZone === comZone;

    let kickSuccess: boolean;
    if (gkGuessedRight) {
      kickSuccess = Math.random() < kickerPiece.cost * 0.15;
    } else {
      kickSuccess = Math.random() < Math.min(0.95, kickerPiece.cost * 0.20 + 0.30);
    }
    if (data.kickType === 'lob' && gkGuessedRight) {
      kickSuccess = kickSuccess || Math.random() < 0.25;
    }

    const currentPieces = state.board.pieces;
    let newScoreHome = state.scoreHome;
    let newScoreAway = state.scoreAway;

    // 結果フィードバック: キッカーvsGKのゾーン対比を表示
    const kickLabel = ZONE_LABELS_6[attackerZone];
    const gkLabel = ZONE_LABELS_6[comZone];
    const matchup = gkGuessedRight ? t('battle.gk_read_hit') : t('battle.gk_read_miss');

    if (kickSuccess) {
      if (fouledTeam === 'home') newScoreHome++; else newScoreAway++;
      showOverlay(t('battle.effect_goal'), {
        subText: `${kickLabel} → ${gkGuessedRight ? t('battle.power_breakthrough') : t('battle.in_frame_goal')}\n${t('battle.kicker_vs_gk', { kicker: kickLabel, gk: gkLabel })}\n${newScoreHome} - ${newScoreAway}`,
        duration: 2500, color: '#FFD700', fontSize: 64, glow: true,
      });
      const kickoff = fouledTeam === 'home' ? 'away' : 'home';
      const resetPieces = createGoalRestartPieces(formationData, kickoff, currentPieces, opponent);
      setMiniGame(null);
      setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
      dispatch({
        type: 'SET_BOARD',
        board: { pieces: resetPieces },
        turn: state.turn,
        scoreHome: newScoreHome,
        scoreAway: newScoreAway,
      });
      dispatch({ type: 'NEXT_TURN' });
      clearReplayTimers();
      return;
    }

    // FK失敗: 守備側がボールを得て仕切り直し（Phase H: ワイプ演出 + 動的再配置）
    showOverlay(gkGuessedRight ? t('battle.effect_great_save') : t('battle.effect_missed'), {
      subText: `${matchup}\n${t('battle.kicker_vs_gk', { kicker: kickLabel, gk: gkLabel })}`,
      duration: 1500, color: '#4ade80', fontSize: 48,
    });
    setMiniGame(null);
    setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
    performGoalKickRestart({
      currentPieces, defenseTeam, restartType: 'fk_fail',
      turn: state.turn, scoreHome: state.scoreHome, scoreAway: state.scoreAway,
      maxTurn: HALF_TURNS * 2 + state.additionalTime1 + state.additionalTime2,
    }).catch((e) => {
      // フェイルセーフ: ワイプ中の例外でもターン進行を復旧
      console.error('[Battle] FK restart error: forcing turn recovery', e);
      setCeremony(null);
      clearReplayTimers();
      dispatch({ type: 'NEXT_TURN' });
    });
  }, [miniGame, state, dispatch, clearReplayTimers, formationData, showOverlay, pickComGkZone, isComVsCom, performGoalKickRestart]);

  const handlePKComplete = useCallback((zone: number) => {
    if (!miniGame || miniGame.type !== 'pk') return;
    const { kickerPiece, gkPiece, fouledTeam } = miniGame;
    const defenseTeam: Team = fouledTeam === 'home' ? 'away' : 'home';

    // COM側のゾーン選択（学習型AI）
    const comZone = pickComGkZone();
    comGkHistory.current.push(zone); // プレイヤーの選択を記録
    const kickerZone = zone;
    const gkGuessedRight = kickerZone === comZone;

    let kickSuccess: boolean;
    if (gkGuessedRight) {
      kickSuccess = Math.random() < kickerPiece.cost * 0.10;
    } else {
      kickSuccess = Math.random() < Math.min(0.95, kickerPiece.cost * 0.15 + 0.40);
    }

    const currentPieces = state.board.pieces;
    let newScoreHome = state.scoreHome;
    let newScoreAway = state.scoreAway;

    const kickLabel = ZONE_LABELS_6[kickerZone];
    const gkLabel = ZONE_LABELS_6[comZone];
    const matchup = gkGuessedRight ? t('battle.gk_read_hit') : t('battle.gk_read_miss');

    if (kickSuccess) {
      if (fouledTeam === 'home') newScoreHome++; else newScoreAway++;
      showOverlay(t('battle.effect_goal'), {
        subText: `${kickLabel} → ${gkGuessedRight ? t('battle.power_breakthrough') : t('battle.in_frame_goal')}\n${t('battle.kicker_vs_gk', { kicker: kickLabel, gk: gkLabel })}\n${newScoreHome} - ${newScoreAway}`,
        duration: 2500, color: '#FFD700', fontSize: 64, glow: true,
      });
      const kickoff = fouledTeam === 'home' ? 'away' : 'home';
      const resetPieces = createGoalRestartPieces(formationData, kickoff, currentPieces, opponent);
      setMiniGame(null);
      setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
      dispatch({
        type: 'SET_BOARD',
        board: { pieces: resetPieces },
        turn: state.turn,
        scoreHome: newScoreHome,
        scoreAway: newScoreAway,
      });
      dispatch({ type: 'NEXT_TURN' });
      clearReplayTimers();
      return;
    }

    // PK失敗: 守備側（GK）がボールを得て仕切り直し（Phase H: ワイプ演出 + 動的再配置）
    showOverlay(gkGuessedRight ? t('battle.effect_great_save') : t('battle.effect_missed'), {
      subText: `${matchup}\n${t('battle.kicker_vs_gk', { kicker: kickLabel, gk: gkLabel })}`,
      duration: 1500, color: '#4ade80', fontSize: 48,
    });
    setMiniGame(null);
    setMiniGameCountdown(MINIGAME_FK_PK_COUNTDOWN);
    performGoalKickRestart({
      currentPieces, defenseTeam, restartType: 'pk_fail',
      turn: state.turn, scoreHome: state.scoreHome, scoreAway: state.scoreAway,
      maxTurn: HALF_TURNS * 2 + state.additionalTime1 + state.additionalTime2,
    }).catch((e) => {
      // フェイルセーフ: ワイプ中の例外でもターン進行を復旧
      console.error('[Battle] PK restart error: forcing turn recovery', e);
      setCeremony(null);
      clearReplayTimers();
      dispatch({ type: 'NEXT_TURN' });
    });
  }, [miniGame, state, dispatch, clearReplayTimers, formationData, showOverlay, pickComGkZone, isComVsCom, performGoalKickRestart]);

  // ── A7: CKミニゲーム完了ハンドラ（ゾーン対決を解決してボール所持者を設定） ──
  const handleCKComplete = useCallback(async (data: import('../components/minigame/CKGame').CKInput) => {
    if (!miniGame || miniGame.type !== 'ck') return;

    const attackTeam = miniGame.attackTeam;
    const defenseTeam: Team = attackTeam === 'home' ? 'away' : 'home';
    const currentPieces = state.board.pieces;

    // 守備側のゾーン配置を生成（COM対戦）
    const defFieldPieces = currentPieces.filter(
      p => p.team === defenseTeam && !p.isBench && p.position !== 'GK',
    );
    const defSelected = defFieldPieces
      .sort((a, b) => b.cost - a.cost)
      .slice(0, 3);
    const ckZones: Array<'near' | 'center' | 'far'> = ['near', 'center', 'far'];
    const defZones = comDifficulty === 'beginner'
      ? ckZones
      : [...ckZones].sort((a, b) => {
          const aCost = data.placements.find(p => p.zone === a)
            ? (miniGame.pieces.find(p => p.id === data.placements.find(ap => ap.zone === a)?.pieceId)?.cost ?? 0)
            : 0;
          const bCost = data.placements.find(p => p.zone === b)
            ? (miniGame.pieces.find(p => p.id === data.placements.find(ap => ap.zone === b)?.pieceId)?.cost ?? 0)
            : 0;
          return bCost - aCost;
        });
    const defPlacements = defSelected.map((p, i) => ({ pieceId: p.id, zone: defZones[i] }));

    // ゾーン対決: 各ゾーンで攻撃コマ vs 守備コマのコスト比較
    let attackWins = 0;
    const CK_ZONE_LABELS = { near: t('battle.ck_zone_near'), center: t('battle.ck_zone_center'), far: t('battle.ck_zone_far') } as const;
    const zoneResults: string[] = [];
    for (const zone of ckZones) {
      const atkPlacement = data.placements.find(p => p.zone === zone);
      const defPlacement = defPlacements.find(p => p.zone === zone);
      const atkCost = atkPlacement
        ? (miniGame.pieces.find(p => p.id === atkPlacement.pieceId)?.cost ?? 1)
        : 0;
      const defCost = defPlacement
        ? (defSelected.find(p => p.id === defPlacement.pieceId)?.cost ?? 1)
        : 0;

      let won = false;
      if (atkCost > defCost) {
        attackWins++;
        won = true;
      } else if (atkCost === defCost) {
        if (Math.random() < 0.5) { attackWins++; won = true; }
      }
      const mark = won ? 'O' : 'X';
      zoneResults.push(`${CK_ZONE_LABELS[zone]}: ★${atkCost} vs ★${defCost} → ${mark}`);
    }

    // 結果判定: 3勝=ゴール / 2勝=ヘディングチャンス(攻撃継続) / それ以下=守備クリア=ゴールキック
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    const zoneSummary = `${zoneResults.join('\n')}\n${tn('battle.zone_wins', attackWins, { wins: attackWins })}`;

    setMiniGame(null);
    setMiniGameCountdown(MINIGAME_CK_COUNTDOWN);
    clearReplayTimers();

    // ── 3ゾーン全勝: ゴール → キックオフ再配置 ──
    if (attackWins === 3) {
      const newScoreHome = state.scoreHome + (attackTeam === 'home' ? 1 : 0);
      const newScoreAway = state.scoreAway + (attackTeam === 'away' ? 1 : 0);
      setGoalCelebration({ team: attackTeam, scoreHome: newScoreHome, scoreAway: newScoreAway });
      soundManager.playGoalCelebration();
      setCeremony('goal');
      await wait(GOAL_CEREMONY_MS);
      setCeremony(null);
      // 失点した守備側がキックオフ
      const resetPieces = createGoalRestartPieces(formationData, defenseTeam, currentPieces, opponent);
      dispatch({
        type: 'SET_BOARD',
        board: { pieces: resetPieces },
        turn: state.turn, scoreHome: newScoreHome, scoreAway: newScoreAway,
      });
      dispatch({ type: 'NEXT_TURN' });
      return;
    }

    // ── 2ゾーン勝利: ヘディングチャンス（攻撃継続・コマ位置はそのまま） ──
    if (attackWins === 2) {
      // G3: 相手ゴールに最も近い非GKへ（距離第一・FW優先はタイブレーク）。
      // 遠くのFWに飛ばすと着地点までボールがワープして見えるため
      const candidate = pickHeadingChanceReceiver(currentPieces, attackTeam);
      showOverlay(t('battle.heading_chance'), { subText: zoneSummary, duration: 2000, color: '#ffd700', fontSize: 40 });
      // G2同様: 旧ボール位置から受け手への飛行を挟む（軌跡線は残さない）
      const prevHolder = currentPieces.find(p => p.hasBall && !p.isBench);
      if (candidate && prevHolder && prevHolder.id !== candidate.id) {
        await launchFlyingBall(prevHolder.coord, candidate.coord, 'pass');
      }
      const ballState = setBallHolder(currentPieces, candidate?.id ?? null);
      dispatch({
        type: 'SET_BOARD',
        board: { pieces: ballState.pieces, freeBallHex: ballState.freeBallHex },
        turn: state.turn, scoreHome: state.scoreHome, scoreAway: state.scoreAway,
      });
      dispatch({ type: 'NEXT_TURN' });
      return;
    }

    // ── 1ゾーン以下: 守備クリア = ゴールキック（ワイプ演出 → 動的再配置。G1と共通化） ──
    showOverlay(t('battle.clear_success'), { subText: zoneSummary, duration: 1600, color: '#4ade80', fontSize: 40 });
    await performGoalKickRestart({
      currentPieces, defenseTeam, restartType: 'goalkick',
      turn: state.turn, scoreHome: state.scoreHome, scoreAway: state.scoreAway,
      maxTurn: HALF_TURNS * 2 + state.additionalTime1 + state.additionalTime2,
    });
  }, [miniGame, state.board.pieces, state.turn, state.scoreHome, state.scoreAway, dispatch, clearReplayTimers, showOverlay, comDifficulty, formationData, setCeremony, performGoalKickRestart, launchFlyingBall]);

  // PC: 右クリックコンテキストメニュー（§3-2）
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (isMobile) return;
      e.preventDefault();
      // ボード座標からコマを探す（HexBoardがclickで処理済みなので、ここではselectされたコマに対してメニュー表示）
      if (state.selectedPieceId) {
        setContextMenu({ x: e.clientX, y: e.clientY, pieceId: state.selectedPieceId });
      }
    },
    [isMobile, state.selectedPieceId],
  );

  // ================================================================
  // 切断バナー（§4-4）
  // ================================================================
  const editor=intervalData && <IntervalEditor data={intervalData} connected={wsStatus==='connected'}
    storageKey={draftKey+':interval'} send={wsSend}/>;
  const disconnectBannerEl = disconnectBanner && (
    <div style={{
      padding: '6px 16px',
      background: disconnectBannerPositive ? '#2a8a2a' : '#cc8800',
      color: '#fff',
      fontSize: 13,
      textAlign: 'center',
      flexShrink: 0,
    }}>
      {disconnectBanner}
    </div>
  );

  // ── 演出オーバーレイ（共通） ──
  const ceremonyEl = (
    <CeremonyLayer
      ceremony={ceremony}
      showResultBtn={showResultBtn}
      scoreHome={state.scoreHome}
      scoreAway={state.scoreAway}
      goalCelebration={goalCelebration}
      turn={state.turn}
      myTeam={state.myTeam}
      pieces={state.board.pieces}
      halftimeSubsUsed={halftimeSubsUsed}
      onHalftimeSubstitute={(fieldPieceId, benchPieceId) => {
        dispatch({ type: 'HALFTIME_SUBSTITUTE', fieldPieceId, benchPieceId });
        setHalftimeSubsUsed(prev => prev + 1);
      }}
      onHalftimeReady={() => setHalftimeReady(true)}
      halftimeCountdown={halftimeCountdown}
      cumulativeEvents={cumulativeEventsRef.current}
      boardPieces={state.board.pieces}
      onMatchEnd={(data) => onMatchEnd?.({ ...data,...outcome, replayTurns: replayTurnsRef.current })}
      onNavigate={onNavigate}
    />
  );

  // ── ボール表示の排他制御 ──
  // FlyingBall飛行中 or freeBallHex存在時はコマのhasBallを抑制
  const displayPieces = useMemo(() => {
    if (flyingBall) {
      return state.board.pieces.map(p => p.hasBall ? { ...p, hasBall: false } : p);
    }
    return state.board.pieces;
  }, [state.board.pieces, flyingBall]);

  // ── 選択中コマの状態表示（操作説明ではなく、現在の状態だけを表示） ──
  const selectedOrder = selectedPiece ? state.orders.get(selectedPiece.id) : undefined;
  const selectedAction = selectedOrder?.action ?? state.actionMode;
  const selectedActionLabel = (() => {
    switch (selectedAction) {
      case 'move': return t('action.move');
      case 'dribble': return t('action.dribble');
      case 'pass': return t('action.pass');
      case 'throughPass': return t('action.through_pass');
      case 'shoot': return t('action.shoot');
      case 'substitute': return t('action.sub');
      default: return null;
    }
  })();
  const selectedStatusLabel = selectedOrder
    ? t('battle.status_ordered')
    : selectedPiece?.hasBall
    ? t('battle.status_holding_ball')
    : selectedPiece
    ? t('battle.status_selected')
    : null;
  const radialBallActionPieceId = state.turnPhase === 'INPUT'
    && selectedPiece?.hasBall
    && selectedPiece.team === state.myTeam
    && state.actionMode === null
    && !state.orders.has(selectedPiece.id)
    ? selectedPiece.id
    : null;

  // ── A10: フェーズ別ラベル ──
  const phaseLabels = [t('action.move'), t('battle.phase_collision'), t('battle.phase_foul'), t('battle.phase_ball_move'), t('battle.phase_passcut_offside')];

  // ── 実行中 / 相手待ちバナー ──
  const resolvingBannerEl = (isResolving || isWaiting) && (
    <div style={{
      position: 'fixed', bottom: 0, left: 0, right: 0,
      padding: '8px 0', textAlign: 'center',
      background: isResolving ? 'rgba(37,99,235,0.9)' : 'rgba(180,130,20,0.9)',
      color: '#fff', fontSize: 13, fontWeight: 600,
      zIndex: 190, pointerEvents: 'none',
    }}>
      {isResolving
        ? `${t('battle.executing')}${resolvingPhase >= 0 ? ` — ${phaseLabels[resolvingPhase] ?? ''}` : ''}`
        : t('battle.waiting_opponent_input')}
    </div>
  );

  // ── A7: ミニゲームオーバーレイ（共通） ──
  const miniGameEl = miniGame && (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)',
      zIndex: 210, display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      {miniGame.type === 'fk' && (
        <FKGame
          isAttacker={miniGame.isAttacker}
          onSubmit={(data) => handleFKComplete(data)}
          isMobile={isMobile}
          countdown={miniGameCountdown}
          kickerInfo={{ position: miniGame.kickerPiece.position, cost: miniGame.kickerPiece.cost }}
          gkInfo={{ position: miniGame.gkPiece.position, cost: miniGame.gkPiece.cost }}
        />
      )}
      {miniGame.type === 'pk' && (
        <PKGame
          isKicker={miniGame.isKicker}
          isMobile={isMobile}
          onSubmit={(zone) => handlePKComplete(zone)}
          countdown={miniGameCountdown}
          kickerInfo={{ position: miniGame.kickerPiece.position, cost: miniGame.kickerPiece.cost }}
          gkInfo={{ position: miniGame.gkPiece.position, cost: miniGame.gkPiece.cost }}
        />
      )}
      {miniGame.type === 'ck' && (
        <CKGame
          isAttacker={miniGame.isAttacker}
          availablePieces={miniGame.pieces}
          onSubmit={(data) => handleCKComplete(data)}
          isMobile={isMobile}
          countdown={miniGameCountdown}
        />
      )}
    </div>
  );

  // ================================================================
  // スマホ UI（§2）
  // ================================================================
  if (isMobile) {
    const unorderedPieces = myPieces.filter((p) => !state.orders.has(p.id));
    const choosingReceiver=!!clock && state.actionMode==='pass' && selectedPiece?.hasBall;
    const shortcuts=choosingReceiver?myPieces.filter(p=>passTargetHexes.some(h=>h.col===p.coord.col && h.row===p.coord.row)):unorderedPieces;
    const number=(id:string)=>'#'+(Number(id.slice(1))||id);
    const holder=myPieces.find(p=>p.hasBall);
    const route=state.passes??[];
    const reviewOrders=[...route,...Array.from(state.orders.values()).filter(o=>o.action!=='pass')];
    const names={move:'action.move',dribble:'action.dribble',shoot:'action.shoot',pass:'action.pass',
      throughPass:'action.through_pass',substitute:'action.sub',skill:'action.skill'} as const;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        {ceremonyEl}
        {resolvingBannerEl}
        {editor}{disconnectBannerEl}
        {miniGameEl}
        {/* ヘッダー（44px）: スコア | 試合時間 | 残り時間 | 指示カウント */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          height: 44,
          padding: '0 12px',
          background: 'rgba(20, 20, 40, 0.95)',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          flexShrink: 0,
          zIndex: 40,
        }}>
          {/* 左: スコア */}
          <span style={{ fontSize: 20, fontWeight: 'bold', letterSpacing: 1 }}>
            {state.scoreHome}<span style={{ color: '#555', margin: '0 3px' }}>-</span>{state.scoreAway}
          </span>

          {/* 中央: 試合時間（大きめ）+ 残り持ち時間（小さめ）+ Turn表示（E1） */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{
              fontSize: 18, fontWeight: 800, letterSpacing: 1,
              color: turnInfo.isAT ? '#ff4444' : '#fff',
              fontVariantNumeric: 'tabular-nums',
            }}>
              {turnInfo.label}
            </span>
            <TurnIndicator turn={state.turn} />
            <Timer
              turnStartedAt={clock ? (clock.turn===state.turn && !clock.locked && state.status==='playing' ? clock.start : null) : state.turnStartedAt}
              durationMs={clock?.duration} bankMs={clock?.bank} autoSubmit={!!clock && clock.bank>0}
              onTimeout={handleTimeout}
              isMobile={true}
              isAdditionalTime={turnInfo.isAT}
            />
          </div>

          {/* 右: 指示カウント */}
          <button
            onClick={() => setShowUnorderedList(!showUnorderedList)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#aaa',
              fontSize: 13,
              cursor: 'pointer',
              padding: '4px 0',
            }}
          >
            <span style={{ color: '#fff', fontWeight: 'bold' }}>{orderedCount}</span>/{totalFieldPieces}
          </button>
        </div>

        {/* §2-2 未指示コマ一覧（展開時） */}
        {clock && !isInputDisabled && <div className="orderTools">
          <button disabled={!unorderedPieces.length} onClick={()=>{setShowUnorderedList(false);selectNextUnordered()}}>
            {t('plan.next')} {unorderedPieces.length}
          </button>
          <button aria-pressed={autoNext} onClick={()=>setAutoNext(!autoNext)}>{autoNext?'✓ ':''}{t('plan.auto')}</button>
          <button aria-pressed={chain} disabled={!holder && !chain} onClick={()=>{
            setChain(!chain);
            if(!chain && holder){
              dispatch({type:'SELECT_PIECE',pieceId:holder.id});
              dispatch({type:'SET_ACTION_MODE',mode:'pass'});
            }else if(state.actionMode==='pass')dispatch({type:'SET_ACTION_MODE',mode:null});
            setShowUnorderedList(false);
          }}>{chain?'✓ ':''}{t('plan.chain')}</button>
          <button aria-expanded={showUnorderedList} onClick={()=>setShowUnorderedList(!showUnorderedList)}>
            {showUnorderedList?t('common.close'):t('plan.review')}
          </button>
        </div>}
        {clock && showUnorderedList && !isInputDisabled && <div className="orderReview">
          <div className="orderRoster">{myPieces.map(p=><button key={p.id} aria-pressed={state.orders.has(p.id)}
            onClick={()=>handleSelectPiece(p.id)}>{state.orders.has(p.id)?'✓':'○'} {number(p.id)} {p.position}</button>)}</div>
          {!!route.length && <p>{t('plan.warning')}</p>}
          {reviewOrders.map((o,i)=><button className="orderLine" key={i} onClick={()=>{
              dispatch({type:'REMOVE_ORDER',pieceId:o.pieceId,passIndex:i<route.length?i:-1});
              setShowUnorderedList(false);setChain(false);
            }}>
            <span>{number(o.pieceId)}　{o.action && t(names[o.action])}
            {o.targetPieceId?' → '+number(o.targetPieceId):o.targetHex?' → ('+o.targetHex.col+', '+o.targetHex.row+')':
              o.benchPieceId?' → '+number(o.benchPieceId):''}</span>
            <b>{t('plan.edit')}</b>
          </button>)}
        </div>}
        {!clock && showUnorderedList && (
          <div style={{
            background: 'rgba(20, 20, 40, 0.98)',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
            padding: 8,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            justifyContent: 'center',
            flexShrink: 0,
            zIndex: 35,
          }}>
            {unorderedPieces.length === 0 ? (
              <span style={{ fontSize: 12, color: '#666' }}>{t('battle.all_ordered')}</span>
            ) : (
              unorderedPieces.map((p) => (
                <button
                  key={p.id}
                  onClick={() => { handleSelectPiece(p.id); setShowUnorderedList(false); }}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 6,
                    border: '1px solid rgba(255,255,255,0.15)',
                    background: 'rgba(255,255,255,0.06)',
                    color: '#fff',
                    fontSize: 12,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: POSITION_COLORS[p.position] }} />
                  {p.position}★{p.cost}
                </button>
              ))
            )}
          </div>
        )}

        {/* §2-1 メインエリア: HEXボード（画面の75%） */}
        <div style={{ flex: 1, position: 'relative', minHeight: 0 }} ref={boardRef}>
          {/* INPUT以外のフェーズではピッチ全体を覆ってクリックをブロック + 暗転 */}
          {/* ただし試合終了/ハーフタイム/ミニゲーム中は非表示（演出UIのクリックを妨げない） */}
          {state.turnPhase !== 'INPUT' && !miniGame && state.status !== 'finished' && state.status !== 'halftime' && !isComVsCom && (
            <div
              style={{
                position: 'absolute', inset: 0, zIndex: 250, cursor: 'not-allowed',
                background: 'rgba(0,0,0,0.45)',
              }}
              onPointerDown={e => { e.stopPropagation(); e.preventDefault(); }}
              onClick={e => { e.stopPropagation(); e.preventDefault(); }}
            />
          )}
          <CenterOverlay queue={overlayQueue} onComplete={handleOverlayComplete} />
          {/* C3: 強シュート着弾時のカメラ微振動ラッパー（HexBoard内部のパン/ズームtransformとは独立） */}
          <div ref={boardShakeRef} style={{ width: '100%', height: '100%' }}>
            <style>{`@keyframes fcms-board-shake { 0%,100% { transform: translate(0,0); } 25% { transform: translate(3px,-2px); } 50% { transform: translate(-3px,2px); } 75% { transform: translate(2px,1px); } }`}</style>
            <HexBoard
              pieces={displayPieces}
              selectedPieceId={state.selectedPieceId}
              actionMode={state.actionMode}
              orders={state.orders}
              highlightHexes={highlightHexes}
              zocHexes={zocHexes}
              offsideLine={offsideLine}
              onSelectPiece={handleSelectPiece}
              onHexClick={handleHexClick}
              onBallClick={handleBallClick}
              chainBallPulseId={null}
              isMobile={isMobile}
              myTeam={state.myTeam}
              flipY={state.myTeam === 'home'}
              shootRangeHexes={shootRangeHexes}
              passTargetHexes={passTargetHexes}
              throughPassHexes={throughPassHexes}
              longPassWarnings={longPassWarnings}
              phaseEffects={phaseEffects}
              ballTrails={ballTrails}
              offsideFlash={offsideFlash}
              freeBallHex={state.board.freeBallHex}
              ballActionMenu={radialBallActionPieceId}
              onActionDribble={() => handleSetMode('dribble')}
              onActionPass={() => handleSetMode('pass')}
              onActionSpace={() => handleSetMode('throughPass')}
              onActionShoot={() => handleSetMode('shoot')}
              onActionCancel={() => dispatch({ type: 'SELECT_PIECE', pieceId: null })}
              flyingBall={flyingBall}
              onFlyingBallComplete={handleFlyingBallComplete}
            />
          </div>

          {/* A8: オフサイドライントグル削除済 */}

          {/* §2-6 クイック選択（右端の縦アイコン列） — 全未指示コマ表示 */}
          <div style={{
            position: 'absolute',
            right: 4,
            top: '50%',
            transform: 'translateY(-50%)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            zIndex: 30,
            maxHeight: '70%',
            overflowY: 'auto',
          }}>
            {shortcuts.map((piece) => {
              const isSelectedQuick = piece.id === state.selectedPieceId;
              return (
                <button
                  key={piece.id}
                  aria-label={number(piece.id)+' '+piece.position}
                  onClick={(e) => { e.stopPropagation(); if(choosingReceiver)handleHexClick(piece.coord);else handleSelectPiece(piece.id); }}
                  style={{
                    width: choosingReceiver?44:isSelectedQuick ? 38 : 30,
                    height: choosingReceiver?44:isSelectedQuick ? 38 : 30,
                    borderRadius: '50%',
                    border: isSelectedQuick
                      ? '2px solid #facc15'
                      : `2px solid ${POSITION_COLORS[piece.position]}60`,
                    background: isSelectedQuick ? 'rgba(250,204,21,0.18)' : 'rgba(20,20,40,0.85)',
                    color: isSelectedQuick ? '#fff' : POSITION_COLORS[piece.position],
                    fontSize: isSelectedQuick ? 10 : 9,
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    padding: 0,
                    flexShrink: 0,
                    boxShadow: isSelectedQuick ? '0 0 12px rgba(250,204,21,0.55)' : undefined,
                    transition: 'width 0.12s ease-out, height 0.12s ease-out, background 0.12s',
                  }}
                >
                  {choosingReceiver?number(piece.id):piece.position}
                </button>
              );
            })}
          </div>

          {/* §2-3 相手コマ情報ポップアップ */}
          {opponentPopup && (
            <div
              onClick={() => setOpponentPopup(null)}
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: 'translate(-50%, -50%)',
                background: 'rgba(30, 30, 50, 0.96)',
                borderRadius: 12,
                padding: 16,
                zIndex: 50,
                minWidth: 180,
                boxShadow: '0 4px 20px rgba(0,0,0,0.6)',
                textAlign: 'center',
              }}
            >
              <div style={{ width: 36, height: 36, borderRadius: '50%', background: POSITION_COLORS[opponentPopup.position], margin: '0 auto 8px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: 14 }}>
                {opponentPopup.position}
              </div>
              <div style={{ fontSize: 16, fontWeight: 'bold' }}>
                {opponentPopup.position} ★{opponentPopup.cost}
              </div>
              <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>
                {t('battle.zoc_adjacent_6hex')}
              </div>
              <div style={{ fontSize: 11, color: '#666', marginTop: 8 }}>
                {t('battle.tap_to_close')}
              </div>
            </div>
          )}
        </div>

        {/* §2-5 選択状態 */}
        {selectedPiece && (
          <div style={{
            minHeight: 42,
            display: 'flex',
            alignItems: 'center',
            padding: '5px 10px',
            background: 'rgba(15, 23, 42, 0.96)',
            borderTop: '1px solid rgba(255,255,255,0.1)',
            fontSize: 12,
            gap: 8,
            flexShrink: 0,
          }}>
            <div style={{
              minWidth: 70,
              padding: '4px 8px',
              borderRadius: 8,
              border: `1px solid ${POSITION_COLORS[selectedPiece.position]}99`,
              background: `${POSITION_COLORS[selectedPiece.position]}22`,
              color: POSITION_COLORS[selectedPiece.position],
              fontWeight: 900,
              textAlign: 'center',
              lineHeight: 1.1,
            }}>
              <div style={{ fontSize: 14 }}>{selectedPiece.position}</div>
              <div style={{ fontSize: 10, color: '#facc15', marginTop: 1 }}>★{selectedPiece.cost}</div>
            </div>
            {selectedStatusLabel && (
              <span style={{
                padding: '5px 9px',
                borderRadius: 999,
                background: selectedPiece.hasBall ? 'rgba(37,99,235,0.22)' : 'rgba(255,255,255,0.08)',
                color: selectedPiece.hasBall ? '#93c5fd' : '#cbd5e1',
                fontWeight: 800,
                whiteSpace: 'nowrap',
              }}>
                {selectedStatusLabel}
              </span>
            )}
            {selectedActionLabel && (
              <span style={{
                padding: '5px 9px',
                borderRadius: 999,
                background: 'rgba(250,204,21,0.15)',
                color: '#fde68a',
                fontWeight: 900,
                whiteSpace: 'nowrap',
              }}>
                {selectedActionLabel}
              </span>
            )}
          </div>
        )}

        {/* §2-4 アクションバー — 交代時ベンチスライドアップ付き */}
        <ActionBar
          selectedPiece={selectedPiece}
          actionMode={state.actionMode}
          hasOrders={state.orders.size > 0}
          selectedHasOrder={selectedPiece ? state.orders.has(selectedPiece.id) : false}
          orderCount={state.orders.size}
          remainingSubs={remainingSubs}
          benchPieces={myBenchPieces}
          shootProbability={shootGoalProbability}
          onCancelSelection={() => {
            dispatch({ type: 'SELECT_PIECE', pieceId: null });
          }}
          onRemoveSelectedOrder={() => {
            if (selectedPiece) dispatch({ type: 'REMOVE_ORDER', pieceId: selectedPiece.id });
          }}
          onUndo={() => dispatch({ type: 'UNDO_LAST_ORDER' })}
          onClearAll={() => dispatch({ type: 'CLEAR_ORDERS' })}
          onSetMode={handleSetMode}
          onConfirm={handleConfirm}
          onSubstitute={handleSubstitute}
        />
      </div>
    );
  }

  // ================================================================
  // PC UI（§3）
  // ================================================================
  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      onContextMenu={handleContextMenu}
    >
      {ceremonyEl}
      {resolvingBannerEl}
      {editor}{disconnectBannerEl}
      {miniGameEl}

      {/* メインエリア: 左パネル + ボード + 右パネル */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {/* §3-4 左パネル（200px） */}
        <LeftPanel
          pieces={myPieces}
          benchPieces={myBenchPieces}
          orders={state.orders}
          selectedPieceId={state.selectedPieceId}
          onSelectPiece={handleSelectPiece}
        />

        {/* §3-1 中央ボード */}
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }} ref={boardRef}>
          {/* INPUT以外のフェーズではピッチ全体を覆ってクリックをブロック + 暗転 */}
          {/* ただし試合終了/ハーフタイム/ミニゲーム中は非表示（演出UIのクリックを妨げない） */}
          {state.turnPhase !== 'INPUT' && !miniGame && state.status !== 'finished' && state.status !== 'halftime' && !isComVsCom && (
            <div
              style={{
                position: 'absolute', inset: 0, zIndex: 250, cursor: 'not-allowed',
                background: 'rgba(0,0,0,0.45)',
              }}
              onPointerDown={e => { e.stopPropagation(); e.preventDefault(); }}
              onClick={e => { e.stopPropagation(); e.preventDefault(); }}
            />
          )}
          <CenterOverlay queue={overlayQueue} onComplete={handleOverlayComplete} />
          {/* C3: 強シュート着弾時のカメラ微振動ラッパー（HexBoard内部のパン/ズームtransformとは独立） */}
          <div ref={boardShakeRef} style={{ width: '100%', height: '100%' }}>
            <style>{`@keyframes fcms-board-shake { 0%,100% { transform: translate(0,0); } 25% { transform: translate(3px,-2px); } 50% { transform: translate(-3px,2px); } 75% { transform: translate(2px,1px); } }`}</style>
            <HexBoard
              pieces={displayPieces}
              selectedPieceId={state.selectedPieceId}
              actionMode={state.actionMode}
              orders={state.orders}
              highlightHexes={highlightHexes}
              zocHexes={zocHexes}
              offsideLine={offsideLine}
              onSelectPiece={handleSelectPiece}
              onHexClick={handleHexClick}
              onBallClick={handleBallClick}
              chainBallPulseId={null}
              isMobile={false}
              myTeam={state.myTeam}
              flipY={state.myTeam === 'home'}
              shootRangeHexes={shootRangeHexes}
              passTargetHexes={passTargetHexes}
              throughPassHexes={throughPassHexes}
              longPassWarnings={longPassWarnings}
              phaseEffects={phaseEffects}
              ballTrails={ballTrails}
              offsideFlash={offsideFlash}
              freeBallHex={state.board.freeBallHex}
              ballActionMenu={radialBallActionPieceId}
              onActionDribble={() => handleSetMode('dribble')}
              onActionPass={() => handleSetMode('pass')}
              onActionSpace={() => handleSetMode('throughPass')}
              onActionShoot={() => handleSetMode('shoot')}
              onActionCancel={() => dispatch({ type: 'SELECT_PIECE', pieceId: null })}
              flyingBall={flyingBall}
              onFlyingBallComplete={handleFlyingBallComplete}
            />
          </div>

          {/* §3-2 右クリックコンテキストメニュー */}
          {contextMenu && (
            <div
              style={{
                position: 'fixed',
                left: contextMenu.x,
                top: contextMenu.y,
                background: 'rgba(30, 30, 50, 0.98)',
                borderRadius: 8,
                padding: 4,
                zIndex: 100,
                minWidth: 140,
                boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
                border: '1px solid rgba(255,255,255,0.1)',
              }}
            >
              {[
                { label: t('action.move'), mode: 'move' as ActionMode, shortcut: '' },
                { label: t('action.dribble'), mode: 'dribble' as ActionMode, shortcut: 'D', needsBall: true },
                { label: t('action.pass'), mode: 'pass' as ActionMode, shortcut: 'Q', needsBall: true },
                { label: t('action.through_pass'), mode: 'throughPass' as ActionMode, shortcut: 'T', needsBall: true },
                { label: t('action.shoot'), mode: 'shoot' as ActionMode, shortcut: 'W', needsBall: true },
                { label: t('action.sub'), mode: 'substitute' as ActionMode, shortcut: 'E' },
              ].map((item) => {
                const disabled = (item.needsBall && !selectedPiece?.hasBall) || (item.mode === 'move' && !!selectedPiece?.hasBall);
                return (
                  <button
                    key={item.mode}
                    onClick={() => {
                      if (!disabled) dispatch({ type: 'SET_ACTION_MODE', mode: item.mode });
                      setContextMenu(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      width: '100%',
                      padding: '7px 12px',
                      background: 'transparent',
                      border: 'none',
                      borderRadius: 4,
                      color: disabled ? '#555' : '#ddd',
                      fontSize: 13,
                      cursor: disabled ? 'default' : 'pointer',
                      textAlign: 'left',
                    }}
                    >
                    <span>{item.label}</span>
                    {item.shortcut && <span style={{ fontSize: 11, color: '#666' }}>{item.shortcut}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* §3-2 マウスオーバー相手コマツールチップ */}
          {tooltip && (
            <div
              style={{
                position: 'fixed',
                left: tooltip.x + 12,
                top: tooltip.y - 8,
                background: 'rgba(30, 30, 50, 0.95)',
                borderRadius: 6,
                padding: '6px 10px',
                zIndex: 80,
                fontSize: 12,
                color: '#ccc',
                boxShadow: '0 2px 10px rgba(0,0,0,0.4)',
                border: '1px solid rgba(255,255,255,0.1)',
                pointerEvents: 'none',
              }}
            >
              <span style={{ color: POSITION_COLORS[tooltip.piece.position], fontWeight: 'bold' }}>
                {tooltip.piece.position}
              </span>{' '}
              ★{tooltip.piece.cost}
              {tooltip.piece.hasBall && <span style={{ marginLeft: 6, color: '#8cf' }}>⚽</span>}
            </div>
          )}
        </div>

        {/* §3-5 右パネル（220px） */}
        <RightPanel
          orders={state.orders}
          pieces={state.board.pieces}
          events={events}
          turn={state.turn}
          onRemoveOrder={(pieceId) => dispatch({ type: 'REMOVE_ORDER', pieceId })}
        />
      </div>

      {/* §3-1 下部バー（40px） */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        height: 40,
        padding: '0 16px',
        background: 'rgba(20, 20, 40, 0.95)',
        borderTop: '1px solid rgba(255,255,255,0.1)',
        gap: 16,
        flexShrink: 0,
      }}>
        {/* スコア */}
        <span style={{ fontSize: 18, fontWeight: 'bold', letterSpacing: 1 }}>
          {state.scoreHome}<span style={{ color: '#555', margin: '0 3px' }}>-</span>{state.scoreAway}
        </span>

        {/* 試合時間（大きめ） */}
        <span style={{
          fontSize: 18, fontWeight: 800,
          color: turnInfo.isAT ? '#ff4444' : '#fff',
          fontVariantNumeric: 'tabular-nums',
        }}>
          {turnInfo.label}
        </span>

        {/* Turn表示（E1: 暗転演出から格下げした控えめフェード） */}
        <TurnIndicator turn={state.turn} />

        {/* 残り持ち時間 */}
        <Timer
          turnStartedAt={clock ? (clock.turn===state.turn && !clock.locked && state.status==='playing' ? clock.start : null) : state.turnStartedAt}
              durationMs={clock?.duration} bankMs={clock?.bank} autoSubmit={!!clock && clock.bank>0}
          onTimeout={handleTimeout}
          isMobile={false}
          isAdditionalTime={turnInfo.isAT}
        />

        {/* 指示カウント */}
        <span style={{ fontSize: 13, color: '#aaa' }}>
          <span style={{ color: '#fff', fontWeight: 'bold' }}>{orderedCount}</span>/{totalFieldPieces}{` ${t('battle.ordered_count_label')}`}
        </span>

        {/* 戻す / 全取消 */}
        <button
          onClick={() => dispatch({ type: 'UNDO_LAST_ORDER' })}
          disabled={isInputDisabled || state.orders.size === 0}
          style={{
            padding: '4px 10px', borderRadius: 4, border: 'none',
            background: state.orders.size > 0 && !isInputDisabled ? 'rgba(255,255,255,0.1)' : 'transparent',
            color: state.orders.size > 0 && !isInputDisabled ? '#ccc' : '#555',
            fontSize: 12, cursor: state.orders.size > 0 && !isInputDisabled ? 'pointer' : 'default',
          }}
        >
          {t('battle.undo_z')}
        </button>
        <button
          onClick={() => dispatch({ type: 'CLEAR_ORDERS' })}
          disabled={isInputDisabled || state.orders.size === 0}
          style={{
            padding: '4px 10px', borderRadius: 4, border: 'none',
            background: state.orders.size > 0 && !isInputDisabled ? 'rgba(220,60,60,0.15)' : 'transparent',
            color: state.orders.size > 0 && !isInputDisabled ? '#f88' : '#555',
            fontSize: 12, cursor: state.orders.size > 0 && !isInputDisabled ? 'pointer' : 'default',
          }}
        >
          {t('battle.clear_all')}
        </button>

        {/* スペーサー */}
        <div style={{ flex: 1 }} />

        {/* 選択中コマの行動ボタン */}
        {selectedPiece && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {[
              { label: t('action.move'), mode: 'move' as ActionMode, color: '#64748B', disabled: selectedPiece.hasBall },
              { label: t('action.dribble'), shortcut: 'D', mode: 'dribble' as ActionMode, color: '#16A34A', disabled: !selectedPiece.hasBall },
              { label: t('action.pass'), shortcut: 'Q', mode: 'pass' as ActionMode, color: '#2563EB', disabled: !selectedPiece.hasBall },
              { label: t('action.through_pass'), shortcut: 'T', mode: 'throughPass' as ActionMode, color: '#0891B2', disabled: !selectedPiece.hasBall },
              {
                label: selectedPiece.hasBall && shootGoalProbability !== null
                  ? `${t('action.shoot')} ${shootGoalProbability}%`
                  : t('action.shoot'),
                shortcut: 'W', mode: 'shoot' as ActionMode, color: '#DC2626', disabled: !selectedPiece.hasBall,
              },
              { label: t('action.sub'), shortcut: 'E', mode: 'substitute' as ActionMode, color: '#7C3AED', disabled: false },
            ].map((item) => {
              const disabled = isInputDisabled || item.disabled;
              const active = state.actionMode === item.mode;
              return (
                <button
                  key={item.mode}
                  onClick={() => {
                    if (!disabled) handleSetMode(active ? null : item.mode);
                  }}
                  disabled={disabled}
                  style={{
                    height: 28,
                    padding: '0 9px',
                    borderRadius: 6,
                    border: disabled ? '1px solid transparent' : `1px solid ${item.color}${active ? '' : '88'}`,
                    background: disabled ? 'rgba(255,255,255,0.04)' : active ? item.color : `${item.color}24`,
                    color: disabled ? '#555' : '#fff',
                    fontSize: 11,
                    fontWeight: 800,
                    cursor: disabled ? 'default' : 'pointer',
                    boxShadow: active ? `0 0 12px ${item.color}66` : undefined,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>{item.label}</span>
                  {item.shortcut && (
                    <span style={{ marginLeft: 5, fontSize: 9, opacity: 0.72 }}>{item.shortcut}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* ターン確定ボタン */}
        <button
          onClick={handleConfirm}
          disabled={isInputDisabled}
          style={{
            padding: '6px 20px',
            borderRadius: 6,
            border: 'none',
            background: isInputDisabled ? '#555' : '#44aa44',
            color: '#fff',
            fontSize: 14,
            fontWeight: 'bold',
            cursor: isInputDisabled ? 'default' : 'pointer',
            opacity: isInputDisabled ? 0.6 : 1,
          }}
        >
          {isResolving ? t('battle.confirm_resolving') : isWaiting ? t('battle.confirm_waiting') : t('battle.confirm_turn')}
        </button>
      </div>
    </div>
  );
}
