// ============================================================
// Timer.tsx — ターンタイマー（§2-2）
// 残り MM:SS + プログレスバー。30秒以下で赤点滅。
// ============================================================

import React, { useState, useEffect, useRef } from 'react';

interface TimerProps {
  turnStartedAt: number | null;
  durationMs?: number;
  bankMs?: number;
  autoSubmit?: boolean;
  onTimeout: () => void;
  isMobile: boolean;
  /** 現在のターン情報表示（例: "45+2"） */
  turnLabel?: string;
  /** アディショナルタイム中か */
  isAdditionalTime?: boolean;
}

const DEFAULT_DURATION = 60_000; // 1分

export default function Timer({
  turnStartedAt,
  durationMs = DEFAULT_DURATION, bankMs, autoSubmit,
  onTimeout,
  isMobile,
  turnLabel,
  isAdditionalTime = false,
}: TimerProps) {
  const [remaining, setRemaining] = useState(durationMs);
  // onTimeoutをrefに保存してuseEffectの依存配列から除外（再生成によるインターバルリセット防止）
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  useEffect(() => {
    if (!turnStartedAt) {
      if(bankMs===undefined)setRemaining(durationMs);
      return;
    }

    let timeoutFired = false;

    const tick = () => {
      const elapsed = Math.max(0,Date.now() - turnStartedAt);
      const left = Math.max(0, durationMs - elapsed);
      setRemaining(left);

      if (left <= (autoSubmit && durationMs>1000 ? 650 : 0) && !timeoutFired) {
        timeoutFired = true;
        clearInterval(interval);
        if(bankMs!==0)onTimeoutRef.current();
      }
    };

    const interval = setInterval(tick, 100);
    tick();
    return () => clearInterval(interval);
  }, [turnStartedAt, durationMs, autoSubmit, bankMs]);

  // §2-6 振動フィードバック（残り10秒 — 閾値をまたいだ瞬間に1回だけ発火）
  const vibrationFiredRef = useRef(false);
  useEffect(() => {
    if (remaining > 10_000) {
      vibrationFiredRef.current = false;
    } else if (remaining <= 10_000 && !vibrationFiredRef.current && isMobile && navigator.vibrate) {
      vibrationFiredRef.current = true;
      navigator.vibrate([100, 50, 100]);
    }
  }, [remaining, isMobile]);

  const totalSeconds = Math.ceil(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const bank = Math.ceil(Math.max(0,(bankMs??0)-durationMs+remaining)/1000);
  const progress = remaining / durationMs;
  const isWarning = remaining <= 15_000;
  const isUrgent = remaining <= 10_000;

  const timerColor = isAdditionalTime ? '#ff4444' : isWarning ? '#ff4444' : '#fff';
  const barColor = isAdditionalTime ? '#ff4444' : isWarning ? '#ff4444' : '#44cc44';

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      {bankMs!==undefined && <small style={{color:'#dac79b',fontVariantNumeric:'tabular-nums'}}>{bankMs===0?'BYO':Math.floor(bank/60)+':'+String(bank%60).padStart(2,'0')}</small>}
      <style>{`
        @keyframes fcms-timer-pulse { 0%,100% { opacity:1; } 50% { opacity:0.3; } }
      `}</style>
      <div
        style={{
          width: isMobile && bankMs!==undefined ? 0 : isMobile ? 48 : 64,
          height: 6,
          background: 'rgba(255,255,255,0.15)',
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${progress * 100}%`,
            height: '100%',
            background: barColor,
            borderRadius: 3,
            transition: 'width 0.2s linear',
          }}
        />
      </div>
      <span
        style={{
          fontVariantNumeric: 'tabular-nums',
          color: timerColor,
          fontSize: isMobile ? 18 : 20,
          fontWeight: 'bold',
          background: 'rgba(0,0,0,0.5)',
          borderRadius: 4,
          padding: '2px 6px',
          animation: isUrgent ? 'fcms-timer-pulse 0.8s ease-in-out infinite' : undefined,
        }}
      >
        {minutes}:{String(seconds).padStart(2, '0')}
      </span>
    </div>
  );
}
