import { expect, it } from 'vitest';
import { nextGigDraft, attendanceHistory } from '../../../admin-web/lib/gig-return';

const source = {
  title: '주말 행사', startsOn: '2026-12-19', endsOn: '2026-12-20', workWeekdays: [6, 7],
  headcount: 3, payRate: 13000, payBasis: 'hourly', status: 'active',
  startTime: '10:00', endTime: '17:00', breakMinutes: 30, note: '개인 메모', participants: ['a'], id: 'old',
} as const;
const shift = { ...source, workWeekdays: [6, 7] };

it('다음 주말만 준비하고 사람과 메모와 원본 ID는 복사하지 않아요', () => {
  expect(nextGigDraft(shift, '2026-12-20')).toEqual({
    title: '주말 행사', startsOn: '2026-12-26', endsOn: '2026-12-27', workWeekdays: [6, 7],
    headcount: 3, payRate: 13000, startTime: '10:00', endTime: '17:00', breakMinutes: 30,
  });
});
it('이전 일정이 여러 주면 겹치지 않는 첫 주로 옮겨요', () => {
  expect(nextGigDraft({ ...shift, endsOn: '2027-01-02' }, '2026-12-20')?.startsOn).toBe('2027-01-09');
  expect(nextGigDraft(shift, '2027-01-09')?.startsOn).toBe('2027-01-16');
});
it('일급을 시급으로 쓰거나 취소 및 폼 미지원 조건을 옮기지 않아요', () => {
  expect(nextGigDraft({ ...shift, payBasis: 'daily' }, '2026-12-20')).toBeNull();
  expect(nextGigDraft({ ...shift, status: 'cancelled' }, '2026-12-20')).toBeNull();
  expect(nextGigDraft({ ...shift, breakMinutes: 45 }, '2026-12-20')).toBeNull();
});
it('같은 날 두 건을 한 번으로 세고, 다른 사람과 퇴근 미기록을 빼요', () => {
  const a = { staff_id: 'a', work_date: '2026-12-19', check_in_at: '2026-12-19T09:00:00Z', check_out_at: '2026-12-19T13:00:00Z' };
  const facts = attendanceHistory([a, a, { ...a, staff_id: 'b' }, { ...a, work_date: '2026-12-20', check_out_at: null },
    { ...a, work_date: '2026-12-17' }], new Set(['a']));
  expect([...facts]).toEqual([['a', { days: 2, last: '2026-12-19' }]]);
});
