// 잇닿 공정 규칙 1 — 확정된 근무를 취소했을 때 돈 (순수 함수, DB·IO 없음)
// 근거: 근로기준법 제46조 제1항(사용자 귀책 휴업 → 평균임금 70% 이상), 제20조(위약 예정 금지),
//       제43조 제1항(임금 전액 지급), 제19조 제1항, 제11조 제2항·시행령 제7조 별표 1(5인 미만 일부 적용 — 가정).
// 잇닿 기준(v2): 사업장 사정으로 근무 시작 24시간 안에 취소하면 '남은 예정분'의 70%를 보상한다.
//   - 이미 일한 만큼은 언제나 100% 그대로 준다. 예정 지급액보다 많이 일했어도 깎지 않는다(제43조).
//     (v1 은 일한 만큼을 예정 지급액으로 잘라 90,000원 일한 근무자에게 82,560원만 주었다 — X-BIZ 검증 v1·v2 반려 사유)
//   - 보상 = (예정 지급액 − 일한 만큼, 0 아래로 내려가지 않음) × 70%. 남은 예정분이 없으면 보상 0원, 합계 = 일한 만큼.
//   - 근무자가 취소하거나 오지 않으면: 일하지 않은 시간은 0원, 위약금·벌금도 0원(제20조). 일한 만큼은 그대로.
// 이 파일은 계산만 한다. 지급·알림·저장은 부르는 쪽이 한다. 지금(1판)은 어느 화면·API 도 이 파일을 부르지 않는다
// — 시연(근무자 /demo·/gig/demo, 관리자 demo 4입구)의 흐름·금액은 그대로다.
// 연결할 때 주의(1판 apps/admin-web/lib/actions/shifts.ts cancelShiftAction):
//   ① 180~182행 조회에 예정 지급액(estimated_total_pay)·시급·끝 시각이 없다 → 조회에 더해야 expectedPay 를 넣을 수 있다.
//   ② 184~186행이 출근 기록이 있는 근무의 취소를 막는다 → '출근 뒤 조기 종료'(workedPay>0)는 취소 버튼이 아니라
//      퇴근·정산 쪽에서 불러야 한다. 취소 버튼으로는 출근 전 취소만 계산된다.

export const CANCELLATION_RULE_VERSION = 'itdot-cancel-2026.12-v2';

export type CancelCause = 'facility' | 'worker' | 'no_show' | 'force_majeure';

export type CancellationPolicy = {
  /** 이 시간보다 늦게(시작에 더 가깝게) 사업장이 취소하면 보상한다. 기본 24시간 */
  compensateWithinHours: number;
  /** 보상 비율. 기본 0.7(근로기준법 제46조와 같은 선) */
  rate: number;
};
export const DEFAULT_CANCELLATION_POLICY: CancellationPolicy = { compensateWithinHours: 24, rate: 0.7 };

export type CancellationInput = {
  /** 확정(사업장 수락) 여부 — 확정 전에는 근로계약이 성립하지 않았다고 보고 보상하지 않는다 */
  confirmed: boolean;
  cause: CancelCause;
  /** ISO 8601. 예정 시작 */
  scheduledStartAt: string;
  /** ISO 8601. 취소한 시각(무단결근은 예정 시작 시각을 넣는다) */
  cancelledAt: string;
  /** 예정 지급액(원, 공고의 estimated_total_pay 와 같은 값) */
  expectedPay: number;
  /** 출근 뒤 조기 종료일 때 이미 일한 만큼의 지급액(원). 출근 전 취소는 0. 예정 지급액보다 커도 그대로 쓴다 */
  workedPay?: number;
  /** 상시 5인 이상 사업장인지 — 법 하한인지 잇닿 기준인지 표시만 달라진다 */
  is5Plus: boolean;
};

