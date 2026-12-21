import { describe, expect, it } from 'vitest';
import {
  businessIncomeWithholding, buildLaborReportRows, checkGigContractTerms, dailyWageWithholding, floorTo10, insuranceByMonth,
  isDailyWorkerPeriod, laborDaysFromRecords, laborReportCsv, MissingLaborRulesError, planGigPayoutDeductions, rulesFor,
  suggestIncomeKind, weeklyHolidayCandidates, type LaborDay,
} from '../../../admin-web/lib/gig-labor';
import { calculateRecordedPay, type PayRecord } from '../../../admin-web/lib/shared/gig-pay/recorded-pay';
import { withholding } from '../../../admin-web/lib/withholding';

const day = (workDate: string, wage: number, minutes = 480): LaborDay => ({ workDate, wage, minutes });
const days = (dates: string[], wage: number, minutes = 480) => dates.map(date => day(date, wage, minutes));
const DEC8 = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
const JAN8 = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13'];

// 금액 예시 10건(보고서 GIG-BIZ 금액.md 와 같은 값). 손으로 다시 계산한 값을 그대로 적었다.
describe('금액 예시 10건 — 일용 원천징수 · 고용보험 · 3.3% 비교', () => {
  const cases: Array<{ no: number; input: LaborDay[]; first?: string; incomeTax: number; localTax: number; employment: number; net: number; business33Net: number }> = [
    { no: 1, input: [day('2026-12-01', 82560)], incomeTax: 0, localTax: 0, employment: 743, net: 81817, business33Net: 79850 },
    { no: 2, input: [day('2026-12-01', 200000)], incomeTax: 1350, localTax: 130, employment: 1800, net: 196720, business33Net: 193400 },
    { no: 3, input: [day('2026-12-01', 187000)], incomeTax: 0, localTax: 0, employment: 1683, net: 185317, business33Net: 180830 },
    { no: 4, input: [day('2026-12-01', 188000)], incomeTax: 1020, localTax: 100, employment: 1692, net: 185188, business33Net: 181800 },
    { no: 5, input: days(['2026-12-01', '2026-12-02', '2026-12-03'], 180000), incomeTax: 2430, localTax: 240, employment: 4860, net: 532470, business33Net: 522180 },
    { no: 6, input: [day('2026-12-01', 300000, 600)], incomeTax: 4050, localTax: 400, employment: 2700, net: 292850, business33Net: 290100 },
  ];
  for (const c of cases) {
    it(`예시 ${c.no}`, () => {
      const plan = planGigPayoutDeductions(c.input, { incomeKind: 'daily_wage', firstWorkDate: c.first });
      expect(plan.incomeKind).toBe('daily_wage');
      expect(plan.tax.incomeTax).toBe(c.incomeTax);
      expect(plan.tax.localTax).toBe(c.localTax);
      expect(plan.employmentInsurance).toBe(c.employment);
      expect(plan.net).toBe(c.net);
      expect(plan.compare.business33).toBe(c.business33Net);
    });
  }
  it('예시 3 은 소액부징수(999원 → 0), 예시 5 는 날마다 보면 0원 — 판단 단위가 금액을 바꾼다', () => {
    expect(dailyWageWithholding([day('2026-12-01', 187000)]).computedIncomeTax).toBe(999);
    expect(dailyWageWithholding([day('2026-12-01', 187000)]).smallAmountExempted).toBe(true);
    const lump = days(['2026-12-01', '2026-12-02', '2026-12-03'], 180000);
    expect(dailyWageWithholding(lump).total).toBe(2670);
    expect(dailyWageWithholding(lump, { smallAmountUnit: 'day' }).total).toBe(0);
  });
  it('예시 7 — 주 5일 × 8시간 개근 + 다음 주 근무 → 주휴 8시간 120,000원 후보', () => {
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(workDate => ({ workDate, scheduledMinutes: 480, attended: true }));
    const result = weeklyHolidayCandidates([...week, { workDate: '2026-12-14', scheduledMinutes: 480, attended: true }], 15000);
    expect(result[0]).toMatchObject({ weekStart: '2026-12-07', status: 'candidate', paidMinutes: 480, amount: 120000 });
    expect(result[1]).toMatchObject({ weekStart: '2026-12-14', status: 'under_15_hours', amount: 0 });
  });
  it('예시 8 — 주 3일 × 4시간(12시간) → 주 15시간 미만이라 주휴 없음', () => {
    const result = weeklyHolidayCandidates(['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18'].map(workDate => ({ workDate, scheduledMinutes: 240, attended: true })), 15000);
    expect(result.map(week => week.status)).toEqual(['under_15_hours', 'under_15_hours']);
  });
  it('예시 9 — 2026-12 월 8일 · 시급 12,000 × 8시간(11/2 부터 계속) → 연금·건보 대상', () => {
    const [month] = insuranceByMonth(days(DEC8, 96000), { firstWorkDate: '2026-11-02' });
    expect(month).toMatchObject({ month: '2026-12', days: 8, wage: 768000 });
    expect(month.pension).toMatchObject({ status: 'applies', amount: 36480 });
    expect(month.health).toMatchObject({ status: 'applies', amount: 27600, longTermCare: 3620 });
    expect(month.employment.amount).toBe(6912);
  });
  it('예시 10 — 같은 근무를 2027-01 에 하면 연금 5.0%·장기요양 13.90%', () => {
    const [month] = insuranceByMonth(days(JAN8, 96000), { firstWorkDate: '2026-12-01' });
    expect(month.pension).toMatchObject({ status: 'applies', amount: 38400 });
    expect(month.health).toMatchObject({ status: 'applies', amount: 27600, longTermCare: 3830 });
    expect(month.employment.amount).toBe(6912);
  });
});

