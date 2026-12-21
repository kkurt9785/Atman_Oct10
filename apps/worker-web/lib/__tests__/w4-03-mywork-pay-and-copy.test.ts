import { readFileSync } from 'node:fs';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoEndSheet, DemoSignupCard } from '@/components/DemoSignup';

const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

vi.mock('@/lib/demo-session', () => ({ endDemoSession: vi.fn(), leaveDemo: vi.fn(), leaveDemoToStart: vi.fn() }));
vi.mock('@/lib/kakao-login', () => ({ KakaoGlyph: () => null }));
vi.mock('@/components/invite/InviteLinkPaste', () => ({
  InviteLinkPaste: ({ trigger }: { trigger: string }) => React.createElement('button', { type: 'button' }, trigger),
}));

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('W4-03 내 근무 급여 이동·명령조·시연 가입 버튼 정리', () => {
  it('내 근무에서 급여 이동 버튼이 접힌 상세 내역(<details>) 밖 상단 헤더에 배치된다', () => {
    const src = read('app/applications/page.tsx');
    const payIdx = src.indexOf("router.push('/earnings')");
    const detailsIdx = src.indexOf('<details open={detailsOpen}');
    expect(payIdx).toBeGreaterThan(-1);
    expect(detailsIdx).toBeGreaterThan(payIdx);
    expect(src).not.toContain('지원 현황 {apps.length');
    expect(src).toContain('pb-[calc(2.5rem+var(--demo-bar,0px))]');
  });

  it('초대 근무 오늘 화면에서 명령조 부제를 제거하고 DemoBar 여백을 확보한다', () => {
    const src = read('app/gig/page.tsx');
    expect(src).not.toContain('오늘 일정과 출퇴근 상태를 확인하세요.');
    expect(src).not.toContain('하세요.');
    expect(src).toContain('pb-[calc(2rem+var(--demo-bar,0px))]');
  });

  it('시연 가입 카드와 종료 시트가 DemoBar와 같은 가입하고 시작 문구와 해요체를 쓴다', () => {
    const medicalCard = renderToStaticMarkup(React.createElement(DemoSignupCard, { kind: 'medical' }));
    const medicalSheet = renderToStaticMarkup(React.createElement(DemoEndSheet, { kind: 'medical', onClose: vi.fn() }));
    const gigCard = renderToStaticMarkup(React.createElement(DemoSignupCard, { kind: 'gig' }));

    expect(medicalCard).toContain('가입하고 시작');
    expect(medicalCard).toContain('마음에 드셨다면 내 계정으로 시작해 보세요');
    expect(medicalCard).not.toContain('시연 끝내고 가입하기');
    expect(medicalCard).not.toContain('시작하세요');
    expect(medicalSheet).toContain('가입하고 시작');
    expect(gigCard).toContain('받은 초대 링크 붙여넣기');
    expect(gigCard).toContain('처음 화면으로');
  });
});
