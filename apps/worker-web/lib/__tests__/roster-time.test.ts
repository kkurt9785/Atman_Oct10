import { describe, expect, it } from 'vitest';
import { addCount, cellKey, matchesRosterTime, ROSTER_SLOTS, SLOT_LABEL, slotOf, type RosterCells } from '../roster';

describe('공고 시작 시각으로 고르는 근무표와 시간 버튼', () => {
  it('표시 범위와 24시간의 시작·끝 분이 같은 칸에 배정된다', () => {
    expect(SLOT_LABEL).toEqual({ D: '05–12', E: '12–20', N: '20–05' });
    const date = '2026-12-20';
    for (let hour = 0; hour < 24; hour++) {
      const expected = hour < 5 || hour >= 20 ? 'N' : hour < 12 ? 'D' : 'E';
      for (const minute of ['00', '59']) {
        const start = `${String(hour).padStart(2, '0')}:${minute}:00`;
        const cells: RosterCells = {};
        addCount(cells, date, start);
        expect(slotOf(start), start).toBe(expected);
        expect(ROSTER_SLOTS.filter(slot => matchesRosterTime(start, slot)), start).toEqual([expected]);
        expect(matchesRosterTime(start, 'all')).toBe(true);
        expect(cells, start).toEqual({ [cellKey(date, expected)]: { count: 1 } });
      }
    }
  });
});
