// @vitest-environment jsdom
// ============================================================
// authClient.tooManyAttempts.test.ts — 回数の上限（HTTP 429）の扱い
// INSTRUCTION_20261129_63: ログイン・登録が 429 なら中身によらず TOO_MANY_ATTEMPTS
// ============================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { login, register, loginWithGoogle, TOO_MANY_ATTEMPTS } from '../authClient';
import { getAccessToken } from '../tokenStore';

/** 決まった返事を返すにせの土台 */
function stubPlatform(status: number, body: string) {
  const fetchMock = vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('authClient: 回数の上限（429）', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('ログインが 429 + error_code TOO_MANY_ATTEMPTS → TOO_MANY_ATTEMPTS', async () => {
    const fetchMock = stubPlatform(429, JSON.stringify({ error_code: 'TOO_MANY_ATTEMPTS' }));
    const r = await login('a@example.com', 'x');
    expect(r).toEqual({ ok: false, errorCode: TOO_MANY_ATTEMPTS });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/v1/auth/login');
    expect(getAccessToken()).toBeNull();
  });

  it('ログインが 429 で中身が読めない → TOO_MANY_ATTEMPTS', async () => {
    stubPlatform(429, 'Too Many Requests');
    expect(await login('a@example.com', 'x')).toEqual({ ok: false, errorCode: TOO_MANY_ATTEMPTS });
  });

  it('ログインが 429 で中身の形がちがう（別の合言葉・空） → TOO_MANY_ATTEMPTS', async () => {
    stubPlatform(429, JSON.stringify({ error: 'RATE_LIMITED' }));
    expect(await login('a@example.com', 'x')).toEqual({ ok: false, errorCode: TOO_MANY_ATTEMPTS });
    stubPlatform(429, '');
    expect(await login('a@example.com', 'x')).toEqual({ ok: false, errorCode: TOO_MANY_ATTEMPTS });
  });

  it('登録が 429 → TOO_MANY_ATTEMPTS', async () => {
    const fetchMock = stubPlatform(429, JSON.stringify({ error_code: 'TOO_MANY_ATTEMPTS' }));
    expect(await register('a@example.com', 'x')).toEqual({ ok: false, errorCode: TOO_MANY_ATTEMPTS });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/v1/auth/register');
  });

  it('429 以外の失敗は今のまま（401 → INVALID_CREDENTIALS、合言葉なし → HTTP_xxx）', async () => {
    stubPlatform(401, JSON.stringify({ error_code: 'INVALID_CREDENTIALS' }));
    expect(await login('a@example.com', 'x')).toEqual({ ok: false, errorCode: 'INVALID_CREDENTIALS' });
    stubPlatform(500, 'oops');
    expect(await register('a@example.com', 'x')).toEqual({ ok: false, errorCode: 'HTTP_500' });
  });

  it('Google ログインは対象外（429 でも今のまま）', async () => {
    stubPlatform(429, 'Too Many Requests');
    expect(await loginWithGoogle('id-token')).toEqual({ ok: false, errorCode: 'HTTP_429' });
  });
});
