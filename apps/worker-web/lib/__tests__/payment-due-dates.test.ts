import { expect, it } from 'vitest';
import { paymentDueDates } from '../payment-due-dates';

it('지난 예정일과 오늘 이후 지급일에서 각각 가장 이른 날짜를 고르고 미정인 건은 건너뛴다', () => {
  const dates = (...values: (string | null)[]) =>
    paymentDueDates(values.map((due_date) => ({ due_date })), '2026-12-20');

  expect(dates('2027-01-02', '2026-12-19', null, '2026-08-04', '2026-12-20'))
    .toEqual({ overdue: '2026-08-04', nextDue: '2026-12-20' });
  expect(dates('2026-08-04')).toEqual({ overdue: '2026-08-04', nextDue: null });
  expect(dates('2026-12-24')).toEqual({ overdue: null, nextDue: '2026-12-24' });
  expect(dates(null)).toEqual({ overdue: null, nextDue: null });
});
