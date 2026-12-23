// 계약직(기간제) 근무의 기간·한도·만료 알림·법정 의무를 따지는 순수 함수 모음 (T-CON, 2026-12-20).
// 화면·DB 와 끊겨 있다 — 날짜 문자열(YYYY-MM-DD, KST 달력 날짜)만 받는다.
//
// 근거(조문 본문은 law.go.kr 에서 2026-12-20 확인):
//  - 기간제법 제4조: 반복 갱신을 합친 총기간 2년 초과 금지, 넘기면 기간의 정함이 없는 근로자로 본다
//  - 기간제법 제17조: 계약기간·근로시간·휴게·임금·휴일·휴가·장소·업무를 서면으로(단시간은 근로일·근로일별 시간도)
//  - 근로기준법 제17조: 임금 구성·계산·지급방법, 소정근로시간, 휴일, 연차를 적은 서면(전자문서 포함)을 교부
//  - 근로기준법 제60조·제18조 제3항: 연차, 주 15시간 미만은 적용 안 함 / 제11조 제2항: 5인 미만은 시행령 별표 1 범위만
//  - 대법원 2021. 10. 14. 선고 2021다227100: 1년 기간제는 연차 최대 11일(1년을 채운 다음 날 근로관계가 있어야 15일)
//  - 퇴직급여법 제4조 제1항: 계속근로 1년 미만·4주 평균 주 15시간 미만은 퇴직급여 제도 대상 아님
//  - 고용보험법 시행령 제3조, 국민연금법 시행령 제2조, 국민건강보험법 시행령 제9조: 월 60시간(주 15시간) 기준
// 이 파일은 '기준을 넘는지'만 알려 준다. 금액 확정·신고는 사업장이 노무·세무 기준으로 확인한다.

