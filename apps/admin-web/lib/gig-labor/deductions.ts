// 단기 근로 지급 한 건의 공제 계산(순수 함수). 기존 3.3% 계산(lib/withholding.ts)과 지급 기록은 그대로 두고,
// '일용근로소득이면 얼마를 떼야 하는지'를 나란히 보여 주는 용도다. 금액 규칙은 rules.ts 의 연도별 값만 쓴다.
import { withholding } from '../withholding';
import type { PayRecord } from '../shared/gig-pay/recorded-pay';
import { calculateRecordedPay } from '../shared/gig-pay/recorded-pay';
import { floorTo10, floorWon, rulesFor, type LaborYearRules } from './rules';

/** 근무일 하루의 과세 보수(원)와 인정 분 */
export type LaborDay = { workDate: string; wage: number; minutes: number; nonTaxable?: number };

const assertDay = (day: LaborDay) => {
  if (!Number.isSafeInteger(day.wage) || day.wage < 0) throw new Error(`${day.workDate} 보수가 0 이상 정수가 아니에요.`);
  // 비과세는 0 이상·그날 보수 이하 정수만 — 음수 비과세가 과세 보수·보험 기준을 부풀리지 않게(2판 GIG-LAW)
  if (day.nonTaxable !== undefined && (!Number.isSafeInteger(day.nonTaxable) || day.nonTaxable < 0 || day.nonTaxable > day.wage)) throw new Error(`${day.workDate} 비과세 금액은 0원 이상, 그날 보수 이하여야 해요.`);
  if (!Number.isFinite(day.minutes) || day.minutes < 0) throw new Error(`${day.workDate} 인정 분이 올바르지 않아요.`);
  rulesFor(day.workDate);
};

/** 같은 날짜의 기록을 하루로 합친다(일용근로소득은 '근로를 제공한 날' 단위). */
export function mergeLaborDays(days: LaborDay[]): LaborDay[] {
  const byDate = new Map<string, LaborDay>();
  for (const day of days) {
    assertDay(day);
    const prev = byDate.get(day.workDate);
    byDate.set(day.workDate, prev
      ? { workDate: day.workDate, wage: prev.wage + day.wage, minutes: prev.minutes + day.minutes, nonTaxable: (prev.nonTaxable ?? 0) + (day.nonTaxable ?? 0) }
      : { ...day });
  }
  return [...byDate.values()].sort((a, b) => a.workDate.localeCompare(b.workDate));
}

/**
 * 지금 지급 계산(calculateRecordedPay)의 기록을 날짜별 보수로 나눈다.
 * 시급 묶음은 날짜별로 내림한 뒤 묶음 반올림 차이(0~묶음 날짜 수 원)를 소수점이 큰 날부터 1원씩 더해, 합계가 지금 지급액과 1원도 다르지 않게 한다.
 */
