import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const staffFirstMock = vi.hoisted(() => ({ value: false as boolean | null }));

vi.mock('next/link', () => ({
  default: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) =>
    createElement('a', { href, className }, children),
}));
vi.mock('@/components/brand/BrandMark', () => ({ Wordmark: () => null }));
vi.mock('@/components/worker/ModeSwitch', () => ({ ModeSwitch: () => null }));
vi.mock('@/components/worker/WorkAgenda', () => ({ WorkAgenda: () => null }));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));
vi.mock('@/components/worker/HomePayCard', () => ({ HomePayCard: () => null }));
vi.mock('@/components/worker/HomeBankCard', () => ({ HomeBankCard: () => null }));
vi.mock('@/components/worker/HomeCredentialCard', () => ({ HomeCredentialCard: () => null }));
vi.mock('@/components/worker/HomeShiftPicks', () => ({ HomeShiftPicks: () => null }));
vi.mock('@/components/guide/BetaGuide', () => ({ BetaGuide: () => null }));
vi.mock('@/lib/use-staff-first', () => ({ useStaffFirst: () => staffFirstMock.value }));

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server') as {
  renderToStaticMarkup: (node: React.ReactElement) => string;
};
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

describe('W2-06 근무자 홈 하단 탭과 중복되는 소식 바로가기 제거', () => {
  beforeEach(() => vi.stubGlobal('React', React));
  afterEach(() => vi.unstubAllGlobals());

  it('하단 탭(WorkerNav)은 두 모드 모두 소식(/notifications) 탭을 유지하고 홈 본문은 중복 링크를 두지 않는다', () => {
    const nav = read('components/WorkerNav.tsx');
    expect(nav.match(/href:\s*'\/notifications',\s*label:\s*'소식'/g)).toHaveLength(2);

    const home = read('app/home/page.tsx');
    expect(home).not.toContain('href="/notifications"');
    expect(home).not.toContain('내 소식 확인');
  });

  it('공고 근무 홈(staffFirst=false)은 대타 요청 보기 한 줄만 남긴다', async () => {
    staffFirstMock.value = false;
    const { default: HomePage } = await import('@/app/home/page');
    const html = renderToStaticMarkup(createElement(HomePage));
    expect(html).toContain('href="/cover"');
    expect(html).toContain('대타 요청 보기');
    expect(html).not.toContain('내 소식 확인');
    expect(html).not.toContain('href="/notifications"');
  });

  it('직원 홈(staffFirst=true) 내 직장 바로가기는 연차·급여 2칸과 근무 찾기·대타 요청 바로가기를 유지한다', async () => {
    staffFirstMock.value = true;
    const { default: HomePage } = await import('@/app/home/page');
    const html = renderToStaticMarkup(createElement(HomePage));
    expect(html).toContain('href="/workplace?tab=leave"');
    expect(html).toContain('href="/earnings"');
    expect(html).toContain('href="/shifts"');
    expect(html).toContain('href="/cover"');
    expect(html).not.toContain('href="/notifications"');
    expect(html).not.toContain('공지·알림');
  });
});
