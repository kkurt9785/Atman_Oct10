import { describe, expect, it } from 'vitest';
import { calculateRecordedPay, withLedgerTerms, type PayRecord, type LedgerRateCoverage } from '../shared/gig-pay/recorded-pay';
import { calculateRecordedPay as adminCalculate } from '../../../admin-web/lib/shared/gig-pay/recorded-pay';
import { statementText as workerStatement, type PayoutStatement } from '../gig-pay';
import { statementText as adminStatement } from '../../../admin-web/lib/pay-statement';
import { payoutBlocker } from '../../../admin-web/lib/gig-pay-period';

const row = (patch: Partial<PayRecord> = {}): PayRecord => ({
  id: 'a', work_date: '2020-11-10', status: 'completed', check_in_at: '2020-11-10T09:00:00+09:00',
  check_out_at: '2020-11-10T17:00:00+09:00', break_minutes: 0, pay_basis_snapshot: 'hourly', pay_rate_snapshot: 14000, ...patch,
});
const ledger: LedgerRateCoverage = { attendance_ids: ['a'], status: 'paid', period_start: '2020-11-10', period_end: '2020-11-10',
  covered_until: '2020-11-10T17:00:00+09:00', pay_basis: 'hourly', pay_rate: 12000 };

describe('근태에 저장된 시급으로 정산', () => {
  it.each([calculateRecordedPay, adminCalculate])('다른 시급의 8시간과 4시간을 160,000원으로 합산한다', calculate => {
    const result = calculate([row(), row({ id: 'b', work_date: '2020-11-11', check_in_at: '2020-11-11T09:00:00+09:00', check_out_at: '2020-11-11T13:00:00+09:00', pay_rate_snapshot: 12000 })]);
    expect(result.amount).toBe(160000);
    expect(result.items.map(item => [item.payRate, item.workedMinutes, item.amount])).toEqual([[12000, 240, 48000], [14000, 480, 112000]]);
    expect(result.unresolvedIds).toEqual([]);
  });
  it('같은 단가의 근무는 시간을 합친 뒤 한 번 반올림한다', () => {
    const short = row({ check_out_at: '2020-11-10T09:01:00+09:00', pay_rate_snapshot: 10001 });
    expect(calculateRecordedPay([short, { ...short, id: 'b' }]).amount).toBe(333);
  });
  it('휴게는 기록한 만큼만 빼고, 0분을 그대로 보존한다', () => {
    expect(calculateRecordedPay([row({ break_minutes: 60 })]).amount).toBe(98000);
    expect(calculateRecordedPay([row({ break_minutes: 0 })]).amount).toBe(112000);
  });
  it('당일을 넘긴 근무도 출퇴근 시각으로 계산한다', () => {
    expect(calculateRecordedPay([row({ check_in_at: '2020-11-10T22:00:00+09:00', check_out_at: '2020-11-11T02:10:00+09:00' })]).amount).toBe(58333);
  });
  it('미확정 시급을 기본 시급으로 대신 계산하지 않는다', () => {
    const result = calculateRecordedPay([row({ pay_basis_snapshot: null, pay_rate_snapshot: null })]);
    expect(result.amount).toBe(0);expect(result.unresolvedIds).toEqual(['a']);
  });
  it('조기 퇴근 승인 대기와 아직 퇴근 전인 근무는 지급액에 넣지 않는다', () => {
    expect(calculateRecordedPay([row({ status: 'checkout_pending' }), row({ id: 'b', check_out_at: null })]).items).toEqual([]);
  });
  it('일급과 시급이 섞여도 각 기준으로 합산한다', () => {
    expect(calculateRecordedPay([row(), row({ id: 'b', work_date: '2020-11-11', pay_basis_snapshot: 'daily', pay_rate_snapshot: 100000 })]).amount).toBe(212000);
  });
  it('과거 지급의 단가는 저장된 명세에서 가져오며 원본 근태는 바꾸지 않는다', () => {
    const original = row({ pay_basis_snapshot: null, pay_rate_snapshot: null });
    const displayed = withLedgerTerms(original, [ledger]);
    expect(calculateRecordedPay([displayed]).amount).toBe(96000);
    expect(original.pay_rate_snapshot).toBeNull();
  });
  it('취소한 지급과 중복된 과거 지급에서 시급을 추정하지 않는다', () => {
    const original = row({ pay_basis_snapshot: null, pay_rate_snapshot: null });
    expect(withLedgerTerms(original, [{ ...ledger, status: 'cancelled' }])).toEqual(original);
    expect(withLedgerTerms(original, [ledger, ledger])).toEqual(original);
  });
  it('이미 저장된 근태의 시급은 과거 명세 값으로 덮어쓰지 않는다', () => {
    expect(withLedgerTerms(row(), [ledger]).pay_rate_snapshot).toBe(14000);
  });
  it('두 앱의 혼합 단가 명세와 공유 문구가 같다', () => {
    const calculation = calculateRecordedPay([row(), row({ id: 'b', work_date: '2020-11-11', pay_rate_snapshot: 12000 })]);
    const statement: PayoutStatement = { facilityName: '행사장', workerName: '근무자', periodStart: '2020-11-10', periodEnd: '2020-11-11',
      workedMinutes: 960, workedDays: 2, payBasis: 'hourly', payRate: 12000, calculationItems: calculation.items,
      amount: calculation.amount, withholdingAmount: 0, netAmount: calculation.amount, status: 'paid', payAt: null, paidAt: '2020-11-12T03:00:00Z' };
    expect(workerStatement(statement)).toEqual(adminStatement(statement));
    expect(workerStatement(statement)).toContain('시급 12,000원 × 8시간 = 세전 96,000원');
    expect(workerStatement(statement)).toContain('시급 14,000원 × 8시간 = 세전 112,000원');
  });
  it('근태 단가가 있으면 사람의 기본 급여 설정에 기대지 않고 지급할 수 있다', () => {
    expect(payoutBlocker({ payBasis: null, payRate: null, accountNumber: '123', unpaidDays: 1, unpaidAmount: 14000, unpaidItems: [{}] })).toBeNull();
  });
  it('단가를 확인하지 않은 근무가 하나라도 있으면 일괄 지급에서도 제외한다', () => {
    expect(payoutBlocker({ payBasis: 'hourly', payRate: 12000, accountNumber: '123', unpaidDays: 2, unpaidAmount: 14000, unpaidItems: [{}], rateReviewCount: 1 })).toBe('급여 기준 확인 필요 1건');
  });
});