export function laborDaysFromRecords(rows: PayRecord[]): { days: LaborDay[]; amount: number; unresolvedIds: string[] } {
  const current = calculateRecordedPay(rows);
  const days: LaborDay[] = [];
  const groups = new Map<string, { basis: string; rate: number; perDate: Map<string, number> }>();
  for (const row of rows) {
    // 행마다 calculateRecordedPay 와 같은 조건으로 따로 판정한다. id 가 없는 기록의 대체 키(날짜)로 건너뛰면
    // 같은 날의 정상 기록까지 빠진다(2판 GIG-LAW — 검증 반려: amount 60,000원인데 날짜별 합 0원).
    if (calculateRecordedPay([row]).unresolvedIds.length) continue;
    if (row.status !== 'completed' || !row.check_in_at || !row.check_out_at) continue;
    const raw = Math.round((Date.parse(row.check_out_at) - Date.parse(row.check_in_at)) / 60000);
    const recordedBreak = Number(row.break_minutes ?? 0);
    const minutes = Math.max(0, raw - (Number.isFinite(recordedBreak) ? Math.min(raw, Math.max(0, recordedBreak)) : 0));
    const key = `${row.pay_basis_snapshot}:${Number(row.pay_rate_snapshot)}`;
    const group = groups.get(key) ?? { basis: String(row.pay_basis_snapshot), rate: Number(row.pay_rate_snapshot), perDate: new Map<string, number>() };
    group.perDate.set(row.work_date, (group.perDate.get(row.work_date) ?? 0) + minutes);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const entries = [...group.perDate.entries()];
    if (group.basis === 'daily') {
      for (const [workDate, minutes] of entries) days.push({ workDate, wage: group.rate, minutes });
      continue;
    }
    const totalMinutes = entries.reduce((sum, [, minutes]) => sum + minutes, 0);
    const target = Math.round(totalMinutes * group.rate / 60);
    const parts = entries.map(([workDate, minutes]) => {
      const exact = minutes * group.rate / 60;
      return { workDate, minutes, wage: Math.floor(exact), rest: exact - Math.floor(exact) };
    });
    let remainder = target - parts.reduce((sum, part) => sum + part.wage, 0);
    for (const part of [...parts].sort((a, b) => b.rest - a.rest || a.workDate.localeCompare(b.workDate))) {
      if (remainder <= 0) break;
      part.wage += 1; remainder -= 1;
    }
    for (const part of parts) days.push({ workDate: part.workDate, wage: part.wage, minutes: part.minutes });
  }
  const merged = mergeLaborDays(days);
  // 날짜별 합 = 지금 지급 계산 금액(1원 차도 없음). 어긋나면 조용히 넘기지 않고 멈춘다.
  const sum = merged.reduce((total, day) => total + day.wage, 0);
  if (sum !== current.amount) throw new Error(`날짜별 보수 합 ${sum}원이 지급 계산 ${current.amount}원과 달라요.`);
  return { days: merged, amount: current.amount, unresolvedIds: current.unresolvedIds };
}

export type SmallAmountUnit = 'payment' | 'day';
export type DailyWithholdingLine = { workDate: string; wage: number; taxable: number; computedTax: number };
export type DailyWithholding = {
  kind: 'daily_wage';
  lines: DailyWithholdingLine[];
  grossWage: number; nonTaxable: number;
  /** 산출세액 − 세액공제(원 미만 포함, 절사 전) */
  computedIncomeTax: number;
  incomeTax: number; localTax: number; total: number;
  smallAmountExempted: boolean; smallAmountUnit: SmallAmountUnit;
};

const rawDailyTax = (taxable: number, rules: LaborYearRules) =>
  Math.round(taxable * rules.dailyTaxRate * (1 - rules.dailyTaxCreditRate) * 1000) / 1000;

/**
 * 일용근로소득 원천징수: 날마다 (일급 − 15만원) × 6% − 산출세액의 55% → 지급 한 건의 합 → 10원 미만 절사 → 1천원 미만이면 0.
 * smallAmountUnit='day' 는 날마다 절사·소액부징수를 따로 보는 해석(가정 비교용).
 */
export function dailyWageWithholding(input: LaborDay[], options: { smallAmountUnit?: SmallAmountUnit } = {}): DailyWithholding {
  const unit = options.smallAmountUnit ?? 'payment';
  const days = mergeLaborDays(input);
  const lines = days.map((day) => {
    const rules = rulesFor(day.workDate);
    const taxableWage = Math.max(0, day.wage - (day.nonTaxable ?? 0));
    const taxable = Math.max(0, taxableWage - rules.dailyWageDeduction);
    return { workDate: day.workDate, wage: day.wage, taxable, computedTax: rawDailyTax(taxable, rules) };
  });
  const grossWage = days.reduce((sum, day) => sum + day.wage, 0);
  const nonTaxable = days.reduce((sum, day) => sum + Math.min(day.wage, day.nonTaxable ?? 0), 0);
  const computedIncomeTax = Math.round(lines.reduce((sum, line) => sum + line.computedTax, 0) * 1000) / 1000;
  const minimum = days.length ? rulesFor(days[days.length - 1].workDate).smallAmountExemption : 1000;
  let incomeTax: number; let smallAmountExempted = false;
  if (unit === 'day') {
    incomeTax = 0;
    for (const line of lines) {
      const tax = floorTo10(line.computedTax);
      if ((tax > 0 && tax < rulesFor(line.workDate).smallAmountExemption) || (tax === 0 && line.computedTax > 0)) smallAmountExempted = true;
      else incomeTax += tax;
    }
  } else {
    incomeTax = floorTo10(computedIncomeTax);
    if (incomeTax > 0 && incomeTax < minimum) { incomeTax = 0; smallAmountExempted = true; }
    else if (incomeTax === 0 && computedIncomeTax > 0) smallAmountExempted = true;
  }
  const localRate = days.length ? rulesFor(days[days.length - 1].workDate).localTaxRate : 0.1;
  const localTax = floorTo10(incomeTax * localRate);
  return { kind: 'daily_wage', lines, grossWage, nonTaxable, computedIncomeTax, incomeTax, localTax, total: incomeTax + localTax, smallAmountExempted, smallAmountUnit: unit };
}

