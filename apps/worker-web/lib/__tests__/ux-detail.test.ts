import { afterAll, expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { ApplyFailure, ApplySheet } from '@/components/shifts/ApplySheet';
import type { Shift } from '@/app/shifts/page';
import { shiftDates } from '../shift-dates';
import { calcEstimatedShiftPay } from '../../../admin-web/lib/pay';

vi.mock('@/lib/public-flags', () => ({}));
vi.mock('@/lib/shifts', () => ({}));
vi.mock('@/lib/supabase', () => ({}));
vi.mock('@/components/worker/PushNudge', () => ({ PushNudge: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const measure = readFileSync(new URL('../../../../scripts/review/worker-measure.mjs', import.meta.url), 'utf8');
const night: Shift = {
  id: 's', facility_id: 'f', shift_date: '2026-12-31', start_time: '23:00:00', end_time: '07:00:00',
  is_overnight: true, required_role: 'rn', hourly_wage: 24000, estimated_total_pay: 180000,
  description: '', department: '3병동', notes: 'DEMO-SHOWCASE-OPEN-0002',
  facilities: { name: '잇닿 여성병원', address_text: '수원시 팔달구 예시로 1' },
};
function sheet(overrides: Partial<Shift> = {}): string {
  return renderToStaticMarkup(createElement(ApplySheet, {
    shift: { ...night, ...overrides }, onClose: vi.fn(), onApplied: vi.fn(),
  }));
}

it.each([
  ['rn', '간호사', true], ['na', '간호조무사', true],
  ['pharmacist', '약사', true], ['pharmacy_staff', '약국 전산·사무직', false],
] as const)('시연 직군 %s의 면허 안내를 홈·목록 측정 문구로 찾는다', (required_role, label, expected) => {
  const html = sheet({ required_role });
  expect(html).toContain(label);
  const checks = [...measure.matchAll(/const licenseNotice=await has\(page,'([^']+)'\)/g)];
  expect(checks).toHaveLength(2);
  for (const [, text] of checks) expect(html.includes(text)).toBe(expected);
  expect(html).not.toContain('DEMO-SHOWCASE');
  expect(html).toContain('신고하기');
  expect(html).toContain('지원 전 확인');
});

it('연말 자정 양쪽의 날짜와 요일, 두 시각과 부서를 보여 준다', () => {
  const html = sheet();
  for (const label of ['2026.12.31 (목) 출근', '2027.1.1 (금) 퇴근', '23:00', '07:00', '나이트', '3병동', '밤 10시~아침 6시', '180,000원']) {
    expect(html).toContain(label);
  }
  expect(shiftDates({ ...night, is_overnight: false })).toEqual(shiftDates(night));
});

it('주간·윤일·없는 날짜와 잘못된 시각을 구분한다', () => {
  expect(shiftDates({ ...night, start_time: '06:00', is_overnight: false })?.last).toBe('2026.12.31 (목)');
  expect(shiftDates({ ...night, shift_date: '2028-02-29' })?.last).toBe('2028.3.1 (수)');
  expect(shiftDates({ ...night, shift_date: '2026-02-29' })).toBeNull();
  expect(sheet({ shift_date: '2026-02-29' })).toContain('2026-02-29 · 23:00 – 07:00 (익일)');
  expect(shiftDates({ ...night, start_time: '25:00' })).toBeNull();
});

it('공표 조회 전 지원을 잠그고, 확인 뒤 측정하는 버튼 이름과 일치한다', () => {
  expect(sheet()).toMatch(/<button disabled=""[^>]*>사업장 정보 확인 중…/);
  const cta = measure.match(/cta='(이 공고에 지원하기)'/)?.[1];
  expect(cta).toBeDefined();
  expect(sheet({ facility_id: '' })).toContain(`>${cta}</button>`);
});

it('거리가 없을 때 주소를 남기고 지역을 중복하지 않는다', () => {
  expect(sheet().match(/수원시 팔달구/g)).toHaveLength(1);
  expect(sheet({ distance_m: 1200 })).toContain('직선거리 1.2km');
});

it.each([17500, 14500])('시연 시드와 되살리기 공고의 시급 %i에 맞는 금액과 휴게만 보인다', hourly_wage => {
  const seed = sheet({ hourly_wage, estimated_total_pay: hourly_wage * 8 });
  expect(seed).toContain(`${(hourly_wage * 8).toLocaleString('ko-KR')}원`);
  expect(seed).not.toContain('휴게');
  const revived = calcEstimatedShiftPay('23:00', '07:00', hourly_wage, '2026-12-21');
  expect(revived).toBe(hourly_wage * 7.5);
  const html = sheet({ hourly_wage, estimated_total_pay: revived! });
  expect(html).toContain('휴게 30분을 빼고 7시간 30분');
  expect(html).toContain(`${revived!.toLocaleString('ko-KR')}원`);
});

it('명시적인 시연 제한만 안내하고 일반 연결 오류는 다시 시도할 수 있다', () => {
  const failure = (message: string) => renderToStaticMarkup(createElement(ApplyFailure, { message, onRetry: vi.fn() }));
  for (const message of ['시연에서는 지원할 수 없어요.', '시연에서는 저장되지 않아요.', 'DEMO_BLOCKED']) {
    expect(failure(message)).toContain('시연에서는 할 수 없어요');
    expect(failure(message)).not.toMatch(/지원 실패|다시 시도/);
  }
  expect(failure('연결이 끊겼어요.')).toContain('다시 시도');
});

it('지원 시트는 스크롤 본문과 하단 고정 CTA를 나누고 같은 날 근무는 날짜를 한 줄로 보여 준다', () => {
  const sameDayHtml = sheet({ shift_date: '2026-12-21', start_time: '09:00:00', end_time: '18:00:00', is_overnight: false, facility_id: '' });
  expect(sameDayHtml).toContain('flex flex-col overflow-hidden');
  expect(sameDayHtml).toContain('flex-1 min-h-0 overflow-y-auto');
  expect(sameDayHtml).toContain('shrink-0 border-t border-line bg-white');
  expect(sameDayHtml.match(/2026\.12\.21 \(월\)/g)).toHaveLength(1);
  expect(sameDayHtml).not.toContain('2026.12.21 (월) 출근');
  expect(sameDayHtml).toContain('>09:00</span>');
  expect(sameDayHtml).toContain('>18:00</span>');
  expect(sameDayHtml).toContain('>이 공고에 지원하기</button>');

  const overnightHtml = sheet();
  expect(overnightHtml).toContain('2026.12.31 (목) 출근');
  expect(overnightHtml).toContain('2027.1.1 (금) 퇴근');
  expect(overnightHtml).not.toContain('grid-cols-[1fr_auto_1fr]');
  expect(overnightHtml).not.toContain('leading-5');
  expect(overnightHtml).toContain('text-[12px] leading-normal text-ink');
});
