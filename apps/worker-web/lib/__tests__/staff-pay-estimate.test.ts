import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { StaffPayCard } from '@/components/worker/StaffPayEstimate';
import {
  loadMyStaffMonthPay,
  outsideContractNotice,
  parseMyStaffMonthPay,
  payMonthKST,
  segmentLine,
  workedTimeLabel,
  type StaffPayCardData,
} from '@/lib/staff-pay-estimate';
import { loadMyPayTotals } from '@/lib/my-pay';

const { renderToStaticMarkup }: { renderToStaticMarkup(node: React.ReactElement): string } = require('react-dom/server');

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('next/link', () => ({ default: 'a' }));

beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { vi.unstubAllGlobals(); });

function makeCard(overrides: Partial<StaffPayCardData> = {}): StaffPayCardData {
  return {
    staffId: 'staff-1',
    facilityName: '시연 병원',
    contractStart: '2026-01-01',
    contractEnd: null,
    state: 'draft',
    approvable: true,
    blockers: [],
    gross: 216_000,
    minutes: 960,
    days: 2,
    segments: [
      { basis: 'hourly', rate: 12_000, from: '2026-12-10', to: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
      { basis: 'hourly', rate: 15_000, from: '2026-12-18', to: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
    ],
    belowMinimum: [],
    shortfallTotal: 0,
    excludedCount: 0,
    openCount: 0,
    breakExceedsCount: 0,
    outsideContractCount: 0,
    unknownYear: false,
    stored: null,
    afterFreezeDiff: null,
    ...overrides,
  };
}

function renderCard(card: StaffPayCardData, label = '12월', periodMonth = '2026-12-01', endDate = '2026-12-31') {
  return renderToStaticMarkup(React.createElement(StaffPayCard, { card, label, periodMonth, endDate }));
}

describe('payMonthKST — 한국 시간 월·연도 경계 (U-W17)', () => {
  it('UTC 로는 아직 전월 말일이어도 한국이 1일이면 다음 달을 돌려준다', () => {
    expect(payMonthKST(new Date('2026-10-31T15:30:00Z'))).toEqual({
      month: '2026-11', periodMonth: '2026-11-01', endDate: '2026-11-30', label: '11월',
    });
  });

  it('2026-12-31 14:59:59Z(KST 23:59:59)과 15:00:00Z(KST 2027-01-01 00:00:00)의 연도 경계를 정확히 나눈다', () => {
    expect(payMonthKST(new Date('2026-12-31T14:59:59Z'))).toEqual({
      month: '2026-12', periodMonth: '2026-12-01', endDate: '2026-12-31', label: '12월',
    });
    expect(payMonthKST(new Date('2026-12-31T15:00:00Z'))).toEqual({
      month: '2027-01', periodMonth: '2027-01-01', endDate: '2027-01-31', label: '1월',
    });
  });

  it('달의 끝날 — 2월·12월', () => {
    expect(payMonthKST(new Date('2027-02-10T00:00:00Z')).endDate).toBe('2027-02-28');
    expect(payMonthKST(new Date('2026-12-15T00:00:00Z'))).toMatchObject({
      periodMonth: '2026-12-01', endDate: '2026-12-31', label: '12월',
    });
  });
});

describe('표시 문구 — DB 결과를 계산 없이 그대로 포매팅', () => {
  it('근무 분은 시간·분으로 표시한다 (U-X1 481분 포함)', () => {
    expect(workedTimeLabel(10_180)).toBe('169시간 40분');
    expect(workedTimeLabel(480)).toBe('8시간');
    expect(workedTimeLabel(481)).toBe('8시간 1분');
    expect(workedTimeLabel(0)).toBe('0시간');
  });

  it('실제 적용 구간 한 줄을 월급·일급·시급에 맞춰 표시한다 (U-P16·U-P26)', () => {
    expect(segmentLine({ basis: 'monthly', rate: 3_000_000, from: null, to: null, minutes: 0, days: 0, amount: 3_000_000 })).toBe('월급 3,000,000원');
    expect(segmentLine({ basis: 'hourly', rate: 12_000, from: '2026-12-10', to: '2026-12-10', minutes: 480, days: 1, amount: 96_000 })).toBe('시급 12,000원 × 8시간 = 96,000원');
    expect(segmentLine({ basis: 'hourly', rate: 15_000, from: '2026-12-18', to: '2026-12-18', minutes: 480, days: 1, amount: 120_000 }, true)).toBe('12/18 · 시급 15,000원 × 8시간 = 120,000원');
    expect(segmentLine({ basis: 'daily', rate: 100_000, from: '2026-11-10', to: '2026-11-10', minutes: 480, days: 1, amount: 100_000 })).toBe('일급 100,000원 × 1일 = 100,000원');
  });

  it('계약 밖 안내 문구를 시작일·종료일에 맞춰 만든다 (N1_승03)', () => {
    expect(outsideContractNotice('2027-01-01', null, '2026-12-01', '2026-12-31')).toBe('2027년 1월 1일부터 계약이에요.');
    expect(outsideContractNotice(null, '2026-11-30', '2026-12-01', '2026-12-31')).toBe('2026년 11월 30일에 계약이 끝났어요.');
    expect(outsideContractNotice(null, null, '2026-12-01', '2026-12-31')).toBe('이번 달은 계약 기간 밖이에요.');
  });
});

describe('parseMyStaffMonthPay — RPC 계약 해석과 비공개 열 차단 (U-X9)', () => {
  it('배열·{rows}·중첩 pay 모양을 모두 해석하고 비공개 열은 결과 객체에 담지 않는다', () => {
    const cards = parseMyStaffMonthPay({
      rows: [
        {
          staff_id: 's-1',
          facility_name: '이음 의원',
          worker_kind: 'staff',
          bank_name: '국민',
          account_last4: '1111',
          created_by: 'u-admin',
          manual_reason: '내부 사유',
          pay: {
            state: 'draft',
            approvable: true,
            blockers: [],
            gross: 216_000,
            minutes: 960,
            days: 2,
            segments: [
              { pay_basis: 'hourly', pay_rate: 12_000, first_date: '2026-12-10', last_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
              { pay_basis: 'hourly', pay_rate: 15_000, first_date: '2026-12-18', last_date: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
            ],
            calc_token: 'secret-token',
            shortfall_total: 0,
            excluded_count: 1,
            outside_contract: [],
            unknown_year: false,
          },
        },
        {
          staff_id: 's-gig',
          facility_name: '단기 연결',
          worker_kind: 'gig',
          pay: { state: 'draft', blockers: [{ code: 'not_staff' }], gross: null, minutes: 0, days: 0 },
        },
      ],
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      staffId: 's-1',
      facilityName: '이음 의원',
      state: 'draft',
      gross: 216_000,
      minutes: 960,
      days: 2,
      excludedCount: 1,
    });
    const serialized = JSON.stringify(cards);
    expect(serialized).not.toMatch(/bank_name|account_last4|created_by|manual_reason|secret-token|단기 연결/);
  });

  it('잘못된 응답 모양은 0원으로 대체하지 않고 오류를 던진다', () => {
    expect(() => parseMyStaffMonthPay('corrupt')).toThrow();
    expect(() => parseMyStaffMonthPay([{ staff_id: 's-1', state: 'unknown' }])).toThrow();
    expect(() => parseMyStaffMonthPay([{ state: 'draft', gross: 1000 }])).toThrow();
  });

  it('loadMyStaffMonthPay 는 public.my_staff_month_pay(p_month) 를 한 번만 호출한다', async () => {
    const rpc = vi.fn(async () => ({
      data: [{
        staff_id: 's-1', facility_name: '시연 약국', state: 'draft', approvable: true, blockers: [],
        gross: 144_000, minutes: 480, days: 1,
        segments: [{ pay_basis: 'hourly', pay_rate: 18_000, first_date: '2026-12-10', last_date: '2026-12-10', minutes: 480, days: 1, amount: 144_000 }],
      }],
      error: null,
    }));
    const client = { rpc } as unknown as SupabaseClient;
    const cards = await loadMyStaffMonthPay(client, '2026-12-01');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('my_staff_month_pay', { p_month: '2026-12-01' });
    expect(cards[0].gross).toBe(144_000);
  });
});

describe('StaffPayCard — §5 화면 대조(U-P10·P11·P12·P16·P17·P26·U-X1·N1_승03)', () => {
  it('U-P16 W01: 12/15 인상 전후 두 구간을 실제 단가로 나누어 216,000원을 표시한다', () => {
    const html = renderCard(makeCard());
    expect(html).toContain('216,000원');
    expect(html).toMatch(/12,000.*15,000/s);
    expect(html).toContain('이번 달 확정 근무 2일 · 16시간');
    expect(html).not.toMatch(/240,000|15,000원\s*×.*16시간/);
  });

  it('U-P26: 인상 전에만 근무한 달에는 실제 적용 단가만 표시하고 뒤 단가를 넣지 않는다', () => {
    const hourlyHtml = renderCard(makeCard({
      gross: 96_000, minutes: 480, days: 1,
      segments: [{ basis: 'hourly', rate: 12_000, from: '2026-12-10', to: '2026-12-10', minutes: 480, days: 1, amount: 96_000 }],
    }));
    expect(hourlyHtml).toContain('96,000원');
    expect(hourlyHtml).toContain('시급 12,000원 × 8시간 = 96,000원');
    expect(hourlyHtml).not.toContain('15,000');

    const dailyHtml = renderCard(makeCard({
      gross: 100_000, minutes: 480, days: 1,
      segments: [{ basis: 'daily', rate: 100_000, from: '2026-12-10', to: '2026-12-10', minutes: 480, days: 1, amount: 100_000 }],
    }));
    expect(dailyHtml).toContain('100,000원');
    expect(dailyHtml).toContain('일급 100,000원 × 1일 = 100,000원');
    expect(dailyHtml).not.toContain('120,000');
  });

  it('U-P17 W02: 방식 혼합·일할 필요(needs_final_gross)는 금액·0원·계산식 없이 관리자 확인 중만 보인다', () => {
    const html = renderCard(makeCard({
      approvable: false,
      blockers: [{ code: 'needs_final_gross' }],
      gross: null,
      segments: [],
    }));
    expect(html).toContain('관리자 확인 중이에요');
    expect(html).toContain('최종 금액');
    expect(html).not.toMatch(/240,000|(^|[^\d,])0원|\d원\s*×/);
  });

  it('U-P10·P11: 확정 달은 저장된 세전·지급액만 보이고 일할 경고를 내지 않는다', () => {
    const html = renderCard(makeCard({
      state: 'frozen',
      approvable: false,
      gross: 3_000_000,
      minutes: 480,
      days: 1,
      segments: [],
      stored: { grossAmount: 3_000_000, netAmount: 2_710_000, workedMinutes: 480, workedDays: 1, status: 'approved', hasCalcDetail: false },
      afterFreezeDiff: null,
    }), '11월', '2026-11-01', '2026-11-30');
    expect(html).toContain('11월 확정 급여');
    expect(html).toContain('(세전)');
    expect(html).toContain('3,000,000원');
    expect(html).toContain('확정 근무 1일 · 8시간');
    expect(html).toContain('공제 후 지급액 2,710,000원');
    expect(html).toContain('기존 확정 기록이에요.');
    expect(html).not.toMatch(/다시 계산|일할/);

    const diffHtml = renderCard(makeCard({
      state: 'frozen',
      gross: 96_000,
      minutes: 480,
      days: 1,
      segments: [{ basis: 'hourly', rate: 12_000, from: '2026-11-10', to: '2026-11-10', minutes: 480, days: 1, amount: 96_000 }],
      stored: { grossAmount: 96_000, netAmount: 96_000, workedMinutes: 480, workedDays: 1, status: 'paid', hasCalcDetail: true },
      afterFreezeDiff: 24_000,
    }), '11월', '2026-11-01', '2026-11-30');
    expect(diffHtml).toContain('96,000원');
    expect(diffHtml).toContain('24,000원');
    expect(diffHtml).toContain('별도 정정 대상');
  });

  it('U-P12·U-X1: 최저임금 미달 달은 기록액·실제 단가·부족 예상액을 보이고, 481분은 8시간 1분·82,732원이다', () => {
    const lowHtml = renderCard(makeCard({
      approvable: false,
      blockers: [{ code: 'below_minimum' }],
      gross: 82_560,
      minutes: 480,
      days: 1,
      segments: [{ basis: 'hourly', rate: 10_320, from: '2027-01-04', to: '2027-01-04', minutes: 480, days: 1, amount: 82_560 }],
      shortfallTotal: 3_040,
    }), '1월', '2027-01-01', '2027-01-31');
    expect(lowHtml).toContain('82,560원');
    expect(lowHtml).toContain('시급 10,320원 × 8시간 = 82,560원');
    expect(lowHtml).toContain('3,040원');
    expect(lowHtml).not.toContain('10,700');

    const x1Html = renderCard(makeCard({
      gross: 82_732,
      minutes: 481,
      days: 1,
      segments: [{ basis: 'hourly', rate: 10_320, from: '2026-11-01', to: '2026-11-01', minutes: 481, days: 1, amount: 82_732 }],
    }), '11월', '2026-11-01', '2026-11-30');
    expect(x1Html).toContain('82,732원');
    expect(x1Html).toContain('이번 달 확정 근무 1일 · 8시간 1분');
  });

  it('N1_승03 흡수: 계약 밖 달(no_contract)은 금액·세전·0원 없이 계약 기간과 근태 확인만 안내한다', () => {
    const html = renderCard(makeCard({
      contractStart: '2027-01-01',
      contractEnd: null,
      approvable: false,
      blockers: [{ code: 'no_contract' }, { code: 'open_attendance', detail: 1 }],
      gross: null,
      minutes: 960,
      days: 2,
      segments: [],
      outsideContractCount: 2,
    }), '12월', '2026-12-01', '2026-12-31');
    expect(html).toContain('px-3 py-5');
    expect(html).toContain('/workplace?staffId=staff-1');
    expect(html).toContain('12월은 계약 기간이 아니에요');
    expect(html).toContain('2027년 1월 1일부터');
    expect(html).toContain('확정된 근무가 2일');
    expect(html).toContain('퇴근 기록이 1건');
    expect(html).not.toMatch(/\d원|세전|세금·4대|확인하면 반영|다시 계산/);
  });
});

describe('U-X9·U-X7 — 01c 1,001건 합계 호환과 TS 계산식 제거', () => {
  it('U-X9: auth 객체 없는 단순 클라이언트에서도 1,001건 분할 합계를 끝까지 읽고, 2쪽 오류는 거부한다', async () => {
    const workerId = 'w-1001';
    const records = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i + 1).padStart(4, '0'),
      worker_id: workerId,
      status: i === 1000 ? 'approved' : 'paid',
      net_amount: 96_000,
      due_date: '2026-12-31',
    }));
    const makeClient = (fault: boolean) => ({
      rpc: async () => ({ data: null, error: { message: 'function unavailable' } }),
      from(name: string) {
        expect(name).toBe('wage_payment_instructions');
        let after = '';
        let owner = '';
        const q = {
          select: () => q,
          eq: (k: string, v: string) => { expect(k).toBe('worker_id'); owner = v; return q; },
          gt: (k: string, v: string) => { expect(k).toBe('id'); after = v; return q; },
          order: () => q,
          limit: async (n: number) => {
            expect(owner).toBe(workerId);
            if (fault && after) return { data: null, error: new Error('page two') };
            return { data: records.filter((r) => r.id > after).slice(0, Math.min(n, 50)), error: null };
          },
        };
        return q;
      },
    }) as unknown as SupabaseClient;

    await expect(loadMyPayTotals(makeClient(false), workerId, '2026-12-20')).resolves.toMatchObject({
      upcomingAmount: 96_000,
      upcomingCount: 1,
      totalCount: 1001,
    });
    await expect(loadMyPayTotals(makeClient(true), workerId, '2026-12-20')).rejects.toThrow();
  });

  it('U-X7: 근무자 직원 급여 파일에 TS 계산 함수·곱셈이 남아 있지 않다', () => {
    for (const rel of ['../staff-pay-estimate.ts', '../../components/worker/StaffPayEstimate.tsx']) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      expect(src).not.toMatch(/\b(?:roundPay|estimateStaffPay|calculateRecordedPay|isFivePlus)\s*\(|\b(?:pay_rate|payRate)\s*\*/);
    }
  });
});

