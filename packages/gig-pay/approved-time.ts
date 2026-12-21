// 잇닿 공정 규칙 2 — 예정 밖 시간은 사람이 '인정/불인정'을 골라야 정산된다 (H2 결정의 계산 부분, 순수 함수)
// 근거: 근로기준법 제43조 제1항(임금 전액 지급), 제50조(근로시간), 제53조 제1항(연장은 당사자 합의),
//       제54조 제1항(휴게), 제56조(연장·야간 가산, 5인 이상 — 이 함수는 가산을 계산하지 않는다).
// H2 결정(out/릴리스/최종선택.md · 토론_Claude.md §4④):
//   ① 자동 버림 금지 — 예정 밖 시간은 1초라도 '고르기 전' 상태로 남긴다(분으로 반올림해 0이 되는 일 없음).
//   ② 고르기 전 승인 불가 — 예정 밖이 남아 있으면 status 'needs_decision', pay = null, canApprove = false.
//      assertApprovable() 가 지급 승인 직전에 막는다.
//   ③ 예상액은 '인정' 기준 — 고르기 전 화면에 보이는 예상액(estimatedPay)은 예정 밖을 모두 인정한 금액이다.
//   ④ 휴게는 기록(없으면 예정) 기준 — 실제 경과 시간의 경계(240·510분)로 휴게를 정하지 않는다.
//      기록이 없으면 예정 휴게(공고 예정 시간에 shift-pay.ts calcBreakMinutes 와 같은 식, 또는 넘겨 준 값)를 쓴다.
//      예정 휴게는 예정 구간 한가운데 창으로 보고 실제 일한 구간과 겹친 만큼 뺀다 — 정시 출퇴근 = 공고 금액, 더 오래 일했는데 덜 받는 일이 없다(단조).
// 반올림(H4 ② 결정, 기본값 'seconds_ceil'): 인정 시간은 원시 시각(밀리초)을 그대로 더하고, 금액에서 한 번만 원 단위로 올린다.
//   구간마다 분으로 반올림하지 않는다(v1 반려 사유: 앞뒤 30초가 각각 1분이 되어 +172원, 29초는 각각 0분이 되어 −172원).
//   'minute_round' 는 지금 앱(recorded-pay.ts calculateRecordedPay)과 같은 식 — 합친 시간을 한 번 분으로 반올림 → round(분×시급/60).
//   비교·전환용이며 H4 를 앱 2·DB 2·검증 트리거와 한 배포로 넣기 전까지 지금 금액과 맞춰 볼 때 쓴다.
// 이 파일은 계산만 한다. 지금(1판)은 어느 화면·API·DB 도 부르지 않는다 — 공개 시연의 흐름·금액은 그대로다.

export type ExtraDecision = number | 'all';
export type ExtraApproval = {
  /** 예정 시작 전 일한 시간 중 인정한 분('all' = 전부). 실제보다 크면 실제까지만 */
  earlyMinutes: ExtraDecision;
  /** 예정 종료 뒤 일한 시간 중 인정한 분('all' = 전부) */
  lateMinutes: ExtraDecision;
};

export type PayRounding = 'seconds_ceil' | 'minute_round';

export type ApprovedTimeInput = {
  scheduledStartAt: string; scheduledEndAt: string;
  checkInAt: string; checkOutAt: string;
  /** 기록된 휴게(분). null·undefined 면 예정 휴게를 쓴다 */
  breakMinutes?: number | null;
  /** 공고에 적힌 예정 휴게(분). 없으면 예정 시간에 calcBreakMinutes 식을 쓴다 */
  scheduledBreakMinutes?: number | null;
  /** null = 사업장이 아직 고르지 않음 */
  approval: ExtraApproval | null;
  hourlyWage: number;
  rounding?: PayRounding;
};

