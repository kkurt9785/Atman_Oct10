// 공휴일 표(2026~2027) — 관공서의 공휴일(일요일 제외)·대체공휴일·선거일(2026-12-23).
// 5인 이상(또는 모름) 사업장은 유급휴일이라 2026-12-24부터 연차에서 빼고 차감한다(DB 20261224010000). 이 표는 그 전에 승인된 휴가 안내용.
// DB private.kr_public_holiday(20261223050000_staff_leave_pay.sql)와 같은 표다 — 시험(leave-pay-1223)이 두 표를 비교한다. 해마다 늘릴 것.
export const KR_PUBLIC_HOLIDAYS: Readonly<Record<string, string>> = {
  '2026-01-01': '신정',
  '2026-02-16': '설날 연휴',
  '2026-02-17': '설날',
  '2026-02-18': '설날 연휴',
  '2026-03-01': '삼일절',
  '2026-03-02': '대체공휴일',
  '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날',
  '2026-05-25': '대체공휴일',
  '2026-06-03': '지방선거',
  '2026-06-06': '현충일',
  '2026-08-15': '광복절',
  '2026-08-17': '대체공휴일',
  '2026-09-24': '추석 연휴',
  '2026-09-25': '추석',
  '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절',
  '2026-10-05': '대체공휴일',
  '2026-10-09': '한글날',
  '2026-12-25': '성탄절',
  '2027-01-01': '신정',
  '2027-02-05': '설날 연휴',
  '2027-02-06': '설날',
  '2027-02-07': '설날 연휴',
  '2027-02-08': '대체공휴일',
  '2027-03-01': '삼일절',
  '2027-05-05': '어린이날',
  '2027-05-13': '부처님오신날',
  '2027-06-06': '현충일',
  '2027-08-15': '광복절',
  '2027-08-16': '대체공휴일',
  '2027-09-14': '추석 연휴',
  '2027-09-15': '추석',
  '2027-09-16': '추석 연휴',
  '2027-10-03': '개천절',
  '2027-10-04': '대체공휴일',
  '2027-10-09': '한글날',
  '2027-10-11': '대체공휴일',
  '2027-12-25': '성탄절',
  '2027-12-27': '대체공휴일',
};

const DAY_MS = 86_400_000;

/** 휴가 기간에 낀 공휴일. 날짜별 기록(leave_days)이 있으면 그 날짜만, 없으면 기간 중 근무요일(모르면 모든 날)만 본다 */
export function holidaysInLeave(leave: { start_date: string; end_date: string; leave_days?: unknown }, workWeekdays?: number[] | null): { date: string; name: string }[] {
  let days: string[] = [];
  if (Array.isArray(leave.leave_days) && leave.leave_days.length > 0) {
    days = leave.leave_days.map((d) => (d && typeof d === 'object' ? String((d as { d?: unknown }).d ?? '') : '')).filter(Boolean);
  } else {
    const from = Date.parse(`${leave.start_date}T00:00:00Z`), to = Date.parse(`${leave.end_date}T00:00:00Z`);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
    for (let t = from; t <= to && days.length < 400; t += DAY_MS) {
      const iso = new Date(t).getUTCDay() || 7;
      if (workWeekdays && workWeekdays.length && !workWeekdays.includes(iso)) continue;
      days.push(new Date(t).toISOString().slice(0, 10));
    }
  }
  return days.filter((d) => KR_PUBLIC_HOLIDAYS[d]).map((d) => ({ date: d, name: KR_PUBLIC_HOLIDAYS[d] }));
}

/** 공휴일 안내 한 줄. 5인 미만(is5Plus=false)은 공휴일 유급 의무가 없어(공휴일도 차감) 띄우지 않는다.
 *  approved = 12/24 전에 공휴일까지 차감된 승인 휴가 · pending = 승인하면 공휴일을 빼고 차감 · pending-single = 하루짜리 공휴일 신청(승인 불가) */
export function holidayLeaveWarning(holidays: { date: string; name: string }[], is5Plus?: boolean | null, mode: 'approved' | 'pending' | 'pending-single' = 'approved'): string | null {
  if (is5Plus === false || holidays.length === 0) return null;
  const list = holidays.map((h) => `${Number(h.date.slice(5, 7))}/${Number(h.date.slice(8, 10))} ${h.name}`).join(', ');
  if (mode === 'pending-single') return `${list}은 공휴일이라 연차를 쓰지 않아도 돼요. 반려해 주세요.`;
  if (mode === 'pending') return `공휴일 ${holidays.length}일이 끼어 있어요(${list}). 승인하면 공휴일은 빼고 차감해요.`;
  return `공휴일 ${holidays.length}일(${list})까지 연차로 차감된 휴가예요. 바로잡으려면 승인을 취소하고 다시 등록해 주세요. 다시 등록하면 공휴일은 빼고 차감해요.`;
}
