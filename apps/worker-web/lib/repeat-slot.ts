import type { Shift } from '@/app/shifts/page';
import { hasStarted } from './shift-display';

type Slot = Pick<Shift, 'facility_id' | 'required_role' | 'start_time' | 'end_time' | 'is_overnight'>;

// 날짜순으로 거른 기존 공고에서만 찾는다. 금액·업무는 새 공고에서 확인한다.
export function repeatSlot(open: Shift[], shown: number, previous: Slot | null, now = Date.now()) {
  if (!previous?.facility_id || !previous.required_role || previous.required_role === 'any'
    || !previous.start_time || !previous.end_time || typeof previous.is_overnight !== 'boolean') return null;

  const first = open.find(shift =>
    shift.facility_id === previous.facility_id && shift.required_role === previous.required_role
    && shift.start_time === previous.start_time && shift.end_time === previous.end_time
    && shift.is_overnight === previous.is_overnight && !hasStarted(shift, now));
  if (!first || open.slice(0, shown).some(shift => shift.id === first.id)) return null;
  return first;
}
