// 잇닿 공정 규칙 3 — 지급 예정일·실지급 추적과 늦으면 자동 안내 (순수 함수, 2판: XBIZ-B)
// 근거: 근로기준법 제36조(퇴직 시 14일 안 금품 청산, 합의로 연장 가능), 제37조 제1항 제1호(14일이 되는 날까지 주지 않으면
//       그다음 날부터 지연이자), 같은 법 시행령 제17조(연 100분의 20), 제43조 제2항(정한 날 지급).
// 가정: ① 단기 근무(그날 끝나는 근무)는 근무가 끝난 날을 '퇴직'으로 보고 14일 기한을 센다.
//       ② 근무자와 합의해 예정일을 14일 뒤로 늦춰도 지연이자 기산일은 '근무 끝 + 14일'의 다음 날로 둔다(제37조 제1항 문언).
// 2판에서 고친 것(검증 X-BIZ-v1·v2 반려):
//   - 예정일이 법정 기한보다 늦을 때, 예정일 전·당일에도 법정 기한 다음 날 안내(양쪽)와 지연이자를 계산한다(전에는 0원·안내 없음).
//   - 안내 키에 지급 건 id 와 받는 쪽을 넣는다: notification_outbox.dedupe_key 가 테이블 전체에서 UNIQUE 라서
//     (20260710231000_p0_shift_attendance_settlement.sql:18) 다른 지급 건·다른 수신자와 겹치면 안 된다.
// 날짜는 모두 KST 'YYYY-MM-DD'. 지급 시각(paidAt)은 ISO 를 KST 날짜로 바꿔 비교한다(calculation.ts payoutDateKST 와 같은 방식).

export const LEGAL_SETTLEMENT_DAYS = 14;
export const DELAY_INTEREST_RATE = 0.2;

export type PayoutTrackInput = {
  /** 지급 건 id(gig_payouts.id) — 안내 키를 지급 건마다 다르게 만든다 */
  payoutId: string;
  /** 마지막 근무일(KST) */
  workEndDate: string;
  /** 사업장이 정한 지급 예정일(gig_payouts.pay_at). 없으면 null */
  payAt: string | null;
  /** 실제 지급 완료 시각(gig_payouts.paid_at) */
  paidAt: string | null;
  status: 'scheduled' | 'paid' | 'cancelled';
  amount: number;
  /** 오늘(KST) */
  today: string;
};

export type PayoutNotice = { to: 'facility' | 'worker'; key: string; text: string };

export type PayoutTrack = {
  /** paid_date_unknown: 지급 완료인데 지급 시각이 없음 — 미지급으로 단정하지 않고 안내·이자를 내지 않는다 */
  stage: 'cancelled' | 'upcoming' | 'due_today' | 'late' | 'paid_on_time' | 'paid_late' | 'paid_date_unknown';
  /** 지급해야 하는 날 = 예정일, 예정일이 없으면 법정 기한 */
  dueDate: string;
  /** 근무 끝 + 14일 */
  legalDueDate: string;
  /** 예정일이 법정 기한보다 늦으면 true — 근무자 합의가 있어야 한다(제36조 단서) */
  needsAgreement: boolean;
  /** 법정 기한이 지났는지(지급했으면 지급일 기준, 아니면 오늘 기준) */
  pastLegalDue: boolean;
  /** 예정일 기준 늦은 날 수(지급했으면 지급일 기준, 아니면 오늘 기준) */
  daysLate: number;
  /** 법정 기한 다음 날부터 센 지연이자(원, 1원 미만 버림). 지급 전이면 오늘까지. 예정일을 늦춰 합의했어도 센다(가정 ②) */
  delayInterest: number;
  notices: PayoutNotice[];
};

const DAY = 86_400_000;
function dayNumber(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`날짜 형식이 맞지 않아요: ${date}`);
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw new Error(`없는 날짜예요: ${date}`);
  return ms / DAY;
}
export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY).toISOString().slice(0, 10);
}
/** 엄격한 ISO 시각: 날짜·시각·시간대(Z 또는 ±HH:MM)가 다 있고 없는 날짜(2/29 등)가 아니어야 한다. 아니면 null */
export function strictInstant(iso: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const check = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)));
  if (check.getUTCFullYear() !== +y || check.getUTCMonth() !== +mo - 1 || check.getUTCDate() !== +d || check.getUTCHours() !== +h || check.getUTCMinutes() !== +mi) return null;
  const ms = Date.parse(iso as string);
  return Number.isFinite(ms) ? ms : null;
}
export function kstDate(iso: string): string {
  const ms = strictInstant(iso);
  if (ms === null) throw new Error('지급 시각 형식이 맞지 않아요');
  return new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
}
const diff = (later: string, earlier: string) => dayNumber(later) - dayNumber(earlier);
const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;
const md = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;

/** 법정 기한 다음 날부터 until(포함)까지 연 20% 일할. 1원 미만 버림 */
export function delayInterest(amount: number, legalDueDate: string, until: string): number {
  const days = Math.max(0, diff(until, legalDueDate));
  if (!(amount > 0) || days === 0) return 0;
  return Math.floor((amount * DELAY_INTEREST_RATE * days) / 365);
}

/** 안내 키: 종류 · 지급 건 · 받는 쪽 · 기준 날짜. notification_outbox.dedupe_key 에 그대로 넣어도 다른 건과 겹치지 않는다 */
export function noticeKey(kind: string, payoutId: string, to: PayoutNotice['to'], date: string): string {
  return `payout.${kind}:${payoutId}:${to}:${date}`;
}

