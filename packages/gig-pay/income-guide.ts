// 잇닿 공정 규칙 5 — 3.3%(사업소득)와 일용근로(근로소득)·4대보험을 자동으로 가르고 공제액을 계산한다 (순수 함수)
// 근거(국가법령정보센터, 2026-12-20 확인한 시행판):
//   소득세법 [시행 2026.7.1. 법률 제21221호] 제14조 제3항 제2호(일용근로자 분리과세), 제47조 제2항(일용근로자 공제 1일 15만원),
//     제59조 제3항(일용근로 산출세액의 100분의 55 공제), 제129조 제1항 제3호(원천징수대상 사업소득 100분의 3),
//     제129조 제1항 제4호(일용근로 100분의 6), 제86조 제1호(원천징수세액 1천원 미만 소액부징수 — 대통령령으로 정하는 사업소득은 제외)
//   고용보험료징수법 [시행 2026.10.8.] 제13조 제2항(근로자는 실업급여 보험료율의 2분의 1), 같은 법 시행령 [시행 2025.12.23.] 제12조(실업급여 1천분의 18)
//   국민연금법 시행령 [시행 2026.1.1.] 제2조 제1호 나목(1개월 이상 계속 + 월 8일 이상 또는 월 60시간 이상이면 일용근로자도 사업장가입)
//   제품 규칙(보고.md 110행): 계속 근무 '30일 초과'(31일째부터)일 때만 가입 안내. 30일째는 안내하지 않는다.
//   4대보험 사업장가입 안내는 근로자(일용근로)로 계산할 때만 한다. 프리랜서·시간·장소 자율(business)이면 안내하지 않는다.
//   국민건강보험법 [시행 2026.11.27.] 제6조 제2항 제1호(고용 기간 1개월 미만 일용근로자는 직장가입자 제외)
// 지방소득세(소득세의 10%)와 10원 미만 버림은 이 앱의 기존 3.3% 계산(apps/admin-web/lib/withholding.ts)과 같은 방식이다.
// 근로자인지(근로기준법 제2조 제1항 제1호)는 사람이 정한다. 이 함수는 '시간·장소를 사업장이 정했는지'로 신호만 준다.

export const DAILY_WAGE_DEDUCTION = 150_000;
export const DAILY_WAGE_TAX_RATE = 0.06;
export const DAILY_WAGE_TAX_CREDIT = 0.55;
export const BUSINESS_TAX_RATE = 0.03;
export const EMPLOYMENT_INSURANCE_WORKER_RATE = 0.009;
export const SMALL_TAX_EXEMPTION = 1_000;
/** 계속 근무가 이 일수를 '넘어야'(초과) 국민연금·건강보험 사업장가입 안내를 한다 */
export const CONTINUOUS_DAYS_OVER = 30;

export type IncomeGuideInput = {
  /** 이번 지급에 든 날짜별 지급액(원) — 같은 사업장 */
  dailyPays: number[];
  /** 사업장이 근무 시간·장소를 정했는지(공고로 정했으면 true) */
  facilitySetsTimeAndPlace: boolean;
  /** 사업장이 고른 계약 형태 */
  contract: 'employee' | 'freelance';
  /** 같은 사업장에서 이번 달 근무일 수·근무 시간, 계속 일한 기간(일) — 4대보험 안내용 */
  monthWorkDays: number;
  monthWorkHours: number;
  continuousDays: number;
};

export type Deduction = { incomeTax: number; localTax: number; employmentInsurance: number; total: number; net: number };

export type IncomeGuide = {
  kind: 'daily_wage' | 'business' | 'check_needed';
  gross: number;
  dailyWage: Deduction;
  business: Deduction;
  /** kind 에 맞는 공제(check_needed 면 일용근로 기준 — 근로자에게 불리하지 않은 쪽) */
  applied: Deduction;
  pension: 'not_applicable' | 'enroll';
  health: 'not_applicable' | 'enroll_check';
  /** 근로 구분·실수령·3.3% 차액을 한눈에 보여 주는 판정 한 줄(105자 이내) */
  headline: string;
  lines: string[];
};

const floor10 = (value: number) => Math.floor(value / 10) * 10;
const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const sane = (values: number[]) => values.filter(v => Number.isFinite(v) && v > 0).map(v => Math.round(v));

