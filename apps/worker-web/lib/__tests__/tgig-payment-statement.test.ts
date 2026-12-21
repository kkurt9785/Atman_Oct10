import { describe, expect, it } from 'vitest';
import {
  buildMonthlyStatements, kstDate, lateSubmissionPenalty, nextBusinessDay, oneMonthAfter, statementCsv, statementDueDate, taxPaymentDueDate, type PayoutRecord,
} from '../../../admin-web/lib/work-status/payment-statement';

const p = (o: Partial<PayoutRecord> & Pick<PayoutRecord, 'id' | 'staffId' | 'workerName' | 'amount'>): PayoutRecord => ({
  status: 'paid', paidAt: '2026-12-10T01:00:00Z', withholdingRate: 0.033, withholdingAmount: 0, workedDays: 1, ...o,
});

const december: PayoutRecord[] = [
  p({ id: 'a1', staffId: 'A', workerName: '가근무', amount: 100_000, withholdingAmount: 3_300 }),
  p({ id: 'a2', staffId: 'A', workerName: '가근무', amount: 82_560, withholdingAmount: 2_710, paidAt: '2026-12-20T09:00:00Z' }),
  // 11/30 15:00 UTC = 12/1 00:00 KST → 12월 지급
  p({ id: 'f1', staffId: 'F', workerName: '바근무', amount: 9_999, withholdingAmount: 310, paidAt: '2026-11-30T15:00:00Z' }),
  // 12/31 15:00 UTC = 1/1 00:00 KST → 1월 지급
  p({ id: 'c1', staffId: 'C', workerName: '다근무', amount: 50_000, withholdingAmount: 1_650, paidAt: '2026-12-31T15:00:00Z' }),
  p({ id: 'd1', staffId: 'D', workerName: '라근무', amount: 70_000, status: 'scheduled', paidAt: null }),
  p({ id: 'e1', staffId: 'E', workerName: '마근무', amount: 70_000, status: 'cancelled' }),
  p({ id: 'b1', staffId: 'B', workerName: '나근무', amount: 120_000, withholdingRate: 0, paidAt: '2026-12-05T03:00:00Z' }),
  p({ id: 'g1', staffId: 'G', workerName: '사근무', amount: 400_000, withholdingRate: 0, workedDays: 2 }),
];

describe('월별 지급명세 자료 (소득세법 제164조의3·제164조·제128조, 국세기본법 제5조)', () => {
  const [business, daily] = buildMonthlyStatements(december, '2026-12');

  it('① 12월 사업소득: 지급 완료만, 한국 날짜 기준(11/30 15:00 UTC 포함, 12/31 15:00 UTC 제외)', () => {
    expect(business.kind).toBe('business');
    expect(business.rows.map(r => [r.staffId, r.payouts, r.amount, r.incomeTax, r.localTax])).toEqual([
      ['A', 2, 182_560, 5_470, 540],
      ['F', 1, 9_999, 290, 20],
    ]);
    expect(business.totals).toEqual({ payouts: 3, amount: 192_559, incomeTax: 5_760, localTax: 560 });
  });
  it('② 12월분 기한: 간이지급명세서 1/31(일) → 2027-02-01, 원천세 1/10(일) → 2027-01-11', () => {
    expect([business.dueDate, business.taxDueDate]).toEqual(['2027-02-01', '2027-01-11']);
  });
  it('③ 일용근로: 공제 0원이면 원천세 납부 기한 없음, 하루 평균 15만원 넘는 지급은 확인 표시', () => {
    expect(daily.kind).toBe('daily_wage');
    expect(daily.rows.map(r => [r.staffId, r.amount, r.checks.length])).toEqual([['B', 120_000, 0], ['G', 400_000, 1]]);
    expect(daily.taxDueDate).toBeNull();
    expect(daily.rows[1].checks[0]).toContain('200,000원');
  });
  it('④ 1월로 넘어간 지급은 2027-01 자료에 들어가고, 기한은 2/28(일)·3/1(삼일절) 지나 3/2', () => {
    const [jan] = buildMonthlyStatements(december, '2027-01');
    expect(jan.rows.map(r => r.staffId)).toEqual(['C']);
    expect(jan.dueDate).toBe('2027-03-02');
  });
  it('⑤ 기록된 공제가 계산과 다르면 표시한다', () => {
    const [s] = buildMonthlyStatements([p({ id: 'h1', staffId: 'H', workerName: '아근무', amount: 100_000, withholdingAmount: 3_000 })], '2026-12');
    expect(s.rows[0].checks).toEqual(['지급 h1: 기록된 공제 3000원 ≠ 계산 3300원']);
  });
  it('⑥ 기한 계산 경계: 평일·토요일·일요일·고정 공휴일', () => {
    expect(statementDueDate('2026-03')).toBe('2026-04-30');   // 목
    expect(taxPaymentDueDate('2026-03')).toBe('2026-04-10');  // 금
    expect(statementDueDate('2026-09')).toBe('2026-11-02');   // 10/31 토 → 월
    expect(taxPaymentDueDate('2026-09')).toBe('2026-10-12');  // 10/10 토 → 월
    expect(statementDueDate('2026-02')).toBe('2026-03-31');
    expect(nextBusinessDay('2026-12-25')).toBe('2026-12-28');  // 성탄절(금) → 월
  });
  it('⑦ 한국 날짜 변환 경계', () => {
    expect(kstDate('2026-12-31T14:59:59Z')).toBe('2026-12-31');
    expect(kstDate('2026-12-31T15:00:00Z')).toBe('2027-01-01');
    expect(() => kstDate('어제')).toThrow();
  });
  it('⑧ 늦게 내면 가산세(제81조의11): 기한 당일 0 · 1개월 안 0.125% · 그 뒤 0.25%', () => {
    expect(lateSubmissionPenalty(1_000_000, '2027-02-01', '2027-02-01').penalty).toBe(0);
    expect(lateSubmissionPenalty(1_000_000, '2027-02-01', '2027-02-02').penalty).toBe(1_250);
    expect(lateSubmissionPenalty(1_000_000, '2027-02-01', '2027-03-01').penalty).toBe(1_250);
    expect(lateSubmissionPenalty(1_000_000, '2027-02-01', '2027-03-02').penalty).toBe(2_500);
    expect(lateSubmissionPenalty(192_559, '2027-02-01', '2027-04-01').penalty).toBe(481);
  });
  it('⑨ 지급이 없는 달은 자료 0건, 잘못된 달은 오류', () => {
    expect(buildMonthlyStatements(december, '2026-10')).toEqual([]);
    expect(() => buildMonthlyStatements(december, '2026-13')).toThrow();
  });
  it('⑩ 옮겨 적기 표: 주민등록번호 칸은 비우고 쉼표가 든 이름은 따옴표로 감싼다', () => {
    const [s] = buildMonthlyStatements([p({ id: 'x', staffId: 'X', workerName: '김,근무', amount: 100_000, withholdingAmount: 3_300 })], '2026-12');
    expect(statementCsv(s).split('\r\n')).toEqual([
      '"귀속·지급연월","소득자","주민등록번호","지급 건수","근무일","지급액","소득세","지방소득세","확인할 것"',
      '"2026-12","김,근무","","1","1","100000","3000","300",""',
    ]);
    expect(s.missing[0]).toContain('주민등록번호');
  });
});

