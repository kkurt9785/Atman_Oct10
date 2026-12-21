import { dateKST } from './date';
import { ROSTER_SLOTS, slotNamesForRole, slotOf } from './roster';

type Start = { shift_date: string; start_time: string };

// 지원·시작 전 공고 전체에서 KST 오늘부터 7일만 센다. 같은 공고가 추가 카드로 보여도 한 번만 센다.
export function homeRoster(open: readonly Start[], role: string | null, now = new Date()) {
  const today = dateKST(0, now);
  const tomorrow = dateKST(1, now);
  const last = dateKST(6, now);
  const names = slotNamesForRole(role);
  return ROSTER_SLOTS.map(key => {
    let count = 0;
    let first: Start | undefined;
    for (const shift of open) {
      if (shift.shift_date < today || shift.shift_date > last || slotOf(shift.start_time) !== key) continue;
      count++;
      if (!first || shift.shift_date + shift.start_time < first.shift_date + first.start_time) first = shift;
    }
    const date = first?.shift_date;
    const day = date === today ? '오늘' : date === tomorrow ? '내일' : date?.slice(5).replace('-', '/');
    return { key, name: names[key], count, first: first ? `${day} ${first.start_time.slice(0, 5)}` : null };
  });
}
