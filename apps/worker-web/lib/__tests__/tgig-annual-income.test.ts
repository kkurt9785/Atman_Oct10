import { describe, expect, it } from 'vitest';
import { annualIncome, type WorkerPayout } from '../annual-income';

const w = (o: Partial<WorkerPayout> & Pick<WorkerPayout, 'facilityName' | 'amount'>): WorkerPayout => ({
  facilityId: `id-${o.facilityName}`, status: 'paid', paidAt: '2026-03-01T01:00:00Z', withholdingRate: 0.033, withholdingAmount: 0, netAmount: o.amount, ...o,
});

const payouts: WorkerPayout[] = [
  w({ facilityName: '잇닿가병원', amount: 100_000, withholdingAmount: 3_300, netAmount: 96_700 }),
  w({ facilityName: '잇닿가병원', amount: 82_560, withholdingAmount: 2_710, netAmount: 79_850, paidAt: '2026-08-01T01:00:00Z' }),
  w({ facilityName: '잇닿나약국', amount: 120_000, withholdingRate: 0 }),
  w({ facilityName: '잇닿나약국', amount: 90_000, withholdingRate: 0, status: 'cancelled' }),
  w({ facilityName: '잇닿나약국', amount: 90_000, withholdingRate: 0, status: 'scheduled', paidAt: null }),
  w({ facilityName: '잇닿다요양병원', amount: 50_000, withholdingAmount: 1_650, netAmount: 48_350, paidAt: '2026-12-31T15:00:00Z' }), // KST 2027-01-01
  w({ facilityName: '잇닿라병원', amount: 70_000, withholdingAmount: 2_310, netAmount: 67_690, paidAt: '2025-11-02T01:00:00Z' }),
];

describe('근무자 연간 소득 정리 (소득세법 제70조·제14조 제3항 제2호)', () => {
  it('① 2026년: 지급 완료만, 사업장·소득 종류별로 묶는다', () => {
    const y = annualIncome(payouts, 2026);
    expect(y.lines.map(l => [l.facilityName, l.kind, l.payouts, l.amount, l.withheld, l.net])).toEqual([
      ['잇닿가병원', 'business', 2, 182_560, 6_010, 176_550],
      ['잇닿나약국', 'daily_wage', 1, 120_000, 0, 120_000],
    ]);
    expect([y.business, y.dailyWage, y.net]).toEqual([{ amount: 182_560, withheld: 6_010 }, { amount: 120_000, withheld: 0 }, 296_550]);
  });
  it('② 3.3% 소득이 있으면 2027-05-01~05-31(월) 신고 안내와 이미 뗀 세금', () => {
    const y = annualIncome(payouts, 2026);
    expect(y.filing).toMatchObject({ needed: true, from: '2027-05-01', due: '2027-05-31' });
    expect(y.filing.message).toContain('6,010원');
  });
  it('③ 2025년 귀속: 5/31이 일요일이라 2026-06-01 까지', () => {
    const y = annualIncome(payouts, 2025);
    expect([y.business.amount, y.filing.due]).toEqual([70_000, '2026-06-01']);
    expect(y.filing.message).toContain('6월 1일');
  });
  it('④ 12/31 15:00 UTC 지급은 다음 해(2027)로 센다', () => {
    expect(annualIncome(payouts, 2027).business).toEqual({ amount: 50_000, withheld: 1_650 });
  });
  it('⑤ 일용근로만 있으면 신고 필요 없음, 아무 지급도 없으면 그렇다고 말한다', () => {
    const onlyDaily = annualIncome([w({ facilityName: '잇닿나약국', amount: 120_000, withholdingRate: 0 })], 2026);
    expect([onlyDaily.filing.needed, onlyDaily.filing.message]).toEqual([false, '3.3%를 떼지 않고 받은 돈이에요. 일용근로로 지급됐다면 지급할 때 세금 정산이 끝나 따로 신고하지 않아도 돼요. 사업장이 사업소득으로 신고했다면 신고 대상일 수 있어 사업장에 확인해 주세요.']);
    expect(annualIncome([], 2026).filing.message).toBe('2026년에 지급이 끝난 돈이 아직 없어요.');
  });

  // 2판 GIG-LAW — T-GIG/03 반려 사유 반례
  it('⑥ 반려 1: 이름이 같은 다른 사업장(f1·f2)은 두 줄로 센다', () => {
    const y = annualIncome([
      w({ facilityId: 'f1', facilityName: '가병원', amount: 100_000, withholdingAmount: 3_300, netAmount: 96_700 }),
      w({ facilityId: 'f2', facilityName: '가병원', amount: 82_560, withholdingAmount: 2_710, netAmount: 79_850 }),
    ], 2026);
    expect(y.lines.map(l => [l.facilityId, l.facilityName, l.amount, l.net])).toEqual([['f1', '가병원', 100_000, 96_700], ['f2', '가병원', 82_560, 79_850]]);
    expect(y.business).toEqual({ amount: 182_560, withheld: 6_010 });
  });
  it('⑦ 같은 사업장 ID 는 이름이 바뀌어도 한 줄(첫 이름)', () => {
    const y = annualIncome([
      w({ facilityId: 'f1', facilityName: '가병원', amount: 100_000, withholdingAmount: 3_300, netAmount: 96_700 }),
      w({ facilityId: 'f1', facilityName: '가병원(새 이름)', amount: 82_560, withholdingAmount: 2_710, netAmount: 79_850 }),
    ], 2026);
    expect(y.lines.map(l => [l.facilityId, l.payouts, l.amount])).toEqual([['f1', 2, 182_560]]);
  });
  it('⑧ 반려 2: 안내 문구가 세전 182,560원과 받은 돈 176,550원을 나눠 적는다', () => {
    const m = annualIncome(payouts, 2026).filing.message;
    expect(m).toContain('떼기 전 182,560원');
    expect(m).toContain('6,010원을 떼고 176,550원을 받았어요');
    expect(m).not.toContain('3.3%를 떼고 받은 돈 182,560원');
  });
});
