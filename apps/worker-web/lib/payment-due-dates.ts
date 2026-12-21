import { dateKST } from './date';

// 지급 예정일은 YYYY-MM-DD 형식이다. 오늘 지급 예정인 건은 아직 기한이 지나지 않았다.
export function paymentDueDates(rows: readonly { due_date: string | null }[], today = dateKST()) {
  let overdue: string | null = null;
  let nextDue: string | null = null;
  for (const { due_date: due } of rows) {
    if (!due) continue;
    if (due < today) {
      if (!overdue || due < overdue) overdue = due;
    } else if (!nextDue || due < nextDue) {
      nextDue = due;
    }
  }
  return { overdue, nextDue };
}
