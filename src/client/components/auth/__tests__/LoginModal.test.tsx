/* @vitest-environment jsdom */
// ============================================================
// LoginModal.test.tsx — 回数の上限（429）で専用の文を出す
// INSTRUCTION_20261129_63（429 を返すにせの土台で確かめる）
// ============================================================

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LoginModal from '../LoginModal';
import { setLocale } from '../../../i18n';

const TOO_MANY_JA = '試行回数が上限に達しました。しばらくおいて再度お試しください。';

function stubPlatform(status: number, body: string) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
}

function fill(confirm = false) {
  fireEvent.change(screen.getByPlaceholderText('メールアドレス'), { target: { value: 'a@example.com' } });
  const pw = screen.getAllByPlaceholderText(/パスワード/);
  fireEvent.change(pw[0], { target: { value: 'pw' } });
  if (confirm) fireEvent.change(pw[1], { target: { value: 'pw' } });
}

describe('LoginModal: 回数の上限（429）', () => {
  beforeEach(() => { localStorage.clear(); setLocale('ja'); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('ログインが 429 なら手本の文を出す', async () => {
    stubPlatform(429, JSON.stringify({ error_code: 'TOO_MANY_ATTEMPTS' }));
    render(<LoginModal onClose={() => {}} onSuccess={() => {}} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }));
    await waitFor(() => expect(screen.getByText(TOO_MANY_JA)).toBeTruthy());
  });

  it('登録が 429（中身が読めない）なら手本の文を出す', async () => {
    stubPlatform(429, 'Too Many Requests');
    render(<LoginModal onClose={() => {}} onSuccess={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'アカウントを作成する' }));
    fill(true);
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await waitFor(() => expect(screen.getByText(TOO_MANY_JA)).toBeTruthy());
  });

  it('429 以外の失敗（401）は今の文のまま', async () => {
    stubPlatform(401, JSON.stringify({ error_code: 'INVALID_CREDENTIALS' }));
    render(<LoginModal onClose={() => {}} onSuccess={() => {}} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }));
    await waitFor(() => expect(screen.getByText('ログインに失敗しました')).toBeTruthy());
    expect(screen.queryByText(TOO_MANY_JA)).toBeNull();
  });

  it('英語に切り替えると英語の手本の文', async () => {
    setLocale('en');
    stubPlatform(429, JSON.stringify({ error_code: 'TOO_MANY_ATTEMPTS' }));
    render(<LoginModal onClose={() => {}} onSuccess={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'a@example.com' } });
    fireEvent.change(screen.getAllByPlaceholderText(/Password/)[0], { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log In' }));
    await waitFor(() => expect(screen.getByText('Too many attempts. Please try again later.')).toBeTruthy());
  });
});
