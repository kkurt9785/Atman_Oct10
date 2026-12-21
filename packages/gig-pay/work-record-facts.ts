// 잇닿 공정 규칙 4 — 근무 기록 기반 신뢰 표시: 점수·비율·별점이 아니라 '사실 건수'만 (순수 함수, 2판: XBIZ-B)
// 양쪽에 같은 원칙: 근무자 기록(완료·직전 취소·무단결근)과 사업장 기록(직전 취소·지급 지연)을 함께 센다.
// 원칙:
//   - 사업장 사정 취소는 근무자 기록에 넣지 않는다. 근무자 사정 취소도 사업장 기록에 넣지 않는다.
//   - 최근 N일(기본 90일)만 센다. 기간은 KST 날짜로 가른다: 오늘(KST)을 포함해 N일 = [오늘 − (N−1), 오늘].
//   - 완료가 3건 미만이면 '아직 기록이 적어요' — 0건을 '나쁨'으로 보이지 않게.
//   - 퍼센트·순위·별점을 만들지 않는다(작은 표본에서 1건이 20%p 로 보이는 왜곡을 막는다).
//   - 취소 시각을 모르면(기록 없음·형식 오류) 직전 취소로 단정하지 않는다. '시각 모름'으로 따로 세고 한 줄에는 넣지 않는다.
// 2판에서 고친 것(검증 X-BIZ-v1·v2 반려): cancelledAt 이 없을 때 0시간으로 보아 직전 취소로 세던 것,
//   사업장 집계를 UTC 자정으로 잘라 KST 날짜가 9시간 밀리던 것(다음 날 아침 근무가 들어가고 90번째 날 아침 근무가 빠짐).
// 근거: 개인정보 보호법 제15조 제1항(수집·이용), 제17조(제3자 제공) — 사업장에 근무자 기록을 보여 주려면
//       지원할 때 받는 동의가 필요하다는 것은 가정(보고서 참고). 이 파일은 계산만 한다.

export const FACTS_WINDOW_DAYS = 90;
export const LATE_CANCEL_HOURS = 24;
export const LATE_ARRIVAL_GRACE_MINUTES = 10;
export const MIN_COMPLETED_FOR_FACTS = 3;

export type AssignmentRecord = {
  /** ISO 8601 예정 시작 */
  startAt: string;
  status: 'completed' | 'no_show' | 'worker_cancelled' | 'facility_cancelled';
  /** 취소 시각(취소일 때). 모르면 null — 직전 취소로 세지 않는다 */
  cancelledAt?: string | null;
  /** 실제 출근 시각(완료일 때) */
  checkInAt?: string | null;
};

export type PayoutRecord = {
  /** 마지막 근무일 KST */
  workEndDate: string;
  /** 지급 예정일 — 없으면 근무 끝 + 14일 */
  dueDate: string;
  /** 지급 완료 날짜 KST — 아직이면 null */
  paidDate: string | null;
};

export type WorkerFacts = {
  completed: number; lateArrivals: number; lateCancels: number; earlyCancels: number; noShows: number;
  /** 취소 시각을 몰라 직전인지 가를 수 없는 본인 취소 — 한 줄에 넣지 않는다 */
  cancelTimeUnknown: number;
  /** 사업장 사정으로 취소된 근무 — 근무자 기록이 아니라 참고로만 센다 */
  cancelledByFacility: number;
  enoughRecords: boolean;
  line: string;
};

export type FacilityFacts = {
  confirmed: number; lateCancels: number; cancelTimeUnknown: number;
  paidOnTime: number; paidLate: number; overdueUnpaid: number;
  /** 근무 끝 → 지급까지 걸린 날의 가운데 값. 지급 기록이 없으면 null */
  medianDaysToPay: number | null;
  line: string;
};

