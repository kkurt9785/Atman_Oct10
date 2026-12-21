import { describe, expect, it } from 'vitest';
import {
  buildLaborReportRows, checkGigContractTerms, dailyWageWithholding, laborDaysFromRecords, mergeLaborDays, MissingLaborRulesError,
  planGigPayoutDeductions, rulesFor, weeklyHolidayCandidates, type LaborDay,
} from '../../../admin-web/lib/gig-labor';
import { calculateRecordedPay, type PayRecord } from '../../../admin-web/lib/shared/gig-pay/recorded-pay';

// 2판 GIG-LAW — GIG-BIZ v1·v2 검증 반려 사유마다 그 반례를 시험으로 둔다.
const day = (workDate: string, wage: number, minutes = 480): LaborDay => ({ workDate, wage, minutes });

describe('반려 1 — id 없는 같은 날 기록: 정상 보수가 빠지지 않는다', () => {
  const rec = (start: string, end: string, rate: number | null): PayRecord => ({
    work_date: '2026-12-01', status: 'completed', check_in_at: `2026-12-01T${start}:00+09:00`, check_out_at: `2026-12-01T${end}:00+09:00`,
    break_minutes: 0, pay_basis_snapshot: rate == null ? null : 'hourly', pay_rate_snapshot: rate,
  });
  it('09~13시 시급 15,000 + 14~18시 단가 없음(둘 다 id 없음) → 날짜별 합 60,000원 = 지급 계산', () => {
    const rows = [rec('09:00', '13:00', 15000), rec('14:00', '18:00', null)];
    const out = laborDaysFromRecords(rows);
    expect(out.amount).toBe(60000);
    expect(out.days).toEqual([{ workDate: '2026-12-01', wage: 60000, minutes: 240 }]);
    expect(out.unresolvedIds).toEqual(calculateRecordedPay(rows).unresolvedIds);
  });
  it('순서를 바꿔도 같다(단가 없는 기록이 먼저)', () => {
    const out = laborDaysFromRecords([rec('14:00', '18:00', null), rec('09:00', '13:00', 15000)]);
    expect(out.days.reduce((s, d) => s + d.wage, 0)).toBe(60000);
  });
  it('두 건 다 단가 있음 → 120,000원 한 날', () => {
    const out = laborDaysFromRecords([rec('09:00', '13:00', 15000), rec('14:00', '18:00', 15000)]);
    expect(out.days).toEqual([{ workDate: '2026-12-01', wage: 120000, minutes: 480 }]);
  });
});

describe('반려 2 — 주휴: 분을 먼저 반올림하지 않는다', () => {
  it('480분 + 421분 개근, 다음 주 근무 있음, 시급 15,000 → 901 × 15,000 ÷ 300 = 45,050원', () => {
    const [week] = weeklyHolidayCandidates([
      { workDate: '2026-12-07', scheduledMinutes: 480, attended: true },
      { workDate: '2026-12-08', scheduledMinutes: 421, attended: true },
      { workDate: '2026-12-14', scheduledMinutes: 480, attended: true },
    ], 15000);
    expect(week.status).toBe('candidate');
    expect(week.amount).toBe(45050);
    expect(week.paidMinutes).toBe(180.2);
  });
  it('40시간 꽉 채운 주는 그대로 120,000원(예시 7 회귀)', () => {
    const shifts = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(workDate => ({ workDate, scheduledMinutes: 480, attended: true }));
    const [week] = weeklyHolidayCandidates([...shifts, { workDate: '2026-12-14', scheduledMinutes: 480, attended: true }], 15000);
    expect(week.amount).toBe(120000);
  });
});

