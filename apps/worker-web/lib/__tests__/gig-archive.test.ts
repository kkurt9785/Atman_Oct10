import { describe, expect, it } from 'vitest';
import { archiveLabel, buildGigArchive, type ArchiveEntry, type ArchiveSite } from '../gig-archive';

const site = (id: string, active = true): ArchiveSite => ({ staffId: id, facilityId: id, name: '같은 이름', active, snapshot: null });
const row = (id: string, staffId: string, status: 'paid' | 'scheduled' | 'cancelled' = 'paid'): ArchiveEntry => ({
  id, staffId, confirmation: null,
  statement: { facilityName: '같은 이름', workerName: '예시', periodStart: '2026-12-01', periodEnd: '2026-12-01',
    workedDays: 1, workedMinutes: 240, payBasis: 'hourly', payRate: 12000,
    amount: 48000, withholdingAmount: 0, netAmount: 48000, status,
    paidAt: status === 'paid' ? '2026-12-01T15:00:00Z' : null, payAt: '2026-12-01' },
});

describe('근무자 지급 기록', () => {
  it('이름이 같아도 사업장을 나누고 이전 근무지 지급은 남겨요', () => {
    const { rows, regulars } = buildGigArchive([site('a'), site('b'), site('c', false)],
      [row('1','a'), row('2','a'), row('3','b'), row('4','c'), row('5','c')]);
    expect(regulars.map(x => [x.staffId,x.count])).toEqual([['a',2]]);
    expect(rows).toHaveLength(5);
  });
  it('취소·다른 사람·중복을 빼고 예정은 단골 횟수에서 빼요', () => {
    const result = buildGigArchive([site('a')], [row('1','a'), row('1','a'), row('2','a','scheduled'), row('3','a','cancelled'), row('4','b')]);
    expect(result.rows.map(x => x.id)).toEqual(['1','2']);
    expect(result.regulars).toHaveLength(0);
  });
  it('한국 시각으로 지급일을 정렬하고 명세 금액을 그대로 넘겨요', () => {
    const a = row('z','a'); a.statement.netAmount = 0;
    const b = row('a','b','scheduled');
    const output = buildGigArchive([site('a'), site('b')], [b,a]);
    expect(output.rows.map(x => [x.id,x.statement.netAmount])).toEqual([['z',0],['a',48000]]);
  });
  it('사업장의 지급 기록과 근무자의 입금 확인을 구분해요', () => {
    const a = row('1','a');
    expect([archiveLabel(a),archiveLabel({...a,confirmation:'received'}),archiveLabel({...a,confirmation:'missing'}),archiveLabel(row('2','a','scheduled'))])
      .toEqual(['입금 확인 전','입금 확인','미입금 표시','지급 예정']);
  });
});
