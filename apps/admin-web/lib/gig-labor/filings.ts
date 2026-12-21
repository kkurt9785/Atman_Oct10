// 단기 근로 서류 자료(순수 함수): 주휴 후보, 근로내용확인신고·일용근로소득 지급명세 행, 단기 근로계약서 필수 항목 점검.
// 신고를 대신 내지 않는다. 사업장이 고용·산재 토탈서비스·홈택스에 옮겨 적을 값을 한 장으로 모은다.
import { csvCell } from '../csv';
import { dailyWageWithholding, insuranceByMonth, mergeLaborDays, type LaborDay, type SmallAmountUnit } from './deductions';
import { floorTo10, laborYearOf, rulesFor } from './rules';

// ── 주휴 ────────────────────────────────────────────────────────────────

export type ScheduledShift = { workDate: string; scheduledMinutes: number; attended: boolean };
export type WeeklyHolidayCandidate = {
  weekStart: string; scheduledMinutes: number; allAttended: boolean; nextWeekScheduled: boolean;
  status: 'candidate' | 'under_15_hours' | 'not_perfect_attendance' | 'no_next_week';
  paidMinutes: number; amount: number;
};

const weekStartOf = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // 월요일 시작
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
};
const plusDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};

/**
 * 주(월~일)마다 주휴 후보를 표시한다. 소정근로 = 사업장이 정한 근무(예정 분). 결근이 있으면 후보 아님.
 * 다음 주 근무가 없으면 '근로관계가 이어지지 않는 마지막 주'로 보아 후보에서 뺀다(고용노동부 2021.8 행정해석 — 가정).
 * 금액 = min(주 소정분, 40시간) / 40시간 × 8시간 × 시급. 자동 지급이 아니라 사장님 확인용 후보다.
 * 4주 평균이 아니라 그 주 하나로 보는 단순화(가정).
 * 금액은 중간에 분을 반올림하지 않고 min(주 소정분, 2,400) × 시급 ÷ 300 을 한 번만 원 단위 반올림한다(2판 GIG-LAW — 901분: 45,000 → 45,050원).
 * 규칙 연도는 입력 순서와 상관없이 모든 근무일마다 확인한다(없는 해가 하나라도 있으면 멈춤).
 */
export function weeklyHolidayCandidates(shifts: ScheduledShift[], hourlyRate: number): WeeklyHolidayCandidate[] {
  const weeks = new Map<string, ScheduledShift[]>();
  for (const shift of shifts) {
    if (!Number.isFinite(shift.scheduledMinutes) || shift.scheduledMinutes < 0) throw new Error(`${shift.workDate} 예정 분이 올바르지 않아요.`);
    rulesFor(shift.workDate);
    const key = weekStartOf(shift.workDate);
    weeks.set(key, [...(weeks.get(key) ?? []), shift]);
  }
  return [...weeks.keys()].sort().map((weekStart) => {
    const list = [...weeks.get(weekStart)!].sort((a, b) => a.workDate.localeCompare(b.workDate));
    const rules = rulesFor(list[0].workDate);
    const scheduledMinutes = list.reduce((sum, shift) => sum + shift.scheduledMinutes, 0);
    const allAttended = list.every(shift => shift.attended);
    const nextWeekScheduled = weeks.has(plusDays(weekStart, 7));
    const status: WeeklyHolidayCandidate['status'] = scheduledMinutes < rules.weeklyHolidayMinMinutes ? 'under_15_hours'
      : !allAttended ? 'not_perfect_attendance' : !nextWeekScheduled ? 'no_next_week' : 'candidate';
    const counted = status === 'candidate' ? Math.min(scheduledMinutes, 2400) : 0;
    // 표시용 분(소수 첫째 자리) — 금액 계산에는 쓰지 않는다
    const paidMinutes = Math.round(counted / 5 * 10) / 10;
    return { weekStart, scheduledMinutes, allAttended, nextWeekScheduled, status, paidMinutes, amount: Math.round(counted * hourlyRate / 300) };
  });
}

