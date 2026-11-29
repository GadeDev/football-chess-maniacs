// ============================================================
// authClient.ts — Universo Futbol Platform API 認証クライアント
// ブラウザから fc-platform-api を直接叩く（CORS全開放、GRFと同一パターン）。
// GrassrootsFootball (threejs-client/src/auth/platformClient.js) を移植。
// ============================================================

import { getPlatformApiUrl, PLATFORM_GAME_ID } from './config';
import { saveTokens, getAccessToken, getRefreshToken, clearTokens, isAccessTokenExpiring } from './tokenStore';
import { apiUrl } from '../types';

const API_PREFIX = '/v1';

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  [key: string]: unknown;
}

type AuthResult =
  | { ok: true; data: TokenResponse }
  | { ok: false; errorCode: string };

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function getApiErrorCode(data: unknown, status: number): string {
  const d = data as { error?: string; error_code?: string; message?: string } | null;
  const raw = d?.error_code || d?.error;
  return raw && /^[A-Z0-9_]+$/.test(raw) ? raw : `HTTP_${status}`;
}

/** Platform の回数の上限（ログイン・登録）に当たったときの理由の名前 */
export const TOO_MANY_ATTEMPTS = 'TOO_MANY_ATTEMPTS';

/**
 * ログイン・登録の失敗の理由を決める。
 * HTTP 429 は中身によらず TOO_MANY_ATTEMPTS とする（中身が読めない・形がちがうときも同じ。
 * UFポータルと同じ決め方。INSTRUCTION_20261129_63）。
 */
function getPasswordAuthErrorCode(data: unknown, status: number): string {
  if (status === 429) return TOO_MANY_ATTEMPTS;
  return getApiErrorCode(data, status);
}

// ── 認証状態の変更通知（React側はuseAuthフックがこれを購読する） ──
type AuthChangeListener = (loggedIn: boolean) => void;
const authChangeListeners: AuthChangeListener[] = [];

export function onAuthChange(callback: AuthChangeListener): () => void {
  authChangeListeners.push(callback);
  return () => {
    const idx = authChangeListeners.indexOf(callback);
    if (idx >= 0) authChangeListeners.splice(idx, 1);
  };
}

function notifyAuthChange(loggedIn: boolean): void {
  for (const cb of authChangeListeners) {
    try { cb(loggedIn); } catch (e) { console.error('[authClient] onAuthChange callback error:', e); }
  }
}

/** メール + パスワードでログイン */
export async function login(email: string, password: string): Promise<AuthResult> {
  try {
    const res = await fetch(`${getPlatformApiUrl()}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createIdempotencyKey() },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => null) as TokenResponse | null;
    if (!res.ok || !data) return { ok: false, errorCode: getPasswordAuthErrorCode(data, res.status) };

    saveTokens(data.access_token, data.refresh_token);
    notifyAuthChange(true);
    return { ok: true, data };
  } catch {
    return { ok: false, errorCode: 'NETWORK_ERROR' };
  }
}

/** メール + パスワードで新規登録 */
export async function register(email: string, password: string): Promise<AuthResult> {
  try {
    const res = await fetch(`${getPlatformApiUrl()}${API_PREFIX}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createIdempotencyKey() },
      // KPI-01: Platform が「どの作品から入会したか」を数えるための印（数えるだけ。ログインには使わない）
      body: JSON.stringify({ email, password, entry_game: PLATFORM_GAME_ID }),
    });
    const data = await res.json().catch(() => null) as TokenResponse | null;
    if (!res.ok || !data) return { ok: false, errorCode: getPasswordAuthErrorCode(data, res.status) };

    saveTokens(data.access_token, data.refresh_token);
    notifyAuthChange(true);
    return { ok: true, data };
  } catch {
    return { ok: false, errorCode: 'NETWORK_ERROR' };
  }
}

/** Google Identity Services の ID token でログイン */
export async function loginWithGoogle(idToken: string, locale?: string): Promise<AuthResult> {
  try {
    const res = await fetch(`${getPlatformApiUrl()}${API_PREFIX}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createIdempotencyKey() },
      body: JSON.stringify(locale ? { id_token: idToken, locale, entry_game: PLATFORM_GAME_ID } : { id_token: idToken, entry_game: PLATFORM_GAME_ID }),
    });
    const data = await res.json().catch(() => null) as TokenResponse | null;
    if (!res.ok || !data) return { ok: false, errorCode: getApiErrorCode(data, res.status) };

    saveTokens(data.access_token, data.refresh_token);
    notifyAuthChange(true);
    return { ok: true, data };
  } catch {
    return { ok: false, errorCode: 'NETWORK_ERROR' };
  }
}

// リフレッシュの同時実行を1本化（複数箇所で同時401→複数refreshを防ぐ）
let refreshPromise: Promise<boolean> | null = null;

/** リフレッシュトークンでアクセストークンを更新する */
export async function refresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const rt = getRefreshToken();
    if (!rt) {
      clearTokens();
      notifyAuthChange(false);
      return false;
    }
    try {
      const res = await fetch(`${getPlatformApiUrl()}${API_PREFIX}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createIdempotencyKey() },
        body: JSON.stringify({ refresh_token: rt }),
      });
      if (!res.ok) {
        clearTokens();
        notifyAuthChange(false);
        return false;
      }
      const data = await res.json() as TokenResponse;
      saveTokens(data.access_token, data.refresh_token);
      // 成功時も通知する。これが無いと AuthContext の accessToken state が
      // 古いままになり、呼び出し元が失効トークンを送り続ける（Issue #36）。
      notifyAuthChange(true);
      return true;
    } catch {
      // ネットワークエラーはトークンを消さない（オフライン耐性）
      return false;
    }
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

export function logout(): void {
  clearTokens();
  notifyAuthChange(false);
}

/**
 * 認証付きfetch。Bearerトークンを自動付与し、401時は1回だけrefreshしてリトライする。
 * @param path /v1 以降のパス（例: '/users/me'）
 */
export async function authFetch(path: string, options: RequestInit = {}, _isRetry = false): Promise<Response> {
  const token = getAccessToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${getPlatformApiUrl()}${API_PREFIX}${path}`, { ...options, headers });

  if (res.status === 401 && !_isRetry) {
    const refreshed = await refresh();
    if (refreshed) return authFetch(path, options, true);
  }
  return res;
}

/**
 * 送信直前に使うべきアクセストークンを返す。失効間近なら refresh してから返す。
 * - トークンが無ければ null
 * - refresh 失敗でトークンが消えている（refresh token 無し / 401）なら null
 * - ネットワーク失敗ならトークンは消えないので手持ちのものを返す（オフライン耐性）
 */
export async function ensureFreshAccessToken(): Promise<string | null> {
  const token = getAccessToken();
  if (!token) return null;
  if (!isAccessTokenExpiring()) return token;

  await refresh();
  return getAccessToken();
}

/**
 * FCMS Worker API 用の認証付きfetch（Platform API 用の authFetch と対になる）。
 * 送信前に必要なら refresh し、401 なら1回だけ refresh して再送する。
 * トークンが無い場合は Bearer 無しで送る（ランキング閲覧など公開APIのため）。
 * @param path /api/... または /match/... のパス
 */
export async function fcmsFetch(path: string, options: RequestInit = {}, _isRetry = false): Promise<Response> {
  const token = _isRetry ? getAccessToken() : await ensureFreshAccessToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  else headers.delete('Authorization');
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(apiUrl(path), { ...options, headers });

  if (res.status === 401 && !_isRetry) {
    const refreshed = await refresh();
    if (refreshed) return fcmsFetch(path, options, true);
  }
  return res;
}
