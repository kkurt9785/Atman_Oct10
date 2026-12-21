import { describe, expect, it } from 'vitest';
import {
  annualLeaveMax, continuousSpan, contractObligations, expiryAlerts, lastDayOfMonths, lastDayOfYears,
  missingContractItems, monthlyHoursFromWeekly, planRenewal, splitWarning, suggestEngagement, twoYearCheck, type ContractRow,
} from '../../../admin-web/lib/fixed-term-contract';

// T-CON 계약직(기간제) — 기간·2년 한도·만료 알림·법정 의무 경계값
const row = (over: Partial<ContractRow>): ContractRow => ({
  id: over.id ?? 's1', name: over.name ?? '김지영', engagementType: 'fixed_term', status: 'active',
  contractStart: '2026-01-01', contractEnd: '2026-12-31', ...over,
});

describe('기간 끝날(민법 제157·160조)', () => {
  it.each([
    ['2025-03-01', 12, '2026-02-28'],
    ['2026-01-01', 12, '2026-12-31'],
    ['2026-01-31', 1, '2026-02-28'], // 2월 31일이 없어 말일
    ['2024-02-29', 24, '2026-02-28'], // 윤일 시작 2년
    ['2026-01-15', 3, '2026-04-14'],
  ])('%s 부터 %i개월을 채우는 마지막 날 = %s', (start, months, end) => {
    expect(lastDayOfMonths(start, months)).toBe(end);
  });
});

describe('2년 한도(기간제법 제4조)', () => {
  it('2025-03-01 시작이면 2027-02-28 까지는 기간제, 하루 넘으면 넘음', () => {
    expect(twoYearCheck({ start: '2025-03-01', end: '2027-02-28' })).toMatchObject({ limitEnd: '2027-02-28', exceeds: false, daysLeftAfterEnd: 0 });
    expect(twoYearCheck({ start: '2025-03-01', end: '2027-03-01' })).toMatchObject({ exceeds: true, daysLeftAfterEnd: -1 });
  });
  it('공백 16일로 다시 맺은 계약은 이어서 센다, 공백 40일이면 새로 센다(31일 기준은 가정)', () => {
    expect(continuousSpan([{ start: '2025-01-01', end: '2025-12-15' }, { start: '2026-01-01', end: '2026-12-31' }]))
      .toEqual({ start: '2025-01-01', end: '2026-12-31' });
    expect(continuousSpan([{ start: '2025-01-01', end: '2025-11-21' }, { start: '2026-01-01', end: '2026-12-31' }]))
      .toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(lastDayOfYears('2025-01-01', 2)).toBe('2026-12-31');
  });
});

describe('연차·퇴직금·4대보험', () => {
  const full = { weeklyHours: 40, fiveOrMore: true };
  it('딱 1년 계약: 연차 11일(대법원 2021다227100), 퇴직금 생김', () => {
    const o = contractObligations({ span: { start: '2026-01-01', end: '2026-12-31' }, ...full });
    expect(o.annualLeaveDays).toBe(11);
    expect(o.annualLeaveReason).toContain('11일');
    expect(o.severance).toBe(true);
  });
  it('1년 + 하루: 연차 26일', () => {
    expect(contractObligations({ span: { start: '2026-01-01', end: '2027-01-01' }, ...full }).annualLeaveDays).toBe(26);
  });
  it('1년에 하루 모자라면 퇴직금 없음, 모자란 날을 알려 준다', () => {
    const o = contractObligations({ span: { start: '2026-01-01', end: '2026-12-30' }, ...full });
    expect(o.severance).toBe(false);
    expect(o.severanceReason).toContain('1일 모자라요');
    expect(o.annualLeaveDays).toBe(11);
  });
  it('2년 딱이면 11 + 15 = 26일, 하루 더 이어지면 15일이 더 생겨 41일', () => {
    expect(annualLeaveMax({ start: '2025-03-01', end: '2027-02-28' })).toBe(26);
    expect(annualLeaveMax({ start: '2025-03-01', end: '2027-03-01' })).toBe(41);
  });
  it('6개월 계약은 꽉 찬 달만 센다', () => {
    expect(annualLeaveMax({ start: '2026-01-01', end: '2026-06-30' })).toBe(6);
    expect(annualLeaveMax({ start: '2026-01-01', end: '2026-06-29' })).toBe(5);
  });
  it('주 15시간 경계: 14.9시간이면 연차·퇴직금 없음, 15시간이면 있음', () => {
    const span = { start: '2026-01-01', end: '2026-12-31' };
    const under = contractObligations({ span, weeklyHours: 14.9, fiveOrMore: true });
    expect(under.annualLeaveDays).toBeNull();
    expect(under.severance).toBe(false);
    const at = contractObligations({ span, weeklyHours: 15, fiveOrMore: true });
    expect(at.annualLeaveDays).toBe(11);
    expect(at.severance).toBe(true);
  });
  it('5명 미만 사업장은 연차 없음, 퇴직금은 그대로', () => {
    const o = contractObligations({ span: { start: '2026-01-01', end: '2026-12-31' }, weeklyHours: 40, fiveOrMore: false });
    expect(o.annualLeaveDays).toBeNull();
    expect(o.severance).toBe(true);
  });
  it('월 60시간 경계(주 → 월 4.345주 환산): 13.8시간 59.96 은 60 으로 올리지 않는다, 13.9시간 60.3', () => {
    expect(monthlyHoursFromWeekly(13.8)).toBe(59.9);
    expect(monthlyHoursFromWeekly(13.9)).toBeGreaterThanOrEqual(60);
    const two = { start: '2026-01-01', end: '2026-02-28' };
    expect(contractObligations({ span: two, weeklyHours: 13.8, fiveOrMore: true }).insurance).toEqual({ employment: false, pension: false, health: false, accident: true });
    expect(contractObligations({ span: two, weeklyHours: 13.9, fiveOrMore: true }).insurance).toEqual({ employment: false, pension: true, health: true, accident: true });
  });
  it('주 15시간 미만이어도 3개월을 채우면 고용보험 대상(고용보험법 시행령 제3조 제2항)', () => {
    expect(contractObligations({ span: { start: '2026-01-01', end: '2026-03-31' }, weeklyHours: 10, fiveOrMore: true }).insurance.employment).toBe(true);
    expect(contractObligations({ span: { start: '2026-01-01', end: '2026-03-30' }, weeklyHours: 10, fiveOrMore: true }).insurance.employment).toBe(false);
  });
});

