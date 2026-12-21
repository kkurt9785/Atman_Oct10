// 단기 근로 공제·신고 규칙 묶음(연도별). 순수 값만 — 화면·DB 는 이 파일을 읽기만 한다.
// '확인' = 공개 자료로 값을 맞춰 봤음, '가정' = 조문 본문을 열어 보지 못했거나 해석이 갈림 → 세무 담당자 확인 전까지 '검토 표시'로만 쓴다.
// 2026-12-20 GIG-BIZ 작성. 해마다 1월 전에 다음 해 값을 더한다(없으면 rulesFor 가 멈춘다 — 조용히 옛 값을 쓰지 않는다).

export type RuleStatus = '확인' | '가정';
export type RuleSource = { basis: string; url: string; status: RuleStatus; checkedOn: string };

export type LaborYearRules = {
  year: number;
  /** 일용근로소득 1일 근로소득공제(원) — 소득세법 제47조② */
  dailyWageDeduction: number;
  /** 일용근로소득 원천징수 세율 — 소득세법 제129조①4호 */
  dailyTaxRate: number;
  /** 일용근로자 근로소득세액공제율(산출세액의) — 소득세법 제59조③ */
  dailyTaxCreditRate: number;
  /** 소액부징수 기준(원천징수 소득세가 이 값 미만이면 떼지 않음) — 소득세법 제86조 */
  smallAmountExemption: number;
  /** 개인지방소득세 특별징수 = 소득세 × 10% — 지방세법 제103조의13 */
  localTaxRate: number;
  /** 사업소득(인적용역) 원천징수 세율 — 소득세법 제129조①3호 */
  businessIncomeTaxRate: number;
  /** 고용보험 실업급여 근로자 부담 */
  employmentInsuranceEmployee: number;
  /** 국민연금 근로자 부담 */
  pensionEmployee: number;
  /** 건강보험 근로자 부담 */
  healthEmployee: number;
  /** 장기요양보험료 = 건강보험료 × 이 비율 */
  longTermCareOfHealth: number;
  /** 일용근로자 국민연금 사업장 가입: 월 소득 기준(원) */
  pensionMonthlyIncomeThreshold: number;
  /** 일용근로자 국민연금·건강보험: 한 달 근로일수 기준 */
  insuranceMinDaysPerMonth: number;
  /** 일용근로자 국민연금: 한 달 근로시간 기준(분) */
  pensionMinMinutesPerMonth: number;
  /** 주휴·연차 적용 하한: 1주 소정근로시간(분) — 근로기준법 제18조③ */
  weeklyHolidayMinMinutes: number;
  /** 일용근로자 판정: 같은 고용주에 계속 고용 기간(개월) 미만 — 소득세법 시행령 제20조① */
  dailyWorkerMaxMonths: number;
  sources: Record<string, RuleSource>;
};

const COMMON_SOURCES: Record<string, RuleSource> = {
  dailyWithholding: { basis: '소득세법 제47조②(1일 15만원)·제129조①4호(6%)·제59조③(55%)', url: 'https://www.law.go.kr/법령/소득세법/제47조', status: '가정', checkedOn: '2026-12-20(공개 해설 자료 일치, 조문 본문 미열람)' },
  smallAmount: { basis: '소득세법 제86조(1천원 미만 소액부징수) — 판단 단위(지급 건/일별)는 국세청 해석 확인 필요', url: 'https://www.law.go.kr/법령/소득세법/제86조', status: '가정', checkedOn: '2026-12-20' },
  businessIncome: { basis: '소득세법 제129조①3호(3%) + 지방세법(10%) · 인적용역은 소액부징수 제외로 봄', url: 'https://www.law.go.kr/법령/소득세법/제129조', status: '가정', checkedOn: '2026-12-20' },
  rounding: { basis: '국고금 관리법 제47조(세액 10원 미만 절사) · 국민연금·건강보험·장기요양 10원 미만 절사 · 고용보험 근로자분 원 미만 버림(X-BIZ 05 와 같게)', url: 'https://www.law.go.kr/법령/국고금관리법/제47조', status: '가정', checkedOn: '2026-12-20' },
  dailyWorker: { basis: '소득세법 시행령 제20조①(같은 고용주 3개월 미만 = 일용근로자)', url: 'https://www.law.go.kr/법령/소득세법시행령/제20조', status: '가정', checkedOn: '2026-12-20' },
  employment: { basis: '고용보험법 시행령 제3조(1개월 미만 일용은 시간 무관 적용) · 고용보험료 실업급여 1.8%(근로자 0.9%)', url: 'https://www.law.go.kr/법령/고용보험법시행령/제3조', status: '확인', checkedOn: '2026-12-20(요율 2026 변동 없음 — 공개 해설 자료)' },
  pensionHealthDaily: { basis: '국민연금법 시행령 제2조(1개월 이상 + 월 8일 또는 60시간 또는 220만원) · 국민건강보험법 시행령 제9조(1개월 이상 + 월 8일) — 60시간 건보 적용 여부는 가정', url: 'https://www.nps.or.kr/pnsinfo/ntpsklg/getOHAF0006M0.do', status: '가정', checkedOn: '2026-12-20' },
  weeklyHoliday: { basis: '근로기준법 제55조·시행령 제30조(1주 개근 유급휴일) · 제18조③(4주 평균 주 15시간 미만 제외)', url: 'https://www.law.go.kr/법령/근로기준법/제55조', status: '확인', checkedOn: '2026-12-20' },
  laborReport: { basis: '고용보험법 제15조·시행령 제7조(일용 근로내용확인신고, 다음 달 15일) · 소득세법 제164조(일용근로소득 지급명세서, 지급일 다음 달 말일)', url: 'https://www.law.go.kr/법령/고용보험법/제15조', status: '가정', checkedOn: '2026-12-20' },
};

