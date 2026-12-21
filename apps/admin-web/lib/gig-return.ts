import type { GigProject } from './db/gig-projects';
import { addDays } from './gig-pay-period';
import { countWorkDays } from './gig-period';

export type RepeatDraft = Pick<GigProject, 'title' | 'startsOn' | 'endsOn' | 'workWeekdays' | 'startTime' | 'endTime' | 'breakMinutes' | 'payRate' | 'headcount'>;

// 원본의 요일과 기간을 유지하면서 오늘과 원래 종료일을 모두 지난 첫 주로 옮겨요.
// 이름·메모·초대 링크 등 참여자 정보는 복사하지 않아요.
export function nextGigDraft(source: RepeatDraft & Pick<GigProject, 'status' | 'payBasis'>, today: string): RepeatDraft | null {
  const { title, startsOn, endsOn, workWeekdays, startTime, endTime, breakMinutes, payRate, headcount } = source;
  if (source.status === 'cancelled' || source.payBasis !== 'hourly' ||
      ![0, 30, 60, 90, 120].includes(breakMinutes) || !countWorkDays(startsOn, endsOn, workWeekdays)) return null;
  const after = endsOn > today ? endsOn : today;
  const delta = 7 * (1 + Math.floor((Date.parse(after) - Date.parse(startsOn)) / 604800000));
  return { title, startsOn: addDays(startsOn, delta), endsOn: addDays(endsOn, delta), workWeekdays: [...workWeekdays],
    startTime, endTime, breakMinutes, payRate, headcount };
}

export type AttendanceFact = { staff_id: string; work_date: string; check_in_at: string | null; check_out_at: string | null };
export type ReturnHistory = { days: number; last: string };

// 같은 사업장의 완료 기록을 받아 근무일마다 한 번만 세요. 횟수는 정렬에 사용하지 않아요.
export function attendanceHistory(rows: AttendanceFact[], candidates: ReadonlySet<string>) {
  const dates = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!candidates.has(row.staff_id) || !row.check_in_at || !row.check_out_at ||
        !(Date.parse(row.check_out_at) > Date.parse(row.check_in_at))) continue;
    const days = dates.get(row.staff_id) ?? new Set<string>();
    days.add(row.work_date);
    dates.set(row.staff_id, days);
  }
  const result = new Map<string, ReturnHistory>();
  for (const [id, days] of dates) result.set(id, { days: days.size, last: [...days].sort().at(-1)! });
  return result;
}
