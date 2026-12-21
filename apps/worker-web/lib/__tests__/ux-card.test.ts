import { afterAll, expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { dateLabel } from '@/lib/shift-display';
import { DEDUCTION_NOTICE, shiftListPayNotice } from '@/lib/shift-pay-basis';
import type { Shift } from '@/app/shifts/page';
import { calcEstimatedShiftPay } from '../../../admin-web/lib/pay';

vi.mock('@/lib/public-flags', () => ({}));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const measure = readFileSync(new URL('../../../../scripts/review/worker-measure.mjs', import.meta.url), 'utf8');
const shift: Shift = {
  id: 's', facility_id: 'f', shift_date: '2026-12-21', start_time: '23:00', end_time: '07:00',
  is_overnight: true, required_role: 'rn', hourly_wage: 24000, estimated_total_pay: 180000,
  description: '', department: '3병동', notes: null, facilities: { name: '잇닿 여성병원' },
};
function card(overrides: Partial<Shift> = {}, props: { showDeductionNotice?: boolean; showPayBasis?: boolean } = {}): string {
  return renderToStaticMarkup(createElement(ShiftCard, {
    shift: { ...shift, ...overrides }, onApply: vi.fn(), onFacility: vi.fn(), showRole: true,
    flags: { public_flag_wage_arrears: true, public_flag_industrial_accident: false },
    ...props,
  }));
}

it('긴 이름은 줄이고 정보 버튼의 44px 누름 영역과 전체 접근성 이름은 남긴다', () => {
  const name = '의료법인잇닿행복의료재단푸른결재활요양병원';
  const html = card({ facilities: [{ name }] });
  expect(html).toMatch(/<p class="min-w-0 truncate [^"]+" title="의료법인/);
  expect(html).toContain(`aria-label="${name} 정보"`);
  expect(html).toMatch(/<button [^>]*min-h-11 min-w-11 shrink-0/);
});

it('홈과 목록 측정이 카드에 실제로 있는 상세 버튼을 찾고 지원은 시트에서만 센다', () => {
  const label = measure.match(/const detailCta='([^']+)'/)?.[1];
  expect(label).toBe('공고 상세');
  expect(card()).toContain(`>${label}</button>`);
  expect(card()).toContain(`aria-label="공고 상세 · 잇닿 여성병원 ${dateLabel(shift.shift_date)} 23:00 – 07:00 (익일)"`);
  expect(card()).not.toContain('지원하기');
  expect(measure).toContain("scope.getByRole('button',{name:new RegExp(`^${detailCta}(?:\\\\s*·|$)`)})");
  expect(measure).toContain('detailButtons(homePicks)');
  expect(measure).toContain('detailButtons(page).count()');
  expect(measure).toContain('detailButtons(page).first().click()');
  expect(measure.match(/step\('find',.*cta:detailCta/g)).toHaveLength(2);
  expect(measure.match(/step\('apply',.*카드의 공고 상세 1.*시트의 지원하기 1/g)).toHaveLength(2);
});

it('공표 배지, 유급 시간, 가산과 공제 안내를 한 장에 표시한다', () => {
  for (const label of ['임금체불 명단 공개', '휴게 30분을 빼고 7시간 30분', '야간 가산 별도', '세전 예상', '180,000원', '공제 후 금액은 사업장이 확인해요.']) {
    expect(card()).toContain(label);
  }
  expect(card({ estimated_total_pay: 179999 })).not.toContain('휴게');
});

it.each([
  ['rn', '간호사', '나이트'], ['na', '간호조무사', '나이트'],
  ['pharmacist', '약사', '야간'], ['pharmacy_staff', '약국 전산·사무직', '야간'],
] as const)('시연 직군 %s의 이름과 시간대를 보여 준다', (required_role, role, slot) => {
  const html = card({ required_role });
  expect(html).toContain(role);
  expect(html).toContain(slot);
  expect(html).toContain('공고 상세');
});

it.each([17500, 14500])('시연 모집 시드와 되살리기의 저장액이 달라도 시급 %i에 맞는 근거만 표시한다', hourly_wage => {
  const seeded = card({ hourly_wage, estimated_total_pay: hourly_wage * 8 });
  expect(seeded).toContain(`${(hourly_wage * 8).toLocaleString('ko-KR')}원`);
  expect(seeded).not.toContain('휴게');
  const revived = calcEstimatedShiftPay('23:00', '07:00', hourly_wage, shift.shift_date);
  expect(revived).toBe(hourly_wage * 7.5);
  expect(card({ hourly_wage, estimated_total_pay: revived! })).toContain('휴게 30분을 빼고 7시간 30분');
});

it('목록에서는 공제·공통 휴게 문구를 머리에 한 번만 두고, 공고마다 휴게가 다를 때는 카드 줄을 남긴다', () => {
  const s1: Shift = { ...shift, id: 's1', start_time: '09:00', end_time: '17:00', is_overnight: false, hourly_wage: 20000, estimated_total_pay: 150000 };
  const s2Same: Shift = { ...shift, id: 's2', start_time: '23:00', end_time: '07:00', is_overnight: true, hourly_wage: 24000, estimated_total_pay: 180000 };
  const sameNotice = shiftListPayNotice([s1, s2Same]);
  expect(sameNotice.sharedBasis).toBe('휴게 30분을 빼고 7시간 30분 기준이에요');
  const sameListHtml = `<p>${sameNotice.header}</p>`
    + [s1, s2Same].map(s => card(s, { showDeductionNotice: false, showPayBasis: !sameNotice.sharedBasis })).join('');
  expect(sameListHtml.match(new RegExp(DEDUCTION_NOTICE.replace('.', '\\.'), 'g'))).toHaveLength(1);
  expect(sameListHtml.match(/휴게 30분을 빼고 7시간 30분 기준이에요/g)).toHaveLength(1);
  expect(sameListHtml.match(/야간 가산 별도/g)).toHaveLength(1);
  expect(sameListHtml).not.toContain('leading-5');

  const s2Diff: Shift = { ...shift, id: 's3', start_time: '09:00', end_time: '18:00', is_overnight: false, hourly_wage: 20000, estimated_total_pay: 160000 };
  const diffNotice = shiftListPayNotice([s1, s2Diff]);
  expect(diffNotice.sharedBasis).toBeNull();
  const diffListHtml = `<p>${diffNotice.header}</p>`
    + [s1, s2Diff].map(s => card(s, { showDeductionNotice: false, showPayBasis: !diffNotice.sharedBasis })).join('');
  expect(diffListHtml.match(new RegExp(DEDUCTION_NOTICE.replace('.', '\\.'), 'g'))).toHaveLength(1);
  expect(diffListHtml).toContain('휴게 30분을 빼고 7시간 30분 기준이에요');
  expect(diffListHtml).toContain('휴게 60분을 빼고 8시간 기준이에요');
});
