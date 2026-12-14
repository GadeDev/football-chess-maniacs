import type { GameState } from './game_session_helpers';
import { DISCONNECT_GRACE_MS } from './game_session_helpers';

export const INITIAL_BANK = 3600000;
export const PERIOD = 30000;
export const TURN_LIMIT = 90000;

export function deadline(s: GameState, uid: string) {
  const bank = s.banks![uid];
  return (s.turnStartedAt ?? 0) + (bank > 0 ? Math.min(bank, TURN_LIMIT) : PERIOD);
}

export function charge(s: GameState, uid: string, now: number) {
  const elapsed = Math.max(0, now - (s.turnStartedAt ?? now));
  s.banks![uid] = Math.max(0, s.banks![uid] - Math.min(elapsed, TURN_LIMIT));
}

export function nextAlarm(s: GameState) {
  return Math.min(
    s.interval?.until ?? Infinity,
    ...[s.homeUserId,s.awayUserId].filter(uid=>!s.turnInputs[uid]).map(uid=>deadline(s,uid)),
    ...Object.values(s.disconnectedPlayers).map(at=>at+DISCONNECT_GRACE_MS),
  );
}
