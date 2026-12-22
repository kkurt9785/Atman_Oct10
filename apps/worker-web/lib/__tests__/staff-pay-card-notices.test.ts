// 조각 5r-f · 검증-조각45r-e-v1 §5: 혼합 방식(관리자 확인 중) 카드와 확정 카드에서도
// 관리자 화면·CSV 처럼 휴게 초과·계약 밖 근무 날짜를 알린다. 금액·식은 바꾸지 않는다.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffPayCard } from '@/components/worker/StaffPayEstimate';
import type { StaffPayCardData } from '@/lib/staff-pay-estimate';

const { renderToStaticMarkup }: { renderToStaticMarkup(node: React.ReactElement): string } = require('react-dom/server');
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('next/link', () => ({ default: 'a' }));
beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { vi.unstubAllGlobals(); });

function card(overrides: Partial<StaffPayCardData>): StaffPayCardData {
  return {
    staffId: 'staff-1', facilityName: '시연 병원', contractStart: '2026-12-05', contractEnd: null,
    state: 'draft', approvable: false, blockers: [], gross: 96_000, minutes: 480, days: 1,
    segments: [{ basis: 'hourly', rate: 12_000, from: '2026-11-10', to: '2026-11-10', minutes: 480, days: 1, amount: 96_000 }],
    belowMinimum: [], shortfallTotal: 0, excludedCount: 0, openCount: 0,
    breakExceedsCount: 1, breakExceedsDates: ['2026-11-12'], outsideContractCount: 1, outsideContractDates: ['2026-11-03'],
    unknownYear: false, stored: null, afterFreezeDiff: null, ...overrides,
  };
}
const render = (c: StaffPayCardData) => renderToStaticMarkup(React.createElement(StaffPayCard, { card: c, label: '11월', periodMonth: '2026-11-01', endDate: '2026-11-30' }));

describe('§5 카드 안내: 관리자·CSV 와 같은 날짜', () => {
  it('혼합 방식(needs_final_gross) 카드에 휴게 초과 건수·날짜를 보인다', () => {
    const html = render(card({ gross: null, blockers: [{ code: 'needs_final_gross' }] as never, segments: [] }));
    expect(html).toContain('관리자 확인 중');
    expect(html).toContain('휴게 시간이 근무 시간보다 길게 기록된 근태가 1건(2026-11-12)');
    expect(html).toContain('계약 기간 밖 근무 기록이 1건(2026-11-03)');
    expect(html).not.toMatch(/\d원|원\s*×/); // 7차 합본: 6차 원 표기(₩ 없음) — 금액 자체가 없어야 한다
  });

  it('확정 카드에 계약 밖 근무·휴게 초과 날짜를 보이고 확정 금액은 그대로다', () => {
    const html = render(card({
      state: 'frozen',
      stored: { grossAmount: 96_000, netAmount: 96_000, workedMinutes: 480, workedDays: 1, status: 'approved', hasCalcDetail: true },
    }));
    expect(html).toContain('11월 확정 급여');
    expect(html).toContain('96,000원');
    expect(html).toContain('계약 기간 밖 근무 기록이 1건(2026-11-03)');
    expect(html).toContain('휴게 시간이 근무 시간보다 길게 기록된 근태가 1건(2026-11-12)');
    expect(html).not.toMatch(/다시 계산|일할/);
  });

  it('대조군: 안내할 기록이 없으면 확정 카드에 안내 문단이 없다', () => {
    const html = render(card({
      state: 'frozen', breakExceedsCount: 0, breakExceedsDates: [], outsideContractCount: 0, outsideContractDates: [],
      stored: { grossAmount: 96_000, netAmount: 96_000, workedMinutes: 480, workedDays: 1, status: 'paid', hasCalcDetail: true },
    }));
    expect(html).not.toMatch(/휴게 시간이|계약 기간 밖/);
  });
});
