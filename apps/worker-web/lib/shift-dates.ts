import { parseClockToMinutes } from './shared/gig-pay/shift-pay';

type ShiftTimes = { shift_date: string; start_time: string; end_time: string; is_overnight: boolean };

// 출근일은 한국 달력상의 날짜다. 기기 시간대로 변환하지 않고 달력에서 하루만 더한다.
export function shiftDates(shift: ShiftTimes) {
  const start = parseClockToMinutes(shift.start_time);
  const end = parseClockToMinutes(shift.end_time);
  const day = new Date(`${shift.shift_date}T00:00:00Z`);
  if (start == null || end == null || !Number.isFinite(day.getTime()) ||
      day.toISOString().slice(0, 10) !== shift.shift_date) return null;

  const format = () => `${day.getUTCFullYear()}.${day.getUTCMonth() + 1}.${day.getUTCDate()} (${'일월화수목금토'[day.getUTCDay()]})`;
  const first = format();
  if (shift.is_overnight || end <= start) day.setUTCDate(day.getUTCDate() + 1);
  return { first, last: format() };
}