describe('X-BIZ 05(income-guide) 예시와 같은 실수령 — 한 제품에 두 숫자가 나오지 않게', () => {
  it.each([
    [[100000], 99100], [[160000], 158560], [[250000], 244780], [[200000, 200000, 200000], 590150],
  ])('%j → %i', (wages, net) => {
    const input = (wages as number[]).map((wage, index) => day(`2026-12-0${index + 1}`, wage));
    expect(planGigPayoutDeductions(input, { incomeKind: 'daily_wage' }).net).toBe(net);
  });
  it('부동소수 오차: 100,000 × 0.9% = 900원(899 아님)', () => {
    expect(insuranceByMonth([day('2026-12-01', 100000)])[0].employment.amount).toBe(900);
  });
});

describe('일용근로소득 원천징수 경계', () => {
  it('15만원 이하는 0, 15만원 + 1원도 0(1원 × 2.7% 는 1천원 미만)', () => {
    expect(dailyWageWithholding([day('2026-12-01', 150000)]).total).toBe(0);
    expect(dailyWageWithholding([day('2026-12-01', 150001)]).total).toBe(0);
  });
  it('같은 날 두 기록은 하루로 합쳐 15만원을 한 번만 뺀다', () => {
    const split = dailyWageWithholding([day('2026-12-01', 100000, 240), day('2026-12-01', 100000, 240)]);
    expect(split.lines).toHaveLength(1);
    expect(split.incomeTax).toBe(1350);
  });
  it('비과세(식대 등)를 빼고 과세 보수로 계산한다', () => {
    expect(dailyWageWithholding([{ workDate: '2026-12-01', wage: 210000, minutes: 480, nonTaxable: 10000 }]).incomeTax).toBe(1350);
  });
  it('규칙이 없는 해(2028)는 조용히 옛 값을 쓰지 않고 멈춘다', () => {
    expect(() => dailyWageWithholding([day('2028-01-03', 200000)])).toThrow(MissingLaborRulesError);
    expect(rulesFor('2027-06-01').pensionEmployee).toBe(0.05);
  });
  it('10원 미만 절사', () => {
    expect(floorTo10(1026)).toBe(1020);
    expect(floorTo10(1350.0000000000002)).toBe(1350);
    expect(floorTo10(-5)).toBe(0);
  });
});