const DAY = 86_400_000;
const KST = 9 * 3_600_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 'YYYY-MM-DD' 이면서 실제로 있는 날짜인지(2027-02-29 같은 없는 날짜는 false — 다음 달로 넘기지 않는다) */
const validDate = (date: string | null | undefined): date is string => {
  if (!date || !DATE.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
};
// 시각은 날짜·시각·시간대가 모두 있는 ISO 만 받는다(DB TIMESTAMPTZ 의 4~6자리 소수초 포함).
// 없는 날짜(2027-02-29)를 Date.parse 가 다음 날로 고치거나 날짜만 있는 값('2027-03-01')을 0시로 보는 것을 막는다 — 그런 값은 '시각 모름'(2판 검증 반례)
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
const instant = (iso: string | null | undefined) => {
  const m = ISO_INSTANT.exec(iso ?? '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const ms = Date.parse(iso as string);
  return Number.isFinite(ms) ? ms : null;
};
/** ISO 시각 → KST 날짜 'YYYY-MM-DD' */
export const kstDateOf = (ms: number) => new Date(ms + KST).toISOString().slice(0, 10);
function dateNumber(date: string) {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!DATE.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw new Error(`없는 날짜예요: ${date}`);
  return ms / DAY;
}
const shiftDate = (date: string, days: number) => new Date((dateNumber(date) + days) * DAY).toISOString().slice(0, 10);
/** 오늘(KST)을 포함한 최근 N일의 첫날 */
export const windowStart = (today: string, days: number) => shiftDate(today, -(days - 1));

/** 취소가 시작보다 몇 시간 앞이었는지. 취소 시각을 모르면 null */
const hoursBefore = (cancelledAt: string | null | undefined, startAt: string) => {
  const cancel = instant(cancelledAt);
  const start = instant(startAt);
  return cancel === null || start === null ? null : (start - cancel) / 3_600_000;
};
/** 기간을 가를 기준 시각: 취소는 취소한 때(모르면 예정 시작), 나머지는 예정 시작 */
const anchor = (record: AssignmentRecord) => {
  const cancelled = record.status === 'worker_cancelled' || record.status === 'facility_cancelled';
  return (cancelled ? instant(record.cancelledAt) : null) ?? instant(record.startAt);
};

type Window = { from: string; to: string; nowMs: number };
const inWindow = (ms: number | null, w: Window) => {
  if (ms === null || ms > w.nowMs) return false;
  const date = kstDateOf(ms);
  return date >= w.from && date <= w.to;
};

export function workerFacts(records: AssignmentRecord[], nowIso: string, windowDays = FACTS_WINDOW_DAYS): WorkerFacts {
  const nowMs = instant(nowIso);
  if (nowMs === null) throw new Error('지금 시각 형식이 맞지 않아요');
  const today = kstDateOf(nowMs);
  const w: Window = { from: windowStart(today, windowDays), to: today, nowMs };
  const facts = { completed: 0, lateArrivals: 0, lateCancels: 0, earlyCancels: 0, noShows: 0, cancelTimeUnknown: 0, cancelledByFacility: 0 };
  for (const record of records) {
    if (!inWindow(anchor(record), w)) continue;
    if (record.status === 'completed') {
      facts.completed++;
      const checkIn = instant(record.checkInAt);
      const start = instant(record.startAt);
      if (checkIn !== null && start !== null && (checkIn - start) / 60_000 > LATE_ARRIVAL_GRACE_MINUTES) facts.lateArrivals++;
    } else if (record.status === 'no_show') facts.noShows++;
    else if (record.status === 'facility_cancelled') facts.cancelledByFacility++;
    else {
      const hours = hoursBefore(record.cancelledAt, record.startAt);
      if (hours === null) facts.cancelTimeUnknown++;
      else if (hours < LATE_CANCEL_HOURS) facts.lateCancels++;
      else facts.earlyCancels++;
    }
  }
  const enoughRecords = facts.completed >= MIN_COMPLETED_FOR_FACTS;
  const line = enoughRecords
    ? `최근 ${windowDays}일 · 근무 ${facts.completed}건 완료 · 직전 취소 ${facts.lateCancels}건 · 무단결근 ${facts.noShows}건`
    : `아직 기록이 적어요 · 최근 ${windowDays}일 근무 ${facts.completed}건 완료`;
  return { ...facts, enoughRecords, line };
}

/** today 는 KST 날짜 'YYYY-MM-DD'. 오늘 KST 하루 끝까지의 기록을 센다 */
export function facilityFacts(assignments: AssignmentRecord[], payouts: PayoutRecord[], today: string, windowDays = FACTS_WINDOW_DAYS): FacilityFacts {
  const nowMs = (dateNumber(today) + 1) * DAY - KST - 1; // KST 오늘 23:59:59.999
  const w: Window = { from: windowStart(today, windowDays), to: today, nowMs };
  let confirmed = 0, lateCancels = 0, cancelTimeUnknown = 0;
  for (const record of assignments) {
    if (!inWindow(anchor(record), w)) continue;
    confirmed++;
    if (record.status !== 'facility_cancelled') continue;
    const hours = hoursBefore(record.cancelledAt, record.startAt);
    if (hours === null) cancelTimeUnknown++;
    else if (hours < LATE_CANCEL_HOURS) lateCancels++;
  }
  let paidOnTime = 0, paidLate = 0, overdueUnpaid = 0;
  const waits: number[] = [];
  for (const payout of payouts) {
    if (!validDate(payout.workEndDate) || payout.workEndDate < w.from || payout.workEndDate > w.to) continue;
    if (!validDate(payout.dueDate) || (payout.paidDate && !validDate(payout.paidDate))) continue; // 없는 날짜는 지어내지 않고 뺀다
    if (payout.paidDate) {
      if (payout.paidDate <= payout.dueDate) paidOnTime++; else paidLate++;
      waits.push(Math.max(0, dateNumber(payout.paidDate) - dateNumber(payout.workEndDate)));
    } else if (today > payout.dueDate) overdueUnpaid++;
  }
  waits.sort((a, b) => a - b);
  const medianDaysToPay = waits.length === 0 ? null
    : waits.length % 2 ? waits[(waits.length - 1) / 2] : Math.round((waits[waits.length / 2 - 1] + waits[waits.length / 2]) / 2);
  const paid = paidOnTime + paidLate;
  const parts = [`최근 ${windowDays}일 · 확정 근무 ${confirmed}건 · 직전 취소 ${lateCancels}건`];
  parts.push(paid + overdueUnpaid === 0 ? '지급 기록 없음' : `지급 ${paid}건 중 늦은 지급 ${paidLate}건${overdueUnpaid ? ` · 지금 늦은 지급 ${overdueUnpaid}건` : ''}`);
  if (medianDaysToPay !== null) parts.push(`보통 근무 뒤 ${medianDaysToPay}일 안에 지급`);
  return { confirmed, lateCancels, cancelTimeUnknown, paidOnTime, paidLate, overdueUnpaid, medianDaysToPay, line: parts.join(' · ') };
}
