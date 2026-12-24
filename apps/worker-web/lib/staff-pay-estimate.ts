import type { SupabaseClient } from '@supabase/supabase-js';
import { workerQuery, type WorkerRead } from './worker-account';
import { getMyWorkerId } from './my-pay';

// 직원(월급·시급·일급)의 이번 달 급여 표시 도우미(돈 P0 조각 5).
// 금액·분·구간·최저임금 비교·확정 여부는 모두 DB 함수 public.my_staff_month_pay(p_month) 한 곳에서 계산한다.
// 앱은 급여를 계산하지 않고(단가 곱셈·반올림 없음) DB가 돌려준 결과만 검증·표시한다.

export type StaffPayBasis = 'monthly' | 'hourly' | 'daily';

export type StaffPayBlockerCode =
  | 'not_staff'
  | 'no_contract'
  | 'config_required'
  | 'initial_unconfirmed'
  | 'open_attendance'
  | 'below_minimum'
  | 'needs_final_gross';

export type StaffPayBlocker = {
  code: StaffPayBlockerCode | (string & {});
  detail?: unknown;
};

export type StaffPaySegment = {
  basis: StaffPayBasis;
  rate: number;
  from: string | null;
  to: string | null;
  minutes: number;
  days: number;
  amount: number | null;
};

export type StaffPayBelowMinimum = {
  workDate: string | null;
  rate: number;
  reference: number;
  minutes: number;
  shortfall: number;
};

export type StaffPayStored = {
  grossAmount: number;
  netAmount: number | null;
  workedMinutes: number;
  workedDays: number;
  status: string;
  hasCalcDetail: boolean;
};

export type StaffPayCardData = {
  staffId: string;
  facilityName: string;
  contractStart: string | null;
  contractEnd: string | null;
  state: 'draft' | 'frozen';
  approvable: boolean;
  blockers: StaffPayBlocker[];
  gross: number | null;
  minutes: number;
  days: number;
  segments: StaffPaySegment[];
  belowMinimum: StaffPayBelowMinimum[];
  shortfallTotal: number;
  excludedCount: number;
  openCount: number;
  breakExceedsCount: number;
  breakExceedsDates?: string[];
  outsideContractCount: number;
  outsideContractDates?: string[];
  unknownYear: boolean;
  stored: StaffPayStored | null;
  afterFreezeDiff: number | null;
  /** 유급휴가(연차·반차·반반차·시간차)·무급 휴가(병가·기타). 옛 DB·연차수당 전에 확정된 달은 0 (2026-12-23) */
  leave?: StaffPayLeave;
  /** 쉰 공휴일 유급분(시급·일급). 총액에 들어 있다. 옛 DB·계산 전에 확정된 달은 0 (2026-12-24) */
  holiday?: StaffPayHoliday;
  /** 사업장 상시 5인 이상 여부(my_staff_month_pay.facility_is_5plus). false 면 '사업장이 정한 유급휴가'. 모르면 null */
  facilityIs5Plus?: boolean | null;
};

export type StaffPayLeaveLine = {
  workDate: string;
  leaveType: 'annual' | 'half_day' | 'quarter_day' | 'hourly' | 'sick' | 'other';
  halfDayPeriod: 'am' | 'pm' | null;
  paid: boolean;
  minutes: number;
  amount: number | null;
};

export type StaffPayLeave = {
  paidMinutes: number;
  /** DB 가 준 유급휴가 금액. 총액(gross)에 이미 들어 있다. 총액이 미정이면 null */
  amount: number | null;
  unpaidMinutes: number;
  /** 연차수당 계산 전에 확정된 달인데 지금 계산엔 유급휴가가 있으면 그 금액(표시만) */
  notInFrozen: number | null;
  lines: StaffPayLeaveLine[];
  /** 12/23 전에 승인된 옛 휴가 분(종일 8시간 고정 기록) — 금액에 넣지 않는다 */
  legacyMinutes?: number;
};

export type StaffPayHoliday = {
  minutes: number;
  amount: number | null;
  /** 공휴일 유급 계산 전에 확정된 달인데 지금 계산엔 있으면 그 금액(표시만) */
  notInFrozen: number | null;
  days: { workDate: string; name: string }[];
};

