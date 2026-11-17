import { describe, expect, it } from 'vitest';
import { countWorkDays, defaultWeekdaysFor, weekdaysInPeriod } from '../../../admin-web/lib/gig-period';

describe('근무 건 기간과 요일', () => {
  it('주말 이틀 행사는 토·일만 들어 있다', () => {
    expect(weekdaysInPeriod('2026-11-14', '2026-11-15')).toEqual([6, 7]);
  });
  it('월~금만 고른 채 토·일 기간이면 근무일이 0일이다', () => {
    expect(countWorkDays('2026-11-14', '2026-11-15', [1, 2, 3, 4, 5])).toBe(0);
    expect(countWorkDays('2026-11-13', '2026-11-15', [1, 2, 3, 4, 5])).toBe(1);
    expect(countWorkDays('2026-11-09', '2026-11-22', [1, 2, 3, 4, 5])).toBe(10);
  });
  it('요일 기본값은 그 기간에 실제로 든 요일 전부(일주일 이상이면 월~일)', () => {
    expect(defaultWeekdaysFor('2026-11-14', '2026-11-15')).toEqual([6, 7]);
    expect(defaultWeekdaysFor('2026-11-13', '2026-11-15')).toEqual([5, 6, 7]);
    expect(defaultWeekdaysFor('2026-11-09', '2026-11-15')).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(defaultWeekdaysFor('2026-11-09', '2026-11-30')).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  // 2026-11-17 단기 근로 QA M8 — 7일 이상이면 직전 값(방금 자동으로 넣은 하루짜리 요일)을 돌려줘 7일 팝업이 "기간 중 1일 근무"가 됐다
  it('오늘 하루 → 반복으로 전환 → 종료일을 한 달 뒤로 하면 7개 요일이 된다', () => {
    const today = '2026-11-17'; // 화요일
    // 반복으로 전환한 순간은 하루짜리 기간이라 그날 요일 하나
    expect(defaultWeekdaysFor(today, today)).toEqual([2]);
    // 종료일을 한 달 뒤로 — 직전 값에 묶이지 않고 기간에 든 요일 전부
    const weekdays = defaultWeekdaysFor(today, '2026-12-17');
    expect(weekdays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(countWorkDays(today, '2026-12-17', weekdays)).toBe(31);
    // 7일 팝업도 7일 모두 근무
    expect(countWorkDays(today, '2026-11-23', defaultWeekdaysFor(today, '2026-11-23'))).toBe(7);
  });
  it('거꾸로 된 기간이나 잘못된 날짜는 빈 값', () => {
    expect(weekdaysInPeriod('2026-11-15', '2026-11-14')).toEqual([]);
    expect(countWorkDays('x', '2026-11-14', [1])).toBe(0);
    expect(defaultWeekdaysFor('x', 'y')).toEqual([]);
  });
});