export type ApprovedTimeResult = {
  scheduledSeconds: number;
  inScheduleSeconds: number;
  earlySeconds: number;
  lateSeconds: number;
  approvedExtraSeconds: number;
  /** 아직 인정/불인정을 고르지 않은 예정 밖 초 — 0 보다 크면 승인 불가 */
  pendingSeconds: number;
  breakSource: 'recorded' | 'scheduled';
  /** 실제로 뺀 휴게(초) */
  breakSeconds: number;
  paidSeconds: number | null;
  /** 정산 금액. 고르기 전에는 null(묵시 불인정·묵시 인정 모두 없음) */
  pay: number | null;
  /** 화면에 보이는 예상액 — 고르기 전에는 '모두 인정' 금액, 고른 뒤에는 pay */
  estimatedPay: number;
  payIfAllApproved: number;
  payIfNoneApproved: number;
  status: 'ready' | 'needs_decision';
  canApprove: boolean;
  facilityText: string;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// apps/*/lib/shared/gig-pay/shift-pay.ts calcBreakMinutes 와 같은 경계(이 폴더에는 shift-pay.ts 가 없다)
function legalBreakMinutes(workedMinutes: number): number {
  if (workedMinutes >= 510) return 60;
  if (workedMinutes >= 240) return 30;
  return 0;
}

/** 휴게 기록이 없을 때 뺄 휴게(밀리초) — 예정 휴게 B 를 예정 구간 한가운데의 B 분 창으로 보고, 실제 일한 구간과 겹친 만큼만 뺀다(H2 ④).
 *  - 정시 출퇴근이면 창 전체(B)가 겹쳐 공고 예상 지급액과 같다(2판 검증 v1 반려 사유: 09:00~13:15·예정 휴게 30분을 15분만 빼 41,280원 → 38,700원).
 *  - 창 앞에 퇴근하거나 창 뒤에 출근하면 빼지 않는다. 퇴근이 1초 늦어질 때 빼는 휴게는 많아야 1초 늘어 금액이 줄지 않는다(A-17, 단조).
 *  - 창은 예정 구간 안에 있으므로 예정 밖 인정/불인정과 상관없이 같은 값이다. */
export function scheduledBreakOverlapMs(scheduledStartMs: number, scheduledEndMs: number, checkInMs: number, checkOutMs: number, scheduledBreakMinutes: number): number {
  const scheduledMs = scheduledEndMs - scheduledStartMs;
  const breakMs = Math.min(scheduledMs, Math.max(0, scheduledBreakMinutes) * MINUTE);
  if (!(breakMs > 0)) return 0;
  const windowStart = scheduledStartMs + (scheduledMs - breakMs) / 2;
  const windowEnd = windowStart + breakMs;
  return Math.max(0, Math.min(checkOutMs, scheduledEndMs, windowEnd) - Math.max(checkInMs, scheduledStartMs, windowStart));
}

function payFor(paidMs: number, wage: number, rounding: PayRounding): number {
  if (paidMs <= 0 || wage <= 0) return 0;
  if (rounding === 'minute_round') return Math.round((Math.round(paidMs / MINUTE) * wage) / 60);
  // 원시 시각 합산 후 최종 원 올림(H4 ②) — 정수로 계산해 소수 오차 없음
  const n = BigInt(Math.round(paidMs)) * BigInt(wage);
  const d = BigInt(60 * MINUTE);
  return Number((n + d - 1n) / d);
}

function decided(value: ExtraDecision, actualMs: number): number {
  if (value === 'all') return actualMs;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('인정 분은 0 이상 숫자 또는 all 이어야 해요');
  return Math.min(actualMs, value * MINUTE);
}

const fmt = (ms: number) => {
  // 1초가 안 되는 예정 밖도 '0분'으로 보이지 않게 한다(2판 검증 v1·v2 부수 사항: 앞뒤 1ms → '예정 밖 0분')
  if (ms > 0 && ms < SECOND) return '1초 미만';
  const total = Math.floor(ms / SECOND);
  const m = Math.floor(total / 60), s = total % 60;
  return s ? `${m}분 ${s}초` : `${m}분`;
};
const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;

export function approvedShiftTime(input: ApprovedTimeInput): ApprovedTimeResult {
  const ss = Date.parse(input.scheduledStartAt), se = Date.parse(input.scheduledEndAt);
  const ci = Date.parse(input.checkInAt), co = Date.parse(input.checkOutAt);
  if (![ss, se, ci, co].every(Number.isFinite) || se <= ss || co < ci) throw new Error('예정·출퇴근 시각을 확인해 주세요');
  const rounding = input.rounding ?? 'seconds_ceil';
  const wage = Number.isSafeInteger(input.hourlyWage) && input.hourlyWage > 0 ? input.hourlyWage : 0;

  const scheduledMs = se - ss;
  const inScheduleMs = Math.max(0, Math.min(co, se) - Math.max(ci, ss));
  const earlyMs = Math.max(0, Math.min(co, ss) - ci);
  const lateMs = Math.max(0, co - Math.max(ci, se));

  const recorded = input.breakMinutes != null && Number.isFinite(Number(input.breakMinutes));
  const scheduledBreak = input.scheduledBreakMinutes != null && Number.isFinite(Number(input.scheduledBreakMinutes))
    ? Math.max(0, Number(input.scheduledBreakMinutes))
    : legalBreakMinutes(Math.floor(scheduledMs / MINUTE));
  const scheduledDeductMs = recorded ? 0 : scheduledBreakOverlapMs(ss, se, ci, co, scheduledBreak);
  const breakFor = (spanMs: number) => recorded
    ? Math.min(spanMs, Math.max(0, Number(input.breakMinutes)) * MINUTE)
    : Math.min(spanMs, scheduledDeductMs);
  const paidFor = (spanMs: number) => spanMs - breakFor(spanMs);

  const pendingMs = input.approval ? 0 : earlyMs + lateMs;
  const approvedMs = input.approval ? decided(input.approval.earlyMinutes, earlyMs) + decided(input.approval.lateMinutes, lateMs) : 0;

  const allSpan = inScheduleMs + earlyMs + lateMs;
  const payIfAllApproved = payFor(paidFor(allSpan), wage, rounding);
  const payIfNoneApproved = payFor(paidFor(inScheduleMs), wage, rounding);
  const status = pendingMs > 0 ? 'needs_decision' : 'ready';
  const span = inScheduleMs + approvedMs;
  const paidMs = status === 'ready' ? paidFor(span) : null;
  const pay = paidMs == null ? null : payFor(paidMs, wage, rounding);
  const shownSpan = status === 'ready' ? span : allSpan;

  const extraMs = earlyMs + lateMs;
  const facilityText = status === 'needs_decision'
    ? `예정 밖 ${fmt(extraMs)}(일찍 ${fmt(earlyMs)}·늦게 ${fmt(lateMs)})을 인정할지 골라 주세요. 고르기 전에는 지급을 승인할 수 없어요. 모두 인정 ${won(payIfAllApproved)} · 인정 안 함 ${won(payIfNoneApproved)}.`
    : extraMs > 0 ? `예정 밖 ${fmt(extraMs)} 중 ${fmt(approvedMs)}을 인정했어요.` : '예정 안에서 일했어요.';

  return {
    scheduledSeconds: scheduledMs / SECOND, inScheduleSeconds: inScheduleMs / SECOND,
    earlySeconds: earlyMs / SECOND, lateSeconds: lateMs / SECOND,
    approvedExtraSeconds: approvedMs / SECOND, pendingSeconds: pendingMs / SECOND,
    breakSource: recorded ? 'recorded' : 'scheduled', breakSeconds: breakFor(shownSpan) / SECOND,
    paidSeconds: paidMs == null ? null : paidMs / SECOND, pay,
    estimatedPay: pay ?? payIfAllApproved, payIfAllApproved, payIfNoneApproved,
    status, canApprove: status === 'ready', facilityText,
  };
}

/** 지급 승인 직전에 부른다 — 예정 밖을 고르기 전이면 막는다(H2 ②). */
export function assertApprovable(result: Pick<ApprovedTimeResult, 'status' | 'pendingSeconds'>): void {
  if (result.status !== 'ready' || result.pendingSeconds > 0) {
    throw new Error('예정 밖 시간을 인정할지 먼저 골라 주세요');
  }
}