describe('만료 알림 대상', () => {
  const today = '2026-12-20';
  it('D-30 은 넣고 D-31 은 뺀다, 지난 계약에 근무 중이면 맨 위', () => {
    const alerts = expiryAlerts([
      row({ id: 'a', name: '가', contractStart: '2026-07-20', contractEnd: '2027-01-19' }),
      row({ id: 'b', name: '나', contractStart: '2026-07-21', contractEnd: '2027-01-20' }),
      row({ id: 'c', name: '다', contractStart: '2026-06-20', contractEnd: '2026-12-19' }),
      row({ id: 'd', name: '라', engagementType: 'regular', contractEnd: '2026-12-25' }),
      row({ id: 'e', name: '마', engagementType: 'daily', contractStart: '2026-12-21', contractEnd: '2026-12-21' }),
      row({ id: 'f', name: '바', status: 'ended', contractEnd: '2026-12-22' }),
    ], today);
    expect(alerts.map(a => [a.staffId, a.kind, a.daysLeft])).toEqual([['c', 'expired_working', -1], ['a', 'expiring', 30]]);
  });
  it('오늘 끝나는 계약은 D-0', () => {
    expect(expiryAlerts([row({ contractStart: '2026-06-21', contractEnd: today })], today)[0]).toMatchObject({ kind: 'expiring', daysLeft: 0 });
  });
  it('이번 종료일이 2년 한도와 같으면 "더 갱신할 수 없어요"', () => {
    const [alert] = expiryAlerts([row({ contractStart: '2026-01-10', contractEnd: '2027-01-09', history: [{ start: '2025-01-10', end: '2026-01-09' }] })], today);
    expect(alert).toMatchObject({ kind: 'limit_soon', limitEnd: '2027-01-09' });
    expect(alert.message).toContain('더 갱신할 수 없어요');
  });
  it('이미 2년을 넘긴 사람은 예외를 고르지 않았으면 over_limit, 골랐으면 보통 알림', () => {
    const past = { contractStart: '2026-03-01', contractEnd: '2027-01-10', history: [{ start: '2024-03-01', end: '2026-02-28' }] };
    expect(expiryAlerts([row(past)], today)[0].kind).toBe('over_limit');
    expect(expiryAlerts([row({ ...past, exempt: true })], today)[0].kind).toBe('expiring');
  });
});