export function trackPayout(input: PayoutTrackInput): PayoutTrack {
  if (!input.payoutId || /[:\s]/.test(input.payoutId)) throw new Error('지급 건 id 가 필요해요');
  const legalDueDate = addDays(input.workEndDate, LEGAL_SETTLEMENT_DAYS);
  if (input.payAt !== null) dayNumber(input.payAt);
  dayNumber(input.today);
  const dueDate = input.payAt ?? legalDueDate;
  const needsAgreement = input.payAt !== null && input.payAt > legalDueDate;
  const amount = Number.isFinite(input.amount) && input.amount > 0 ? Math.round(input.amount) : 0;
  const key = (kind: string, to: PayoutNotice['to'], date: string) => noticeKey(kind, input.payoutId, to, date);
  const base = { dueDate, legalDueDate, needsAgreement };

  if (input.status === 'cancelled') return { ...base, stage: 'cancelled', pastLegalDue: false, daysLate: 0, delayInterest: 0, notices: [] };

  // 재도전: 지급 시각이 없을 뿐 아니라 읽을 수 없는 값(형식 오류·없는 날짜 2027-02-29 등)도 '시각 모름'으로 본다(전에는 오류로 멈추거나 다음 달로 넘김)
  if (input.status === 'paid' && strictInstant(input.paidAt) === null) return { ...base, stage: 'paid_date_unknown', pastLegalDue: false, daysLate: 0, delayInterest: 0, notices: [] };

  if (input.status === 'paid' && input.paidAt) {
    const paidDate = kstDate(input.paidAt);
    const daysLate = Math.max(0, diff(paidDate, dueDate));
    const interest = delayInterest(amount, legalDueDate, paidDate);
    const notices: PayoutNotice[] = interest > 0
      ? [{ to: 'worker', key: key('interest', 'worker', paidDate), text: `근무 끝난 날부터 14일(${md(legalDueDate)})보다 ${diff(paidDate, legalDueDate)}일 늦게 받았어요. 지연이자 ${won(interest)}을 사업장에 요청할 수 있어요.` }]
      : [];
    return { ...base, stage: daysLate > 0 ? 'paid_late' : 'paid_on_time', pastLegalDue: paidDate > legalDueDate, daysLate, delayInterest: interest, notices };
  }

  // 아직 지급 전: 예정일 기준 단계와, 법정 기한 기준 지연이자·안내를 따로 센다(예정일을 늦춰도 법정 기한 계산은 건너뛰지 않는다)
  const toDue = diff(dueDate, input.today);
  const pastLegalDue = input.today > legalDueDate;
  const interest = delayInterest(amount, legalDueDate, input.today);
  const daysLate = Math.max(0, -toDue);
  const stage: PayoutTrack['stage'] = toDue > 0 ? 'upcoming' : toDue === 0 ? 'due_today' : 'late';
  const notices: PayoutNotice[] = [];
  if (needsAgreement) notices.push({ to: 'facility', key: key('agreement', 'facility', dueDate), text: `지급 예정일(${md(dueDate)})이 근무 끝난 날부터 14일(${md(legalDueDate)})을 넘어요. 근무자와 합의한 날짜인지 확인해 주세요. 합의해도 ${md(addDays(legalDueDate, 1))}부터 지연이자(연 20%)가 붙어요.` });
  if (toDue === 1) notices.push({ to: 'facility', key: key('d-1', 'facility', dueDate), text: `내일(${md(dueDate)})이 ${won(amount)} 지급 예정일이에요.` });
  if (toDue === 0) notices.push({ to: 'facility', key: key('d0', 'facility', dueDate), text: `오늘이 ${won(amount)} 지급 예정일이에요. 보낸 뒤 '지급 완료'를 눌러 주세요.` });
  // 같은 안내를 매일 보내지 않는다: 늦은 첫날, 7일째, 법정 기한 다음 날만
  if (daysLate === 1 && dueDate !== legalDueDate) {
    notices.push({ to: 'facility', key: key('late1', 'facility', dueDate), text: `지급 예정일(${md(dueDate)})이 지났어요. ${won(amount)}을 보냈다면 '지급 완료'를 눌러 주세요.` });
    notices.push({ to: 'worker', key: key('late1', 'worker', dueDate), text: `지급 예정일(${md(dueDate)})이 지났어요. 사업장에 다시 알렸어요.` });
  }
  if (daysLate === 7) notices.push({ to: 'facility', key: key('late7', 'facility', dueDate), text: `지급이 7일 늦었어요. 근무자에게 지급 날짜를 알려 주세요.` });
  if (input.today === addDays(legalDueDate, 1)) {
    const agreed = needsAgreement ? ` 합의한 예정일(${md(dueDate)})이 아직이어도 지연이자는 붙어요.` : '';
    notices.push({ to: 'facility', key: key('legal', 'facility', legalDueDate), text: `근무가 끝난 지 14일이 지났어요. 오늘부터 지연이자(연 20%)가 붙어요.${agreed}` });
    notices.push({ to: 'worker', key: key('legal', 'worker', legalDueDate), text: `근무가 끝난 지 14일이 지났어요. 아직 받지 못했다면 고용노동부 상담(국번 없이 1350)에서 도움을 받을 수 있어요.` });
  }
  return { ...base, stage, pastLegalDue, daysLate, delayInterest: interest, notices };
}
