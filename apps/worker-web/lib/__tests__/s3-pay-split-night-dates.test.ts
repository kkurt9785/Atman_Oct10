import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { statusTotalsFromRows, summarizeStatusTotals, COMPLETED_STATUSES, UPCOMING_STATUSES } from '../my-pay';
import { shiftDates } from '../shift-dates';
import { paySplitSummary, PAY_SPLIT_LABEL } from '@/components/worker/PaySplitSummary';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import type { Shift } from '@/app/shifts/page';

// 구조 S3 — 독보적 03(지급 완료 한 칸 → '사업장 지급 통보'·'내 입금 확인' 두 칸)과 02(나이트 근무 출근일·퇴근일 나란히).
vi.mock('@/lib/public-flags', () => ({}));
vi.mock('@/lib/shifts', () => ({}));
vi.mock('@/lib/supabase', () => ({}));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const TODAY = '2026-12-21';

const STATUSES = ['draft', 'approved', 'exported', 'paid', 'worker_confirmed', 'disputed', 'cancelled'] as const;
// 상태마다 서로 다른 자릿수의 금액 — 어느 칸에 몇 번 더해졌는지 합계만 보고도 알 수 있다
const AMOUNT: Record<string, number> = { draft: 1, approved: 10, exported: 100, paid: 1_000, worker_confirmed: 10_000, disputed: 100_000, cancelled: 1_000_000 };

describe('03 급여 — 지급 완료를 두 칸으로 나눠도 같은 돈을 두 번 세지 않는다', () => {
  it('상태 7종의 128개 부분집합(각 상태 1~2건)에서 통보 + 확인 = 지급 완료, 칸마다 한 번씩만 더한다', () => {
    for (let mask = 0; mask < 1 << STATUSES.length; mask += 1) {
      const rows = STATUSES.flatMap((status, i) => (mask >> i) & 1
        ? Array.from({ length: 1 + (i % 2) }, (_, n) => ({ id: `${status}-${n}`, status, net_amount: AMOUNT[status], due_date: '2026-12-26' }))
        : []);
      const t = summarizeStatusTotals(statusTotalsFromRows(rows, TODAY));
      const count = (s: string) => rows.filter((row) => row.status === s).length;
      const sum = (list: readonly string[]) => rows.filter((row) => list.includes(row.status)).reduce((a, row) => a + row.net_amount, 0);
      // 나뉜 두 칸의 합이 예전 '지급 완료' 한 칸과 같다
      expect(t.awaitingConfirmAmount + t.confirmedAmount).toBe(t.completedAmount);
      expect(t.awaitingConfirmCount + t.confirmedCount).toBe(t.completedCount);
      expect(t.completedAmount).toBe(sum(COMPLETED_STATUSES));
      // 각 칸은 자기 상태 건만, 정확히 한 번
      expect(t.awaitingConfirmAmount).toBe(count('paid') * AMOUNT.paid);
      expect(t.confirmedAmount).toBe(count('worker_confirmed') * AMOUNT.worker_confirmed);
      expect(t.upcomingAmount).toBe(sum(UPCOMING_STATUSES));
      // 세 칸(예정·통보·확인)을 모두 더해도 확인 요청·취소를 뺀 전체와 같다 — 어느 건도 두 칸에 들지 않는다
      expect(t.upcomingAmount + t.awaitingConfirmAmount + t.confirmedAmount).toBe(sum([...UPCOMING_STATUSES, ...COMPLETED_STATUSES]));
      expect(t.totalCount).toBe(rows.length);
    }
  });

  it('입금 확인을 누르면(paid → worker_confirmed) 돈이 통보 칸에서 확인 칸으로 옮겨 갈 뿐 합계는 그대로다', () => {
    const before = [
      { id: 'a', status: 'approved', net_amount: 165_000, due_date: '2026-12-26' },
      { id: 'p1', status: 'paid', net_amount: 171_000, due_date: '2026-12-17' },
      { id: 'p2', status: 'paid', net_amount: 0, due_date: null },
      { id: 'c', status: 'worker_confirmed', net_amount: 108_000, due_date: '2026-12-10' },
    ];
    const after = before.map((row) => row.id === 'p1' ? { ...row, status: 'worker_confirmed' } : row);
    const t0 = summarizeStatusTotals(statusTotalsFromRows(before, TODAY));
    const t1 = summarizeStatusTotals(statusTotalsFromRows(after, TODAY));
    expect([t0.awaitingConfirmAmount, t0.confirmedAmount, t0.completedAmount]).toEqual([171_000, 108_000, 279_000]);
    expect([t1.awaitingConfirmAmount, t1.confirmedAmount, t1.completedAmount]).toEqual([0, 279_000, 279_000]);
    // 0원 통보 건도 한 건으로 센다(입금 확인할 것이 남아 있다)
    expect([t0.awaitingConfirmCount, t1.awaitingConfirmCount]).toEqual([2, 1]);
    expect(t1.upcomingAmount).toBe(t0.upcomingAmount);
  });

  it('서버 상태별 합계(RPC 행)를 그대로 나눈다 — 확인 요청·취소는 어느 칸에도 없다', () => {
    const t = summarizeStatusTotals([
      { status: 'paid', count: 3, amount: 90_000, overdueDue: null, nextDue: null },
      { status: 'worker_confirmed', count: 1, amount: 20_000, overdueDue: null, nextDue: null },
      { status: 'disputed', count: 1, amount: 12_000, overdueDue: '2026-12-01', nextDue: null },
      { status: 'cancelled', count: 2, amount: 99_999, overdueDue: null, nextDue: null },
    ]);
    expect(t).toMatchObject({ awaitingConfirmAmount: 90_000, awaitingConfirmCount: 3, confirmedAmount: 20_000, confirmedCount: 1, completedAmount: 110_000, upcomingAmount: 0 });
  });

  it('합계 화면은 두 칸을 따로 보이고, 안내의 전체 금액은 예전 지급 완료와 같다', () => {
    const t = summarizeStatusTotals(statusTotalsFromRows([
      { id: 'a', status: 'approved', net_amount: 165_000, due_date: '2026-12-26' },
      { id: 'p', status: 'paid', net_amount: 171_000, due_date: '2026-12-17' },
      { id: 'c', status: 'worker_confirmed', net_amount: 108_000, due_date: '2026-12-10' },
      { id: 'x', status: 'cancelled', net_amount: 1_000, due_date: null },
    ], TODAY));
    const html: string = renderToStaticMarkup(paySplitSummary(t));
    // 릴리스5 통합: W2-04 '…원' 표기에 맞춰 금액 기대값을 바꿈(금액 자체는 그대로)
    expect(html).toContain('지급 예정 · 1건');
    expect(html).toContain('165,000원');
    expect(html).toContain(PAY_SPLIT_LABEL.sent);
    expect(html).toContain('171,000원');
    expect(html).toContain('1건 · 확인 전이에요');
    expect(html).toContain(PAY_SPLIT_LABEL.checked);
    expect(html).toContain('108,000원');
    expect(html).toContain('1건 · 내가 확인했어요');
    expect(html).toContain('두 칸을 더한 279,000원이에요');
    expect(html).not.toContain('280,000원');
    expect(html).not.toContain('>지급 완료<');
    // 받은 지급이 없으면 0원 두 칸만 — 합계 안내는 세우지 않는다
    const empty: string = renderToStaticMarkup(paySplitSummary(summarizeStatusTotals([])));
    expect(empty).toContain('0건 · 확인 전이에요');
    expect(empty).not.toContain('두 칸을 더한');
  });

  it('지급 현황 화면이 서버 합계로 두 칸을 그리고, 카드 배지가 칸 이름과 같다', () => {
    const page = read('app/store/credits/page.tsx');
    expect(page).toContain('&& paySplitSummary(totals)}');
    expect(page).toContain(`paid: { label: '${PAY_SPLIT_LABEL.sent}'`);
    expect(page).toContain(`worker_confirmed: { label: '${PAY_SPLIT_LABEL.checked}'`);
    // 목록(한 쪽 100건)만 더한 합계를 쓰지 않는다
    expect(page).not.toMatch(/rows\.filter\([^)]*\)\.reduce/);
    expect(page).toContain('loadMyPayTotals(supabase, page.workerId, undefined, read)');
  });
});