export type CancellationResult = {
  /** 근무자에게 더 줄 보상(원). 일한 만큼(workedPay)은 포함하지 않는다 */
  compensation: number;
  /** 일한 만큼(깎지 않음) + 보상 */
  totalPay: number;
  /** 일한 만큼(원) — 입력 그대로(음수·NaN 은 0) */
  workedPay: number;
  /** 보상의 바탕이 된 남은 예정분(원) = max(0, 예정 − 일한 만큼) */
  remainingPay: number;
  /** 근무자에게서 떼는 돈 — 언제나 0(제20조) */
  penalty: 0;
  noticeHours: number;
  basis: 'legal_floor' | 'itdot_rule' | 'none' | 'review';
  record: 'facility_late_cancel' | 'facility_cancel' | 'worker_late_cancel' | 'worker_cancel' | 'no_show' | 'force_majeure' | 'not_confirmed';
  workerText: string;
  facilityText: string;
  ruleVersion: string;
  lawRefs: string[];
};

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const LAW_46 = '근로기준법 제46조 제1항';
const LAW_20 = '근로기준법 제20조';
const LAW_43 = '근로기준법 제43조 제1항';

function hoursBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(toIso) - Date.parse(fromIso);
  if (!Number.isFinite(ms)) throw new Error('시각 형식이 맞지 않아요');
  return ms / 3_600_000;
}

function noticeLabel(hours: number): string {
  if (hours < 1) return `${Math.max(0, Math.round(hours * 60))}분`;
  return `${Math.floor(hours)}시간`;
}

function safeMoney(value: number | undefined): number {
  return Number.isFinite(value) && (value as number) > 0 ? Math.round(value as number) : 0;
}

function workedLine(worked: number): string {
  return worked > 0 ? `일한 만큼 ${won(worked)}은 그대로 받아요. ` : '';
}

/** 보상 = 남은 예정분 × 비율을 원 단위 반올림 — 정수(BigInt)로 계산한다.
 *  (2판 검증 v1·v2 반려 사유: 46,795 × 0.7 = 32756.499999999996 → 32,756원, 83,125 × 0.7 → 58,187원으로 1원 부족.
 *   정수식 floor((잔액 × 7 + 5) / 10) 과 같다. 비율은 소수 6자리까지 십진 분수로 바꾼다: 0.7 → 7/10, 0.75 → 75/100) */
export function compensationFor(remainingPay: number, rate: number): number {
  if (!(remainingPay > 0) || !(Number.isFinite(rate) && rate > 0)) return 0;
  let den = 1;
  while (den < 1_000_000 && Math.abs(Math.round(rate * den) - rate * den) > 1e-9 * den) den *= 10;
  const num = BigInt(Math.round(rate * den));
  const d = BigInt(den);
  return Number((BigInt(Math.round(remainingPay)) * num * 2n + d) / (2n * d));
}