import { FULL_WEEK_MINUTES, grantMinutesFromDays, leaveHoursText } from './leave-hours';
// 계약 화면이 한 모듈에서 가져가도록 다시 내보낸다(연차 시간 환산, 2026-12-23)
export { FULL_WEEK_MINUTES, grantMinutesFromDays, leaveHoursText };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function parts(date: string): [number, number, number] {
  const m = DATE.exec(date);
  if (!m) throw new Error(`날짜 형식이 아니에요: ${date}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new Error(`없는 날짜예요: ${date}`);
  return [y, mo, d];
}
const utc = (date: string) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d); };
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isValidDate(date: string | null | undefined): date is string {
  if (!date) return false;
  try { parts(date); return true; } catch { return false; }
}
export function addDays(date: string, days: number) { return iso(utc(date) + days * DAY_MS); }
/** b - a (일). 같은 날이면 0 */
export function daysBetween(a: string, b: string) { return Math.round((utc(b) - utc(a)) / DAY_MS); }
/** 시작일과 종료일을 모두 넣은 일수 */
export function inclusiveDays(start: string, end: string) { return daysBetween(start, end) + 1; }

/** n 년 뒤 같은 날. 2월 29일은 없는 해에 2월 28일(민법 제160조 제3항처럼 그 달의 말일) */
export function addYears(date: string, years: number) {
  const [y, m, d] = parts(date);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return iso(Date.UTC(y + years, m - 1, Math.min(d, last)));
}
export function addMonths(date: string, months: number) {
  const [y, m, d] = parts(date);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12), nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return iso(Date.UTC(ny, nm, Math.min(d, last)));
}

/**
 * start 에 시작한 기간이 'n 개월을 채우는' 마지막 날. 근로는 그날 0시에 시작하므로 첫날을 넣어 센다(민법 제157조 단서).
 * 보통은 n 개월 뒤 같은 날의 전날, 그 날짜가 없는 달이면 그 달의 말일(민법 제160조 제2·3항).
 * 2025-03-01 + 12개월 → 2026-02-28 · 2024-02-29 + 24개월 → 2026-02-28 · 2026-01-31 + 1개월 → 2026-02-28
 */
export function lastDayOfMonths(start: string, months: number) {
  const [y, m, d] = parts(start);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12), nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  if (d > last) return iso(Date.UTC(ny, nm, last));
  return addDays(iso(Date.UTC(ny, nm, d)), -1);
}
export function lastDayOfYears(start: string, years: number) { return lastDayOfMonths(start, years * 12); }
/** 기간을 다 채웠는지: 종료일이 그 기간의 마지막 날 이상 */
export const fills = (span: ContractPeriod, months: number) => span.end >= lastDayOfMonths(span.start, months);

export type ContractPeriod = { start: string; end: string };

/**
 * 반복 갱신한 계약을 하나의 '계속 근로'로 묶는다(기간제법 제4조 '계속근로한 총기간').
 * 두 계약 사이 공백이 gapToleranceDays 이하면 이어진 것으로 본다. 법에 정해진 일수는 없다(가정 — 짧은 공백은 판례가 계속근로로 본다).
 * 기본 31일은 '쪼개기'를 놓치지 않게 넉넉히 잡은 값이다(경고를 일찍 낸다).
 */
export function continuousSpan(history: ContractPeriod[], gapToleranceDays = 31): ContractPeriod | null {
  const valid = history.filter(p => isValidDate(p.start) && isValidDate(p.end) && p.end >= p.start)
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  if (!valid.length) return null;
  // 가장 최근 계약에서 거꾸로, 공백이 허용치 안이면 앞 계약까지 이어 붙인다
  let span = { ...valid[valid.length - 1] };
  for (let i = valid.length - 2; i >= 0; i -= 1) {
    const prev = valid[i];
    const gap = daysBetween(prev.end, span.start) - 1; // 사이에 빈 날 수
    if (gap > gapToleranceDays) break;
    span = { start: prev.start < span.start ? prev.start : span.start, end: prev.end > span.end ? prev.end : span.end };
  }
  return span;
}

type Marked = ContractPeriod & { current?: true };
const validPeriod = (p: ContractPeriod) => isValidDate(p.start) && isValidDate(p.end) && p.end >= p.start;

/**
 * 갈래 C(12/21 사용자 결정 1): 같은 사람의 기간제·임시 계약 전체(지난·미래·안에 낀 짧은 계약 포함)를 구간 병합으로 이어 붙여,
 * 지금 계약이 든 덩어리를 돌려준다. 두 계약 사이 빈 날이 gapToleranceDays(31일) 이하면 이어진 것으로 본다.
 * 시작일 순으로 훑으며 '덩어리의 가장 늦은 종료일'과 비교한다 — 긴 계약 안에 짧은 계약이 끼어도 앞의 긴 계약을 놓치지 않는다.
 */
function mergedGroup(current: ContractPeriod, history: ContractPeriod[], gapToleranceDays: number) {
  const all: Marked[] = [...history.filter(validPeriod).map((p): Marked => ({ start: p.start, end: p.end })), { start: current.start, end: current.end, current: true }];
  all.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.current ? -1 : b.current ? 1 : 0));
  let group: Marked[] = [];
  let span: ContractPeriod | null = null;
  for (const period of all) {
    if (span && daysBetween(span.end, period.start) - 1 <= gapToleranceDays) {
      group.push(period);
      if (period.end > span.end) span = { start: span.start, end: period.end };
    } else {
      if (span && group.some(p => p.current)) break;
      group = [period];
      span = { start: period.start, end: period.end };
    }
  }
  return { span: span as ContractPeriod, members: group };
}

/** 지금 계약이 든 '계속 근로' 덩어리(미래 계약이 31일 안으로 이어져 있으면 그것까지) */
export function spanThrough(current: ContractPeriod, history: ContractPeriod[] = [], gapToleranceDays = 31): ContractPeriod {
  if (!validPeriod(current)) return current;
  return mergedGroup(current, history, gapToleranceDays).span;
}

/**
 * 지금 계약을 늘릴 수 있는 가장 늦은 종료일. 늘린 뒤 이어지는 덩어리(미래 계약 포함)가 2년을 넘지 않아야 한다.
 * 늘리면 미래 계약과 31일 안으로 이어져 2년을 넘는 경우, 그 미래 계약과 32일 이상 떨어지는 날까지만 늘린다.
 * 돌려준 값이 지금 종료일 이하이면 늘릴 수 없다.
 */
export function renewalCeiling(current: ContractPeriod, history: ContractPeriod[] = [], gapToleranceDays = 31): string {
  if (!validPeriod(current)) return current.end;
  const others = history.filter(validPeriod);
  const before = mergedGroup(current, others, gapToleranceDays).span;
  let candidate = lastDayOfYears(before.start, 2);
  if (before.end > candidate) return current.end; // 이미 이어진 계약(미래 포함)이 2년을 넘는다
  for (let guard = 0; guard <= others.length; guard += 1) {
    if (candidate <= current.end) return current.end;
    const { span, members } = mergedGroup({ start: current.start, end: candidate }, others, gapToleranceDays);
    if (span.end <= lastDayOfYears(span.start, 2)) return candidate;
    const later = members.filter(p => !p.current && p.start > current.end).sort((a, b) => (a.start < b.start ? 1 : -1))[0];
    if (!later) return current.end;
    const cut = addDays(later.start, -(gapToleranceDays + 2));
    candidate = cut < candidate ? cut : candidate;
  }
  return current.end;
}

export type TwoYearCheck = {
  /** 기간제로 쓸 수 있는 마지막 날(이어진 첫 시작일부터 2년을 채우는 날) */
  limitEnd: string;
  /** 지금 계약 종료일까지의 총 일수 */
  totalDays: number;
  /** 종료일이 한도를 넘는지 */
  exceeds: boolean;
  /** 한도까지 남은 날(종료일 기준, 음수면 넘음) */
  daysLeftAfterEnd: number;
};

/** 기간제법 제4조 2년 한도. 예외 사유(같은 조 제1항 각 호)는 사업장이 고르면 exempt 로 넘긴다 */
export function twoYearCheck(span: ContractPeriod): TwoYearCheck {
  const limitEnd = lastDayOfYears(span.start, 2);
  return { limitEnd, totalDays: inclusiveDays(span.start, span.end), exceeds: span.end > limitEnd, daysLeftAfterEnd: daysBetween(span.end, limitEnd) };
}

/** 4주 평균 주 소정근로시간 → 월 소정근로시간(주 365/7/12 ≈ 4.345주, 가정 — 공단 실무 환산과 다를 수 있다) */
export function monthlyHoursFromWeekly(weeklyHours: number) {
  // 반올림하면 59.96 이 60.0 이 되어 기준을 넘은 것처럼 보인다 — 소수 첫째 자리 아래는 버린다
  return Math.floor(weeklyHours * (365 / 7 / 12) * 10) / 10;
}

export type Obligations = {
  /** 연차: 이 계약이 끝까지 가면 생기는 최대 일수(출근율 80% 이상 가정, 주 40시간 근무 기준). null 이면 적용 안 함 */
  annualLeaveDays: number | null;
  /** 같은 연차를 이 직원에게 주는 분(주 40시간 미만은 시행령 별표2 비례 — leave-hours.grantMinutesFromDays, DB 와 같은 공식). null 이면 적용 안 함 */
  annualLeaveMinutes: number | null;
  annualLeaveReason: string;
  severance: boolean;
  severanceReason: string;
  insurance: { employment: boolean; pension: boolean; health: boolean; accident: true };
  insuranceNote: string;
};

/**
 * 연차 최대 일수. 첫 1년은 한 달 개근마다 1일(최대 11일, 제60조 제2항),
 * 1년을 채운 '다음 날'(= n 년 뒤 같은 날)에 근로관계가 남아 있어야 15일(+2년마다 1일, 최대 25일)이 생긴다(2021다227100).
 */
export function annualLeaveMax(span: ContractPeriod) {
  let days = 0;
  // 첫 1년 안의 꽉 찬 달 수(마지막 달은 그 달을 다 채워야 1일)
  for (let k = 1; k <= 11; k += 1) {
    if (fills(span, k)) days += 1;
  }
  for (let year = 1; year < 60; year += 1) {
    const anniversary = addDays(lastDayOfYears(span.start, year), 1);
    if (anniversary > span.end) break;
    days += Math.min(25, 15 + Math.floor((year - 1) / 2));
  }
  return days;
}

export function contractObligations(input: { span: ContractPeriod; weeklyHours: number; fiveOrMore: boolean; weeklyContractMinutes?: number }): Obligations {
  const { span, weeklyHours, fiveOrMore } = input;
  // 별표2 비례에 쓰는 주 소정 분: 하루 8시간·주 40시간 상한(소정근로시간). 따로 안 주면 주 시간으로 어림한다
  const weeklyMinutes = Math.min(FULL_WEEK_MINUTES, Math.max(0, input.weeklyContractMinutes ?? Math.round(weeklyHours * 60)));
  const partTime = weeklyMinutes > 0 && weeklyMinutes < FULL_WEEK_MINUTES;
  const monthlyHours = monthlyHoursFromWeekly(weeklyHours);
  const fullYear = fills(span, 12);
  const shortWeek = weeklyHours < 15;

  let annualLeaveDays: number | null = null;
  let annualLeaveMinutes: number | null = null;
  let annualLeaveReason: string;
  if (shortWeek) annualLeaveReason = '주 15시간 미만이라 연차가 없어요(근로기준법 제18조 제3항)';
  else if (!fiveOrMore) annualLeaveReason = '5명 미만 사업장은 연차 규정이 적용되지 않아요(근로기준법 제11조 제2항)';
  else {
    annualLeaveDays = annualLeaveMax(span);
    annualLeaveMinutes = grantMinutesFromDays(annualLeaveDays, weeklyMinutes);
    annualLeaveReason = fullYear && span.end === lastDayOfYears(span.start, 1)
      ? `딱 1년 계약은 최대 11일이에요. 하루라도 더 이어지면 15일이 더 생겨요(대법원 2021다227100)`
      : `계약 기간 동안 최대 ${annualLeaveDays}일(출근율 80% 이상일 때)`;
    // 결정 카드 6절(2026-12-23): 주 40시간 미만은 일수가 아니라 시간으로 비례해 생긴다(시행령 별표2, 1시간 미만은 1시간)
    if (partTime) annualLeaveReason += ` · 주 ${leaveHoursText(weeklyMinutes)} 근무라 시간으로는 최대 ${leaveHoursText(annualLeaveMinutes)}이에요(시행령 별표2 비례)`;
  }

  const severance = fullYear && !shortWeek;
  const severanceReason = shortWeek ? '주 15시간 미만이라 퇴직금 대상이 아니에요(퇴직급여법 제4조 제1항)'
    : fullYear ? '1년 이상 일하면 퇴직금이 생겨요(퇴직급여법 제4조·제8조). 갱신해도 기간은 합쳐요'
      : `1년에 ${daysBetween(span.end, lastDayOfYears(span.start, 1))}일 모자라요. 쪼개서 다시 계약해도 기간은 합쳐요`;

  const threeMonths = fills(span, 3);
  const employment = (!shortWeek && monthlyHours >= 60) || threeMonths;
  const pension = monthlyHours >= 60;
  const health = monthlyHours >= 60;
  const insuranceNote = employment && pension && health ? '4대보험 모두 가입 대상이에요'
    : `월 ${monthlyHours}시간 — ${[!employment && '고용', !pension && '국민연금', !health && '건강'].filter(Boolean).join('·')}보험은 기준 미만이에요. 산재보험은 언제나 적용돼요`;

  return { annualLeaveDays, annualLeaveMinutes, annualLeaveReason, severance, severanceReason, insurance: { employment, pension, health, accident: true }, insuranceNote };
}

/** 근로계약서 필수 항목(기간제법 제17조 + 근로기준법 제17조). 빈 항목 이름을 돌려준다 */
export type ContractDraft = {
  start?: string | null; end?: string | null;
  startTime?: string | null; endTime?: string | null; breakMinutes?: number | null;
  payBasis?: 'monthly' | 'hourly' | 'daily' | null; payRate?: number | null; payDay?: string | null; payMethod?: string | null;
  workWeekdays?: number[] | null; holidays?: string | null; leaveNote?: string | null;
  place?: string | null; duty?: string | null;
  /** 단시간근로자면 근로일·근로일별 시간이 따로 필요하다(제17조 제6호) */
  partTime?: boolean; weekdayHoursWritten?: boolean;
};
export function missingContractItems(draft: ContractDraft): string[] {
  const missing: string[] = [];
  if (!isValidDate(draft.start) || !isValidDate(draft.end) || (draft.end as string) < (draft.start as string)) missing.push('계약 기간');
  if (!draft.startTime || !draft.endTime) missing.push('근무 시간');
  if (draft.breakMinutes == null) missing.push('휴게 시간');
  if (!draft.payBasis || !draft.payRate || draft.payRate <= 0) missing.push('임금(계산 방법)');
  if (!draft.payDay) missing.push('임금 지급일');
  if (!draft.payMethod) missing.push('임금 지급 방법');
  if (!draft.workWeekdays?.length) missing.push('근무일');
  if (!draft.holidays) missing.push('휴일');
  if (!draft.leaveNote) missing.push('휴가(연차)');
  if (!draft.place) missing.push('일하는 곳');
  if (!draft.duty) missing.push('하는 일');
  if (draft.partTime && !draft.weekdayHoursWritten) missing.push('근무일별 근무 시간');
  return missing;
}

export type ExpiryAlertKind = 'over_limit' | 'expired_working' | 'limit_soon' | 'expiring';
export type ExpiryAlert = {
  staffId: string; name: string; kind: ExpiryAlertKind; end: string;
  /** 종료일까지 남은 날(오늘 끝나면 0, 지났으면 음수) */
  daysLeft: number; limitEnd: string; message: string;
  /** 지금 종료일보다 하루라도 늘릴 수 있는지(2년을 다 쓴 계약·넘은 계약은 false — 체크 칸을 그리지 않는다) */
  renewable: boolean;
};
export type ContractRow = {
  id: string; name: string; engagementType: string; status: string;
  contractStart: string | null; contractEnd: string | null;
  /** 같은 사업장·같은 근무자의 지난 계약(있으면). 없으면 지금 행만으로 따진다 */
  history?: ContractPeriod[];
  /** 기간제법 제4조 제1항 단서 예외(사업 완료·결원 대체·학업·고령자 등)를 사업장이 고른 경우 */
  exempt?: boolean;
};

const ALERT_ORDER: ExpiryAlertKind[] = ['over_limit', 'expired_working', 'limit_soon', 'expiring'];

/**
 * 만료 알림 대상. 기간제·임시 계약만 본다(단기 근무 daily 는 다른 흐름).
 * - over_limit: 이어진 기간이 2년을 넘음 → 이미 기간의 정함이 없는 근로자로 볼 수 있다
 * - expired_working: 종료일이 지났는데 아직 근무 중 → 같은 조건으로 갱신된 것으로 볼 수 있다(민법 제662조)
 * - limit_soon: 이번에 갱신하면 2년을 넘는다(종료일이 leadDays 안)
 * - expiring: 종료일이 leadDays 안
 */
export function expiryAlerts(rows: ContractRow[], today: string, leadDays = 30): ExpiryAlert[] {
  const out: ExpiryAlert[] = [];
  for (const row of rows) {
    if (!['fixed_term', 'temporary'].includes(row.engagementType)) continue;
    if (row.status === 'ended') continue;
    if (!isValidDate(row.contractStart) || !isValidDate(row.contractEnd)) continue;
    const current = { start: row.contractStart, end: row.contractEnd };
    const span = spanThrough(current, row.history ?? []);
    const check = twoYearCheck(span);
    const daysLeft = daysBetween(today, row.contractEnd);
    // 2년 한도일 다음 날부터는 갱신할 길이 없다 — 체크 칸을 그리지 않는다(2판: 어제 2년을 채운 계약에 체크 칸이 나오던 것)
    const renewable = row.exempt ? true : renewalCeiling(current, row.history ?? []) > row.contractEnd;
    const base = { staffId: row.id, name: row.name, end: row.contractEnd, daysLeft, limitEnd: check.limitEnd, renewable };
    if (check.exceeds && !row.exempt) {
      out.push({ ...base, kind: 'over_limit', message: `이어서 일한 기간이 2년을 넘었어요(${check.limitEnd}까지). 기간 없는 계약으로 바꿔 주세요` });
    } else if (daysLeft < 0 && !row.exempt && today > check.limitEnd) {
      // 2년을 다 채운 계약이 끝났는데 아직 근무 중 → 한도일 다음 날부터 기간 없는 계약으로 볼 수 있다
      out.push({ ...base, kind: 'over_limit', message: `2년(${check.limitEnd}까지)을 채운 뒤에도 근무 중이에요. 기간 없는 계약으로 바꾸거나 종료를 정해 주세요` });
    } else if (daysLeft < 0) {
      out.push({ ...base, kind: 'expired_working', message: `계약이 ${-daysLeft}일 전에 끝났는데 아직 근무 중이에요. 갱신하거나 종료를 정해 주세요` });
    } else if (daysLeft <= leadDays && !row.exempt && check.daysLeftAfterEnd < leadDays) {
      out.push({ ...base, kind: 'limit_soon', message: check.daysLeftAfterEnd <= 0
        ? `D-${daysLeft} · 2년을 채워 더 갱신할 수 없어요. 기간 없는 계약으로 바꾸거나 끝내야 해요`
        : `D-${daysLeft} · 갱신해도 ${check.limitEnd}까지만 기간제로 쓸 수 있어요` });
    } else if (daysLeft <= leadDays) {
      out.push({ ...base, kind: 'expiring', message: `D-${daysLeft} · ${row.contractEnd}에 끝나요. 갱신할지 정해 주세요` });
    }
  }
  return out.sort((a, b) => ALERT_ORDER.indexOf(a.kind) - ALERT_ORDER.indexOf(b.kind) || a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'ko'));
}

export type RenewalPlan = {
  newStart: string; newEnd: string;
  /** 사업장이 고른 개월 수 */
  requestedMonths: number;
  /** 실제로 늘어나는 날 수(한도에 잘리면 고른 것보다 짧다) */
  addedDays: number;
  /** 사업장이 원한 기간이 2년을 넘어 한도일로 줄였는지 */
  capped: boolean;
  /** 한도에 닿아 더 갱신할 수 없음 → 기간 없는 계약으로 바꾸거나 끝내야 함 */
  mustConvert: boolean;
  /** 이번 갱신으로 1년을 넘겨 퇴직금이 생기는지(쪼개도 합쳐 따진다) */
  severanceFromThis: boolean;
  /** 이번 갱신으로 늘어나는 연차 최대 일수(주 15시간 이상일 때만 따진다. 5인 미만이면 화면에서 감춘다) */
  leaveAddedDays: number;
  note: string;
};

/** '한 번에 갱신': 지금 종료일 다음 날부터 months 개월. 2년 한도를 넘는 부분은 잘라서 보여 준다(넘기는 갱신은 만들지 않는다) */
export function planRenewal(row: Pick<ContractRow, 'contractStart' | 'contractEnd' | 'history' | 'exempt'>, months: number, weeklyHours = 40): RenewalPlan {
  if (!isValidDate(row.contractStart) || !isValidDate(row.contractEnd)) throw new Error('계약 시작일과 종료일을 먼저 넣어 주세요.');
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error('갱신 기간은 1~24개월로 골라 주세요.');
  const current = { start: row.contractStart, end: row.contractEnd };
  const span = spanThrough(current, row.history ?? []);
  const newStart = addDays(row.contractEnd, 1);
  const wanted = lastDayOfMonths(newStart, months);
  const limitEnd = lastDayOfYears(span.start, 2);
  const before = fills(span, 12);
  const ceiling = row.exempt ? null : renewalCeiling(current, row.history ?? []);
  if (ceiling !== null && ceiling <= row.contractEnd) {
    return { newStart, newEnd: row.contractEnd, requestedMonths: months, addedDays: 0, capped: true, mustConvert: true, severanceFromThis: false, leaveAddedDays: 0, note: span.end > limitEnd || newStart > limitEnd
      ? `이미 2년(${limitEnd}까지)을 채웠거나 뒤 계약과 이어져 넘어요. 기간 없는 계약으로 바꾸거나 끝내야 해요`
      : `늘리면 같은 사람의 뒤 계약과 이어져 2년을 넘어요. 기간 없는 계약으로 바꾸거나 뒤 계약을 먼저 정리해 주세요` };
  }
  const capped = ceiling !== null && wanted > ceiling;
  const newEnd = capped ? ceiling as string : wanted;
  const after = fills({ start: span.start, end: newEnd }, 12);
  const counts = weeklyHours >= 15; // 주 15시간 미만은 퇴직금·연차가 없다(퇴직급여법 제4조, 근로기준법 제18조 제3항)
  return {
    newStart, newEnd, requestedMonths: months, addedDays: daysBetween(row.contractEnd, newEnd), capped, mustConvert: capped,
    severanceFromThis: counts && !before && after,
    leaveAddedDays: counts ? annualLeaveMax({ start: span.start, end: newEnd }) - annualLeaveMax(span) : 0,
    note: capped ? (newEnd === limitEnd ? `2년 한도라 ${limitEnd}까지만 갱신돼요. 그 뒤에도 일하면 기간 없는 계약이 돼요` : `뒤 계약과 이어지면 2년을 넘어 ${newEnd}까지만 갱신돼요`) : `${newStart} ~ ${newEnd} (${months}개월)`,
  };
}

/**
 * 쪼개기 경고: 1년 바로 전에 끝내고 짧은 공백 뒤 다시 계약하는 모양(퇴직금·연차 회피로 보일 수 있음).
 * 잇닿은 이런 계약을 만들어 주지 않고, 합친 기간으로 의무를 보여 준다.
 */
export function splitWarning(history: ContractPeriod[], gapToleranceDays = 31): string | null {
  const valid = history.filter(p => isValidDate(p.start) && isValidDate(p.end)).sort((a, b) => (a.start < b.start ? -1 : 1));
  for (let i = 1; i < valid.length; i += 1) {
    const prev = valid[i - 1], next = valid[i];
    const gap = daysBetween(prev.end, next.start) - 1;
    const prevDays = inclusiveDays(prev.start, prev.end);
    if (gap >= 0 && gap <= gapToleranceDays && prevDays >= 300 && !fills(prev, 12)) {
      return `${prev.end}에 1년을 못 채우고 끝난 뒤 ${gap}일 만에 다시 계약했어요. 퇴직금·연차는 합친 기간으로 따져요`;
    }
  }
  return null;
}

/**
 * 주 소정근로시간: 근무 요일마다 (퇴근 - 출근 - 휴게). 퇴근이 출근보다 이르면 다음 날 퇴근(야간)으로 본다.
 * 판정용이라 반올림하지 않는다(2판: 898분 = 14.97시간을 15.0시간으로 올려 '주 15시간 이상'으로 판정하던 것). 화면에는 formatWeeklyHours 로 버려서 보여 준다.
 */
export function weeklyScheduledHours(days: { start: string; end: string }[], breakMinutes: number) {
  return weeklyScheduledMinutes(days, breakMinutes) / 60;
}
/** 화면 표시용: 소수 첫째 자리 아래를 버린다(14.97 → 14.9). 판정에는 쓰지 않는다 */
export function formatWeeklyHours(hours: number) { return Math.floor(hours * 10 + 1e-9) / 10; }
export function weeklyScheduledMinutes(days: { start: string; end: string }[], breakMinutes: number) {
  const min = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  let total = 0;
  for (const day of days) {
    let span = min(day.end) - min(day.start);
    if (span <= 0) span += 24 * 60;
    total += Math.max(0, span - breakMinutes);
  }
  return total;
}

export type EngagementSuggestion = {
  engagementType: 'regular' | 'fixed_term' | 'daily';
  /** 화면 한 줄 */
  headline: string;
  /** 형태를 잘못 고를 때 생기는 위험을 미리 알리는 줄 */
  warnings: string[];
};

/**
 * '어떤 일인지'(시작일·끝나는 날 또는 없음·주 몇 시간)만 받아 근무 형태를 정한다.
 * 근로자인지 용역인지는 T-GIG 판정 도우미(lib/work-status/check.ts) 몫이고, 여기는 근로계약 안에서의 형태만 고른다.
 */
export function suggestEngagement(input: { start: string; end: string | null; weeklyHours: number; exempt?: boolean }): EngagementSuggestion {
  const warnings: string[] = [];
  if (!input.end) return { engagementType: 'regular', headline: '끝나는 날이 없으면 상시 직원이에요', warnings };
  const span = { start: input.start, end: input.end };
  if (span.end < span.start) throw new Error('끝나는 날이 시작일보다 빨라요.');
  if (!fills(span, 1)) {
    return { engagementType: 'daily', headline: '한 달이 안 되는 일은 단기 근무로 등록해요', warnings };
  }
  const check = twoYearCheck(span);
  if (check.exceeds && !input.exempt) {
    return { engagementType: 'regular', headline: `2년을 넘는 일은 기간제로 쓸 수 없어요 — 상시 직원으로 등록해요`, warnings: [`기간제법 제4조: ${check.limitEnd} 다음 날부터는 기간 없는 계약으로 봐요`] };
  }
  const days = inclusiveDays(span.start, span.end);
  if (days >= 300 && !fills(span, 12) && input.weeklyHours >= 15) {
    warnings.push(`1년에서 ${daysBetween(span.end, lastDayOfYears(span.start, 1))}일 모자라요. 일이 1년 넘게 이어질 거라면 처음부터 실제 기간으로 적어 주세요 — 나눠 계약해도 퇴직금은 합쳐 따져요`);
  }
  if (input.weeklyHours < 15) warnings.push('주 15시간 미만이라 주휴·연차·퇴직금이 없어요. 실제로 더 일하면 그 시간으로 다시 따져요');
  return { engagementType: 'fixed_term', headline: `기간제 계약이에요(${span.start} ~ ${span.end})`, warnings };
}