// ── 근로내용확인신고(고용보험) · 일용근로소득 지급명세(국세청) ───────────────

export type LaborReportWorker = { name: string; jobCode?: string | null; nationality?: string | null; age65OrOlderAtHire?: boolean };
export type LaborReportRow = {
  /** 근로 연월 YYYY-MM */
  month: string;
  name: string;
  /** 주민등록번호는 잇닿이 받지 않는다 — 사업장이 직접 적는다 */
  residentNumber: '사업장 기재';
  jobCode: string;
  workDays: number[];
  workDayCount: number;
  /** 일평균 근로시간(시간, 소수 첫째 자리 내림) */
  averageDailyHours: number;
  /** 보수총액(과세) */
  taxableWage: number;
  /** 임금총액(비과세 포함) */
  totalWage: number;
  nonTaxable: number;
  incomeTax: number;
  localTax: number;
  employmentInsuranceEmployee: number;
  /** 근로내용확인신고 기한(다음 달 15일) */
  laborReportDue: string;
  /** 일용근로소득 지급명세서 기한(지급일 다음 달 말일) */
  incomeStatementDue: string | null;
  checks: string[];
};

const nextMonthDay = (month: string, day: number | 'last') => {
  const [y, m] = month.split('-').map(Number);
  const target = new Date(Date.UTC(y, m, 1)); // 다음 달 1일
  if (day === 'last') return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  target.setUTCDate(day);
  return target.toISOString().slice(0, 10);
};

/** 지급 한 건: 지급일과 그 지급에 든 근무일 */
export type LaborPayment = { paidOn: string; workDates: string[] };

/** 10원 단위 total 을 가중치 비율로 나눈다(각 몫 10원 미만 절사, 남은 10원 단위는 가중치가 큰 달 → 늦은 달 순으로). 합 = total. */
function splitTax(total: number, weights: Array<[string, number]>): Map<string, number> {
  const out = new Map<string, number>(weights.map(([key]) => [key, 0]));
  const sum = weights.reduce((acc, [, w]) => acc + w, 0);
  if (total <= 0 || !weights.length) return out;
  if (sum <= 0) { out.set(weights[weights.length - 1][0], total); return out; }
  for (const [key, w] of weights) out.set(key, floorTo10(total * w / sum));
  let rest = total - [...out.values()].reduce((acc, v) => acc + v, 0);
  const order = [...weights].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]));
  for (let i = 0; rest > 0; i = (i + 1) % order.length) { out.set(order[i][0], out.get(order[i][0])! + 10); rest -= 10; }
  return out;
}

/**
 * 근무자 한 명의 근무일을 달마다 한 행으로 만든다.
 * 세액은 실제 지급 건 단위로 낸다(planGigPayoutDeductions 와 같은 dailyWageWithholding · 같은 smallAmountUnit):
 *  - payments 를 주면 지급 건마다, paidOn 만 주면 입력 전체를 한 번 지급으로 계산한다.
 *  - 한 지급이 두 달에 걸치면 그 지급의 세액을 근무월 산출세액 비율로 나눠 적는다(합계 = 지급 건 세액, 1원 차 없음 — 배분 방식은 가정이라 행마다 '확인할 것'을 단다).
 *  - 지급 정보가 없으면 달마다 한 번 지급으로 본 값이고, '지급 뒤 다시 만드세요'를 단다.
 * incomeTaxOverride 로 달별 세액을 직접 넣으면 지급 건 세액 합과 대조해 다르면 모든 행에 차이를 적는다(2판 GIG-LAW — 월을 넘긴 한 건 1,780원 누락).
 */