export function cancellationPay(input: CancellationInput, policy: CancellationPolicy = DEFAULT_CANCELLATION_POLICY): CancellationResult {
  const expected = safeMoney(input.expectedPay);
  // 일한 만큼은 예정 지급액으로 자르지 않는다(v1 반려 사유). 남은 예정분만 0 아래로 내려가지 않게 한다.
  const worked = safeMoney(input.workedPay);
  const remainingPay = Math.max(0, expected - worked);
  // 시작 전이면 양수, 시작 뒤(출근 후 조기 종료)면 0. 비교는 반올림 전 값으로 한다(23:59 전 취소가 24시간으로 올라가지 않게)
  const rawNoticeHours = Math.max(0, hoursBetween(input.cancelledAt, input.scheduledStartAt));
  const noticeHours = Math.floor(rawNoticeHours * 10) / 10;
  const base = { penalty: 0 as const, noticeHours, workedPay: worked, remainingPay, ruleVersion: CANCELLATION_RULE_VERSION };
  const workedRefs = worked > 0 ? [LAW_43] : [];

  if (!input.confirmed) {
    return { ...base, compensation: 0, totalPay: worked, basis: 'none', record: 'not_confirmed', lawRefs: workedRefs,
      workerText: `${workedLine(worked)}확정 전에 닫힌 공고라 보상 대상이 아니에요.`, facilityText: '확정 전 취소라 보상이 없어요.' };
  }

  if (input.cause === 'worker' || input.cause === 'no_show') {
    const late = rawNoticeHours < policy.compensateWithinHours;
    const record = input.cause === 'no_show' ? 'no_show' : late ? 'worker_late_cancel' : 'worker_cancel';
    return { ...base, compensation: 0, totalPay: worked, basis: 'none', record, lawRefs: [LAW_20, ...workedRefs],
      workerText: worked > 0 ? `${workedLine(worked)}위약금은 없어요.` : '일하지 않은 시간은 지급되지 않아요. 위약금은 없어요.',
      facilityText: '근무자 사정 취소예요. 위약금·벌금은 받을 수 없어요(근로기준법 제20조).' };
  }

  if (input.cause === 'force_majeure') {
    // 천재지변·정전처럼 사업장 책임이 아닌지 사람이 확인한다 — 자동으로 0 원을 확정하지 않는다. 일한 만큼은 확인과 상관없이 준다.
    return { ...base, compensation: 0, totalPay: worked, basis: 'review', record: 'force_majeure', lawRefs: [LAW_46, ...workedRefs],
      workerText: `${workedLine(worked)}사업장 책임이 아닌 사유인지 확인하고 있어요. 확인되면 결과를 알려 드려요.`,
      facilityText: '사업장 책임이 아닌 사유로 취소했어요. 사유를 적어 주세요 — 적지 않으면 사업장 사정 취소로 처리돼요.' };
  }

  // 사업장 사정
  const late = rawNoticeHours < policy.compensateWithinHours;
  if (!late) {
    return { ...base, compensation: 0, totalPay: worked, basis: 'none', record: 'facility_cancel', lawRefs: workedRefs,
      workerText: `${workedLine(worked)}근무 ${noticeLabel(rawNoticeHours)} 전에 사업장이 취소했어요. ${policy.compensateWithinHours}시간 전보다 일찍 알려 보상은 없어요.`,
      facilityText: `지금 취소하면 보상은 없어요. 시작 ${policy.compensateWithinHours}시간 안으로 들어가면 남은 예정 지급액의 ${Math.round(policy.rate * 100)}%를 보상해요.` };
  }
  const compensation = compensationFor(remainingPay, policy.rate);
  const basis = input.is5Plus ? 'legal_floor' : 'itdot_rule';
  const pct = Math.round(policy.rate * 100);
  const workerText = worked > 0
    ? compensation > 0
      ? `사업장 사정으로 일찍 끝났어요. 일한 만큼 ${won(worked)} + 남은 시간 보상 ${won(compensation)}을 받아요.`
      : `사업장 사정으로 일찍 끝났어요. 일한 만큼 ${won(worked)}을 모두 받아요. 남은 예정 시간이 없어 보상은 없어요.`
    : `사업장 사정으로 근무 ${noticeLabel(rawNoticeHours)} 전에 취소됐어요. 예정 지급액의 ${pct}%인 ${won(compensation)}을 받아요.`;
  return { ...base, compensation, totalPay: worked + compensation, basis, record: 'facility_late_cancel',
    lawRefs: [input.is5Plus ? LAW_46 : `${LAW_46}(5인 미만은 잇닿 공고 조건으로 적용)`, ...workedRefs],
    workerText,
    facilityText: compensation > 0
      ? `시작 ${policy.compensateWithinHours}시간 안의 취소라 ${won(compensation)}을 보상해야 해요.${worked > 0 ? ` 일한 만큼 ${won(worked)}은 따로 그대로 지급해요.` : ''}`
      : `남은 예정 시간이 없어 보상은 없어요. 일한 만큼 ${won(worked)}을 그대로 지급해요.` };
}