describe('사업소득 3.3% — 지금 앱 계산과 같은 값', () => {
  it.each([82560, 200000, 187000, 30000, 1])('%i원', (amount) => {
    const now = withholding(amount, true);
    expect(businessIncomeWithholding(amount)).toMatchObject({ incomeTax: now.incomeTax, localTax: now.localTax, total: now.total });
  });
});

describe('일용근로자 판정 · 소득 구분', () => {
  it('같은 사업장 3개월이 되는 날부터는 일용이 아니다', () => {
    expect(isDailyWorkerPeriod('2026-09-21', '2026-12-20')).toBe(true);
    expect(isDailyWorkerPeriod('2026-09-20', '2026-12-20')).toBe(false);
    const plan = planGigPayoutDeductions([day('2026-12-20', 200000)], { incomeKind: 'daily_wage', firstWorkDate: '2026-09-01' });
    expect(plan.incomeKind).toBe('regular_wage_needs_table');
    expect(plan.reviews[0]).toContain('간이세액표');
  });
  it('잇닿 초대 근무(시각·장소·지시·시급) → 일용근로소득', () => {
    const answers = { fixedHoursByEmployer: true, workplaceByEmployer: true, directedByEmployer: true, paidByTime: true, canSendSubstitute: false, ownToolsAndCosts: false };
    expect(suggestIncomeKind(answers).kind).toBe('daily_wage');
    expect(suggestIncomeKind(answers, 4).kind).toBe('regular_wage');
  });
  it('결과물 단위 · 대신 보냄 · 본인 장비 → 사업소득, 섞이면 확인 필요', () => {
    expect(suggestIncomeKind({ fixedHoursByEmployer: false, workplaceByEmployer: false, directedByEmployer: false, paidByTime: false, canSendSubstitute: true, ownToolsAndCosts: true }).kind).toBe('business_income');
    expect(suggestIncomeKind({ fixedHoursByEmployer: true, workplaceByEmployer: false, directedByEmployer: false, paidByTime: false, canSendSubstitute: true, ownToolsAndCosts: false }).kind).toBe('unclear');
  });
  it('3.3% 를 고르면 공제안에 근로자성 검토 표시가 붙는다', () => {
    const plan = planGigPayoutDeductions([day('2026-12-01', 200000)], { incomeKind: 'business_income' });
    expect(plan.tax.total).toBe(6600);
    expect(plan.employmentInsurance).toBe(0);
    expect(plan.reviews[0]).toContain('근로자');
  });
});

describe('4대보험 적용 기준', () => {
  it('하루만 일해도 고용보험은 대상, 연금·건보는 아님', () => {
    const [month] = insuranceByMonth([day('2026-12-01', 82560)]);
    expect(month.employment.status).toBe('applies');
    expect(month.pension.status).toBe('not_applicable');
    expect(month.health.status).toBe('not_applicable');
  });
  it('월 8일을 넘겨도 1개월 계속인지 모르면 떼지 않고 확인 표시', () => {
    const [month] = insuranceByMonth(days(DEC8, 96000));
    expect(month.pension).toMatchObject({ status: 'applies_if_continuing', amount: 0 });
    expect(month.health).toMatchObject({ status: 'applies_if_continuing', amount: 0 });
  });
  it('7일이어도 60시간이면 연금은 대상 후보, 건보는 아님', () => {
    const [month] = insuranceByMonth(days(DEC8.slice(0, 7), 120000, 540), { firstWorkDate: '2026-11-02' });
    expect(month.minutes).toBe(3780);
    expect(month.pension.status).toBe('applies');
    expect(month.health.status).toBe('not_applicable');
  });
  it('65세 이후 새로 고용 → 고용보험 근로자 부담 0', () => {
    const [month] = insuranceByMonth([day('2026-12-01', 200000)], { age65OrOlderAtHire: true });
    expect(month.employment).toMatchObject({ status: 'excluded', amount: 0 });
  });
});