export function buildLaborReportRows(worker: LaborReportWorker, input: LaborDay[], options: { paidOn?: string | null; payments?: LaborPayment[]; smallAmountUnit?: SmallAmountUnit; incomeTaxOverride?: Record<string, { incomeTax: number; localTax: number }> } = {}): LaborReportRow[] {
  const days = mergeLaborDays(input);
  const months = new Map<string, LaborDay[]>();
  for (const day of days) months.set(day.workDate.slice(0, 7), [...(months.get(day.workDate.slice(0, 7)) ?? []), day]);
  const insurance = new Map(insuranceByMonth(days, { age65OrOlderAtHire: worker.age65OrOlderAtHire }).map(month => [month.month, month]));
  const unit = options.smallAmountUnit;
  const payments: LaborPayment[] = options.payments ?? (options.paidOn ? [{ paidOn: options.paidOn, workDates: days.map(day => day.workDate) }] : []);
  const byDate = new Map(days.map(day => [day.workDate, day]));
  const covered = new Set<string>();
  const taxByMonth = new Map<string, { incomeTax: number; localTax: number }>();
  const dueByMonth = new Map<string, string>();
  const checksByMonth = new Map<string, string[]>();
  const addCheck = (month: string, text: string) => { const list = checksByMonth.get(month) ?? []; if (!list.includes(text)) list.push(text); checksByMonth.set(month, list); };
  const addTax = (month: string, incomeTax: number, localTax: number) => {
    const prev = taxByMonth.get(month) ?? { incomeTax: 0, localTax: 0 };
    taxByMonth.set(month, { incomeTax: prev.incomeTax + incomeTax, localTax: prev.localTax + localTax });
  };
  let paymentTaxTotal = 0;
  for (const payment of payments) {
    laborYearOf(payment.paidOn.slice(0, 10));
    const list: LaborDay[] = [];
    for (const date of new Set(payment.workDates)) {
      const day = byDate.get(date);
      if (!day) throw new Error(`지급(${payment.paidOn})에 든 ${date} 근무가 입력에 없어요.`);
      if (covered.has(date)) throw new Error(`${date} 근무가 두 지급에 함께 들어 있어요.`);
      covered.add(date); list.push(day);
    }
    if (!list.length) continue;
    const tax = dailyWageWithholding(list, { smallAmountUnit: unit });
    paymentTaxTotal += tax.incomeTax + tax.localTax;
    // 배분 가중치: 지급 건 단위 소액부징수면 산출세액, 날마다 판단(day)이면 그날 실제로 뗀 세액(면제된 날 0) — 면제된 달에 세액이 배정되지 않게(재도전 GIG-LAW: 11/30 18만·12/1 20만 → 0 / 1,480원)
    const weights = new Map<string, number>();
    for (const line of tax.lines) {
      const dayTax = floorTo10(line.computedTax);
      const weight = unit === 'day' ? (dayTax >= rulesFor(line.workDate).smallAmountExemption ? dayTax : 0) : line.computedTax;
      weights.set(line.workDate.slice(0, 7), (weights.get(line.workDate.slice(0, 7)) ?? 0) + weight);
    }
    const ordered = [...weights.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const incomeSplit = splitTax(tax.incomeTax, ordered);
    const localSplit = splitTax(tax.localTax, ordered);
    const due = nextMonthDay(payment.paidOn.slice(0, 7), 'last');
    for (const [month] of ordered) {
      addTax(month, incomeSplit.get(month)!, localSplit.get(month)!);
      const prevDue = dueByMonth.get(month);
      if (!prevDue || due < prevDue) dueByMonth.set(month, due);
      if (prevDue && prevDue !== due) addCheck(month, '이 달 근무를 서로 다른 달에 나눠 지급했어요 — 지급명세서는 지급한 달마다 따로 내요(기한은 가장 빠른 것)');
      if (ordered.length > 1) addCheck(month, `${payment.paidOn.slice(0, 10)} 한 번 지급의 세액 ${(tax.incomeTax + tax.localTax).toLocaleString('ko-KR')}원을 근무월 산출세액 비율로 나눠 적었어요(배분 방식 가정 — 세무 담당자 확인)`);
    }
  }
  // 지급 정보가 없는 근무일: 달마다 한 번 지급으로 본 값(가정)
  const uncoveredByMonth = new Map<string, LaborDay[]>();
  for (const day of days) if (!covered.has(day.workDate)) uncoveredByMonth.set(day.workDate.slice(0, 7), [...(uncoveredByMonth.get(day.workDate.slice(0, 7)) ?? []), day]);
  for (const [month, list] of uncoveredByMonth) {
    const tax = dailyWageWithholding(list, { smallAmountUnit: unit });
    paymentTaxTotal += tax.incomeTax + tax.localTax;
    addTax(month, tax.incomeTax, tax.localTax);
    addCheck(month, '아직 지급 기록이 없는 근무가 있어요 — 달마다 한 번 지급했다고 본 세액이라 지급 뒤 다시 만들어 주세요');
  }
  const override = options.incomeTaxOverride;
  let overrideMismatch: string | null = null;
  if (override) {
    const reportTotal = [...months.keys()].reduce((sum, month) => { const t = override[month] ?? taxByMonth.get(month)!; return sum + t.incomeTax + t.localTax; }, 0);
    if (reportTotal !== paymentTaxTotal) overrideMismatch = `직접 넣은 세액 합 ${reportTotal.toLocaleString('ko-KR')}원이 지급 건 세액 합 ${paymentTaxTotal.toLocaleString('ko-KR')}원과 ${Math.abs(reportTotal - paymentTaxTotal).toLocaleString('ko-KR')}원 달라요 — 지급 기록과 맞춰 주세요`;
  }
  return [...months.entries()].map(([month, list]) => {
    const tax = override?.[month] ?? taxByMonth.get(month)!;
    const totalWage = list.reduce((sum, day) => sum + day.wage, 0);
    const nonTaxable = list.reduce((sum, day) => sum + Math.min(day.wage, day.nonTaxable ?? 0), 0);
    const minutes = list.reduce((sum, day) => sum + day.minutes, 0);
    const checks: string[] = [];
    if (!worker.jobCode) checks.push('직종 부호를 골라 주세요');
    if (worker.nationality && worker.nationality !== 'KR') checks.push('외국인 — 국적·체류자격을 적어 주세요');
    checks.push('주민등록번호는 사업장이 직접 적어요');
    checks.push(...(checksByMonth.get(month) ?? []));
    if (overrideMismatch) checks.push(overrideMismatch);
    return {
      month, name: worker.name, residentNumber: '사업장 기재', jobCode: worker.jobCode ?? '확인 필요',
      workDays: list.map(day => Number(day.workDate.slice(8, 10))), workDayCount: list.length,
      averageDailyHours: Math.floor(minutes / list.length / 6) / 10,
      taxableWage: totalWage - nonTaxable, totalWage, nonTaxable,
      incomeTax: tax.incomeTax, localTax: tax.localTax,
      employmentInsuranceEmployee: insurance.get(month)?.employment.amount ?? 0,
      laborReportDue: nextMonthDay(month, 15),
      incomeStatementDue: dueByMonth.get(month) ?? null,
      checks,
    };
  });
}

/** 신고 자료 CSV(엑셀용, 수식 주입 막음) — 근로일은 '1·2·15' 꼴 */
export function laborReportCsv(rows: LaborReportRow[]): string {
  const header = ['근로연월', '성명', '주민등록번호', '직종부호', '근로일자', '근로일수', '일평균근로시간', '보수총액(과세)', '임금총액', '비과세', '소득세', '지방소득세', '고용보험(근로자)', '근로내용확인신고 기한', '지급명세서 기한', '확인할 것'];
  const lines = rows.map(row => [row.month, row.name, row.residentNumber, row.jobCode, row.workDays.join('·'), row.workDayCount, row.averageDailyHours, row.taxableWage, row.totalWage, row.nonTaxable, row.incomeTax, row.localTax, row.employmentInsuranceEmployee, row.laborReportDue, row.incomeStatementDue ?? '지급 뒤 정해져요', row.checks.join(' / ')].map(csvCell).join(','));
  return [header.map(csvCell).join(','), ...lines].join('\r\n');
}

// ── 단기 근로계약서 필수 항목 ────────────────────────────────────────────

/** facility_staff.terms_snapshot(20261014150000 snapshot_my_gig_terms)과 같은 모양 + 아직 없는 칸 */
export type GigTermsSnapshot = {
  facilityName?: string | null; facilityAddress?: string | null;
  payBasis?: string | null; payRate?: number | null;
  startTime?: string | null; endTime?: string | null; breakMinutes?: number | null; workWeekdays?: number[] | null;
  contractStart?: string | null; contractEnd?: string | null;
  role?: string | null; workDescription?: string | null;
  payMethod?: string | null; payDay?: string | null;
  holidayRule?: string | null; annualLeaveRule?: string | null;
  deliveredAt?: string | null; employerSignedAt?: string | null; acceptedAt?: string | null;
};
export type ContractItemCheck = { item: string; law: string; status: 'ok' | 'missing'; field: string };

/**
 * 근로기준법 제17조①②·시행령 제8조, 기간제법 제17조(기간제·단시간) 필수 항목을 칸 하나씩 본다.
 * '서면(전자문서 포함) 교부' 는 근무자에게 건넨 기록(deliveredAt)으로만 본다.
 */
export function checkGigContractTerms(terms: GigTermsSnapshot): ContractItemCheck[] {
  // 공백만 든 글자·빈 배열·0 이하 시급은 빈칸으로 본다(2판 GIG-LAW — 공백 6칸으로 12/12 충족이 나오던 것)
  const has = (value: unknown): boolean => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim() !== '';
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0;
    if (Array.isArray(value)) return value.some(has);
    return true;
  };
  const items: Array<[string, string, unknown, string]> = [
    ['임금(구성·계산 방법)', '근로기준법 제17조①1호·②', has(terms.payBasis) && has(terms.payRate) && Number(terms.payRate) > 0, 'payBasis·payRate'],
    ['임금 지급 방법', '근로기준법 제17조①1호·②', terms.payMethod, 'payMethod'],
    ['임금 지급일', '근로기준법 제43조②·기간제법 제17조3호', terms.payDay, 'payDay'],
    ['소정근로시간', '근로기준법 제17조①2호·②', has(terms.startTime) && has(terms.endTime), 'startTime·endTime'],
    ['휴게시간', '기간제법 제17조2호', has(terms.breakMinutes), 'breakMinutes'],
    ['근로일', '기간제법 제17조6호(단시간)', terms.workWeekdays, 'workWeekdays'],
    ['근로계약기간', '기간제법 제17조1호', has(terms.contractStart) && has(terms.contractEnd), 'contractStart·contractEnd'],
    ['휴일(주휴)', '근로기준법 제17조①3호·제55조', terms.holidayRule, 'holidayRule'],
    ['연차 유급휴가', '근로기준법 제17조①4호·제60조', terms.annualLeaveRule, 'annualLeaveRule'],
    ['취업 장소', '근로기준법 시행령 제8조1호', terms.facilityAddress, 'facilityAddress'],
    ['종사 업무', '근로기준법 시행령 제8조1호', has(terms.workDescription) || has(terms.role), 'workDescription·role'],
    ['서면(전자문서) 교부', '근로기준법 제17조②·기간제법 제17조', terms.deliveredAt, 'deliveredAt'],
  ];
  return items.map(([item, law, value, field]) => ({ item, law, field, status: (typeof value === 'boolean' ? value : has(value)) ? 'ok' : 'missing' }));
}
