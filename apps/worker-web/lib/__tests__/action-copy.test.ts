import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import { applyToShift } from '../shifts';
import { ApplyFailure } from '@/components/shifts/ApplySheet';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getUser: async () => ({ data: { user: {} } }) }, rpc } }));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it.each(['시프트', '근무'])('확정 시간 충돌 오류(%s)는 근무로 표시하고 재시도를 숨긴다', async noun => {
  rpc.mockResolvedValueOnce({ error: { message: `ERROR: 같은 시간대에 확정된 다른 ${noun}가 있어요` } });
  const result = await applyToShift('shift');
  if (result.ok) throw new Error('지원 오류가 필요해요');
  expect(result.message).toBe('같은 시간대에 확정된 다른 근무가 있어요');
  const html = renderToStaticMarkup(createElement(ApplyFailure, { message: result.message, onRetry: vi.fn() }));
  expect(html).toContain('이미 확정된 근무와 시간이 겹쳐요');
  expect(html).not.toMatch(/다시 시도|시프트/);
});

it('일반 요청은 지원, 결원 요청은 수락 즉시 확정을 구분한다', () => {
  expect(read('app/applications/page.tsx')).toContain("app.confirm_on_accept ? '맡을게요 · 바로 확정' : '이 근무에 지원하기'");
  expect(read('app/map/page.tsx')).toMatch(/setApplyTarget\(selected\)[^>]+>공고 상세</);
});

it('지급 완료·입금 확인 건만 지급액으로 표시하고 측정 선택자를 홈 버튼에 맞춘다', () => {
  expect(read('app/store/credits/page.tsx')).toContain("row.status === 'paid' || row.status === 'worker_confirmed' ? '지급액' : '지급 예정액'");
  expect(read('components/worker/HomePayCard.tsx')).toContain(": '입금 확인했어요'}");
  expect(read('../../scripts/review/worker-measure.mjs')).toContain("homePay.getByRole('button',{name:'입금 확인했어요'})");
});

it('초대·시연·출근 누락 안내와 공고 제목이 실제 경로를 가리킨다', () => {
  expect(read('components/onboarding/WorkerStart.tsx')).toContain('받은 링크를 바로 열어');
  expect(read('../admin-web/app/page.tsx')).toContain('QR을 찍고 ‘시연 계정으로 시작’을 눌러요.');
  expect(read('components/worker/WorkAgenda.tsx')).toContain('출근 기록 없음 · 상세 보기');
  expect(read('app/intro/page.tsx')).not.toMatch(/매칭|중개|소개|추천/);
  expect(read('app/jobs/page.tsx')).not.toContain('대타 공고');
});
