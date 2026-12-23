// 승인한 휴가 취소 — 사유 3개와 고를 수 있는 조건(DB cancel_approved_staff_leave 와 같은 규칙, 20261223130000).
// ① 근무자 요청·동의: 언제나
// ② 그날 실제로 근무함: 이미 시작한 휴가(시작일 ≤ 오늘)
// ③ 사업장 사정(시기 변경): 시작 전 휴가(시작일 > 오늘)만, 사유 글 5자 이상. 근로자 동의 없는 변경은 '사업 운영에 막대한 지장'이 있을 때만.
// 근거 법 조항의 항 번호는 2027-06-10 개정으로 바뀌므로 화면·주석에 적지 않는다.

export type LeaveCancelReasonCode = 'worker_request' | 'worked' | 'business';

export const LEAVE_CANCEL_REASONS: ReadonlyArray<{ code: LeaveCancelReasonCode; label: string; hint: string }> = [
  { code: 'worker_request', label: '근무자 요청·동의', hint: '근무자가 취소를 원했거나 동의했어요.' },
  { code: 'worked', label: '그날 실제로 근무함', hint: '휴가로 잡힌 날 실제로 일했어요. 이미 시작한 휴가에서만 고를 수 있어요.' },
  { code: 'business', label: '사업장 사정(시기 변경)', hint: '시작 전 휴가에서만 고를 수 있어요.' },
];

/** ③ 을 고르면 띄우는 경고. 법률 자문처럼 쓰지 않고 짧게 */
export const BUSINESS_CANCEL_WARNING = "근로자 동의 없는 취소는 '사업 운영에 막대한 지장'이 있을 때만 가능해요. 이유를 구체적으로 적어 주세요.";

export const BUSINESS_REASON_MIN = 5;
export const CANCEL_REASON_MAX = 300;

export function isLeaveCancelReason(value: unknown): value is LeaveCancelReasonCode {
  return value === 'worker_request' || value === 'worked' || value === 'business';
}

export function leaveCancelReasonLabel(code: string | null | undefined): string | null {
  return LEAVE_CANCEL_REASONS.find((reason) => reason.code === code)?.label ?? null;
}

/** 이 휴가에 고를 수 있는 사유. 날짜는 'YYYY-MM-DD'(KST) */
export function leaveCancelReasonAllowed(code: LeaveCancelReasonCode, startDate: string, today: string): boolean {
  if (code === 'worked') return startDate <= today;
  if (code === 'business') return startDate > today;
  return true;
}

/** 저장 전 확인 — 통과면 null, 아니면 안내 문장. DB 도 같은 규칙으로 한 번 더 막는다 */
export function leaveCancelInputError(input: { reasonCode: string; reason: string; startDate: string; today: string }): string | null {
  if (!isLeaveCancelReason(input.reasonCode)) return '취소 사유를 골라 주세요.';
  const reason = input.reason.trim();
  if (reason.length > CANCEL_REASON_MAX) return `취소 사유는 ${CANCEL_REASON_MAX}자까지 적을 수 있어요.`;
  if (input.reasonCode === 'worked' && !leaveCancelReasonAllowed('worked', input.startDate, input.today)) {
    return "'그날 실제로 근무함'은 이미 시작한 휴가에서만 고를 수 있어요.";
  }
  if (input.reasonCode === 'business' && !leaveCancelReasonAllowed('business', input.startDate, input.today)) {
    return "'사업장 사정'은 시작 전 휴가에서만 고를 수 있어요. 이미 시작한 휴가는 근무자 요청·동의나 그날 실제로 근무함으로 골라 주세요.";
  }
  if (input.reasonCode === 'business' && reason.length < BUSINESS_REASON_MIN) return `사업장 사정으로 취소할 때는 사유를 ${BUSINESS_REASON_MIN}자 이상 적어 주세요.`;
  return null;
}

const hours = (minutes: number) => `${Number((minutes / 60).toFixed(1)).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}시간`;

/** 취소 RPC 결과(cancel_approved_staff_leave 반환값)로 성공 문구를 만든다 — 실제로 돌려준 분에 맞춘다 */
export function leaveCancelResultMessage(result: unknown): string {
  const r = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
  const restored = Math.max(0, Number(r.restored_minutes) || 0);
  const requested = Math.max(0, Number(r.requested_minutes) || 0);
  const deducts = r.deducts_balance === true || ['annual', 'half_day', 'quarter_day', 'hourly'].includes(String(r.leave_type ?? ''));
  if (!deducts) return '휴가를 취소했어요. 병가·기타 휴가라 잔여는 그대로예요.';
  if (restored <= 0) return '휴가를 취소했어요. 돌려줄 사용 기록이 없어 잔여는 그대로예요. 직원별 남은 연차를 확인해 주세요.';
  if (r.clamped === true || (requested > 0 && restored < requested)) {
    return `휴가를 취소했어요. 잔여는 ${hours(restored)}만 돌려놨어요(휴가 ${hours(requested)} 중 — 사용 기록이 그보다 적었어요). 직원별 남은 연차를 확인해 주세요.`;
  }
  return `휴가를 취소했어요. 잔여 ${hours(restored)} 돌려놨어요.`;
}
