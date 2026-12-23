// 휴가를 '시간'으로 읽고 넣는 규칙(2026-12-23 연차수당 결정 1B·카드 6절).
// DB(20261223050000_staff_leave_pay.sql)와 같은 공식이다 — 화면 미리보기용이고, 저장되는 값은 DB 가 다시 계산한다.
// - 그날 계약 근무 분 = (끝 − 시작, 끝 ≤ 시작이면 다음 날 끝) − 휴게, 0~하루 상한(dailyCapMinutes, 성인 소정근로 1일 8시간)으로 자름
// - 주 소정 분 W = 근무요일마다 그날 계약 분의 합(최대 2400 = 주 40시간)
// - 일수로 부여할 때: W ≥ 2400(또는 W 를 모름)이면 일수 × 8시간, W < 2400 이면 시행령 별표2 비례
//   = 일수 × (W ÷ 2400) × 8시간, 1시간 미만은 1시간으로 올림 → ceil(일수 × W ÷ 300) 시간
import { normalizeWeekdayHours } from './staff-schedule';

/** 8시간 = 통상근로자 하루(일수 표시·환산 기준). 하루 상한은 아래 함수로만 읽는다 */
export const FULL_DAY_MINUTES = 480;
export const FULL_WEEK_MINUTES = 2400;
/** 하루 상한(소정근로시간 상한, 성인 1일 8시간). 15~17세는 1일 7시간(420분) — 직원 정보에 연소자 표시가 생기면 여기서 바꾼다. DB private.staff_daily_cap_minutes 와 같게 둔다 */
export function dailyCapMinutes(): number { return 480; }
/** 부여 시간 끝수 올림(시행령 별표2 '1시간 미만은 1시간'). 기본 켬. DB private.leave_grant_round_up_hours 와 같게 둔다. 1개월 개근분(4.8시간)에도 올리는지는 노무사 확인 항목 */
export const GRANT_ROUND_UP_HOURS = true;
/** 부여 분 끝수 처리(한 곳) */
export function roundGrantMinutes(minutes: number, roundUp: boolean = GRANT_ROUND_UP_HOURS): number {
  return roundUp ? Math.ceil(minutes / 60 - 1e-9) * 60 : minutes;
}

const clock = (t: string) => { const [h, m] = t.slice(0, 5).split(':').map(Number); return h * 60 + m; };

/** 그날 계약 근무 분(휴게 뺌, 최대 480) */
export function dayContractMinutes(start: string, end: string, breakMinutes: number): number {
  let span = clock(end) - clock(start);
  if (span <= 0) span += 24 * 60;
  return Math.min(dailyCapMinutes(), Math.max(0, span - Math.max(0, breakMinutes || 0)));
}

export type ContractWeek = { weekdays: number[]; defaultStart: string; defaultEnd: string; weekdayHours?: unknown; breakMinutes: number };

/** 주 소정 분(요일별 시간 반영, 하루 480·주 2400 상한) */
export function weeklyContractMinutes(week: ContractWeek): number {
  const hours = normalizeWeekdayHours(week.weekdayHours);
  let total = 0;
  for (const day of new Set(week.weekdays.map(Number))) {
    if (!(day >= 1 && day <= 7)) continue;
    const custom = hours[String(day)];
    total += custom ? dayContractMinutes(custom.start, custom.end, week.breakMinutes) : dayContractMinutes(week.defaultStart, week.defaultEnd, week.breakMinutes);
  }
  return Math.min(FULL_WEEK_MINUTES, total);
}

/** '통상근로자 기준 일수'를 이 직원에게 줄 분으로(별표2 비례). 일수는 0.5 단위까지 */
export function grantMinutesFromDays(days: number, weeklyMinutes: number | null | undefined): number {
  const halfDays = Math.round(days * 2);
  const w = Math.round(Number(weeklyMinutes) || 0);
  if (w <= 0 || w >= FULL_WEEK_MINUTES) return halfDays * (FULL_DAY_MINUTES / 2);
  // 분 = 일수 × W ÷ 5 = halfDays × W ÷ 10 → 1시간 미만 올림(켜져 있을 때)
  return roundGrantMinutes((halfDays * w) / 10);
}

/** 120시간 → '120시간', 90분 → '1시간 30분' */
export function leaveHoursText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60), m = total % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 남은 연차: '120시간 (8시간 기준 15일)'. 8시간 기준 일수는 하루 이상이고 반반차(2시간) 단위로 떨어질 때만 괄호로 */
export function leaveBalanceText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const days = total >= FULL_DAY_MINUTES && total % (FULL_DAY_MINUTES / 4) === 0
    ? ` (8시간 기준 ${(total / FULL_DAY_MINUTES).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}일)` : '';
  return `${leaveHoursText(total)}${days}`;
}
