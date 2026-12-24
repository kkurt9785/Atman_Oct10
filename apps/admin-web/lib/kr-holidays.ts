import type { HolidayWork, LeaveWarning } from './db/payroll';

// 공휴일 표(2026~2027) — 관공서의 공휴일(일요일 제외)·대체공휴일·선거일(2026-12-23).
// 5인 이상(또는 모름) 사업장은 유급휴일이라 2026-12-24부터 연차에서 빼고 차감한다(DB 20261224010000). 이 표는 그 전에 승인된 휴가 안내용.
// DB private.kr_public_holiday(20261224020000_staff_holiday_pay.sql)와 같은 표다 — 시험(leave-pay-1223)이 두 표를 비교한다. 해마다 늘릴 것.
export const KR_PUBLIC_HOLIDAYS: Readonly<Record<string, string>> = {
  '2026-01-01': '신정',
  '2026-02-16': '설날 연휴',
  '2026-02-17': '설날',
  '2026-02-18': '설날 연휴',
  '2026-03-01': '삼일절',
  '2026-03-02': '대체공휴일',
  '2026-05-01': '노동절',
  '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날',
  '2026-05-25': '대체공휴일',
  '2026-06-03': '지방선거',
  '2026-06-06': '현충일',
  '2026-07-17': '제헌절',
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
  '2027-05-01': '노동절',
  '2027-05-03': '대체공휴일',
  '2027-05-05': '어린이날',
  '2027-05-13': '부처님오신날',
  '2027-06-06': '현충일',
  '2027-07-17': '제헌절',
  '2027-07-19': '대체공휴일',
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
  // 노동절(5/1)은 5인 미만도 유급휴일이라 연차를 쓰지 않는다
  if (is5Plus === false) holidays = holidays.filter((h) => h.date.slice(5) === '05-01');
  if (holidays.length === 0) return null;
  const list = holidays.map((h) => `${Number(h.date.slice(5, 7))}/${Number(h.date.slice(8, 10))} ${h.name}`).join(', ');
  if (mode === 'pending-single') return `${list}은 공휴일이라 연차를 쓰지 않아도 돼요. 반려해 주세요.`;
  if (mode === 'pending') return `공휴일 ${holidays.length}일이 끼어 있어요(${list}). 승인하면 공휴일은 빼고 차감해요.`;
  return `공휴일 ${holidays.length}일(${list})까지 연차로 차감된 휴가예요. 바로잡으려면 승인을 취소하고 다시 등록해 주세요. 다시 등록하면 공휴일은 빼고 차감해요.`;
}

/** 공휴일 안내(2026-12-24): 일한 공휴일의 더 줄 금액, 자동으로 넣지 않은 공휴일의 까닭 */
export function holidayMessages(pay:{ holiday_work?:HolidayWork[]; holiday_warnings?:LeaveWarning[] }):string[]{
  const won=(n:number)=>`${n.toLocaleString('ko-KR')}원`;
  const day=(w:{work_date:string;name?:string})=>`${Number(w.work_date.slice(5,7))}/${Number(w.work_date.slice(8,10))} ${w.name??'공휴일'}`;
  // 노동절은 다른 날로 바꿀 수 없다. 5인 미만은 노동절만 해당한다
  const swap=(w:{work_date:string})=>w.work_date.slice(5)==='05-01'?'':' 근로자대표와 서면으로 휴일을 바꿨다면 해당 없어요.';
  const messages:string[]=[];
  for(const w of pay.holiday_work??[]){
    if(w.holiday_amount===null||w.premium_amount===null){
      const what=w.premium_applies===false?'그날 일한 임금을':'그날 일한 임금과 휴일 가산을';
      messages.push(`${day(w)}에 일했어요. ${w.pay_basis==='monthly'?`월급과 별도로 ${what} 계산해 주세요.`:'더 줄 금액을 계산하지 못했어요. 직원 급여 기준과 근무시간을 확인해 주세요.'}${swap(w)}`);
      continue;
    }
    const extra=w.holiday_amount+w.premium_amount;
    if(extra<=0)continue;
    const parts=[w.holiday_amount>0?`유급휴일분 ${won(w.holiday_amount)}`:'',w.premium_amount>0?`휴일 가산 ${won(w.premium_amount)}`:''].filter(Boolean).join(' + ');
    messages.push(`${day(w)}에 일했어요. ${won(extra)}을 더 지급해야 해요(${parts}). 이 금액은 총액에 없어요.${swap(w)}`);
  }
  const why:Record<string,string>={unpaid_leave:'병가·기타 휴가 기간이라',on_leave:'휴직 중이라',ended_no_date:'퇴사일이 없어서',no_work_month:'이 달 근무 기록이 없어서',unconfirmed_attendance:'그날 출근 기록이 확정되지 않아'};
  for(const [code,text] of Object.entries(why)){
    const days=(pay.holiday_warnings??[]).filter(w=>w.code===code);
    if(days.length)messages.push(`${days.map(day).join(', ')} 공휴일 유급분은 ${text} 넣지 않았어요. 지급 대상이면 따로 지급해 주세요.`);
  }
  const legacy=(pay.holiday_warnings??[]).filter(w=>w.code==='legacy_leave');
  if(legacy.length)messages.push(`${legacy.map(day).join(', ')}은 연차수당 계산 전에 승인된 휴가에 들어 있어요. 따로 지급할 휴가 시간에 이미 포함돼 공휴일로 또 넣지 않았어요.`);
  const changed=(pay.holiday_warnings??[]).filter(w=>w.code==='staff_changed');
  if(changed.length)messages.push(`${changed.map(day).join(', ')} 뒤에 근무시간이나 근무요일을 바꿨어요. 공휴일은 바꾸기 전 기준으로 계산했어요. 처음 입력이 틀렸던 것이면 차이를 따로 맞춰 주세요.`);
  const unpaid=(pay.holiday_warnings??[]).filter(w=>w.code==='staff_changed_unpaid');
  if(unpaid.length)messages.push(`${unpaid.map(day).join(', ')} 뒤에 근무시간이나 근무요일을 바꿨어요. 바꾸기 전 기준으로는 공휴일 유급분이 없어 넣지 않았어요. 처음 입력이 틀렸던 것이면 따로 지급해 주세요.`);
  const removed=(pay.holiday_warnings??[]).filter(w=>w.code==='work_removed');
  if(removed.length)messages.push(`${removed.map(day).join(', ')} 근무 기록이 확정 뒤에 없어졌어요. 쉰 날이라면 공휴일 유급분을 지급해야 해요. 이미 지급했는지 확인해 주세요.`);
  const below=(pay.holiday_warnings??[]).filter(w=>w.code==='below_minimum');
  if(below.length)messages.push(`공휴일 시급이 그해 최저시급보다 낮아요(${below.map(w=>`${day(w)} · 시급 ${won(w.pay_rate??0)} / 기준 ${won(w.minimum_reference??0)}`).join(', ')}). 단가를 고친 뒤 승인해 주세요.`);
  return messages;
}