/** 사업소득 3.3% — 지금 앱(lib/withholding.ts)·DB 가드(20261014180000:64-65)와 같은 식을 그대로 부른다. */
export function businessIncomeWithholding(amount: number) {
  const tax = withholding(amount, true);
  return { kind: 'business_income' as const, grossWage: amount, incomeTax: tax.incomeTax, localTax: tax.localTax, total: tax.total };
}

export type InsuranceStatus = 'applies' | 'applies_if_continuing' | 'not_applicable' | 'excluded';
export type MonthInsurance = {
  month: string; days: number; minutes: number; wage: number;
  employment: { status: InsuranceStatus; amount: number; reason: string };
  pension: { status: InsuranceStatus; amount: number; reason: string };
  health: { status: InsuranceStatus; amount: number; longTermCare: number; reason: string };
};

const addMonths = (date: string, months: number) => {
  const [y, m, d] = date.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d, last));
  return base.toISOString().slice(0, 10);
};

/**
 * 일용근로자 4대보험 근로자 부담분(달별). 산재는 근로자 부담 0이라 뺀다.
 * - 고용보험: 1개월 미만 일용은 시간과 무관하게 적용(65세 이후 새로 고용되면 실업급여분 없음 → 근로자 부담 0).
 * - 국민연금: 처음 일한 날부터 1개월 이상 계속 + 그 달 8일 이상 또는 60시간 이상 또는 220만원 이상.
 * - 건강보험: 1개월 이상 계속 + 그 달 8일 이상(60시간 기준은 적용하지 않음 — 가정).
 * 'applies_if_continuing' = 그 달 기준은 넘었지만 1개월 계속 여부를 아직 모름 → 공제하지 않고 검토 표시.
 * 기준소득월액 상·하한, 보수월액 정산은 반영하지 않는다(공단 고지가 기준).
 */