describe('지금 지급 계산과 날짜별 보수가 1원도 다르지 않다', () => {
  const at = (date: string, from: string, to: string) => ({ check_in_at: `${date}T${from}:00+09:00`, check_out_at: `${date}T${to}:00+09:00` });
  it('시급 12,345원 × 130분 × 3일(묶음 반올림 차이를 날짜에 나눔)', () => {
    const rows: PayRecord[] = ['2026-12-01', '2026-12-02', '2026-12-03'].map((work_date, index) => ({
      id: `a${index}`, work_date, status: 'completed', ...at(work_date, '09:00', '11:10'), break_minutes: 0, pay_basis_snapshot: 'hourly', pay_rate_snapshot: 12345,
    }));
    const split = laborDaysFromRecords(rows);
    expect(split.amount).toBe(calculateRecordedPay(rows).amount);
    expect(split.days.reduce((sum, item) => sum + item.wage, 0)).toBe(split.amount);
    expect(split.days.map(item => item.minutes)).toEqual([130, 130, 130]);
  });
  it('일급은 날짜마다 일급 그대로, 기준 없는 기록은 빼고 알린다', () => {
    const rows: PayRecord[] = [
      { id: 'd1', work_date: '2026-12-01', status: 'completed', ...at('2026-12-01', '09:00', '18:00'), break_minutes: 60, pay_basis_snapshot: 'daily', pay_rate_snapshot: 160000 },
      { id: 'd2', work_date: '2026-12-02', status: 'completed', ...at('2026-12-02', '09:00', '18:00'), break_minutes: 60, pay_basis_snapshot: null, pay_rate_snapshot: null },
    ];
    const split = laborDaysFromRecords(rows);
    expect(split.days).toEqual([{ workDate: '2026-12-01', wage: 160000, minutes: 480 }]);
    expect(split.unresolvedIds).toEqual(['d2']);
  });
});

describe('근로내용확인신고 자료', () => {
  it('예시 9 를 한 행으로: 근로일·일평균 시간·보수·세액·기한', () => {
    const [row] = buildLaborReportRows({ name: '김잇닿', jobCode: '304' }, days(DEC8, 96000), { paidOn: '2027-01-05' });
    expect(row).toMatchObject({
      month: '2026-12', workDays: [1, 2, 3, 4, 7, 8, 9, 10], workDayCount: 8, averageDailyHours: 8,
      taxableWage: 768000, totalWage: 768000, incomeTax: 0, localTax: 0, employmentInsuranceEmployee: 6912,
      laborReportDue: '2027-01-15', incomeStatementDue: '2027-02-28', residentNumber: '사업장 기재',
    });
  });
  it('직종 부호가 없으면 확인할 것에 남기고, CSV 는 수식 주입을 막는다', () => {
    const rows = buildLaborReportRows({ name: '=HYPERLINK("x")' }, [day('2026-12-31', 82560, 450)]);
    expect(rows[0].checks[0]).toContain('직종');
    expect(rows[0].averageDailyHours).toBe(7.5);
    expect(rows[0].laborReportDue).toBe('2027-01-15');
    const csv = laborReportCsv(rows);
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('단기 근로계약서 필수 항목(근로기준법 제17조 · 기간제법 제17조)', () => {
  it('지금 수락 기록(terms_snapshot)으로는 12항목 중 6개가 빠진다', () => {
    const now = { facilityName: '잇닿 ○○병원', payBasis: 'hourly', payRate: 15000, startTime: '09:00', endTime: '18:00', breakMinutes: 60, workWeekdays: [1, 2, 3], contractStart: '2026-12-01', contractEnd: '2026-12-31', role: '간호사', workDescription: null, acceptedAt: '2026-11-30T10:00:00Z' };
    const missing = checkGigContractTerms(now).filter(item => item.status === 'missing').map(item => item.item);
    expect(missing).toEqual(['임금 지급 방법', '임금 지급일', '휴일(주휴)', '연차 유급휴가', '취업 장소', '서면(전자문서) 교부']);
  });
  it('휴게 0분은 적은 값으로 본다(빈칸과 다름)', () => {
    const items = checkGigContractTerms({ breakMinutes: 0 });
    expect(items.find(item => item.item === '휴게시간')?.status).toBe('ok');
  });
});
