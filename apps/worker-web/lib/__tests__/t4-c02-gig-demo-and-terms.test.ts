import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import { demoGigPreview } from '@/lib/gig-demo-preview';
import GigDemoPage from '@/app/gig/demo/page';

vi.hoisted(() => vi.stubEnv('NEXT_PUBLIC_ENABLE_DEMO_LOGIN', '1'));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/components/InstallAppButton', () => ({ InstallAppButton: () => null }));
vi.stubGlobal('React', React);
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it('초대 근무 시연 예시의 잇닿 팝업스토어 시급을 15,000원으로 맞추고 지급 금액도 일치시킨다', () => {
  const { reply, sites, entries } = demoGigPreview('2026-12-21');
  expect(reply.site).toBe('잇닿 팝업스토어');
  expect(reply.rate).toBe(15000);
  const popupSite = sites.find((s) => s.name === '잇닿 팝업스토어');
  expect(popupSite?.snapshot?.payRate).toBe(15000);
  const popupEntries = entries.filter((e) => e.statement.facilityName === '잇닿 팝업스토어');
  expect(popupEntries).toHaveLength(2);
  for (const entry of popupEntries) {
    expect(entry.statement.payRate).toBe(15000);
    expect(entry.statement.amount).toBe((entry.statement.workedMinutes / 60) * 15000);
    expect(entry.statement.netAmount).toBe(entry.statement.amount);
  }
});

it('초대 확인 화면은 DemoBar 높이를 더한 하단 여백으로 계좌 고지 가림을 막는다', () => {
  const src = read('components/invite/JoinInvite.tsx');
  // 릴리스5 통합: C-02↔W-02 충돌을 W-02 표기(4rem+demo-bar)로 풀어 같은 값의 두 표기를 모두 받음
  expect(src).toMatch(/pb-\[calc\((?:var\(--demo-bar,0px\)\+4rem|4rem\+var\(--demo-bar,0px\))\)\]/);
});

it('초대 근무 설정·시연·오늘 화면에서 공고 근무 셸 이름·정본 직군명·해요체를 쓴다', () => {
  const settings = read('app/gig/settings/page.tsx');
  expect(settings).toContain('공고 근무 화면으로 전환');
  expect(settings).toContain('공고 근무 열기');
  expect(settings).toContain('공고 근무도 시작할래요');
  expect(settings).toContain('직군 등록하고 공고 근무 열기');
  expect(settings).toContain('약국 전산·사무직');
  expect(settings).not.toContain('약국 사무');
  expect(settings).not.toContain('근무 찾기 화면으로 전환');

  const gigDemoHtml: string = renderToStaticMarkup(createElement(GigDemoPage));
  expect(gigDemoHtml).toContain('공고 근무와 초대 근무 모두 잇닿 근무자 앱 하나로 써요.');
  expect(gigDemoHtml).toContain('>처음 화면으로</a>');
  expect(gigDemoHtml).not.toContain('근무 찾기와 초대 근무');

  const gigPage = read('app/gig/page.tsx');
  // 릴리스5 통합: C-02↔W-03 충돌을 v2 권고대로 W-03(부제 삭제)으로 풀어, 부제 문구 대신 '오늘 근무' 제목만 확인
  expect(gigPage).toContain('오늘 근무</h1>');
  expect(gigPage).not.toContain('확인하세요.');
  expect(gigPage).toContain('공고 근무로 이동 중이에요');
});