export function insuranceByMonth(input: LaborDay[], options: { firstWorkDate?: string; lastKnownWorkDate?: string; age65OrOlderAtHire?: boolean; pensionAge60OrOlder?: boolean } = {}): MonthInsurance[] {
  const days = mergeLaborDays(input);
  if (!days.length) return [];
  const first = options.firstWorkDate && options.firstWorkDate < days[0].workDate ? options.firstWorkDate : days[0].workDate;
  const lastKnown = [options.lastKnownWorkDate ?? '', days[days.length - 1].workDate].sort().pop() as string;
  const continuedOneMonth = lastKnown >= addMonths(first, 1);
  const months = new Map<string, LaborDay[]>();
  for (const day of days) months.set(day.workDate.slice(0, 7), [...(months.get(day.workDate.slice(0, 7)) ?? []), day]);
  return [...months.entries()].map(([month, list]) => {
    const rules = rulesFor(list[0].workDate);
    const wage = list.reduce((sum, day) => sum + Math.max(0, day.wage - (day.nonTaxable ?? 0)), 0);
    const minutes = list.reduce((sum, day) => sum + day.minutes, 0);
    const count = list.length;
    const employmentExcluded = options.age65OrOlderAtHire === true;
    const employment = employmentExcluded
      ? { status: 'excluded' as const, amount: 0, reason: '65세 이후 새로 고용 — 실업급여 보험료 근로자 부담 없음' }
      : { status: 'applies' as const, amount: floorWon(wage * rules.employmentInsuranceEmployee), reason: `보수 ${wage.toLocaleString('ko-KR')}원 × ${(rules.employmentInsuranceEmployee * 100).toFixed(1)}%` };
    const pensionMet = count >= rules.insuranceMinDaysPerMonth || minutes >= rules.pensionMinMinutesPerMonth || wage >= rules.pensionMonthlyIncomeThreshold;
    const healthMet = count >= rules.insuranceMinDaysPerMonth;
    const statusOf = (met: boolean): InsuranceStatus => (!met ? 'not_applicable' : continuedOneMonth ? 'applies' : 'applies_if_continuing');
    const pensionStatus: InsuranceStatus = options.pensionAge60OrOlder ? 'excluded' : statusOf(pensionMet);
    const healthStatus = statusOf(healthMet);
    const healthAmount = healthStatus === 'applies' ? floorTo10(wage * rules.healthEmployee) : 0;
    return {
      month, days: count, minutes, wage, employment,
      pension: {
        status: pensionStatus,
        amount: pensionStatus === 'applies' ? floorTo10(wage * rules.pensionEmployee) : 0,
        reason: options.pensionAge60OrOlder ? '만 60세 이상 — 국민연금 의무 가입 대상 아님' : pensionMet ? `${count}일 · ${Math.floor(minutes / 60)}시간 · ${wage.toLocaleString('ko-KR')}원 — 기준 넘음${continuedOneMonth ? '' : '(1개월 계속 여부 확인)'}` : `${count}일 · ${Math.floor(minutes / 60)}시간 — 월 8일·60시간·220만원 모두 미만`,
      },
      health: {
        status: healthStatus, amount: healthAmount,
        longTermCare: healthStatus === 'applies' ? floorTo10(healthAmount * rules.longTermCareOfHealth) : 0,
        reason: healthMet ? `${count}일 — 월 8일 기준 넘음${continuedOneMonth ? '' : '(1개월 계속 여부 확인)'}` : `${count}일 — 월 8일 미만`,
      },
    };
  });
}

/** 같은 고용주에 3개월 이상 계속 고용되면 일용근로자가 아니다(상용 → 간이세액표). */
export function isDailyWorkerPeriod(firstWorkDate: string, workDate: string): boolean {
  const months = rulesFor(workDate).dailyWorkerMaxMonths;
  return workDate < addMonths(firstWorkDate, months);
}

export type PayoutDeductionPlan = {
  grossWage: number;
  incomeKind: 'daily_wage' | 'business_income' | 'regular_wage_needs_table';
  tax: { incomeTax: number; localTax: number; total: number; smallAmountExempted: boolean };
  employmentInsurance: number;
  /** 이번 지급에서 떼지 않고 검토로 남긴 항목 */
  reviews: string[];
  net: number;
  /** 지금 앱이 고르는 두 가지(공제 없음 / 3.3%)와의 차이 */
  compare: { none: number; business33: number };
};

/**
 * 지급 한 건의 공제안. 국민연금·건강보험은 달 단위 고지라 여기서 떼지 않고 reviews 에 남긴다(insuranceByMonth 로 따로 본다).
 * 같은 고용주 3개월 이상이면 일용 계산을 하지 않고 'regular_wage_needs_table' 로 멈춘다.
 */