export const LABOR_RULES: Readonly<Record<number, LaborYearRules>> = {
  2026: {
    year: 2026, dailyWageDeduction: 150000, dailyTaxRate: 0.06, dailyTaxCreditRate: 0.55, smallAmountExemption: 1000,
    localTaxRate: 0.1, businessIncomeTaxRate: 0.03,
    employmentInsuranceEmployee: 0.009, pensionEmployee: 0.0475, healthEmployee: 0.03595, longTermCareOfHealth: 0.1314,
    pensionMonthlyIncomeThreshold: 2200000, insuranceMinDaysPerMonth: 8, pensionMinMinutesPerMonth: 60 * 60,
    weeklyHolidayMinMinutes: 15 * 60, dailyWorkerMaxMonths: 3,
    sources: {
      ...COMMON_SOURCES,
      rates: { basis: '국민연금 9.5%(근로자 4.75%) · 건강보험 7.19%(3.595%) · 장기요양 건보료의 13.14%', url: 'https://www.korea.kr/policy/civilView.do?newsId=156780681', status: '확인', checkedOn: '2026-12-20(공개 해설·정책브리핑)' },
    },
  },
  2027: {
    year: 2027, dailyWageDeduction: 150000, dailyTaxRate: 0.06, dailyTaxCreditRate: 0.55, smallAmountExemption: 1000,
    localTaxRate: 0.1, businessIncomeTaxRate: 0.03,
    employmentInsuranceEmployee: 0.009, pensionEmployee: 0.05, healthEmployee: 0.03595, longTermCareOfHealth: 0.139,
    pensionMonthlyIncomeThreshold: 2200000, insuranceMinDaysPerMonth: 8, pensionMinMinutesPerMonth: 60 * 60,
    weeklyHolidayMinMinutes: 15 * 60, dailyWorkerMaxMonths: 3,
    sources: {
      ...COMMON_SOURCES,
      rates: { basis: '건강보험 7.19% 동결·장기요양 13.90%(2026-09-08 건정심) · 국민연금 10.0%(연금개혁 매년 +0.5%p — 가정) · 고용보험 0.9%(가정: 변동 공고 미확인)', url: 'https://www.ddaily.co.kr/page/view/2026090814390305108', status: '가정', checkedOn: '2026-12-20' },
    },
  },
};

export class MissingLaborRulesError extends Error {
  constructor(public readonly year: number) { super(`${year}년 공제 규칙이 아직 없어요. 세무 담당자 확인 뒤 규칙을 더해 주세요.`); }
}

export function laborYearOf(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`날짜 형식이 아니에요: ${date}`);
  // 달력에 없는 날(2026-02-30·2026-13-01)은 받지 않는다 — 신고 행에 없는 날이 적히지 않게(2판 GIG-LAW)
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const real = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || m > 12 || real.getUTCFullYear() !== y || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) throw new Error(`달력에 없는 날짜예요: ${date}`);
  return y;
}

export function rulesFor(dateOrYear: string | number): LaborYearRules {
  const year = typeof dateOrYear === 'number' ? dateOrYear : laborYearOf(dateOrYear);
  const rules = LABOR_RULES[year];
  if (!rules) throw new MissingLaborRulesError(year);
  return rules;
}

/** 원 미만 버림(부동소수 오차 1e-6 보정: 100,000 × 0.009 = 899.99… → 900) — 고용보험료(X-BIZ 05 와 같은 가정) */
export function floorWon(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value + 1e-6);
}

/** 10원 미만 절사(음수 없음) */
export function floorTo10(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value / 10 + 1e-6) * 10;
}
