// 최저시급은 해마다 다르다 — 2026 고정 상수 없이 근무 날짜로 minimumHourlyWage 를 부른다(돈 P0 조각 2).
import { shiftHourlyWageError, wageTodayKST } from './shared/gig-pay/minimum-wage';
export { belowMinimumHourlyWage, hourlyWageError, shiftHourlyWageError, staffHourlyWageError, lastWorkDate, minimumHourlyWage, minimumWageOpenContractEnd, staffPayPeriod, staffWageCheckPeriod, wageTodayKST } from './shared/gig-pay/minimum-wage';

// DB 저장 검사(guard_year_aware_minimum_wage · minimum_hourly_wage_for_period)가 거절한 최저시급 안내는 그대로 보여 준다.
// 옛 화면·다른 탭에서 보낸 값이 DB 에서 막히면 '저장하지 못했어요' 대신 '선택한 근무 기간의 시급은 10,700원 이상이어야 해요.'가 나온다.
const MINIMUM_WAGE_DB_MESSAGE = /원 이상이어야 해요|최저시급 기준이 등록되지 않아 저장할 수 없어요|^근무 기간을 확인해 주세요/;
export function minimumWageSaveError(error: { code?: string | null; message?: string | null } | null | undefined): string | null {
  if (!error || error.code !== 'P0001' || !error.message) return null;
  return MINIMUM_WAGE_DB_MESSAGE.test(error.message) ? error.message : null;
}

import { calcBreakMinutes, calcShiftMinutes, roundPay } from './shared/gig-pay/shift-pay';
export { calcBreakMinutes, calcShiftMinutes, roundPay };

export function calcEstimatedShiftPay(startTime: string, endTime: string, hourlyWage: number, workDate?: string): number | null {
  const minutes = calcShiftMinutes(startTime, endTime);
  if (minutes == null || shiftHourlyWageError(hourlyWage, workDate ?? wageTodayKST(), startTime, endTime)) {
    return null;
  }
  return roundPay(minutes, hourlyWage);
}

// 주휴수당(근로기준법 §55): 주 소정근로 15시간 이상 + 개근이면 1일분 유급. 환산 (주 소정/40)×8×시급.
// packages/wage-engine calcWeeklyHolidayPay 와 같은 식 — 화면 안내용 '약' 금액이고, 지급액에 자동으로 더하지는 않는다
export const WEEKLY_HOLIDAY_MIN_MINUTES = 15 * 60;
export function weeklyHolidayPay(weeklyMinutes: number, hourlyWage: number): number {
  if (weeklyMinutes < WEEKLY_HOLIDAY_MIN_MINUTES || hourlyWage <= 0) return 0;
  const paidHours = (Math.min(weeklyMinutes, 40 * 60) / (40 * 60)) * 8;
  return Math.round(paidHours * hourlyWage);
}
// 이번 주(월~일, KST) 범위
export function currentWeekRangeKST(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const day = kst.getUTCDay() || 7; // 월=1 … 일=7
  const monday = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() - (day - 1)));
  const sunday = new Date(monday.getTime() + 6 * 86_400_000);
  return { start: monday.toISOString().slice(0, 10), end: sunday.toISOString().slice(0, 10) };
}
