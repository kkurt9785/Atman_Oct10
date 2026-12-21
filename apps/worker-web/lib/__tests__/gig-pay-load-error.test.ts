import { afterAll, afterEach, expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { redirect } from 'next/navigation';
import { loadPayoutBoard, payoutRetryHref } from '../../../admin-web/lib/gig-pay-load';
import { PayoutLoadError } from '../../../admin-web/app/gig-pay/PayoutLoadError';
import AdminError from '../../../admin-web/app/error';

// 깎기2 7번(12/21): /gig-pay 지급 목록 조회가 실패하면 전역 오류 화면 대신 화면 안 안내를 보이고 금액·기록 버튼은 숨긴다.
// 전역 오류 화면의 '처음 화면으로'는 모든 모드의 홈('/')으로 간다(전에는 /timesheet).
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
afterEach(() => vi.restoreAllMocks());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const read = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');

it('조회가 되면 목록을 그대로 돌려준다', async () => {
  await expect(loadPayoutBoard(async () => [{ staffId: 'a' }])).resolves.toEqual({ ok: true, rows: [{ staffId: 'a' }] });
});

it('조회가 실패하면 던지지 않고 실패로 돌려주며 서버 기록만 남긴다', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = await loadPayoutBoard(async () => { throw new Error('단기 근무 지급 정보를 모두 불러오지 못했어요.'); });
  expect(result).toEqual({ ok: false });
  expect(log).toHaveBeenCalledWith('[gig-pay] 지급 목록 조회 실패', 'Error');
});

it('SEC #1: 서버 기록에는 오류 원문·객체를 남기지 않고 분류만 남긴다', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const secret = 'upstream detail 000-TEST-1234 facility=abc';
  await loadPayoutBoard(async () => { throw new TypeError(secret); });
  await loadPayoutBoard(async () => { throw { message: secret, details: secret }; });
  await loadPayoutBoard(async () => { throw secret; });
  expect(log.mock.calls).toEqual([
    ['[gig-pay] 지급 목록 조회 실패', 'TypeError'],
    ['[gig-pay] 지급 목록 조회 실패', 'object'],
    ['[gig-pay] 지급 목록 조회 실패', 'string'],
  ]);
  expect(JSON.stringify(log.mock.calls)).not.toContain('000-TEST-1234');
});

it('로그인 이동 같은 Next 제어 흐름은 삼키지 않고 다시 던진다', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(loadPayoutBoard(async () => redirect('/login'))).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
  expect(log).not.toHaveBeenCalled();
});

it('다시 불러오기 주소는 보던 근무자·검색·정산 기간·쪽을 그대로 둔다', () => {
  expect(payoutRetryHref({})).toBe('/gig-pay');
  expect(payoutRetryHref({ staff: 's1', q: '김 하나', until: '2026-12-20', page: '2', other: 'x' })).toBe('/gig-pay?staff=s1&q=%EA%B9%80+%ED%95%98%EB%82%98&until=2026-12-20&page=2');
  expect(payoutRetryHref({ staff: ['a', 'b'], q: '' })).toBe('/gig-pay');
});

it('실패 안내에는 금액·지급 기록 버튼이 없고 다시 불러오기와 홈 길만 있다', () => {
  const html: string = renderToStaticMarkup(createElement(PayoutLoadError, { retryHref: '/gig-pay?until=2026-12-20', homeLabel: '오늘로 가기' }));
  expect(html).toContain('role="alert"');
  expect(html).toContain('지급 내역을 불러오지 못했어요');
  expect(html).toContain('href="/gig-pay?until=2026-12-20"');
  expect(html).toMatch(/<a href="\/" [^>]*min-h-11[^>]*>오늘로 가기<\/a>/);
  expect(html).not.toMatch(/\d원/);
  expect(html).not.toContain('<button');
  expect(html).not.toContain('<form');
  expect(html).not.toContain('네트워크');
});

it('전역 오류 화면의 처음 화면으로는 /timesheet 가 아니라 홈으로 간다', () => {
  const html: string = renderToStaticMarkup(createElement(AdminError, { error: new Error('x'), reset: () => {} }));
  expect(html).toMatch(/<a href="\/" [^>]*>처음 화면으로<\/a>/);
  expect(html).not.toContain('/timesheet');
});

it('지급 관리 화면은 조회를 도우미로 감싸고, 실패하면 금액을 그리기 전에 안내만 돌려준다', () => {
  const page = read('app/gig-pay/page.tsx');
  expect(page).toContain('await loadPayoutBoard(() => getGigPayoutBoard(context.accessToken, until))');
  expect(page.match(/getGigPayoutBoard\(/g)).toHaveLength(1);
  const failReturn = page.indexOf('if (!loaded.ok) return');
  expect(failReturn).toBeGreaterThan(0);
  const failBlock = page.slice(failReturn, page.indexOf('</main>;', failReturn));
  expect(failBlock).toContain('<PayoutLoadError');
  expect(failBlock).not.toMatch(/won\(|PayPeriodPanel|MonthSheetPanel|CreatePayoutForm|PayoutRowActions/);
  expect(failReturn).toBeLessThan(page.indexOf('won(unpaidTotal)'));
});