export function planGigPayoutDeductions(input: LaborDay[], options: { incomeKind: 'daily_wage' | 'business_income'; firstWorkDate?: string; age65OrOlderAtHire?: boolean; smallAmountUnit?: SmallAmountUnit }): PayoutDeductionPlan {
  const days = mergeLaborDays(input);
  const grossWage = days.reduce((sum, day) => sum + day.wage, 0);
  const business = businessIncomeWithholding(grossWage);
  const reviews: string[] = [];
  const compare = { none: grossWage, business33: grossWage - business.total };
  if (options.incomeKind === 'business_income') {
    reviews.push('사업소득 3.3%: 출퇴근 시각·장소를 사업장이 정하면 근로자로 볼 가능성이 커요(소득 구분 점검).');
    return { grossWage, incomeKind: 'business_income', tax: { incomeTax: business.incomeTax, localTax: business.localTax, total: business.total, smallAmountExempted: false }, employmentInsurance: 0, reviews, net: grossWage - business.total, compare };
  }
  const first = options.firstWorkDate ?? days[0]?.workDate;
  if (first && days.some(day => !isDailyWorkerPeriod(first, day.workDate))) {
    reviews.push('같은 사업장에서 3개월 넘게 계속 일했어요 — 일용이 아니라 상용 근로소득(간이세액표)으로 떼야 해요.');
    return { grossWage, incomeKind: 'regular_wage_needs_table', tax: { incomeTax: 0, localTax: 0, total: 0, smallAmountExempted: false }, employmentInsurance: 0, reviews, net: grossWage, compare };
  }
  const tax = dailyWageWithholding(days, { smallAmountUnit: options.smallAmountUnit });
  const employment = insuranceByMonth(days, { firstWorkDate: first, age65OrOlderAtHire: options.age65OrOlderAtHire })
    .reduce((sum, month) => sum + month.employment.amount, 0);
  // 전부 면제와 일부 날짜만 면제를 나눠 적는다(2판 GIG-LAW — 1,350원을 떼면서 '떼지 않았어요'가 나오던 것)
  if (tax.smallAmountExempted && tax.incomeTax === 0) reviews.push('소득세가 1천원 미만이라 떼지 않았어요(소액부징수).');
  else if (tax.smallAmountExempted) reviews.push(`일부 날짜는 그날 소득세가 1천원 미만이라 그 몫은 떼지 않았어요(소액부징수, 날마다 판단). 뗀 소득세 ${tax.incomeTax.toLocaleString('ko-KR')}원.`);
  reviews.push('국민연금·건강보험은 달마다 따로 봐요(insuranceByMonth).');
  return {
    grossWage, incomeKind: 'daily_wage',
    tax: { incomeTax: tax.incomeTax, localTax: tax.localTax, total: tax.total, smallAmountExempted: tax.smallAmountExempted },
    employmentInsurance: employment, reviews, net: grossWage - tax.total - employment, compare,
  };
}

export type IncomeKindAnswers = {
  /** 출퇴근 시각을 사업장이 정해요 */
  fixedHoursByEmployer: boolean;
  /** 사업장(정한 장소)에서 일해요 */
  workplaceByEmployer: boolean;
  /** 업무 내용·방법을 사업장이 지시해요 */
  directedByEmployer: boolean;
  /** 시간·일 단위로 보수를 받아요(결과물 단위가 아님) */
  paidByTime: boolean;
  /** 본인이 다른 사람을 대신 보낼 수 있어요 */
  canSendSubstitute: boolean;
  /** 장비·재료·비용을 본인이 대요 */
  ownToolsAndCosts: boolean;
};

/**
 * 소득 구분 고르는 기준(대법원 2006.12.7. 2004다29736 근로자성 판단 요소를 6문항으로 줄임).
 * 법적 판정이 아니라 '3.3% 를 켜기 전에 멈춰 세우는' 검토 표시다.
 */
export function suggestIncomeKind(answers: IncomeKindAnswers, sameEmployerMonths = 0): { kind: 'daily_wage' | 'regular_wage' | 'business_income' | 'unclear'; reasons: string[] } {
  // 사업장이 시각·장소·업무 중 하나라도 정하면 사업소득 쪽으로 바로 가지 않는다(가짜 3.3% 를 막는 쪽으로 기운 기준).
  const control = [answers.fixedHoursByEmployer, answers.workplaceByEmployer, answers.directedByEmployer].filter(Boolean).length;
  const independent = [answers.canSendSubstitute, answers.ownToolsAndCosts, !answers.paidByTime].filter(Boolean).length;
  const reasons: string[] = [];
  if (answers.fixedHoursByEmployer) reasons.push('출퇴근 시각을 사업장이 정해요');
  if (answers.workplaceByEmployer) reasons.push('사업장이 정한 곳에서 일해요');
  if (answers.directedByEmployer) reasons.push('업무를 사업장이 지시해요');
  if (answers.paidByTime) reasons.push('시간·일 단위로 받아요');
  if (answers.canSendSubstitute) reasons.push('대신 보낼 수 있어요');
  if (answers.ownToolsAndCosts) reasons.push('장비·비용을 본인이 대요');
  if (control >= 2 && independent <= 1) return { kind: sameEmployerMonths >= 3 ? 'regular_wage' : 'daily_wage', reasons };
  if (control === 0 && independent >= 2) return { kind: 'business_income', reasons };
  return { kind: 'unclear', reasons };
}