/** 휴가 분: 소수일 수 있다(390분 날 반반차 97.5분). 금액만 정수. */
function nonNegMinutes(value: unknown, field: string, fallback?: number): number {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`Invalid ${field} in my_staff_month_pay`);
  return value;
}

const LEAVE_TYPES: readonly StaffPayLeaveLine['leaveType'][] = ['annual', 'half_day', 'quarter_day', 'hourly', 'sick', 'other'];

/** 휴가 칸이 없으면(옛 DB·v1 확정 달) 휴가 0. 있는데 모양이 틀리면 멈춘다(돈 표시라 조용히 버리지 않음). */
export function parseStaffPayLeave(payload: Record<string, unknown>, gross: number | null): StaffPayLeave {
  const paidMinutes = nonNegMinutes(payload.leave_minutes, 'leave_minutes', 0);
  const unpaidMinutes = nonNegMinutes(payload.unpaid_leave_minutes, 'unpaid_leave_minutes', 0);
  const legacyMinutes = nonNegMinutes(payload.legacy_leave_minutes, 'legacy_leave_minutes', 0);
  const amount = payload.leave_amount === undefined
    ? (gross === null ? null : 0)
    : requireNullableNonNegInt(payload.leave_amount, 'leave_amount');
  const notInFrozen = payload.leave_not_in_frozen === undefined
    ? null
    : requireNullableNonNegInt(payload.leave_not_in_frozen, 'leave_not_in_frozen');
  const rawLines = payload.leave_lines ?? [];
  if (!Array.isArray(rawLines)) throw new Error('Invalid leave_lines in my_staff_month_pay');
  const lines: StaffPayLeaveLine[] = rawLines.map((item) => {
    if (!isRecord(item)) throw new Error('Invalid leave_lines item in my_staff_month_pay');
    const workDate = asString(item.work_date);
    const leaveType = typeof item.leave_type === 'string' && (LEAVE_TYPES as readonly string[]).includes(item.leave_type)
      ? (item.leave_type as StaffPayLeaveLine['leaveType']) : null;
    if (!workDate || !leaveType || typeof item.paid !== 'boolean') throw new Error('Invalid leave_lines item in my_staff_month_pay');
    const period = item.half_day_period === 'am' || item.half_day_period === 'pm' ? item.half_day_period : null;
    return {
      workDate, leaveType, halfDayPeriod: period, paid: item.paid,
      minutes: nonNegMinutes(item.minutes, 'leave_lines.minutes'),
      amount: item.amount === undefined ? null : requireNullableNonNegInt(item.amount, 'leave_lines.amount'),
    };
  });
  return { paidMinutes, amount, unpaidMinutes, notInFrozen, lines, legacyMinutes };
}

/** 공휴일 칸이 없으면 0. 있는데 모양이 틀리면 멈춘다 */
export function parseStaffPayHoliday(payload: Record<string, unknown>, gross: number | null): StaffPayHoliday {
  const rawLines = payload.holiday_lines ?? [];
  if (!Array.isArray(rawLines)) throw new Error('Invalid holiday_lines in my_staff_month_pay');
  return {
    minutes: nonNegMinutes(payload.holiday_minutes, 'holiday_minutes', 0),
    amount: payload.holiday_amount === undefined ? (gross === null ? null : 0) : requireNullableNonNegInt(payload.holiday_amount, 'holiday_amount'),
    notInFrozen: payload.holiday_not_in_frozen === undefined ? null : requireNullableNonNegInt(payload.holiday_not_in_frozen, 'holiday_not_in_frozen'),
    days: rawLines.map((item) => {
      const workDate = isRecord(item) ? asString(item.work_date) : null;
      if (!isRecord(item) || !workDate) throw new Error('Invalid holiday_lines item in my_staff_month_pay');
      return { workDate, name: asString(item.name) ?? '공휴일' };
    }),
  };
}

/** 근무자 카드의 공휴일 줄 */
export function staffHolidayLines(card: Pick<StaffPayCardData, 'holiday' | 'state'>): { paid: string | null; notInFrozen: string | null } {
  const holiday = card.holiday;
  if (!holiday) return { paid: null, notInFrozen: null };
  const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;
  const days = holiday.days.map((d) => `${shortMonthDay(d.workDate)} ${d.name}`).join(', ');
  return {
    paid: holiday.minutes > 0 ? `공휴일 유급 ${workedTimeLabel(holiday.minutes)}(${days}) · ${holiday.amount === null ? (card.state === 'frozen' ? '최종 금액에 포함' : '금액 확인 중') : won(holiday.amount)}` : null,
    notInFrozen: holiday.notInFrozen && holiday.notInFrozen > 0
      ? `이 달은 공휴일 유급 계산 전에 확정됐어요. 공휴일 유급분 ${won(holiday.notInFrozen)}은 사업장에 확인해 주세요.` : null,
  };
}

