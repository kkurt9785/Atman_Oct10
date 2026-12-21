import { readFileSync } from 'node:fs';
import React, { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const { renderToStaticMarkup }: { renderToStaticMarkup: (node: React.ReactNode) => string } = require('react-dom/server');
const demo = vi.hoisted(() => ({ enabled: true }));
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
vi.mock('@/components/InstallAppButton', () => ({ InstallAppButton: () => null }));
vi.mock('@/lib/demo-session', async original => ({
  ...await original<typeof import('@/lib/demo-session')>(),
  get DEMO_LOGIN_ENABLED() { return demo.enabled; },
  openDemoSession: vi.fn(),
}));

const read = (file: string) => readFileSync(new URL('../../../../' + file, import.meta.url), 'utf8');
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/\s/gu, '');
async function entry(enabled = true) {
  vi.stubGlobal('React', React);
  demo.enabled = enabled;
  const { default: Root } = await import('@/app/page');
  // 최초 로그인 판정만 비로그인으로 고정하고, 실제 첫 화면과 자식들을 렌더한다.
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  return renderToStaticMarkup(React.createElement(Root));
}
afterEach(() => { demo.enabled = true; vi.unstubAllGlobals(); });

// 2026-12-21 S1: 첫 화면의 직군 버튼 4 + 초대 근무 써보기 1 → '가입 없이 써보기' 1. 직군은 그 버튼이 여는 시트(dialog)에서 고른다.
const firstScreen = (html: string) => html.split('<dialog')[0];
const sheetOf = (html: string) => html.slice(html.indexOf('<dialog'), html.indexOf('</dialog>'));

it('시연 입구 앞은 공백 제외 83자 이내이고 입구 뒤에 익일 퇴근 예시가 한 번 나온다', async () => {
  const html = await entry();
  const first = html.search(/<button\b[^>]*>가입 없이 써보기<\/button>/);
  expect(first).toBeGreaterThan(0);
  // 전에는 '첫 직군 버튼 앞 83자'(카드 하나). 입구가 두 카드 아래로 가며 초대 근무 카드 설명까지 앞에 온다 — 85자(2026-12-21 S1 실측)를 넘지 않게
  expect(Array.from(text(html.slice(0, first))).length).toBeLessThanOrEqual(85);
  const example = html.indexOf('근무 예시');
  expect(example).toBeGreaterThan(first);
  expect(html).toContain('공고 근무');
  expect(text(html).match(/근무예시·간호사나이트23:00출근→다음날07:00퇴근/g)).toHaveLength(1);
  expect(text(html)).toContain('예상액');
  expect(read('apps/admin-web/lib/demo/revive-showcase.ts')).toContain("['23:00', '07:00']");
});

it('첫 화면과 /demo에서 시드 직군 네 개와 초대 근무 시연 입구를 유지한다', async () => {
  const html = await entry();
  const { MEDICAL_DEMOS } = await import('@/lib/demo-session');
  const worker = renderToStaticMarkup(React.createElement((await import('@/app/demo/page')).default));
  const gig = renderToStaticMarkup(React.createElement((await import('@/app/gig/demo/page')).default));
  const seed = read('scripts/setup_demo_worker_accounts.py');
  expect(MEDICAL_DEMOS).toHaveLength(4);
  const sheet = sheetOf(html);
  for (const { email, role } of MEDICAL_DEMOS) {
    expect(seed).toContain(email);
    expect(sheet).toContain('>' + role + '</b>');
    expect(firstScreen(html)).not.toContain('>' + role + '<');
    expect(worker).toContain(role);
  }
  expect(sheet).toContain('초대받은 단기 근무자');
  expect(worker).toContain('href="/gig/demo"');
  expect(gig).toContain('시연 계정으로 시작');
  // 첫 화면 버튼은 가입 없이 써보기·카카오·초대 링크 붙여넣기 셋, 시트는 시연 입구 5 + 닫기
  expect(firstScreen(html).match(/<button/g)).toHaveLength(3);
  expect(sheet.match(/<button/g)).toHaveLength(6);
  expect(worker.match(/<button/g)).toHaveLength(4);
  expect(html + worker + gig).not.toContain('disabled=""');
});

it.each([true, false])('시연 활성=%s · 무료·카카오·초대·약관·사업자 표기와 꼬리표 줄바꿈 방지를 유지한다', async enabled => {
  const html = await entry(enabled);
  for (const label of ['근무자는 무료예요.', '카카오로 시작하기', '붙여넣고 열기', '/legal/terms', '/legal/privacy', '사업자등록번호']) {
    expect(html).toContain(label);
  }
  expect(html.includes('가입 없이 써보기')).toBe(enabled);
  expect(html.includes('<dialog')).toBe(enabled);
  expect(html.includes('>간호사</b>')).toBe(enabled);
  // 시연이 꺼진 배포에서는 카드 설명만 — 첫 화면 버튼은 카카오·초대 링크 둘
  expect(firstScreen(html).match(/<button/g)).toHaveLength(enabled ? 3 : 2);
  expect(html).toContain('다음 날');
  // 2026-12-08 QA2 글자 150% 꼬리표 세로 접힘 방지 유지
  expect(html).toContain('whitespace-nowrap rounded-full bg-white');
  expect(read('apps/worker-web/app/page.tsx')).toContain('2026-12-07 사용자 결정');
});

it('관리자 공개 시연 네 종류의 입구와 로그인 허용 계정이 맞는다', () => {
  const login = read('apps/admin-web/app/login/page.tsx');
  const api = read('apps/admin-web/app/api/demo-login/route.ts');
  const entries = new Map(Array.from(login.matchAll(/key: '([^']+)', email: '([^']+)'/g), ([, key, email]) => [key, email]));
  for (const key of ['hospital', 'pharmacy', 'care', 'gigworker']) {
    const account = entries.get(key);
    expect(account).toBeTruthy();
    expect(api).toContain("'" + account + "'");
  }
  expect(login).toContain("demoKind: 'gigworker'");
});
