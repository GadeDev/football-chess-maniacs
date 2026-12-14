// ============================================================
// ResultScreen.tsx — リザルト画面（B1）
// スタッツ表示・MVP表示・再戦/ホーム導線
// ============================================================

import React from 'react';
import type { Page, MatchStats, MvpInfo, Team } from '../types';
import PieceIcon from '../components/board/PieceIcon';
import { t } from '../i18n';

interface ResultScreenProps {
  scoreHome: number;
  scoreAway: number;
  myTeam: Team;
  reason: 'completed' | 'disconnect' | 'timeout';
  forfeit?: 'home'|'away';
  stats: MatchStats;
  mvp: MvpInfo | null;
  gameMode: 'ranked' | 'casual' | 'com' | 'comVsCom';
  onNavigate: (page: Page) => void;
  /** T11: 未編成プレイヤーがワンクリック対戦（今すぐ対戦）を使った試合後にのみ、編成への軽い案内を表示 */
  showFormationBanner?: boolean;
}

const STAT_ROWS: { labelKey: string; key: keyof MatchStats }[] = [
  { labelKey: 'result.stat_possession', key: 'possession' },
  { labelKey: 'result.stat_shots', key: 'shots' },
  { labelKey: 'result.stat_shots_on_target', key: 'shotsOnTarget' },
  { labelKey: 'result.stat_passes', key: 'passesCompleted' },
  { labelKey: 'result.stat_tackles', key: 'tackles' },
  { labelKey: 'result.stat_fouls', key: 'fouls' },
  { labelKey: 'result.stat_offsides', key: 'offsides' },
  { labelKey: 'result.stat_corner_kicks', key: 'cornerKicks' },
];

function formatStat(stats: MatchStats, key: keyof MatchStats, team: 'home' | 'away'): string {
  const v = stats[key][team];
  if (key === 'possession') return `${v}%`;
  if (key === 'passesCompleted') {
    return `${stats.passesCompleted[team]}/${stats.passesAttempted[team]}`;
  }
  return String(v);
}

