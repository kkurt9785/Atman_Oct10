// 휴가 표시 규칙. DB 는 분 단위로 저장한다.
// 2026-12-23(연차수당 결정 1B): 연차 하루 = 그 직원의 그날 계약 근무시간(휴게 빼고, 최대 8시간)이라
// 하루 4시간 직원의 연차 하루는 240분이다 — '일'로 묶으면 틀리게 보이므로 시간으로 먼저 보이고,
// 8시간(480분) 기준 일수는 하루 이상·2시간 단위로 떨어질 때만 괄호로 덧붙인다(관리자 휴가 화면과 같은 규칙).
export const LEAVE_DAY_MINUTES = 480;

export const LEAVE_TYPE_LABEL: Record<string, string> = {
  annual: '연차', half_day: '반차', quarter_day: '반반차', hourly: '시간차', sick: '병가', other: '기타',
};

// 반차 시간대(staff_leave_requests.half_day_period). 화면 선택값은 'half_day:am' 처럼 종류에 붙여 한 칸으로 고른다.
export const HALF_DAY_PERIOD_LABEL: Record<string, string> = { am: '오전', pm: '오후' };

/** 선택값 'half_day:am' → { type: 'half_day', period: 'am' }. 반차가 아니거나 시간대가 없으면 period 는 null */
export function splitLeaveChoice(choice: string | null | undefined): { type: string; period: 'am' | 'pm' | null } {
  const [type = '', period = ''] = String(choice ?? '').split(':');
  return { type, period: type === 'half_day' && (period === 'am' || period === 'pm') ? period : null };
}

/** '반차' + 'am' → '오전 반차'. 종류 자리에 'half_day:pm' 을 넣어도 된다 */
export function leaveTypeLabel(type: string | null | undefined, period?: string | null) {
  const choice = splitLeaveChoice(type);
  const base = LEAVE_TYPE_LABEL[choice.type] ?? '휴가';
  const half = choice.type === 'half_day' ? HALF_DAY_PERIOD_LABEL[period ?? choice.period ?? ''] : undefined;
  return half ? `${half} ${base}` : base;
}

const number = (value: number, digits: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: digits });

/** 7200분 → '120시간 (8시간 기준 15일)', 240분 → '4시간', 90분 → '1시간 30분' */
export function formatLeaveAmount(minutes: number | null | undefined): string {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(total / 60), m = total % 60;
  const hours = m ? `${h}시간 ${m}분` : `${h}시간`;
  if (total >= LEAVE_DAY_MINUTES && total % (LEAVE_DAY_MINUTES / 4) === 0) {
    return `${hours} (8시간 기준 ${number(total / LEAVE_DAY_MINUTES, 2)}일)`;
  }
  return hours;
}

/** 신청 한 줄: '연차 · 2026-11-11~11-12 · 16시간 (8시간 기준 2일)' */
export function leaveRequestLine(row: { leave_type: string; start_date: string; end_date: string; requested_minutes: number; half_day_period?: string | null }) {
  const period = row.end_date && row.end_date !== row.start_date ? `${row.start_date}~${row.end_date.slice(5)}` : row.start_date;
  return `${leaveTypeLabel(row.leave_type, row.half_day_period)} · ${period} · ${formatLeaveAmount(row.requested_minutes)}`;
}