const BASES: readonly StaffPayBasis[] = ['monthly', 'hourly', 'daily'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStrictInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const num = Number(value.trim());
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

function requireNonNegInt(value: unknown, field: string): number {
  const num = asStrictInt(value);
  if (num === null || num < 0) throw new Error(`Invalid ${field} in my_staff_month_pay`);
  return num;
}

function optionalNonNegInt(value: unknown, field: string, fallback = 0): number {
  if (value === undefined) return fallback;
  return requireNonNegInt(value, field);
}

function requireNullableNonNegInt(value: unknown, field: string): number | null {
  if (value === null) return null;
  return requireNonNegInt(value, field);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asBasis(value: unknown): StaffPayBasis | null {
  return typeof value === 'string' && (BASES as readonly string[]).includes(value)
    ? (value as StaffPayBasis)
    : null;
}

/** 이번 달(KST)의 첫날·끝날·표시용 '11월' */
export function payMonthKST(now: Date = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const month = kst.toISOString().slice(0, 7);
  const periodMonth = `${month}-01`;
  const next = new Date(`${periodMonth}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const endDate = new Date(next.getTime() - 86_400_000).toISOString().slice(0, 10);
  return { month, periodMonth, endDate, label: `${Number(month.slice(5))}월` };
}

/** 근무 분 → '169시간 40분' */
/**
 * 근무자 카드의 휴가 줄(2026-12-23 연차수당). 금액은 DB 값 그대로 — 앱은 곱하지 않는다.
 * 유급휴가 = 그날 계약 근무시간 × 휴가일 단가(결정 1B·2B), 병가·기타 = 무급(결정 3A).
 */
export function staffLeaveLines(card: Pick<StaffPayCardData, 'leave' | 'segments' | 'gross' | 'facilityIs5Plus'>): { paid: string | null; unpaid: string | null; notInFrozen: string | null; legacy: string | null } {
  const leave = card.leave;
  if (!leave) return { paid: null, unpaid: null, notInFrozen: null, legacy: null };
  const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;
  // 상시 5인 미만은 연차가 법정 의무가 아니라 '사업장이 정한 유급휴가'(계산은 같다, 결정 카드·LAW.md)
  const word = card.facilityIs5Plus === false ? '사업장이 정한 유급휴가' : '유급휴가';
  const monthly = card.segments.length > 0 && card.segments.every((segment) => segment.basis === 'monthly');
  const paid = leave.paidMinutes > 0
    ? `${word} ${workedTimeLabel(leave.paidMinutes)} · ${monthly ? '월급에 포함' : leave.amount === null ? '금액 확인 중' : won(leave.amount)}`
    : null;
  const unpaid = leave.unpaidMinutes > 0
    ? `무급 휴가(병가·기타) ${workedTimeLabel(leave.unpaidMinutes)} · 0원 — 사업장이 유급으로 정했다면 따로 지급돼요.`
    : null;
  const notInFrozen = leave.notInFrozen && leave.notInFrozen > 0
    ? `이 달은 유급휴가 계산 전에 확정됐어요. ${word} ${won(leave.notInFrozen)}은 사업장에 확인해 주세요.`
    : null;
  const legacy = leave.legacyMinutes && leave.legacyMinutes > 0
    ? `연차수당 계산 전에 승인된 휴가 ${workedTimeLabel(leave.legacyMinutes)}은 이 금액에 없어요. 사업장에 확인해 주세요.`
    : null;
  return { paid, unpaid, notInFrozen, legacy };
}

export function workedTimeLabel(minutes: number) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

function formatKoreanDate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

function shortMonthDay(date: string) {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
}

/** N1_승03 흡수: 계약 밖 달의 안내 문구 */
export function outsideContractNotice(
  contractStart: string | null,
  contractEnd: string | null,
  periodMonth: string,
  endDate: string,
) {
  if (contractEnd && contractEnd < periodMonth) return `${formatKoreanDate(contractEnd)}에 계약이 끝났어요.`;
  if (contractStart && contractStart > endDate) return `${formatKoreanDate(contractStart)}부터 계약이에요.`;
  return '이번 달은 계약 기간 밖이에요.';
}

/** DB가 돌려준 실제 적용 구간 한 줄을 그대로 표시한다(계산 없음). */
export function segmentLine(segment: StaffPaySegment, showDates = false) {
  const rateText = `${Math.round(segment.rate).toLocaleString('ko-KR')}원`;
  const amountText = segment.amount !== null ? ` = ${Math.round(segment.amount).toLocaleString('ko-KR')}원` : '';
  const body = segment.basis === 'monthly'
    ? `월급 ${rateText}`
    : segment.basis === 'daily'
      ? `일급 ${rateText} × ${segment.days}일${amountText}`
      : `시급 ${rateText} × ${workedTimeLabel(segment.minutes)}${amountText}`;
  if (!showDates || !segment.from) return body;
  const range = segment.to && segment.to !== segment.from
    ? `${shortMonthDay(segment.from)}~${shortMonthDay(segment.to)}`
    : shortMonthDay(segment.from);
  return `${range} · ${body}`;
}

export function blockerCodes(card: Pick<StaffPayCardData, 'blockers'>): string[] {
  return card.blockers.map((blocker) => blocker.code);
}

export function openAttendanceCount(card: Pick<StaffPayCardData, 'blockers'> & { openCount?: number }): number {
  const blocker = card.blockers.find((item) => item.code === 'open_attendance');
  if (blocker) {
    if (typeof blocker.detail === 'number' && Number.isFinite(blocker.detail)) return Math.max(0, Math.round(blocker.detail));
    if (Array.isArray(blocker.detail)) return blocker.detail.length;
    if (isRecord(blocker.detail)) {
      const count = asStrictInt(blocker.detail.count ?? blocker.detail.open_count ?? blocker.detail.openCount);
      if (count !== null && count >= 0) return count;
      if (Array.isArray(blocker.detail.items)) return blocker.detail.items.length;
    }
  }
  if (typeof card.openCount === 'number' && card.openCount > 0) return card.openCount;
  return blocker ? 1 : 0;
}

function parseSegments(raw: unknown): StaffPaySegment[] {
  if (!Array.isArray(raw)) throw new Error('Missing segments array in my_staff_month_pay');
  const out: StaffPaySegment[] = [];
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('Invalid pay segment in my_staff_month_pay');
    const basis = asBasis(item.pay_basis ?? item.basis);
    const rate = asStrictInt(item.pay_rate ?? item.rate);
    if (!basis || rate === null || rate <= 0) {
      throw new Error('Invalid pay segment basis or rate in my_staff_month_pay');
    }
    const minutes = requireNonNegInt(item.minutes ?? item.worked_minutes, 'segment.minutes');
    const days = requireNonNegInt(item.days ?? item.worked_days, 'segment.days');
    const rawAmount = item.amount !== undefined ? item.amount : (item.gross !== undefined ? item.gross : null);
    const amount = requireNullableNonNegInt(rawAmount, 'segment.amount');
    out.push({
      basis,
      rate,
      from: asString(item.first_work_date ?? item.first_date ?? item.from ?? item.start_date),
      to: asString(item.last_work_date ?? item.last_date ?? item.to ?? item.end_date),
      minutes,
      days,
      amount,
    });
  }
  return out;
}

function parseBelowMinimum(raw: unknown): StaffPayBelowMinimum[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error('Invalid below_minimum in my_staff_month_pay');
  const out: StaffPayBelowMinimum[] = [];
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('Invalid below_minimum item in my_staff_month_pay');
    const rate = asStrictInt(item.pay_rate ?? item.rate);
    const reference = asStrictInt(item.minimum_reference ?? item.reference ?? item.minimum_wage ?? item.min_wage);
    if (rate === null || rate <= 0 || reference === null || reference <= 0) {
      throw new Error('Invalid below_minimum rate/reference in my_staff_month_pay');
    }
    out.push({
      workDate: asString(item.work_date ?? item.workDate),
      rate,
      reference,
      minutes: requireNonNegInt(item.minutes ?? item.worked_minutes, 'below_minimum.minutes'),
      shortfall: requireNonNegInt(item.shortfall, 'below_minimum.shortfall'),
    });
  }
  return out;
}

function parseLineStats(raw: unknown): { openCount: number; breakExceedsCount: number; breakExceedsDates: string[] } {
  if (raw === undefined) return { openCount: 0, breakExceedsCount: 0, breakExceedsDates: [] };
  if (!Array.isArray(raw)) throw new Error('Invalid lines in my_staff_month_pay');
  let openCount = 0;
  let breakExceedsCount = 0;
  const breakExceedsDates: string[] = [];
  for (const item of raw) {
    if (!isRecord(item)) throw new Error('Invalid line item in my_staff_month_pay');
    if (item.kind === 'open' || item.kind === 'invalid') openCount += 1;
    if (item.break_exceeds !== undefined && item.break_exceeds !== null && typeof item.break_exceeds !== 'boolean') {
      throw new Error('Invalid break_exceeds in my_staff_month_pay');
    }
    if (item.break_exceeds === true) {
      breakExceedsCount += 1;
      const date = asString(item.work_date ?? item.workDate);
      if (date) breakExceedsDates.push(date);
    }
  }
  return { openCount, breakExceedsCount, breakExceedsDates };
}

function parseOutsideContract(raw: unknown, fallbackCount: unknown): { count: number; dates: string[] } {
  if (raw === undefined) {
    return { count: optionalNonNegInt(fallbackCount, 'outside_contract_count', 0), dates: [] };
  }
  if (!Array.isArray(raw)) throw new Error('Invalid outside_contract in my_staff_month_pay');
  const dates: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      dates.push(item.trim());
    } else if (isRecord(item)) {
      const date = asString(item.work_date ?? item.workDate);
      if (date) dates.push(date);
    } else {
      throw new Error('Invalid outside_contract item in my_staff_month_pay');
    }
  }
  return { count: raw.length, dates };
}

function parseBlockers(raw: unknown): StaffPayBlocker[] {
  if (!Array.isArray(raw)) throw new Error('Missing blockers array in my_staff_month_pay');
  const out: StaffPayBlocker[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ code: item.trim() });
    } else if (isRecord(item) && typeof item.code === 'string' && item.code.trim()) {
      out.push({ code: item.code.trim(), detail: item.detail });
    } else {
      throw new Error('Invalid blocker item in my_staff_month_pay');
    }
  }
  return out;
}

type ParsedStored = {
  stored: StaffPayStored;
  hasWorkedMinutes: boolean;
  hasWorkedDays: boolean;
};

function parseStored(raw: unknown): ParsedStored | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) throw new Error('Invalid stored payload in my_staff_month_pay');
  const grossAmount = requireNonNegInt(raw.gross_amount ?? raw.grossAmount ?? raw.gross, 'stored.gross_amount');
  const rawNet = raw.net_amount ?? raw.netAmount ?? raw.net;
  const netAmount = rawNet === undefined || rawNet === null ? null : requireNonNegInt(rawNet, 'stored.net_amount');
  const rawMinutes = raw.worked_minutes ?? raw.workedMinutes ?? raw.minutes;
  const rawDays = raw.worked_days ?? raw.workedDays ?? raw.days;
  const hasWorkedMinutes = rawMinutes !== undefined && rawMinutes !== null;
  const hasWorkedDays = rawDays !== undefined && rawDays !== null;
  const workedMinutes = hasWorkedMinutes ? requireNonNegInt(rawMinutes, 'stored.worked_minutes') : 0;
  const workedDays = hasWorkedDays ? requireNonNegInt(rawDays, 'stored.worked_days') : 0;
  const hasCalcDetail = raw.legacy !== undefined
    ? !Boolean(raw.legacy)
    : Boolean(raw.has_calc_detail ?? raw.hasCalcDetail ?? isRecord(raw.calc_detail));
  return {
    stored: {
      grossAmount,
      netAmount,
      workedMinutes,
      workedDays,
      status: asString(raw.status) ?? 'approved',
      hasCalcDetail,
    },
    hasWorkedMinutes,
    hasWorkedDays,
  };
}

function parseAfterFreezeDiff(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const direct = asStrictInt(raw);
  if (direct !== null) return direct;
  if (isRecord(raw)) {
    const nested = asStrictInt(raw.diff ?? raw.amount ?? raw.delta);
    if (nested !== null) return nested;
  }
  throw new Error('Invalid after_freeze_diff in my_staff_month_pay');
}

function extractRows(raw: unknown, expectedMonth?: string): { rows: unknown[]; topMonth: string | null } {
  if (raw === null || raw === undefined) throw new Error('Missing my_staff_month_pay response');
  if (Array.isArray(raw)) {
    const out: unknown[] = [];
    for (const item of raw) {
      if (item === null || item === undefined) throw new Error('Missing my_staff_month_pay row');
      if (Array.isArray(item)) {
        out.push(...item);
      } else if (isRecord(item)) {
        if (item.month !== undefined && Array.isArray(item.rows)) {
          const itemMonth = asString(item.month);
          if (!itemMonth || (expectedMonth && itemMonth !== expectedMonth)) {
            throw new Error('Unexpected my_staff_month_pay month');
          }
        }
        if (Array.isArray(item.rows)) out.push(...item.rows);
        else if (Array.isArray(item.items)) out.push(...item.items);
        else if (Array.isArray(item.my_staff_month_pay)) out.push(...item.my_staff_month_pay);
        else out.push(item);
      } else {
        throw new Error('Unexpected my_staff_month_pay row');
      }
    }
    return { rows: out, topMonth: expectedMonth ?? null };
  }
  if (isRecord(raw)) {
    let topMonth: string | null = expectedMonth ?? null;
    if (raw.month !== undefined) {
      const m = asString(raw.month);
      if (!m || (expectedMonth && m !== expectedMonth)) {
        throw new Error('Unexpected my_staff_month_pay month');
      }
      topMonth = m;
    }
    if (Array.isArray(raw.rows)) return { rows: raw.rows, topMonth };
    if (Array.isArray(raw.items)) return { rows: raw.items, topMonth };
    if (Array.isArray(raw.my_staff_month_pay)) return { rows: raw.my_staff_month_pay, topMonth };
    if (isRecord(raw.my_staff_month_pay)) return extractRows(raw.my_staff_month_pay, topMonth ?? undefined);
  }
  throw new Error('Unexpected my_staff_month_pay response');
}

/**
 * public.my_staff_month_pay 응답을 근무자 카드 표시용 데이터로 변환한다.
 * 비공개 열(계좌·작성자·감사·수동 사유 등)은 읽지 않고 화면 표시 필드만 취한다(U-X9).
 */
export function parseMyStaffMonthPay(raw: unknown, expectedMonth?: string): StaffPayCardData[] {
  const { rows, topMonth } = extractRows(raw, expectedMonth);
  const seenStaffIds = new Set<string>();
  let activeMonth: string | null = topMonth;
  const cards: StaffPayCardData[] = [];

  for (const row of rows) {
    if (!isRecord(row)) throw new Error('Unexpected my_staff_month_pay item');
    const payloadCandidate = row.pay ?? row.quote ?? row.result ?? row.calculation ?? row;
    if (!isRecord(payloadCandidate)) throw new Error('Unexpected my_staff_month_pay payload');
    const payload = payloadCandidate;

    const staffObj = isRecord(row.staff) ? row.staff : null;
    const facilityObj = isRecord(row.facility) ? row.facility : isRecord(row.facilities) ? row.facilities : null;
    const staffId = asString(row.staff_id ?? row.staffId ?? staffObj?.id ?? payload.staff_id ?? payload.staffId);
    if (!staffId) throw new Error('Missing staff_id in my_staff_month_pay item');
    if (seenStaffIds.has(staffId)) throw new Error(`Duplicate staff_id in my_staff_month_pay: ${staffId}`);
    seenStaffIds.add(staffId);

    if (row.month !== undefined) {
      const rowMonth = asString(row.month);
      if (!rowMonth || (activeMonth && rowMonth !== activeMonth)) {
        throw new Error('Unexpected row month in my_staff_month_pay');
      }
      activeMonth = rowMonth;
    }

    const workerKind = asString(row.worker_kind ?? row.workerKind ?? payload.worker_kind);
    if (workerKind && workerKind !== 'staff') continue;

    const blockers = parseBlockers(payload.blockers);
    if (blockers.some((blocker) => blocker.code === 'not_staff')) continue;

    const facilityName = asString(
      row.facility_name ?? row.facilityName ?? facilityObj?.name ?? payload.facility_name ?? payload.facilityName,
    ) ?? '내 사업장';

    const stateRaw = asString(payload.state);
    if (stateRaw !== 'draft' && stateRaw !== 'frozen') {
      throw new Error(`Unexpected state in my_staff_month_pay: ${String(payload.state)}`);
    }

    const parsedStored = parseStored(payload.stored);
    const stored = parsedStored?.stored ?? null;
    const storedCalcDetail = isRecord(payload.stored) && isRecord(payload.stored.calc_detail) ? payload.stored.calc_detail : null;
    const rawSegments = payload.segments !== undefined
      ? payload.segments
      : (storedCalcDetail?.segments ?? (stateRaw === 'frozen' && stored && !stored.hasCalcDetail ? [] : undefined));
    const segments = parseSegments(rawSegments);

    if (payload.gross === undefined && !(stateRaw === 'frozen' && stored)) {
      throw new Error('Missing gross in my_staff_month_pay');
    }
    const gross = payload.gross !== undefined
      ? requireNullableNonNegInt(payload.gross, 'gross')
      : (stored?.grossAmount ?? null);
    const minutes = requireNonNegInt(
      payload.minutes ?? payload.worked_minutes ?? (stateRaw === 'frozen' ? stored?.workedMinutes : undefined),
      'minutes',
    );
    const days = requireNonNegInt(
      payload.days ?? payload.worked_days ?? (stateRaw === 'frozen' ? stored?.workedDays : undefined),
      'days',
    );

    const segMinutes = segments.reduce((sum, seg) => sum + seg.minutes, 0);
    const segDays = segments.reduce((sum, seg) => sum + seg.days, 0);
    // 총액 = 근태 구간 합 + 유급휴가 금액(2026-12-23). 옛 응답은 휴가 0 이라 예전 검사와 같다.
    const leave = parseStaffPayLeave(payload, gross);
    const holiday = parseStaffPayHoliday(payload, gross);
    const leaveAmount = (leave.amount ?? 0) + (holiday.amount ?? 0);
    if (stateRaw === 'draft') {
      if (stored !== null) throw new Error('Unexpected stored payload on draft staff pay');
      if (segMinutes !== minutes || segDays !== days) {
        throw new Error('Segment duration/days mismatch in draft staff pay');
      }
      if (gross !== null) {
        if (segments.some((seg) => seg.amount === null)
          || segments.reduce((sum, seg) => sum + (seg.amount ?? 0), 0) + leaveAmount !== gross) {
          throw new Error('Segment amount sum mismatch in draft staff pay');
        }
      } else if (blockers.length === 0 || segments.some((seg) => seg.amount !== null)) {
        throw new Error('Invalid null-gross draft staff pay');
      }
    } else {
      if (!stored || gross === null || stored.grossAmount !== gross) {
        throw new Error('Mismatched frozen stored gross in my_staff_month_pay');
      }
      if ((parsedStored?.hasWorkedMinutes && stored.workedMinutes !== minutes)
        || (parsedStored?.hasWorkedDays && stored.workedDays !== days)) {
        throw new Error('Mismatched frozen worked duration in my_staff_month_pay');
      }
      if (!stored.hasCalcDetail) {
        if (segments.length > 0) throw new Error('Unexpected segments on legacy frozen staff pay');
      } else if (segments.length > 0 && segments.every((seg) => seg.amount !== null)) {
        if (segments.reduce((sum, seg) => sum + (seg.amount ?? 0), 0) + leaveAmount !== gross
          || segMinutes !== minutes
          || segDays !== days) {
          throw new Error('Mismatched frozen segment totals in my_staff_month_pay');
        }
      } else if (segments.every((seg) => seg.amount === null)) {
        if (segMinutes !== minutes || segDays !== days) {
          throw new Error('Mismatched manual frozen segment duration in my_staff_month_pay');
        }
      } else {
        throw new Error('Inconsistent frozen segments in my_staff_month_pay');
      }
    }

    const belowMinimum = parseBelowMinimum(payload.below_minimum ?? payload.belowMinimum);
    const outsideContract = parseOutsideContract(
      payload.outside_contract,
      payload.outside_contract_count ?? payload.outsideContractCount,
    );
    const lineStats = parseLineStats(payload.lines);

    cards.push({
      staffId,
      facilityName,
      facilityIs5Plus: typeof row.facility_is_5plus === 'boolean' ? row.facility_is_5plus : null,
      contractStart: asString(row.contract_start ?? row.contractStart ?? staffObj?.contract_start ?? payload.contract_start),
      contractEnd: asString(row.contract_end ?? row.contractEnd ?? staffObj?.contract_end ?? payload.contract_end),
      state: stateRaw,
      approvable: Boolean(payload.approvable),
      blockers,
      gross,
      minutes,
      days,
      segments,
      belowMinimum,
      shortfallTotal: optionalNonNegInt(payload.shortfall_total ?? payload.shortfallTotal, 'shortfall_total', 0),
      excludedCount: optionalNonNegInt(payload.excluded_count ?? payload.excludedCount, 'excluded_count', 0),
      openCount: lineStats.openCount,
      breakExceedsCount: lineStats.breakExceedsCount,
      breakExceedsDates: lineStats.breakExceedsDates,
      outsideContractCount: outsideContract.count,
      outsideContractDates: outsideContract.dates,
      unknownYear: Boolean(payload.unknown_year ?? payload.unknownYear),
      stored,
      afterFreezeDiff: parseAfterFreezeDiff(payload.after_freeze_diff ?? payload.afterFreezeDiff),
      leave,
      holiday,
    });
  }
  return cards;
}

/** 로그인한 근무자 본인의 직원 월 급여를 DB RPC로 읽고, 확정 행에 구분이 빠지면 staff 연결만 검증해 남긴다(U-P25·U-X9). */
export async function loadMyStaffMonthPay(
  client: SupabaseClient,
  periodMonth: string,
  scope?: WorkerRead,
): Promise<StaffPayCardData[]> {
  const query = client.rpc('my_staff_month_pay', { p_month: periodMonth });
  const { data, error } = scope ? await workerQuery(scope, query) : await query;
  if (error) throw error;
  const { rows: extracted } = extractRows(data, periodMonth);
  const rawRows = extracted.map((row) => (isRecord(row) ? { ...row } : row));
  const untyped = rawRows.filter((row): row is Record<string, unknown> => {
    if (!isRecord(row)) return false;
    const candidate = row.pay ?? row.quote ?? row.result ?? row.calculation ?? row;
    if (!isRecord(candidate)) return false;
    const kind = asString(row.worker_kind ?? row.workerKind ?? candidate.worker_kind);
    return asString(candidate.state) === 'frozen' && !kind;
  });
  if (untyped.length > 0) {
    if (typeof client.from !== 'function') {
      throw new Error('Cannot verify worker_kind for frozen staff pay rows');
    }
    const workerId = await getMyWorkerId(client, scope?.user?.id, scope);
    if (!workerId) {
      throw new Error('Missing worker account for frozen staff pay verification');
    }
    for (let offset = 0; offset < untyped.length; offset += 50) {
      const batch = untyped.slice(offset, offset + 50);
      const ids = batch.map((row) => {
        const staffObj = isRecord(row.staff) ? row.staff : null;
        const candidate = isRecord(row.pay) ? row.pay : row;
        return asString(row.staff_id ?? row.staffId ?? staffObj?.id ?? candidate.staff_id ?? candidate.staffId);
      });
      if (ids.some((id): id is null => !id)) {
        throw new Error('Missing staff_id in frozen staff pay row');
      }
      const validIds = ids as string[];
      const verifyQuery = client
        .from('facility_staff')
        .select('id,worker_kind')
        .eq('worker_id', workerId)
        .in('id', validIds);
      const verifyRes = scope ? await workerQuery(scope, verifyQuery) : await verifyQuery;
      if (verifyRes.error) throw verifyRes.error;
      const kindById = new Map<string, string>();
      for (const item of (verifyRes.data ?? []) as Array<{ id?: unknown; worker_kind?: unknown }>) {
        const id = asString(item?.id);
        const kind = asString(item?.worker_kind);
        if (id && (kind === 'staff' || kind === 'gig')) kindById.set(id, kind);
      }
      for (let i = 0; i < batch.length; i += 1) {
        const kind = kindById.get(validIds[i]);
        if (!kind) throw new Error('Missing worker_kind verification for frozen staff pay row');
        batch[i].worker_kind = kind;
      }
    }
  }
  return parseMyStaffMonthPay(rawRows, periodMonth);
}
