import { describe, expect, it } from 'vitest';
import type { Shift } from '../../app/shifts/page';
import { repeatSlot } from '../repeat-slot';

const now = Date.parse('2026-12-20T14:00:00+09:00');
const last: Shift = {
  id: 'last', facility_id: 'a', shift_date: '2026-12-18', required_role: 'na',
  start_time: '21:00:00', end_time: '06:00:00', is_overnight: true,
  hourly_wage: 17000, estimated_total_pay: 153000, department: null, notes: null, description: '병동',
};
const next = { ...last, id: 'next', shift_date: '2026-12-23', hourly_wage: 19000, estimated_total_pay: 171000 };
const front = ['b', 'c'].map(id => ({ ...next, id, facility_id: id, shift_date: '2026-12-22' }));

describe('지난 근무 시간과 같은 공고를 홈에서 열기', () => {
  it('세 번째 공고를 기존 두 장 다음에 더하고 새 시급을 쓴다', () => {
    const list = [...front, next, { ...next, id: 'later' }];
    expect(repeatSlot(list, 2, last, now)).toBe(next);
    expect(list.slice(0, 2)).toEqual(front);
  });
  it('앞에 이미 보이는 근무를 중복하거나 같은 조건을 또 붙이지 않는다', () => {
    expect(repeatSlot([next, ...front, { ...next, id: 'later' }], 2, last, now)).toBeNull();
  });
  it.each([{ facility_id: 'd' }, { required_role: 'rn' as const }, { start_time: '22:00:00' },
    { end_time: '07:00:00' }, { is_overnight: false }, { shift_date: '2026-12-19' }])('다른 조건·지난 공고는 제외한다 (%o)', change => {
    expect(repeatSlot([...front, { ...next, ...change }], 2, last, now)).toBeNull();
  });
  it('이력이 없거나 직군이 불명확하면 두 장을 유지한다', () => {
    expect(repeatSlot([...front, next], 2, null, now)).toBeNull();
    expect(repeatSlot([...front, next], 2, { ...last, required_role: 'any' }, now)).toBeNull();
  });
});
