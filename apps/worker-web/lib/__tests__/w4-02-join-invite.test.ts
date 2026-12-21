import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinInvite, weekdayText } from '@/components/invite/JoinInvite';

const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('token=11111111-1111-4111-8111-111111111111') }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), auth: { getUser: vi.fn(), getSession: vi.fn() }, from: vi.fn() } }));
vi.mock('@/lib/demo-session', () => ({ demoKindOf: () => null, leaveDemo: vi.fn(), useDemoSession: () => null }));
vi.mock('@/components/DemoSignup', () => ({ DemoEndSheet: () => null }));
vi.mock('@/components/PwaInstallSheet', () => ({ PwaInstallSheet: () => null }));
vi.mock('@/components/BackButton', () => ({ BackButton: () => null }));

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('W4-02 초대 확인 화면 가림·중복 정리', () => {
  it('7일 전체는 매일로 줄이고 일부 요일·빈 값은 기존대로 표시한다', () => {
    expect(weekdayText([1, 2, 3, 4, 5, 6, 7])).toBe('매일');
    expect(weekdayText([7, 6, 5, 4, 3, 2, 1, 1])).toBe('매일');
    expect(weekdayText([1, 3, 5])).toBe('월·수·금');
    expect(weekdayText([])).toBe('요일 협의');
    expect(weekdayText(null)).toBe('요일 협의');
  });

  it('초대 근무(gig)에서는 배지와 겹치는 상단 초대 근무 소제목을 한 번만 보여 주고 직원 연결(medical)은 유지한다', () => {
    const gigHtml = renderToStaticMarkup(React.createElement(JoinInvite, { variant: 'gig' }));
    expect(gigHtml.match(/초대 근무/g)).toHaveLength(1);
    expect(gigHtml).toContain('pb-[calc(4rem+var(--demo-bar,0px))]');

    const medHtml = renderToStaticMarkup(React.createElement(JoinInvite, { variant: 'medical' }));
    expect(medHtml).toContain('직원 계정 연결');
  });

  it('하단 DemoBar 가림 여백을 두고 로그인 완료자에게 중복 카카오 로그인 안내를 숨긴다', () => {
    const src = read('components/invite/JoinInvite.tsx');
    expect(src).toContain('pb-[calc(4rem+var(--demo-bar,0px))]');
    expect(src).toContain('{(!signedIn || !hasWorker) && (');
    // 릴리스5 문구 보완(v2 권고): 카카오톡 안 미로그인에게만 안심 문구를 되살림 — 바깥·로그인 완료 안내에는 없음
    expect(src.match(/전화번호 없이 카카오 로그인으로만 연결/g)).toHaveLength(1);
    expect(src).toContain('에서 이어서 해요 · 전화번호 없이 카카오 로그인으로만 연결돼요.');
    expect(src).not.toMatch(/매칭|중개|소개|추천/);
  });
});
