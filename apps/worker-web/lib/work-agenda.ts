import { slotOf, slotNamesForRole } from './roster';
import { isOpenAttendance } from './workplace-selection';
import { staffHoursOn, type WeekdayHours } from './staff-hours';

// 종류는 코드로, 문구는 표시용으로 — 문구를 바꿔도 분기가 깨지지 않게
export type AgendaKind = 'staff' | 'pending' | 'invited' | 'confirmed' | 'active' | 'done' | 'missed';
export const AGENDA_STATUS: Record<AgendaKind, string> = { staff: '계약 기준 예정', pending: '사업장 확인 중', invited: '수락 요청', confirmed: '채용 확정', active: '근무 중', done: '완료', missed: '기록 없음' };
export const isPendingKind = (kind: AgendaKind) => kind === 'pending' || kind === 'invited';
// pay: 공고 근무의 세전 예상액(shifts.estimated_total_pay, 공고 카드·내 근무와 같은 저장값). 직원 근무는 없다.
export type AgendaItem = { id: string; date: string; start: string; end: string | null; facility: string; kind: AgendaKind; status: string; href: string; active?: boolean; slot?: string; pay?: number | null };

// 시간대 이름 — 간호사는 데이·이브닝·나이트, 약국 직군은 오전·오후·야간 (근무표 용어 규칙)
export function slotLabel(start: string, role?: string | null) {
  return slotNamesForRole(role)[slotOf(start)];
}
export type StaffPlan = { id: string; contract_start: string | null; contract_end: string | null; work_weekdays: number[]; default_start_time: string; default_end_time: string; weekday_hours?: WeekdayHours | null; facilities: { name: string } | { name: string }[] | null };
type StaffAttendance = {
  staff_id: string; work_date: string; check_in_at: string | null; check_out_at: string | null;
  status: string | null; missing_checkout_at?: string | null;
};
export function staffAgenda(staff: StaffPlan[], from: string, days = 42, role?: string | null, attendance: StaffAttendance[] = []): AgendaItem[] {
  const records = new Map(attendance.map(att => [`staff-${att.staff_id}-${att.work_date}`, att]));
  const result: AgendaItem[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = new Date(`${from}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset);
    const date = day.toISOString().slice(0, 10), weekday = day.getUTCDay() || 7;
    for (const row of staff) {
      if ((row.contract_start && date < row.contract_start) || (row.contract_end && date > row.contract_end)) continue;
      const id = `staff-${row.id}-${date}`;
      const att = records.get(id);
      const active = !!att && isOpenAttendance(att);
      let start: string, end: string | null;
      if (row.work_weekdays?.includes(weekday)) {
        ({ start, end } = staffHoursOn(row, date));
      } else {
        // 계약 요일 밖에는 예정 시각을 만들지 않고 실제 출근 시각만 표시한다.
        if (!active || !att?.check_in_at) continue;
        start = new Date(att.check_in_at).toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        });
        end = null;
      }
      const facility = Array.isArray(row.facilities) ? row.facilities[0] : row.facilities;
      const kind = active ? 'active' : att?.check_in_at && att.check_out_at ? 'done' : 'staff';
      const status = att?.status === 'checkout_pending' ? '퇴근 승인 대기' : AGENDA_STATUS[kind];
      result.push({ id, date, start, end, facility: facility?.name || '내 사업장',
        kind, status, active, slot: slotLabel(start, role), href: `/workplace?staffId=${row.id}` });
    }
  }
  return result;
}
export function agendaAttendanceHref(target: AgendaItem | undefined) {
  if (!target) return '/workplace';
  if (target.id.startsWith('staff-')) return target.href;
  return `/workplace?applicationId=${encodeURIComponent(target.id)}`;
}
export function sortAgenda(items: AgendaItem[]) {
  return [...items].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`) || a.id.localeCompare(b.id));
}
// 정렬된 일정 중 홈 출퇴근 카드에 없는 다음 근무만 고른다. 퇴근 직후의 완료 건도 제외한다.
export function compactAgenda(items: AgendaItem[], shiftTargetId?: string) {
  const next = items.find(item => item.id !== shiftTargetId &&
    (item.kind === 'confirmed' || item.kind === 'staff' || item.kind === 'active'));
  return next ? [next] : [];
}

// 직원 일정은 계약 요일대로 매일 같은 카드가 생긴다(한 달이면 스무 장 남짓). 가까운 7일만 카드로 펼치고
// 그 뒤의 직원 예정은 접어 둔다. 지원·확정 같은 공고 근무는 눌러서 할 일이 있으니 날짜와 상관없이 늘 펼친다.
export function splitAgendaByNearness<T extends Pick<AgendaItem, 'date' | 'kind'>>(items: T[], today: string, nearDays = 7) {
  const limit = new Date(`${today}T00:00:00Z`); limit.setUTCDate(limit.getUTCDate() + nearDays - 1);
  const until = limit.toISOString().slice(0, 10);
  const near: T[] = [], later: T[] = [];
  for (const item of items) (item.kind === 'staff' && item.date > until ? later : near).push(item);
  return { near, later };
}
export function agendaTime(item: AgendaItem) {
  if (item.end === null) return `${item.start.slice(0, 5)} 출근`;
  return `${item.start.slice(0, 5)}–${item.end.slice(0, 5)}${item.end <= item.start ? ' (익일)' : ''}`;
}
export function agendaEndsAt(item: AgendaItem) {
  if (item.end === null) return Infinity;
  const start = Date.parse(`${item.date}T${item.start.slice(0, 5)}:00+09:00`);
  let end = Date.parse(`${item.date}T${item.end.slice(0, 5)}:00+09:00`);
  if (end <= start) end += 86400000;
  return end;
}