describe('반려 3 — 월을 넘긴 지급 한 건: 신고 세액 합 = 지급 건 세액', () => {
  const input = [day('2026-11-30', 180000), day('2026-12-01', 180000)];
  it('paidOn 한 번(12-02) → 11월·12월 행 합 소득세 1,620 · 지방세 160 = planGigPayoutDeductions', () => {
    const plan = planGigPayoutDeductions(input, { incomeKind: 'daily_wage' });
    const rows = buildLaborReportRows({ name: '김잇닿', jobCode: '304' }, input, { paidOn: '2026-12-02' });
    expect(plan.tax.incomeTax).toBe(1620);
    expect(plan.tax.localTax).toBe(160);
    expect(rows.map(r => r.month)).toEqual(['2026-11', '2026-12']);
    expect(rows.reduce((s, r) => s + r.incomeTax, 0)).toBe(plan.tax.incomeTax);
    expect(rows.reduce((s, r) => s + r.localTax, 0)).toBe(plan.tax.localTax);
    expect(rows.map(r => [r.incomeTax, r.localTax])).toEqual([[810, 80], [810, 80]]);
    expect(rows.every(r => r.checks.some(c => c.includes('근무월 산출세액 비율')))).toBe(true);
    expect(rows.every(r => r.incomeStatementDue === '2027-01-31')).toBe(true);
  });
  it('두 날을 12월에 두면 한 행 1,780원(대조)', () => {
    const [row] = buildLaborReportRows({ name: '김잇닿' }, [day('2026-12-01', 180000), day('2026-12-02', 180000)], { paidOn: '2026-12-03' });
    expect(row.incomeTax + row.localTax).toBe(1780);
  });
  it('직접 넣은 달별 세액이 지급 건과 다르면 모든 행에 차이 1,780원을 적는다', () => {
    const rows = buildLaborReportRows({ name: '김잇닿' }, input, { paidOn: '2026-12-02', incomeTaxOverride: { '2026-11': { incomeTax: 0, localTax: 0 }, '2026-12': { incomeTax: 0, localTax: 0 } } });
    expect(rows.every(r => r.checks.some(c => c.includes('1,780원 달라요')))).toBe(true);
  });
  it('직접 넣은 세액 합이 같으면 차이 표시 없음', () => {
    const rows = buildLaborReportRows({ name: '김잇닿' }, input, { paidOn: '2026-12-02', incomeTaxOverride: { '2026-11': { incomeTax: 1620, localTax: 160 }, '2026-12': { incomeTax: 0, localTax: 0 } } });
    expect(rows.some(r => r.checks.some(c => c.includes('달라요')))).toBe(false);
  });
  it('지급 두 건(11월분 11-30 지급, 12월분 12-02 지급)은 각자 소액부징수 → 0원, 기한도 지급월마다', () => {
    const rows = buildLaborReportRows({ name: '김잇닿' }, input, { payments: [{ paidOn: '2026-11-30', workDates: ['2026-11-30'] }, { paidOn: '2026-12-02', workDates: ['2026-12-01'] }] });
    expect(rows.map(r => r.incomeTax)).toEqual([0, 0]);
    expect(rows.map(r => r.incomeStatementDue)).toEqual(['2026-12-31', '2027-01-31']);
  });
  it('지급 정보가 없으면 달마다 한 번 지급으로 본 값 + 다시 만들라는 표시', () => {
    const rows = buildLaborReportRows({ name: '김잇닿' }, input);
    expect(rows.map(r => r.incomeTax)).toEqual([0, 0]);
    expect(rows.every(r => r.incomeStatementDue === null && r.checks.some(c => c.includes('지급 뒤 다시')))).toBe(true);
  });
  it('한 근무일이 두 지급에 들면 멈춘다', () => {
    expect(() => buildLaborReportRows({ name: 'x' }, input, { payments: [{ paidOn: '2026-12-02', workDates: ['2026-12-01'] }, { paidOn: '2026-12-03', workDates: ['2026-12-01'] }] })).toThrow(/두 지급/);
  });
});

describe('반려 4 — 규칙 없는 해는 입력 순서와 상관없이 멈춘다', () => {
  const a = { workDate: '2027-12-31', scheduledMinutes: 480, attended: true };
  const b = { workDate: '2028-01-01', scheduledMinutes: 480, attended: true };
  it('2027-12-31 → 2028-01-01 순서', () => { expect(() => weeklyHolidayCandidates([a, b], 15000)).toThrow(MissingLaborRulesError); });
  it('2028-01-01 → 2027-12-31 순서', () => { expect(() => weeklyHolidayCandidates([b, a], 15000)).toThrow(MissingLaborRulesError); });
});