// 재도전 GIG-LAW — 2판 검증 v1 반려: 이름 속 CR(김\r민서)이 따옴표 없이 나가 행이 갈리고, '+가병원'은 수식으로 열렸다(lib/csv.ts 보호 빠짐).
describe('재도전 — 옮겨 적기 표의 칸 보호(lib/csv.ts csvCell 과 같은 규칙)', () => {
  const one = (workerName: string) => statementCsv(buildMonthlyStatements([p({ id: 'x', staffId: 'X', workerName, amount: 100_000, withholdingAmount: 3_300 })], '2026-12')[0]);
  it('이름 속 CR·LF 는 따옴표 안에 남아 행이 늘지 않는다', () => {
    const csv = one('김\r민서');
    expect(csv).toContain('"김\r민서"');
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(one('김\n민서')).toContain('"김\n민서"');
  });
  it('= + - @ 로 시작하는 이름은 앞에 \' 를 붙여 글자로 연다', () => {
    expect(one('+가병원')).toContain(`"'+가병원"`);
    expect(one('=HYPERLINK("x")')).toContain(`"'=HYPERLINK(""x"")"`);
    expect(one('-1')).toContain(`"'-1"`);
    expect(one('@SUM(A1)')).toContain(`"'@SUM(A1)"`);
  });
  it('금액 칸(숫자)은 그대로 — 따옴표만', () => {
    expect(one('김근무').split('\r\n')[1]).toBe('"2026-12","김근무","","1","1","100000","3000","300",""');
  });
});

// 2판 GIG-LAW — T-GIG/02 반려: 8월 31일 기한의 '1개월 안'을 10월 1일까지 늘려 가산세를 절반으로 보였다.
describe('반려 — 기한 뒤 1개월: 다음 달에 같은 날이 없으면 그 달 말일', () => {
  it('7월 지급분 기한 2026-08-31(월), 1개월 끝 2026-09-30', () => {
    expect(statementDueDate('2026-07')).toBe('2026-08-31');
    expect(oneMonthAfter('2026-08-31')).toBe('2026-09-30');
    expect(oneMonthAfter('2027-01-31')).toBe('2027-02-28');
    expect(oneMonthAfter('2028-01-31')).toBe('2028-02-29');
    expect(oneMonthAfter('2026-12-31')).toBe('2027-01-31');
    expect(oneMonthAfter('2027-02-01')).toBe('2027-03-01');
  });
  // 금액 예시 10건: 가산세 = 지급액 × (1개월 안 125/100,000 · 그 뒤 250/100,000), 원 미만 버림
  const cases: Array<[number, string, string, number]> = [
    [1_000_000, '2026-08-31', '2026-08-31', 0],
    [1_000_000, '2026-08-31', '2026-09-01', 1_250],
    [1_000_000, '2026-08-31', '2026-09-30', 1_250],
    [1_000_000, '2026-08-31', '2026-10-01', 2_500],
    [1_000_000, '2026-08-31', '2026-10-02', 2_500],
    [500_000, '2027-01-31', '2027-02-28', 625],
    [500_000, '2027-01-31', '2027-03-01', 1_250],
    [500_000, '2028-01-31', '2028-02-29', 625],
    [192_559, '2027-02-01', '2027-03-01', 240],
    [192_559, '2027-03-31', '2027-05-01', 481],
  ];
  for (const [amount, due, submitted, penalty] of cases) {
    it(`${amount.toLocaleString('ko-KR')}원 · 기한 ${due} · 제출 ${submitted} → ${penalty.toLocaleString('ko-KR')}원`, () => {
      expect(lateSubmissionPenalty(amount, due, submitted).penalty).toBe(penalty);
    });
  }
  it('달력에 없는 날짜는 받지 않는다', () => {
    expect(() => lateSubmissionPenalty(1_000_000, '2026-09-31', '2026-10-01')).toThrow();
    expect(() => lateSubmissionPenalty(1_000_000, '2026-08-31', '2026-10-1')).toThrow();
  });
});
