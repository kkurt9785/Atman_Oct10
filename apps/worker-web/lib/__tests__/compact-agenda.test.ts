import { describe, expect, it } from 'vitest';
import { compactAgenda, type AgendaItem } from '../work-agenda';

const row = (id: string, kind: AgendaItem['kind']): AgendaItem => ({
  id, kind, date: '2026-12-21', start: '09:00', end: '18:00', facility: '같은 병원', status: '', href: '',
});

describe('홈 출퇴근 카드와 다음 근무', () => {
  for (const working of [false, true]) {
    it.each([0, 1, 2])(`근무 중 ${working}, 확정 %i건에서 출퇴근 카드와 다른 첫 근무만 남긴다`, count => {
      const shifts = [row('a', 'confirmed'), row('b', 'confirmed')].slice(0, count);
      const items = working ? [row('now', 'active'), ...shifts] : shifts;
      expect(compactAgenda(items, items[0]?.id)).toEqual(items.slice(1, 2));
    });
  }
  it('출퇴근 카드가 없으면 첫 예정이 남고, 퇴근 직후 완료·대기·요청은 건너뛴다', () => {
    const next = row('next', 'confirmed');
    expect(compactAgenda([row('a', 'done'), row('b', 'pending'), row('c', 'invited'), next])).toEqual([next]);
    expect(compactAgenda([row('a', 'missed')])).toEqual([]);
  });
  it('출퇴근 카드가 없는 직원 일정은 남기고, 같은 사업장의 다른 일정은 id로 구분한다', () => {
    const staff = row('staff-1', 'staff');
    expect(compactAgenda([staff, row('a', 'confirmed')], 'a')).toEqual([staff]);
    expect(compactAgenda([row('staff-1', 'active')])).toHaveLength(1);
  });
});
