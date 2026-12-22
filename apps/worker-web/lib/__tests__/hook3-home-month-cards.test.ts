import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// 고리 3차 ②·⑤ 관리자 홈 카드 — 날짜 경계(KST 문자열)와 0건 숨김
import { isMonthStartWindow, lastMonthLeftovers, previousMonth, staffBelowNextMinimum, wageCheckHref, wageNoticePhase } from '../../../admin-web/lib/home-month-cards';
import { todayKST } from '../../../admin-web/lib/date';

const kst = (iso: string) => todayKST(new Date(iso));

describe('② 2027 최저임금 미리 점검 — 보이는 기간(KST)', () => {
  it.each([
    ['2026-12-01T00:00:00+09:00', null],
    ['2026-12-22T23:59:00+09:00', null],
    ['2026-12-23T00:00:00+09:00', 'before'],
    ['2026-12-31T23:59:00+09:00', 'before'],
    ['2027-01-01T00:00:00+09:00', 'after'],
    ['2027-01-31T23:59:00+09:00', 'after'],
    ['2027-02-01T00:00:00+09:00', null],
  ])('%s → %s', (iso, phase) => expect(wageNoticePhase(kst(iso))).toBe(phase));
  it('UTC 로는 12/31 이어도 KST 1/1 이면 이미 올랐다', () => {
    expect(wageNoticePhase(kst('2026-12-31T15:00:00Z'))).toBe('after');
    expect(wageNoticePhase(kst('2027-01-31T15:00:00Z'))).toBeNull();
  });
});

describe('② 확인할 직원', () => {
  const base = { status: 'active', workerKind: 'staff', payBasis: 'hourly', contractEnd: null } as const;
  const staff = [
    { ...base, id: 'a', name: '가', payRate: 10320 },
    { ...base, id: 'b', name: '나', payRate: 10699 },
    { ...base, id: 'c', name: '다', payRate: 10700 },
    { ...base, id: 'd', name: '라', payRate: 10000, contractEnd: '2026-12-31' },
    { ...base, id: 'e', name: '마', payRate: 10000, contractEnd: '2027-01-01' },
    { ...base, id: 'f', name: '바', payRate: 2_000_000, payBasis: 'monthly' },
    { ...base, id: 'g', name: '사', payRate: null },
    { ...base, id: 'h', name: '아', payRate: 10000, status: 'ended' },
    { ...base, id: 'i', name: '자', payRate: 10500, workerKind: 'gig' },
  ];
  it('시급제·1월 이후 계약·10,700원 미만만', () => {
    expect(staffBelowNextMinimum(staff).map((r) => r.id)).toEqual(['a', 'b', 'e', 'i']);
    expect(staffBelowNextMinimum(staff)[0]).toMatchObject({ rate: 10320, minimum: 10700 });
  });
  it('링크는 기존 화면 — 직원은 급여 기준, 단기는 직원 카드', () => {
    expect(wageCheckHref({ id: 'a', workerKind: 'staff' })).toBe('/staff?pay_staff=a#staff-pay');
    expect(wageCheckHref({ id: 'i', workerKind: 'gig' })).toBe('/staff#staff-i');
  });
});

describe('⑤ 월초 지난달 남은 일', () => {
  it.each([['2027-01-01', true], ['2027-01-07', true], ['2027-01-08', false], ['2026-12-31', false], ['2027-02-01', true]])('%s → %s', (day, shown) => {
    expect(isMonthStartWindow(day)).toBe(shown);
  });
  it('KST 경계: UTC 7일 15시는 KST 8일', () => {
    expect(isMonthStartWindow(kst('2027-03-07T14:59:00Z'))).toBe(true);
    expect(isMonthStartWindow(kst('2027-03-07T15:00:00Z'))).toBe(false);
    expect(isMonthStartWindow(kst('2027-02-28T15:00:00Z'))).toBe(true);
  });
  it('지난달은 해를 넘긴다', () => {
    expect(previousMonth('2027-01-05')).toBe('2026-12');
    expect(previousMonth('2027-03-01')).toBe('2027-02');
  });
  const input = {
    today: '2027-01-03',
    missingCheckouts: [{ workDate: '2026-12-30' }, { workDate: '2026-12-01' }, { workDate: '2026-11-30' }, { workDate: '2027-01-02' }],
    pendingLeaveCount: 1, pendingWageCount: 3, pendingWageMonth: '2026-12', pendingWageTab: 'staff' as const, canViewPayroll: true,
  };
  it('이번 달 전 퇴근 누락만 세고, 줄마다 그 목록으로', () => {
    expect(lastMonthLeftovers(input)).toEqual([
      { key: 'missing', label: '퇴근 기록 없는 근무', count: 3, countLabel: '3건', href: '/timesheet#missing-checkout' },
      { key: 'leave', label: '승인 기다리는 연차·휴가', count: 1, countLabel: '1건', href: '/leave' },
      { key: 'pay', label: '지급 대기', count: 3, countLabel: '3건', href: '/payroll?month=2026-12&tab=staff' },
    ]);
  });
  it('퇴근 누락 목록이 50건 상한이면 \'50건 이상\'', () => {
    const many = Array.from({ length: 50 }, () => ({ workDate: '2026-12-15' }));
    expect(lastMonthLeftovers({ ...input, missingCheckouts: many })[0]).toMatchObject({ key: 'missing', count: 50, countLabel: '50건 이상' });
    expect(lastMonthLeftovers({ ...input, missingCheckouts: many.slice(0, 49) })[0]).toMatchObject({ countLabel: '49건' });
  });
  it('제목·줄에 달을 박지 않는다(숫자가 지난달 것만은 아니다)', () => {
    const page = readFileSync(new URL('../../../admin-web/app/page.tsx', import.meta.url), 'utf8');
    expect(page).toContain('월초에 정리할 일이 있어요');
    expect(page).not.toMatch(/월에 남은 일/);
    expect(page).toContain('미리 저장했다면 그대로 두셔도 돼요');
  });
  it('0건 줄은 숨기고 전부 0이면 빈 카드', () => {
    expect(lastMonthLeftovers({ ...input, pendingLeaveCount: 0 }).map((l) => l.key)).toEqual(['missing', 'pay']);
    expect(lastMonthLeftovers({ ...input, missingCheckouts: [], pendingLeaveCount: 0, pendingWageCount: 0 })).toEqual([]);
  });
  it('이번 달 대기만 있거나 급여 권한이 없으면 지급 줄은 없다', () => {
    expect(lastMonthLeftovers({ ...input, pendingWageMonth: '2027-01' }).map((l) => l.key)).toEqual(['missing', 'leave']);
    expect(lastMonthLeftovers({ ...input, canViewPayroll: false }).map((l) => l.key)).toEqual(['missing', 'leave']);
  });
  it('8일부터는 카드 없음', () => expect(lastMonthLeftovers({ ...input, today: '2027-01-08' })).toEqual([]));
});