describe('조각 45r-c 반려 사유(v1·v2) 회귀 방지 — 근무자 파서·카드', () => {
  const validPay = (over: Record<string, unknown> = {}) => ({
    state: 'draft',
    approvable: true,
    blockers: [],
    gross: 216_000,
    minutes: 960,
    days: 2,
    segments: [
      { pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-10', last_work_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
      { pay_basis: 'hourly', pay_rate: 15_000, first_work_date: '2026-12-18', last_work_date: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
    ],
    lines: [],
    below_minimum: [],
    shortfall_total: 0,
    excluded_count: 0,
    outside_contract: [],
    unknown_year: false,
    stored: null,
    ...over,
  });
  const wrapRow = (pay: unknown, staffId = 's-1', month = '2026-12-01') => ({
    staff_id: staffId,
    facility_id: 'f-1',
    facility_name: '이음 의원',
    month,
    pay,
  });

  it.each([
    ['P1 gross=false (불리언 → 0원 둔갑 금지)', { month: '2026-12-01', rows: [wrapRow(validPay({ gross: false }))] }],
    ['P2 두 번째 구간 pay_rate=null (조용한 생략 금지)', {
      month: '2026-12-01',
      rows: [wrapRow(validPay({
        segments: [
          { pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-10', last_work_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
          { pay_basis: 'hourly', pay_rate: null, first_work_date: '2026-12-18', last_work_date: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
        ],
      }))],
    }],
    ['P2b 두 번째 구간 누락(구간 합 ≠ gross)', {
      month: '2026-12-01',
      rows: [wrapRow(validPay({
        segments: [{ pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-10', last_work_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 }],
      }))],
    }],
    ['P2c 빈 구간(gross=216,000원에 segments=[])', { month: '2026-12-01', rows: [wrapRow(validPay({ segments: [] }))] }],
    ['P3 null 응답(카드 0장 둔갑 금지)', null],
    ['P4 중복 staff_id(카드 2장 둔갑 금지)', { month: '2026-12-01', rows: [wrapRow(validPay(), 's-dup'), wrapRow(validPay(), 's-dup')] }],
    ['P5 상위 month와 행 month 불일치', { month: '2026-12-01', rows: [wrapRow(validPay(), 's-1', '2026-11-01')] }],
  ] as const)('§2-3 불완전 응답 %s 은 parseMyStaffMonthPay 에서 예외를 던진다', (_label, payload) => {
    expect(() => parseMyStaffMonthPay(payload)).toThrow();
  });

  it('§2-3 P5: loadMyStaffMonthPay 요청 달(2026-12-01)과 다른 달(2026-11-01) 응답은 거절한다', async () => {
    const client = {
      rpc: async () => ({ data: { month: '2026-11-01', rows: [wrapRow(validPay(), 's-1', '2026-11-01')] }, error: null }),
    } as unknown as SupabaseClient;
    await expect(loadMyStaffMonthPay(client, '2026-12-01')).rejects.toThrow();
  });

  it('§2-4 U-X6: 첫 단가 미확인(initial_unconfirmed) 초안도 관리자·CSV와 동일하게 잠정 금액·시간·계산식과 확인 경고를 함께 표시한다', () => {
    const html = renderCard(makeCard({
      approvable: false,
      blockers: [{ code: 'initial_unconfirmed' }],
      gross: 96_000,
      minutes: 480,
      days: 1,
      segments: [{ basis: 'hourly', rate: 12_000, from: '2026-12-10', to: '2026-12-10', minutes: 480, days: 1, amount: 96_000 }],
    }), '12월', '2026-12-01', '2026-12-31');
    expect(html).toContain('12월 예상 급여');
    expect(html).toContain('(세전)');
    expect(html).toContain('96,000원');
    expect(html).toContain('이번 달 확정 근무 1일 · 8시간');
    expect(html).toContain('시급 12,000원 × 8시간 = 96,000원');
    expect(html).toMatch(/첫 급여 기준.*과거 근무 적용/);
    expect(html).not.toContain('관리자 확인 중이에요');
  });

  it('§2-5 U-P10: 확정 뒤 차액(afterFreezeDiff)은 양수(+24,000원)와 음수(-8,000원) 방향을 보존한다', () => {
    const posHtml = renderCard(makeCard({
      state: 'frozen',
      approvable: false,
      gross: 96_000,
      minutes: 480,
      days: 1,
      segments: [{ basis: 'hourly', rate: 12_000, from: '2026-11-10', to: '2026-11-10', minutes: 480, days: 1, amount: 96_000 }],
      stored: { grossAmount: 96_000, netAmount: 96_000, workedMinutes: 480, workedDays: 1, status: 'approved', hasCalcDetail: true },
      afterFreezeDiff: 24_000,
    }), '11월', '2026-11-01', '2026-11-30');
    const negHtml = renderCard(makeCard({
      state: 'frozen',
      approvable: false,
      gross: 96_000,
      minutes: 480,
      days: 1,
      segments: [{ basis: 'hourly', rate: 12_000, from: '2026-11-10', to: '2026-11-10', minutes: 480, days: 1, amount: 96_000 }],
      stored: { grossAmount: 96_000, netAmount: 96_000, workedMinutes: 480, workedDays: 1, status: 'approved', hasCalcDetail: true },
      afterFreezeDiff: -8_000,
    }), '11월', '2026-11-01', '2026-11-30');
    expect(posHtml).toContain('+24,000원');
    expect(negHtml).toContain('-8,000원');
  });

  it('§2-6·§2-7·§2-8: 열린 근태(open + invalid) 건수를 관리자·CSV와 같이 2건으로 세고, 휴게 초과·계약 밖 날짜를 함께 표시한다', () => {
    const cards = parseMyStaffMonthPay({
      month: '2026-12-01',
      rows: [wrapRow(validPay({
        approvable: false,
        blockers: [{ code: 'open_attendance' }],
        gross: 96_000,
        minutes: 480,
        days: 2,
        segments: [{ pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-01', last_work_date: '2026-12-12', minutes: 480, days: 2, amount: 96_000 }],
        lines: [
          { work_date: '2026-12-01', kind: 'counted', counted: true, minutes: 480, break_exceeds: false },
          { work_date: '2026-12-05', kind: 'excluded', counted: false, break_exceeds: null },
          { work_date: '2026-12-10', kind: 'open', counted: false, break_exceeds: null },
          { work_date: '2026-12-11', kind: 'invalid', counted: false, break_exceeds: null },
          { work_date: '2026-12-12', kind: 'counted', counted: true, minutes: 0, break_exceeds: true },
        ],
        outside_contract: [{ work_date: '2026-12-01' }],
      }))],
    });
    expect(cards[0].openCount).toBe(2);
    expect(cards[0].breakExceedsCount).toBe(1);
    const html = renderCard(cards[0], '12월', '2026-12-01', '2026-12-31');
    expect(html).toMatch(/근태 2건/);
    expect(html).toMatch(/휴게.*1건.*2026-12-12/);
    expect(html).toMatch(/계약 기간 밖.*1건.*2026-12-01/);
  });
});
