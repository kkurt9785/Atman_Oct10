// Mirrored from /packages/gig-pay/minimum-wage.ts; keep both copies in sync (Vercel admin-web 빌드는 apps/admin-web 밖을 못 봄).
// 입력 칸 안내용 최저시급 — 유일한 TS 사본(돈 P0 조각 2). 저장·계산의 기준은 DB 표 private.minimum_wage_rates 하나다
// (supabase/migrations/20261223030000_money_core.sql). 거울 시험(money-core-mirror.test.ts)이 아래 표와 그 씨앗이 같은지 본다.
// 2027 값: 고용노동부 고시 제2026-60호(2026-08-05). 새 해 값은 DB 한 줄 마이그레이션과 이 표를 함께 고친다.
// 앱 사본은 없다(U-W19) — 관리자 앱은 이 파일을 직접 import 한다(lib/pay.ts · lib/db/payroll.ts).
// 그래서 관리자 앱 빌드에는 저장소의 packages/ 가 있어야 한다. 앱 폴더만 올리면 빌드가 'Module not found' 로 멈춘다(운영은 그대로).
export const MINIMUM_WAGE_RATES: Readonly<Record<number, number>> = Object.freeze({ 2026: 10320, 2027: 10700 });
const RATES = MINIMUM_WAGE_RATES;

export function wageTodayKST(now = new Date()): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function yearOf(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return parsed.getUTCFullYear();
}

// A single fixed rate for a multi-year period must meet every included year.
// Unknown years never silently inherit an older rate.
export function minimumHourlyWage(start = wageTodayKST(), end = start): number | null {
  const first = yearOf(start), last = yearOf(end);
  if (first === null || last === null || end < start) return null;
  let minimum = 0;
  for (let year = first; year <= last; year++) {
    if (!RATES[year]) return null;
    minimum = Math.max(minimum, RATES[year]);
  }
  return minimum;
}

// DB 오류 문구(guard_year_aware_minimum_wage)와 글자까지 같다. 금액은 천 단위 쉼표.
export function hourlyWageError(rate: number, start = wageTodayKST(), end = start): string | null {
  const minimum = minimumHourlyWage(start, end);
  if (minimum === null) return '근무 날짜를 확인해 주세요. 해당 기간의 최저시급 기준이 등록되지 않아 저장할 수 없어요.';
  if (!Number.isInteger(rate) || rate < minimum) return `선택한 근무 기간의 시급은 ${minimum.toLocaleString('ko-KR')}원 이상이어야 해요.`;
  return null;
}

// 밤샘(끝 ≤ 시작)은 다음 날까지 본다. 00:00 정각에 끝나는 근무는 그날 자정에 끝나므로 다음 날을 넣지 않는다(DB 저장 검사와 같음, U-X11).
export function lastWorkDate(date: string, startTime: string, endTime: string): string {
  if (yearOf(date) === null || !startTime || !endTime || endTime > startTime || /^00:00(:00(\.0+)?)?$/.test(endTime)) return date;
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

export function shiftHourlyWageError(rate: number, date: string, startTime: string, endTime: string): string | null {
  return hourlyWageError(rate, date, lastWorkDate(date, startTime, endTime));
}

// 계약 종료일이 없는 시급 계약을 검사할 끝 날: 표에 있는 마지막 해의 12/31(DB private.minimum_wage_open_contract_end 와 같음).
export function minimumWageOpenContractEnd(): string {
  return `${Math.max(...Object.keys(RATES).map(Number))}-12-31`;
}

// Staff pay settings describe current/future work, not a rewrite of past wages.
export function staffPayPeriod(start?: string | null, end?: string | null, today = wageTodayKST()) {
  const from = start && start > today ? start : today;
  return { start: from, end: end && end > from ? end : from };
}

// DB 저장 검사(guard_year_aware_minimum_wage)와 같은 기간: [max(오늘, 계약 시작), 계약 종료 — 없으면 표의 마지막 해 12/31](U-W3).
// staffPayPeriod 는 그대로 둔다 — 그 호출처(직원 급여 양식)는 단가가 그대로면 검사하지 않는 규칙(U-W4 · 조각 4)과 함께 이 함수로 옮긴다.
export function staffWageCheckPeriod(start?: string | null, end?: string | null, today = wageTodayKST()) {
  const from = start && start > today ? start : today;
  const until = end || minimumWageOpenContractEnd();
  return { start: from, end: until > from ? until : from };
}

// 직원 시급 저장 안내(DB 와 같은 허용·거절·문구): 종료일 없는 계약이 다음 해로 이어지면 그 이유를 앞뒤에 붙인다. 그 밖에는 hourlyWageError.
export function staffHourlyWageError(rate: number, start?: string | null, end?: string | null, today = wageTodayKST()): string | null {
  const period = staffWageCheckPeriod(start, end, today);
  const error = hourlyWageError(rate, period.start, period.end);
  if (!error || end || minimumHourlyWage(period.start, period.end) === null || period.end.slice(0, 4) <= period.start.slice(0, 4)) return error;
  return `계약 종료일이 없어서 ${period.end.slice(0, 4)}년에도 이어지는 계약으로 봐요. ${error} 종료일이 정해진 계약이면 종료일을 넣어 주세요.`;
}

// 표시 전용(저장·계산은 그대로, 2026-12-20 QA A-01): 근무 기간 연도의 최저시급보다 낮은 시급이면 그 기준액을,
// 아니면 null 을 돌려준다. 저장일 기준 가드를 통과한 시급이 해가 바뀐 뒤 미달이 되는 경우를 급여 화면에서 알린다.
// 기준이 등록되지 않은 연도는 판정하지 않는다(null).
export function belowMinimumHourlyWage(rate: number | null | undefined, start: string, end = start): number | null {
  if (rate == null || !Number.isFinite(rate)) return null;
  const minimum = minimumHourlyWage(start, end);
  return minimum !== null && rate < minimum ? minimum : null;
}
