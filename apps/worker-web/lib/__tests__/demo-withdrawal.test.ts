import React from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import SettingsPage from '@/app/settings/page';
import GigSettingsPage from '@/app/gig/settings/page';
import WithdrawPage from '@/app/settings/withdraw/page';
import { useDemoSession } from '@/lib/demo-session';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/lib/demo-session', () => ({ useDemoSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/use-staff-first', () => ({ useStaffFirst: () => false }));
vi.mock('@/components/DemoSignup', () => ({ DemoSignupCard: () => null }));
vi.mock('@/components/PwaInstallSheet', () => ({ PwaInstallSheet: () => null }));

// Vitest의 Node 환경에서 실제 페이지를 렌더링한다. 브라우저 효과와 네트워크 요청은 실행하지 않는다.
const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};
beforeAll(() => vi.stubGlobal('React', React));
afterAll(() => vi.unstubAllGlobals());

describe('회원 탈퇴 진입과 시연 안내', () => {
  it.each([
    ['medical', SettingsPage, '내 정보'],
    ['gig', GigSettingsPage, '앱 설정'],
  ] as const)('%s 시연 설정에서 탈퇴 안내로 연결하고 직접 접근해도 신청 폼을 숨긴다', (demo, Page, label) => {
    vi.mocked(useDemoSession).mockReturnValue(demo);
    const settings = renderToStaticMarkup(React.createElement(Page));
    expect(settings).toContain('href="/settings/withdraw"');
    expect(settings).toContain('회원 탈퇴');
    expect(settings).toContain('시연에서는 안내만');
    expect(settings).not.toContain('로그아웃');

    const page = renderToStaticMarkup(React.createElement(WithdrawPage));
    expect(page).toContain(label + ' 화면으로 돌아가');
    expect(page).toContain('처음 화면으로');
    expect(page).toContain('시연 계정은 탈퇴할 수 없어요');
    expect(page).toContain('href="/account-deletion"');
    expect(page).not.toContain('type="checkbox"');
    expect(page).not.toContain('탈퇴하기');
  });

  it('계정 확인 중에는 탈퇴 폼이 노출되지 않는다', () => {
    vi.mocked(useDemoSession).mockReturnValue(null);
    const page = renderToStaticMarkup(React.createElement(WithdrawPage));
    expect(page).toContain('계정을 확인하고 있어요');
    expect(page).not.toContain('탈퇴하기');
    expect(page).not.toContain('type="checkbox"');
  });

  it.each([
    ['내 정보', SettingsPage],
    ['앱 설정', GigSettingsPage],
  ] as const)('일반 계정은 %s에서 동의 관리와 탈퇴 경로를 유지한다', (_label, Page) => {
    vi.mocked(useDemoSession).mockReturnValue(false);
    const settings = renderToStaticMarkup(React.createElement(Page));
    expect(settings).toContain('개인정보·동의');
    expect(settings).toContain('href="/settings/withdraw"');
    expect(settings).not.toContain('시연에서는 안내만');
  });

  it('일반 계정은 기존 확인란과 탈퇴 버튼을 유지한다', () => {
    vi.mocked(useDemoSession).mockReturnValue(false);
    const page = renderToStaticMarkup(React.createElement(WithdrawPage));
    expect(page).toContain('type="checkbox"');
    expect(page).toContain('탈퇴하기');
    expect(page).not.toContain('시연 계정');
  });
});