/** 일용근로 원천징수: 날마다 (일급 − 15만원) × 6% × (1 − 55%) 를 더한 뒤 10원 미만 버림. 합이 1천원 미만이면 0(소액부징수). */
export function dailyWageDeduction(dailyPays: number[]): Deduction {
  const pays = sane(dailyPays);
  const gross = pays.reduce((sum, v) => sum + v, 0);
  // 6% × (1 − 55%) = 1000분의 27. 부동소수 오차(50,000×0.06×0.45 = 1,349.99…)를 피하려고 정수로 센다
  const excess = pays.reduce((sum, v) => sum + Math.max(0, v - DAILY_WAGE_DEDUCTION), 0);
  const computed = floor10(Math.floor((excess * 27) / 1000));
  const incomeTax = computed < SMALL_TAX_EXEMPTION ? 0 : computed;
  const localTax = floor10(Math.floor(incomeTax / 10));
  const employmentInsurance = Math.floor((gross * 9) / 1000); // 1천분의 18 의 2분의 1, 원 미만 버림(가정)
  const total = incomeTax + localTax + employmentInsurance;
  return { incomeTax, localTax, employmentInsurance, total, net: gross - total };
}

/** 사업소득 3.3%: apps/admin-web/lib/withholding.ts 와 같은 값(소득세 3% 10원 미만 버림 + 그 10%). 고용보험 없음. */
export function businessDeduction(dailyPays: number[]): Deduction {
  const gross = sane(dailyPays).reduce((sum, v) => sum + v, 0);
  const incomeTax = floor10(gross * BUSINESS_TAX_RATE);
  const localTax = floor10(incomeTax * 0.1);
  return { incomeTax, localTax, employmentInsurance: 0, total: incomeTax + localTax, net: gross - incomeTax - localTax };
}

export function incomeGuide(input: IncomeGuideInput): IncomeGuide {
  const dailyWage = dailyWageDeduction(input.dailyPays);
  const business = businessDeduction(input.dailyPays);
  const gross = dailyWage.net + dailyWage.total;
  const kind: IncomeGuide['kind'] = input.contract === 'employee' ? 'daily_wage'
    : input.facilitySetsTimeAndPlace ? 'check_needed' : 'business';
  const applied = kind === 'business' ? business : dailyWage;
  // 30일 초과(31일째부터)만. 사업소득(business)은 근로자 기준 가입 안내 대상이 아니다
  const monthLong = kind !== 'business' && input.continuousDays > CONTINUOUS_DAYS_OVER;
  const pension = monthLong && (input.monthWorkDays >= 8 || input.monthWorkHours >= 60) ? 'enroll' : 'not_applicable';
  const health = monthLong ? 'enroll_check' : 'not_applicable';
  const gap = dailyWage.net - business.net;
  const headline = kind === 'business'
    ? `프리랜서 3.3% · ${won(business.total)} 떼고 ${won(business.net)} 보내요`
    : kind === 'daily_wage'
      ? `일용근로 · ${won(dailyWage.total)} 떼고 ${won(dailyWage.net)} 보내요`
      : gap > 0
        ? `근로자로 볼 수 있어요 · 일용근로로 ${won(dailyWage.net)} (3.3%면 ${won(gap)} 덜 받아요)`
        : `근로자로 볼 수 있어요 · 일용근로로 ${won(dailyWage.net)}`;
  const lines: string[] = [];
  if (kind === 'business') lines.push(`프리랜서 계약이라 3.3% ${won(business.total)}을 떼고 ${won(business.net)}을 보내요.`);
  else {
    lines.push(`일용근로로 소득세 ${won(dailyWage.incomeTax + dailyWage.localTax)}·고용보험 ${won(dailyWage.employmentInsurance)}을 떼고 ${won(dailyWage.net)}을 보내요.`);
    if (dailyWage.incomeTax === 0) lines.push('하루 15만원까지는 소득세가 없어요(1천원 미만은 떼지 않아요).');
  }
  if (kind === 'check_needed') {
    lines.push(`근무 시간·장소를 사업장이 정해 근로자로 볼 수 있어요. ${gap > 0 ? `3.3%로 하면 근무자가 ${won(gap)} 덜 받아요.` : '일용근로로 계산해 보여 드려요.'}`);
  }
  // check_needed 는 근로자로 볼지 사람이 정하므로 단정하지 않고 조건을 붙인다
  const ifEmployee = kind === 'check_needed' ? '근로자로 본다면 ' : '';
  if (pension === 'enroll') lines.push(`${ifEmployee}같은 곳에서 30일 넘게 월 8일 또는 60시간 이상 일해 국민연금 가입 대상이에요.`);
  if (health === 'enroll_check') lines.push(`${ifEmployee}30일 넘게 일해 건강보험 직장가입 대상인지 확인해 주세요.`);
  return { kind, gross, dailyWage, business, applied, pension, health, headline, lines };
}