export default function ResultScreen({
  scoreHome, scoreAway, myTeam, reason, forfeit, stats, mvp, gameMode, onNavigate, showFormationBanner = false,
}: ResultScreenProps) {
  const myScore = myTeam === 'home' ? scoreHome : scoreAway;
  const opScore = myTeam === 'home' ? scoreAway : scoreHome;
  const resultKey = forfeit ? (forfeit===myTeam?'result.lose':'result.win') : myScore > opScore ? 'result.win' : myScore < opScore ? 'result.lose' : 'result.draw';
  const resultColor = resultKey==='result.win' ? '#ffd700' : resultKey==='result.lose' ? '#666' : '#aaa';

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      minHeight: '100%', padding: '24px 16px', gap: 20, overflowY: 'auto',
      background: 'linear-gradient(180deg, #0a0a1e 0%, #1a1a3e 100%)',
    }}>
      {/* 勝敗 */}
      <div style={{
        fontSize: 'clamp(36px, 8vw, 56px)', fontWeight: 900,
        color: resultColor, letterSpacing: 4,
      }}>
        {t(resultKey)}
      </div>

      {reason==='timeout' && <div>TIME OUT · {forfeit?.toUpperCase()}</div>}
      {reason === 'disconnect' && forfeit!==myTeam && (
        <div style={{ fontSize: 14, color: '#cc8800' }}>{t('result.opponent_disconnected')}</div>
      )}

      {/* スコア */}
      <div style={{ fontSize: 48, fontWeight: 'bold' }}>
        <span style={{ color: myTeam === 'home' ? '#4488cc' : '#cc4444' }}>{scoreHome}</span>
        <span style={{ color: '#555', margin: '0 12px' }}>-</span>
        <span style={{ color: myTeam === 'away' ? '#4488cc' : '#cc4444' }}>{scoreAway}</span>
      </div>

      {/* MVP */}
      {mvp && (
        <div style={{
          background: 'rgba(255,215,0,0.08)', border: '1px solid rgba(255,215,0,0.3)',
          borderRadius: 12, padding: '12px 20px', display: 'flex', alignItems: 'center', gap: 12,
          width: '100%', maxWidth: 360,
        }}>
          <PieceIcon
            cost={mvp.cost}
            position={mvp.position}
            side={mvp.team === myTeam ? 'ally' : 'enemy'}
          />
          <div>
            <div style={{ fontSize: 12, color: '#ffd700', fontWeight: 'bold' }}>{t('common.mvp')}</div>
            <div style={{ fontSize: 14, color: '#fff' }}>{mvp.position} ({t('common.cost_value', { cost: mvp.cost })})</div>
            <div style={{ fontSize: 12, color: '#aaa' }}>
              {mvp.goals > 0 && `${mvp.goals}G `}
              {mvp.assists > 0 && `${mvp.assists}A `}
              {mvp.tackles > 0 && `${mvp.tackles}T`}
            </div>
          </div>
        </div>
      )}

      {/* スタッツ */}
      <div style={{ width: '100%', maxWidth: 360 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', color: '#4488cc', padding: '6px 0', fontWeight: 600 }}>{t('common.home')}</th>
              <th style={{ textAlign: 'center', color: '#888', padding: '6px 0' }}></th>
              <th style={{ textAlign: 'right', color: '#cc4444', padding: '6px 0', fontWeight: 600 }}>{t('common.away')}</th>
            </tr>
          </thead>
          <tbody>
            {STAT_ROWS.map(({ labelKey, key }) => (
              <tr key={key} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <td style={{ padding: '6px 0', color: '#ddd', textAlign: 'left' }}>
                  {formatStat(stats, key, 'home')}
                </td>
                <td style={{ padding: '6px 4px', color: '#777', textAlign: 'center', fontSize: 11 }}>
                  {t(labelKey)}
                </td>
                <td style={{ padding: '6px 0', color: '#ddd', textAlign: 'right' }}>
                  {formatStat(stats, key, 'away')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* T11: 未編成プレイヤーが「今すぐ対戦」を使った直後のみ、押し付けない編成誘導バナーを表示 */}
      {showFormationBanner && gameMode === 'com' && (
        <div style={{
          width: '100%', maxWidth: 360, padding: '10px 16px', borderRadius: 10,
          background: 'rgba(255,214,0,0.08)', border: '1px solid rgba(255,214,0,0.25)',
          color: '#ffd700', fontSize: 13, textAlign: 'center',
        }}>
          {t('result.formation_banner')}
        </div>
      )}

      {/* ボタン */}
      <div style={{ display: 'flex', gap: 12, marginTop: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        <ResultButton label={t('result.watch_replay')} onClick={() => onNavigate('replayViewer')} />
        {(gameMode === 'com' || gameMode === 'comVsCom') && (
          <ResultButton label={t('common.rematch')} primary onClick={() => onNavigate('matching')} />
        )}
        {gameMode === 'com' && (
          <ResultButton label={t('result.change_formation')} onClick={() => onNavigate('formation')} />
        )}
        <ResultButton label={t('common.to_home')} onClick={() => onNavigate('title')} />
      </div>
    </div>
  );
}

function ResultButton({ label, onClick, primary = false }: {
  label: string; onClick: () => void; primary?: boolean;
}) {
  return (
    <button onClick={onClick} style={{
      padding: '12px 24px', borderRadius: 8,
      border: primary ? 'none' : '1px solid rgba(255,255,255,0.15)',
      background: primary ? '#44aa44' : 'transparent',
      color: primary ? '#fff' : '#888',
      fontSize: 14, fontWeight: primary ? 'bold' : 'normal', cursor: 'pointer',
    }}>
      {label}
    </button>
  );
}