describe('추가 경계값(검증 보고의 그 밖 지적)', () => {
  it('달력에 없는 날짜 2026-02-30 은 받지 않는다', () => {
    expect(() => rulesFor('2026-02-30')).toThrow(/달력에 없는/);
    expect(() => mergeLaborDays([day('2026-02-30', 100000)])).toThrow();
    expect(rulesFor('2026-02-28').year).toBe(2026);
    expect(() => rulesFor('2026-13-01')).toThrow();
  });
  it('음수 비과세는 멈추고, 보수보다 큰 비과세도 멈춘다', () => {
    expect(() => dailyWageWithholding([{ ...day('2026-12-01', 200000), nonTaxable: -10000 }])).toThrow(/비과세/);
    expect(() => dailyWageWithholding([{ ...day('2026-12-01', 200000), nonTaxable: 200001 }])).toThrow(/비과세/);
    expect(dailyWageWithholding([{ ...day('2026-12-01', 200000), nonTaxable: 10000 }]).incomeTax).toBe(1080);
  });
  it('공백만 든 계약 항목은 빈칸으로 본다', () => {
    const blank = checkGigContractTerms({
      facilityName: '가병원', facilityAddress: '  ', payBasis: 'hourly', payRate: 15000, startTime: '09:00', endTime: '18:00', breakMinutes: 60,
      workWeekdays: [1], contractStart: '2026-12-01', contractEnd: '2026-12-31', role: '간호사',
      payMethod: ' ', payDay: '\t', holidayRule: ' ', annualLeaveRule: '  ', deliveredAt: ' ',
    });
    expect(blank.filter(c => c.status === 'missing').map(c => c.field)).toEqual(['payMethod', 'payDay', 'holidayRule', 'annualLeaveRule', 'facilityAddress', 'deliveredAt']);
    expect(checkGigContractTerms({ payBasis: 'hourly', payRate: 0 }).find(c => c.field === 'payBasis·payRate')!.status).toBe('missing');
  });
  it('날마다 판단에서 일부만 면제되면 "떼지 않았어요" 대신 일부 면제로 적는다', () => {
    const plan = planGigPayoutDeductions([day('2026-12-01', 180000), day('2026-12-02', 200000)], { incomeKind: 'daily_wage', smallAmountUnit: 'day' });
    expect(plan.tax.incomeTax).toBe(1350);
    expect(plan.reviews.some(r => r.startsWith('소득세가 1천원 미만이라 떼지 않았어요'))).toBe(false);
    expect(plan.reviews.some(r => r.includes('일부 날짜'))).toBe(true);
  });
});

// 재도전 GIG-LAW — 2판 검증 v1·v2 반려: smallAmountUnit='day' 에서 면제된 날(11/30 18만원)의 달에도 세액을 배분했다(500/40 · 540/940원).
describe('재도전 — 날마다 소액부징수(day): 면제된 날의 달에는 세액 0', () => {
  it('11/30 18만·12/1 20만, 12/2 지급 → 11월 0/0 · 12월 1,350/130(합 1,480 = 지급 건)', () => {
    const input = [day('2026-11-30', 180000), day('2026-12-01', 200000)];
    const rows = buildLaborReportRows({ name: '김잇닿' }, input, { paidOn: '2026-12-02', smallAmountUnit: 'day' });
    expect(rows.map(r => [r.month, r.incomeTax, r.localTax])).toEqual([['2026-11', 0, 0], ['2026-12', 1350, 130]]);
    expect(dailyWageWithholding(input, { smallAmountUnit: 'day' }).total).toBe(1480);
  });
  it('12/3 지급도 같다(지급일과 무관)', () => {
    const rows = buildLaborReportRows({ name: '김잇닿' }, [day('2026-11-30', 180000), day('2026-12-01', 200000)], { paidOn: '2026-12-03', smallAmountUnit: 'day' });
    expect(rows.map(r => r.incomeTax + r.localTax)).toEqual([0, 1480]);
  });
  it('두 날 보수 15만~25만(5천원 간격) 441조합: 달별 소득세 = 그날 혼자 뗀 소득세, 면제된 달은 지방세도 0, 합계 = 지급 건', () => {
    const wages: number[] = []; for (let w = 150000; w <= 250000; w += 5000) wages.push(w);
    let bad = 0;
    for (const a of wages) for (const b of wages) {
      const input = [day('2026-11-30', a), day('2026-12-01', b)];
      const rows = buildLaborReportRows({ name: 'x' }, input, { paidOn: '2026-12-02', smallAmountUnit: 'day' });
      const solo = [dailyWageWithholding([input[0]], { smallAmountUnit: 'day' }), dailyWageWithholding([input[1]], { smallAmountUnit: 'day' })];
      const pay = dailyWageWithholding(input, { smallAmountUnit: 'day' });
      const ok = rows.every((r, i) => r.incomeTax === solo[i].incomeTax && (solo[i].incomeTax > 0 || r.localTax === 0))
        && rows.reduce((s, r) => s + r.incomeTax + r.localTax, 0) === pay.total;
      if (!ok) bad += 1;
    }
    expect(bad).toBe(0);
  });
  it('지급 건 단위(기본)는 그대로: 11/30·12/1 각 18만원 → 810/80 · 810/80', () => {
    const rows = buildLaborReportRows({ name: 'x' }, [day('2026-11-30', 180000), day('2026-12-01', 180000)], { paidOn: '2026-12-02' });
    expect(rows.map(r => [r.incomeTax, r.localTax])).toEqual([[810, 80], [810, 80]]);
  });
});
