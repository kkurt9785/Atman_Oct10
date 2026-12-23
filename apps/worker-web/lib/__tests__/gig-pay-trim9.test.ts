import { afterAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// 깎기2 9번(12/21): 선택 지급·월말 한 장을 한눈에. 금액 계산은 바꾸지 않는다.
// 관리자 화면 부품은 '@/lib/...'(관리자 앱 기준)을 부르므로 시험 안에서 관리자 모듈로 이어 준다.
vi.mock('@/lib/gig-month', () => import('../../../admin-web/lib/gig-month'));
vi.mock('@/lib/gig-batch', () => import('../../../admin-web/lib/gig-batch'));
vi.mock('@/lib/withholding', () => import('../../../admin-web/lib/withholding'));
vi.mock('@/lib/gig-pay-period', () => import('../../../admin-web/lib/gig-pay-period'));
vi.mock('../../../admin-web/app/gig-pay/actions', () => ({ runGigPayAction: vi.fn() }));

import { buildGigMonths, monthSummaryLine, type MonthSheet } from '../../../admin-web/lib/gig-month';
import { sameSelection } from '../../../admin-web/lib/gig-batch';
import { workCheckNotes, workChecks, WORK_CHECK_DAILY_NOTE, WORK_CHECK_NOTES } from '../../../admin-web/lib/gig-pay-checks';
// 화면 부품은 실행 때만 불러온다 — 정적으로 부르면 근무자 앱 tsc 가 관리자 부품의 '@/' 경로까지 따라가 깨진다
type Component = (props: Record<string, unknown>) => React.ReactNode;
const adminModule = (path: string) => import(/* @vite-ignore */ fileURLToPath(new URL(`../../../admin-web/${path}`, import.meta.url)));
const { MonthSheetPanel } = await adminModule('app/gig-pay/MonthSheetPanel.tsx') as { MonthSheetPanel: Component };
const { PayPeriodPanel } = await adminModule('app/gig-pay/PayPeriodPanel.tsx') as { PayPeriodPanel: Component };

// 관리자 부품은 관리자 앱의 react 를 쓰므로 같은 쪽 react·react-dom 으로 그린다(두 벌이 섞이면 훅이 깨진다)
const adminRequire = createRequire(new URL('../../../admin-web/package.json', import.meta.url));
const React = adminRequire('react') as typeof import('react');
const { createElement } = React;
const { renderToStaticMarkup } = adminRequire('react-dom/server');
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const read = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');

const paid = (staffId: string, amount: number, withholdingAmount: number, confirm: 'received' | 'missing' | null, paidAt = '2026-12-19T03:00:00Z') =>
  ({ staffId, status: 'paid' as const, paidAt, amount, withholdingAmount, netAmount: amount - withholdingAmount, workerConfirmStatus: confirm });
const entries = [paid('a', 170800, 0, 'received'), paid('b', 158600, 5233, 'missing'), paid('c', 100000, 0, null)];

describe('월말 한 장 접힌 줄', () => {
  const sheet = (over: Partial<MonthSheet> = {}): MonthSheet => ({ month: '2026-12', workers: 3, count: 3, gross: 429400, deducted: 5233, net: 424167, received: 1, missing: 1, waiting: 1, inconsistent: 0, ...over });
  it('달·완료 건수·실지급·미입금 응답을 한 줄로', () => {
    expect(monthSummaryLine(sheet(), 0)).toBe('2026-12 완료 3건 · 실지급 424,167원 · 미입금 응답 1건');
    expect(monthSummaryLine(sheet({ missing: 0 }), 0)).toBe('2026-12 완료 3건 · 실지급 424,167원 · 미입금 응답 0건');
  });
  it('펼친 칸이 합계를 숨기는 조건(완료일 모름·금액 불일치)에서는 접힌 줄도 합계를 숨긴다', () => {
    expect(monthSummaryLine(sheet(), 1)).toBe('2026-12 완료 3건 · 미입금 응답 1건');
    expect(monthSummaryLine(sheet({ inconsistent: 1 }), 0)).toBe('2026-12 완료 3건 · 미입금 응답 1건');
    expect(monthSummaryLine(sheet({ count: 0, workers: 0, net: 0, received: 0, missing: 0, waiting: 0 }), 0)).toBe('2026-12 완료 0건');
  });
  it('화면: 접힌 줄의 실지급 = 펼친 칸의 실지급(같은 지급 기록 = 같은 금액)', () => {
    const months = buildGigMonths(entries, '2026-12');
    const html: string = renderToStaticMarkup(createElement(MonthSheetPanel, { facility: '잇닿 행사장', initialMonth: '2026-12', ...months }));
    const summary = html.slice(html.indexOf('<summary'), html.indexOf('</summary>'));
    expect(summary).toContain('월말 지급 정리 한 장');
    expect(summary).toContain('2026-12 완료 3건 · 실지급 424,167원 · 미입금 응답 1건');
    expect(summary).toContain('text-warn');
    const body = html.slice(html.indexOf('</summary>'));
    expect(body).toMatch(/<dt>실지급<\/dt><dd>424,167원<\/dd>/);
    expect(body).toContain('미입금 응답 1건</span>');
  });
  it('검색·개인 화면에서는 월말 한 장(전체 합계)을 계속 그리지 않는다', () => {
    expect(read('app/gig-pay/page.tsx')).toContain('{!query && !params.staff && <MonthSheetPanel');
  });
});

describe('선택 지급: 같은 명단이면 입력을 지우지 않는다', () => {
  it('같은 묶음 판정', () => {
    expect(sameSelection(new Set(['a', 'b', 'c']), new Set(['c', 'b', 'a']))).toBe(true);
    expect(sameSelection(new Set(['a', 'b']), new Set(['a', 'b', 'c']))).toBe(false);
    expect(sameSelection(new Set(['a', 'b', 'd']), new Set(['a', 'b', 'c']))).toBe(false);
    expect(sameSelection(new Set(), new Set())).toBe(true);
  });
  const items = [{ staffId: 'a', name: '한지우', amount: 170800 }, { staffId: 'b', name: '오세린', amount: 158600 }, { staffId: 'c', name: '김하나', amount: 100000 }];
  const panel = () => renderToStaticMarkup(createElement(PayPeriodPanel, { today: '2026-12-21', until: '2026-12-21', keep: {}, showBulk: true, items, excluded: [], openNames: [] })) as string;
  it('처음(전원 선택)에는 전체 선택이 잠기고 선택 해제는 열린다', () => {
    const html = panel();
    expect(html).toContain('3명 중 3명 선택');
    expect(html).toMatch(/<button type="button" class="min-h-11 disabled:text-sub" disabled="">전체 선택<\/button>/);
    expect(html).toMatch(/<button type="button" class="min-h-11 disabled:text-sub">선택 해제<\/button>/);
  });
  it('3.3% 공제 체크 라벨은 누름 영역 44px(min-h-11)', () => {
    expect(panel()).toMatch(/<label class="mt-3 flex min-h-11 cursor-pointer items-center[^"]*"><input type="checkbox"[^>]*>선택한 근무자에게만 3.3% 적용/);
  });
  it('같은 명단이면 choose 가 아무것도 지우지 않고, 기준 변경·기록 완료만 강제로 비운다', () => {
    const src = read('app/gig-pay/PayPeriodPanel.tsx');
    expect(src).toContain('if (!force && sameSelection(ids, selected)) return;');
    expect(src.match(/choose\(new Set\(\), true\)/g)).toHaveLength(2);
    expect(src).toContain("onClick={() => choose(new Set())}>선택 해제");
  });
});

describe('근무자 카드의 근태 주의문 → 위에 한 번 + 카드 꼬리표', () => {
  const row = (over: Partial<Parameters<typeof workChecks>[0]> = {}) => ({ payBasis: 'hourly' as const, unpaidOverScheduleRows: 0, unpaidNoBreakRows: 0, unpaidShortRows: 0, unpaidShortDailyRows: 0, ...over });
  it('예전 카드 문구와 같은 조건: 예정 초과·휴게 없음은 시급만, 짧은 근무는 모든 기준', () => {
    expect(workChecks(row())).toEqual([]);
    expect(workChecks(row({ unpaidOverScheduleRows: 1, unpaidNoBreakRows: 2, unpaidShortRows: 1 })).map(c => c.label)).toEqual(['긴 근무 1', '휴게 없음 2', '30분 미만 1']);
    expect(workChecks(row({ payBasis: 'daily', unpaidOverScheduleRows: 1, unpaidNoBreakRows: 2, unpaidShortRows: 1, unpaidShortDailyRows: 1 })).map(c => c.label)).toEqual(['30분 미만 1(일급 1)']);
  });
  it('위 안내는 보이는 카드에 있는 종류만 한 번씩(근무자가 몇 명이든)', () => {
    const many = Array.from({ length: 5 }, () => row({ unpaidNoBreakRows: 1 }));
    expect(workCheckNotes(many)).toEqual([WORK_CHECK_NOTES.noBreak]);
    expect(workCheckNotes([row({ unpaidShortRows: 1 }), row({ unpaidOverScheduleRows: 3 })])).toEqual([WORK_CHECK_NOTES.over, WORK_CHECK_NOTES.short]);
    expect(workCheckNotes([row({ payBasis: 'daily', unpaidOverScheduleRows: 3 })])).toEqual([]);
    expect(WORK_CHECK_NOTES.noBreak).toContain('넣지 않으면 그 시간도 지급액에 들어가요');
  });
  // 반려 1회(검증-C-v1): 390×844 에서 시급 근무자에게 예정 초과·휴게 없음·30분 미만을 각 1건 넣으면 꼬리표가 2줄(56px),
  // 그중 일급 짧은 근무 1건이면 3줄(76px)이었다 — 그 반례를 그대로 넣어 한 줄 폭 안에 드는지 본다.
  // 폭 추정: 12px 굵은 글씨에서 한글 1em · 숫자 0.6em · 빈칸 0.3em · 그 밖(· 괄호) 0.35em (실측 브라우저 글자보다 넓게 잡는다).
  // 한도 275px = 375px 화면 꼬리표 안쪽 폭 287px − 끝 '›'와 간격 12px. 390px 화면 안쪽 폭은 302px 라 더 여유롭다.
  const widthPx = (text: string) => 12 * [...text].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 1 : /[0-9]/.test(ch) ? 0.6 : ch === ' ' ? 0.3 : 0.35), 0);
  const badge = (over: Partial<Parameters<typeof workChecks>[0]>) => workChecks(row(over)).map(c => c.label).join(' · ');
  it.each([
    ['세 종류 각 1건', { unpaidOverScheduleRows: 1, unpaidNoBreakRows: 1, unpaidShortRows: 1 }],
    ['세 종류 + 일급 짧은 근무 1건(예전 3줄)', { unpaidOverScheduleRows: 1, unpaidNoBreakRows: 1, unpaidShortRows: 1, unpaidShortDailyRows: 1 }],
    ['세 종류 + 일급, 건수 두 자리', { unpaidOverScheduleRows: 12, unpaidNoBreakRows: 12, unpaidShortRows: 12, unpaidShortDailyRows: 12 }],
    ['세 종류 + 일급, 건수 99', { unpaidOverScheduleRows: 99, unpaidNoBreakRows: 99, unpaidShortRows: 99, unpaidShortDailyRows: 99 }],
  ])('반례: %s → 꼬리표 한 줄 폭(375px) 안', (_, over) => {
    const text = badge(over);
    expect(workChecks(row(over))).toHaveLength(3);
    expect(widthPx(text)).toBeLessThanOrEqual(275);
    // 예전 문구로는 같은 경우가 한 줄을 넘는다(반례가 실제로 반례인지 확인)
    expect(widthPx('확인할 근무 · 예정보다 30분 넘게 긴 근무 1건 · 4시간 이상·휴게 기록 없음 1건 · 30분 미만 근무 1건')).toBeGreaterThan(302);
  });
  it('꼬리표 이름은 위 안내 항목의 첫머리와 같다 · 1일 안내는 저장 기준 일급 짧은 근무가 있을 때만(A-11)', () => {
    expect(WORK_CHECK_NOTES.over.startsWith('긴 근무: ')).toBe(true);
    expect(WORK_CHECK_NOTES.noBreak.startsWith('휴게 없음: ')).toBe(true);
    expect(WORK_CHECK_NOTES.short.startsWith('30분 미만: ')).toBe(true);
    expect(workCheckNotes([row({ unpaidShortRows: 2 })])).toEqual([WORK_CHECK_NOTES.short]);
    expect(workCheckNotes([row({ payBasis: 'daily', unpaidShortRows: 2 })])).toEqual([WORK_CHECK_NOTES.short]);
    expect(workCheckNotes([row({ unpaidShortRows: 2 }), row({ payBasis: null, unpaidShortRows: 1, unpaidShortDailyRows: 1 })])).toEqual([`${WORK_CHECK_NOTES.short} ${WORK_CHECK_DAILY_NOTE}`]);
    expect(Object.values(WORK_CHECK_NOTES).join(' ')).not.toContain('1일로 계산');
  });
  it('화면: 카드에는 꼬리표 한 줄만, 긴 설명은 카드 반복 밖에 한 번', () => {
    const page = read('app/gig-pay/page.tsx');
    const cards = page.slice(page.indexOf('{board.map((row) => ('), page.indexOf('{scheduled.length > 0'));
    expect(cards).toContain('{workChecks(row).length > 0 &&');
    // 반려 1회: 꼬리표 자체가 근태 내역 링크(한 줄) — 앞머리 '확인할 근무 ·'와 끝 '근태 내역' 글자를 빼서 폭을 줄였다
    const tag = cards.slice(cards.indexOf('{workChecks(row).length > 0 &&'));
    expect(tag).toMatch(/^\{workChecks\(row\)\.length > 0 && <Link href="\/attendance-history" className="mt-2 flex min-h-11 items-center[^"]*"><span className="sr-only">근태 내역에서 확인할 근무: <\/span>/);
    expect(tag.slice(0, tag.indexOf('</Link>}'))).not.toMatch(/확인할 근무 · |>근태 내역</);
    expect(cards).not.toMatch(/길게 찍힌 근무가|휴게 기록이 없는 근무가|짧은 근무가|checkNotes/);
    expect(page.indexOf('{checkNotes.length > 0 &&')).toBeLessThan(page.indexOf('{board.map((row) => ('));
    expect(page).toContain('const checkNotes = workCheckNotes(board);');
    // 돈 고지(최저시급 미달·기준 없는 해)는 돈 조각2 몫이라 릴리스3 에는 없다(조각2 가 들어오면 카드마다 그대로 둔다 — 릴리스3 합친곳.md)
    expect(cards).not.toMatch(/(긴 근무|휴게 없음|30분 미만)[^<]*(최저시급|기준이 아직)/);
  });
});
