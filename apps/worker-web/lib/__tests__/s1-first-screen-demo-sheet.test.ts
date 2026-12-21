import { readFileSync } from 'node:fs';
import React, { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

// S1(2026-12-21 사용자 승인): 첫 화면 시연 버튼 5개 → '가입 없이 써보기' 1개 + 직군 고르기 시트.
// 시트는 지금까지의 시연 입구 5개(MEDICAL_DEMOS 4 + 초대 근무 1)와 같은 openDemoSession 을 그대로 쓴다.
const { renderToStaticMarkup }: { renderToStaticMarkup: (node: React.ReactNode) => string } = require('react-dom/server');
vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/auth-user', () => ({ getSignedInUser: async () => null }));
vi.mock('@/lib/worker-mode', () => ({}));
vi.mock('@/lib/push-subscribe', () => ({}));
vi.mock('@/lib/demo-session', async original => ({
  ...await original<typeof import('@/lib/demo-session')>(),
  DEMO_LOGIN_ENABLED: true,
  openDemoSession: vi.fn(),
}));

const page = readFileSync(new URL('../../app/page.tsx', import.meta.url), 'utf8');
const demoSession = readFileSync(new URL('../demo-session.ts', import.meta.url), 'utf8');
async function render() {
  vi.stubGlobal('React', React);
  const { default: Root } = await import('@/app/page');
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  return renderToStaticMarkup(React.createElement(Root));
}
afterEach(() => vi.unstubAllGlobals());

it('첫 화면은 시연 입구 하나, 시트는 닫힌 채로 그려지고 열 때 showModal 을 쓴다', async () => {
  const html = await render();
  const [first, rest] = html.split('<dialog');
  expect(first.match(/가입 없이 써보기/g)).toHaveLength(1);
  expect(first).toContain('aria-haspopup="dialog"');
  // 처음부터 열려 있으면 첫 화면을 가린다
  expect(rest).not.toMatch(/^[^>]*\sopen=""/);
  expect(rest).toContain('aria-labelledby="demo-picker-title"');
  expect(rest).toContain('어떤 근무로 써 볼까요?');
  expect(page).toContain('if (!sheet.open) sheet.showModal();');
  // 바깥(어두운 곳)·Esc 로 닫히되, 여는 중에는 닫히지 않는다
  expect(page).toContain('event.target === event.currentTarget && !loading');
  expect(page).toContain('onCancel={event => { if (loading) event.preventDefault(); }}');
});

it('시트의 시연 입구는 지금까지와 같은 대상 다섯(직군 4 + 초대 근무)으로 같은 openDemoSession 을 연다', async () => {
  const { MEDICAL_DEMOS } = await import('@/lib/demo-session');
  const html = await render();
  const sheet = html.slice(html.indexOf('<dialog'));
  expect(MEDICAL_DEMOS.map(demo => demo.role)).toEqual(['간호사', '간호조무사', '약사', '약국 전산·사무직']);
  for (const demo of MEDICAL_DEMOS) expect(sheet).toContain(`>${demo.role}</b>`);
  expect(sheet.match(/시작 →/g)).toHaveLength(5);
  // 시연을 여는 길은 하나 — tryDemo → openDemoSession(target). 직군은 { email }, 초대 근무는 'gig'
  expect(page.match(/openDemoSession\(/g)).toHaveLength(1);
  expect(page).toContain('onPick({ email: demo.email })');
  expect(page).toContain("onPick('gig')");
  expect(page).toContain('onPick={target => void tryDemo(target)}');
  // 시연 계정 흐름(데모 로그인 API·세션 교체·이동할 곳)은 그대로
  expect(demoSession).toContain("JSON.stringify(gig ? { code: 'GIG2026' } : { email: target.email })");
  expect(demoSession).toContain("return gig ? (payload.gigResume ? '/gig' : `/gig/join?token=${encodeURIComponent(payload.gigInviteToken)}`) : '/home';");
});

it('치과 시연은 첫 화면·시트 어디에도 없고, 문구는 해요체이며 금지어가 없다', async () => {
  const html = await render();
  for (const hidden of ['치과', 'dental', 'demo=dental']) expect(html).not.toContain(hidden);
  const visible = html.replace(/<[^>]*>/g, ' ');
  for (const banned of ['매칭', '중개', '소개', '추천']) expect(visible).not.toContain(banned);
  expect(visible).toContain('공용 시연이에요. 고르면 로그인 없이 바로 열려요.');
});

it('약관 링크는 첫 화면 마크업 안(시트 밖)에 그대로 있다', async () => {
  const html = await render();
  const first = html.split('<dialog')[0];
  expect(first).toContain('href="/legal/terms"');
  expect(first).toContain('href="/legal/privacy"');
});

// 반려 고침(2026-12-21 S1 2차 검증): 시트가 열려도 뒤 페이지가 375×667 46px·인앱 550px 160px 움직였다 / showModal 없는 브라우저에선 무반응
it('시트가 열린 동안 뒤 페이지 스크롤을 잠그고, showModal 이 없으면 /demo 로 보낸다', async () => {
  const css = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8');
  expect(css).toContain('html:has(dialog[data-demo-picker][open]) { overflow: hidden; }');
  expect(css).toContain('dialog[data-demo-picker] { overscroll-behavior: contain; }');
  const html = await render();
  // CSS 가 붙을 표시가 실제 시트에 있다
  expect(html).toMatch(/<dialog[^>]*data-demo-picker=""/);
  expect(page).toContain("if (!sheet || typeof sheet.showModal !== 'function') { router.push('/demo'); return; }");
  // /demo 는 같은 직군 네 개와 초대 근무 입구를 가진 공개 시연 입구다
  const demo = readFileSync(new URL('../../app/demo/page.tsx', import.meta.url), 'utf8');
  expect(demo).toContain('MEDICAL_DEMOS.map');
  expect(demo).toContain('href="/gig/demo"');
});