describe('02 공고 상세 — 자정을 넘는 근무의 퇴근일', () => {
  const night: Shift = {
    id: 's', facility_id: '', shift_date: '2026-11-30', start_time: '23:00:00', end_time: '07:00:00',
    is_overnight: true, required_role: 'rn', hourly_wage: 24000, estimated_total_pay: 180000,
    description: '', department: '3병동', notes: null, facilities: { name: '잇닿 여성병원', address_text: '수원시 팔달구 예시로 1' },
  };
  const sheet = (overrides: Partial<Shift> = {}): string => renderToStaticMarkup(createElement(ApplySheet, { shift: { ...night, ...overrides }, onClose: vi.fn(), onApplied: vi.fn() }));

  it.each([
    ['월말 나이트', { shift_date: '2026-11-30' }, '2026.11.30 (월)', '2026.12.1 (화)'],
    ['윤년 2월 28일', { shift_date: '2028-02-28' }, '2028.2.28 (월)', '2028.2.29 (화)'],
    ['자정 정각 퇴근', { shift_date: '2026-12-20', start_time: '16:00', end_time: '00:00', is_overnight: false }, '2026.12.20 (일)', '2026.12.21 (월)'],
    ['표시 누락(is_overnight 없음)에도 끝 < 시작이면 다음 날', { shift_date: '2026-12-20', start_time: '22:00:00', end_time: '06:30:00', is_overnight: false }, '2026.12.20 (일)', '2026.12.21 (월)'],
    ['24시간 근무(끝 = 시작)', { shift_date: '2026-12-20', start_time: '09:00', end_time: '09:00', is_overnight: false }, '2026.12.20 (일)', '2026.12.21 (월)'],
  ] as const)('%s — 출근일과 퇴근일을 나란히', (_, overrides, first, last) => {
    expect(shiftDates({ ...night, ...overrides })).toEqual({ first, last });
    const html = sheet(overrides);
    expect(html).toContain(`${first} 출근`);
    expect(html).toContain(`${last} 퇴근`);
    // 출근이 퇴근보다 먼저 나온다
    expect(html.indexOf(`${first} 출근`)).toBeLessThan(html.indexOf(`${last} 퇴근`));
  });

  it('자정을 넘지 않는 근무는 날짜를 한 번만 — 출근·퇴근 꼬리표를 달지 않는다', () => {
    const day = { shift_date: '2026-12-21', start_time: '22:00', end_time: '23:59', is_overnight: false };
    expect(shiftDates({ ...night, ...day })).toEqual({ first: '2026.12.21 (월)', last: '2026.12.21 (월)' });
    const html = sheet(day);
    expect(html.match(/2026\.12\.21 \(월\)/g)).toHaveLength(1);
    expect(html).not.toContain('출근</p>');
    expect(html).not.toContain('퇴근</p>');
  });

  it('기기 시간대가 달라도(서쪽 UTC−10) 달력 날짜만 더한다', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Pacific/Honolulu';
    try {
      expect(shiftDates(night)).toEqual({ first: '2026.11.30 (월)', last: '2026.12.1 (화)' });
    } finally {
      if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    }
  });
});