describe('한 번에 갱신', () => {
  const base = { contractStart: '2025-03-01', contractEnd: '2026-02-28' };
  it('12개월은 그대로, 13개월은 2년 한도에서 자른다', () => {
    expect(planRenewal(base, 12)).toMatchObject({ newStart: '2026-03-01', newEnd: '2027-02-28', capped: false });
    expect(planRenewal(base, 13)).toMatchObject({ newEnd: '2027-02-28', capped: true, mustConvert: true });
  });
  it('이미 한도를 채웠으면 갱신 대신 기간 없는 계약으로', () => {
    expect(planRenewal({ contractStart: '2025-03-01', contractEnd: '2027-02-28' }, 6)).toMatchObject({ mustConvert: true, newEnd: '2027-02-28' });
  });
  it('6개월 계약을 6개월 갱신하면 이번에 퇴직금이 생긴다고 알려 준다', () => {
    expect(planRenewal({ contractStart: '2026-01-01', contractEnd: '2026-06-30' }, 6)).toMatchObject({ newEnd: '2026-12-31', severanceFromThis: true });
    expect(planRenewal({ contractStart: '2026-01-01', contractEnd: '2026-06-30' }, 5).severanceFromThis).toBe(false);
  });
  it('주 14시간이면 1년을 넘겨도 퇴직금·연차가 생긴다고 하지 않는다', () => {
    expect(planRenewal({ contractStart: '2026-07-01', contractEnd: '2026-12-31' }, 12, 14)).toMatchObject({ severanceFromThis: false, leaveAddedDays: 0 });
  });
  it('딱 1년 계약을 갱신하면 1년 다음 날 일하게 돼 연차 15일이 더 생긴다', () => {
    expect(planRenewal({ contractStart: '2026-01-20', contractEnd: '2027-01-19' }, 12)).toMatchObject({ newEnd: '2028-01-19', severanceFromThis: false, leaveAddedDays: 15 });
  });
  it('갱신 기간 0·25개월은 막는다', () => {
    expect(() => planRenewal(base, 0)).toThrow('1~24개월');
    expect(() => planRenewal(base, 25)).toThrow('1~24개월');
  });
});

describe('쪼개기·서면 항목', () => {
  it('354일 계약 뒤 15일 만에 다시 계약하면 경고, 1년을 채웠으면 경고 없음', () => {
    expect(splitWarning([{ start: '2025-01-01', end: '2025-12-20' }, { start: '2026-01-05', end: '2026-12-31' }])).toContain('합친 기간');
    expect(splitWarning([{ start: '2025-01-01', end: '2025-12-31' }, { start: '2026-01-05', end: '2026-12-31' }])).toBeNull();
  });
  it('필수 항목이 다 있으면 빈 배열, 단시간인데 근무일별 시간이 없으면 그 한 줄', () => {
    const draft = { start: '2026-01-01', end: '2026-12-31', startTime: '09:00', endTime: '18:00', breakMinutes: 60, payBasis: 'monthly' as const, payRate: 2_500_000, payDay: '매월 10일', payMethod: '계좌 이체', workWeekdays: [1, 2, 3, 4, 5], holidays: '주휴 일요일', leaveNote: '근로기준법대로', place: '잇닿 ○○병원', duty: '병동 간호' };
    expect(missingContractItems(draft)).toEqual([]);
    expect(missingContractItems({ ...draft, partTime: true })).toEqual(['근무일별 근무 시간']);
    expect(missingContractItems({ ...draft, end: '2025-12-31', payDay: null })).toEqual(['계약 기간', '임금 지급일']);
  });
});

describe('어떤 일인지로 형태 정하기', () => {
  it('끝나는 날 없음 → 상시, 한 달 미만 → 단기, 1년 → 기간제', () => {
    expect(suggestEngagement({ start: '2026-01-01', end: null, weeklyHours: 40 }).engagementType).toBe('regular');
    expect(suggestEngagement({ start: '2026-01-01', end: '2026-01-30', weeklyHours: 40 }).engagementType).toBe('daily');
    expect(suggestEngagement({ start: '2026-01-01', end: '2026-01-31', weeklyHours: 40 }).engagementType).toBe('fixed_term');
    expect(suggestEngagement({ start: '2026-01-01', end: '2026-12-31', weeklyHours: 40 })).toMatchObject({ engagementType: 'fixed_term', warnings: [] });
  });
  it('2년을 넘으면 상시로 돌리고, 예외를 고르면 기간제', () => {
    expect(suggestEngagement({ start: '2026-01-01', end: '2028-01-01', weeklyHours: 40 }).engagementType).toBe('regular');
    expect(suggestEngagement({ start: '2026-01-01', end: '2028-01-01', weeklyHours: 40, exempt: true }).engagementType).toBe('fixed_term');
  });
  it('11개월 계약은 1년 모자란 날을 알려 준다(쪼개기를 돕지 않음)', () => {
    expect(suggestEngagement({ start: '2026-01-01', end: '2026-11-30', weeklyHours: 40 }).warnings[0]).toContain('1년에서 31일 모자라요');
  });
});

describe('갱신과 최저임금 저장 가드(기존 DB guard_year_aware_minimum_wage 와 같은 기준)', () => {
  it('시급 직원을 2028년까지 늘리면 기준이 없어 막힌다 — 화면이 미리 알려야 하는 경우', async () => {
    const { hourlyWageError } = await import('../../../admin-web/lib/pay');
    const plan = planRenewal({ contractStart: '2026-01-20', contractEnd: '2027-01-19' }, 12);
    expect(hourlyWageError(12000, plan.newStart, plan.newEnd)).toContain('등록되지 않아');
    expect(hourlyWageError(12000, plan.newStart, '2027-12-31')).toBeNull();
  });
});
