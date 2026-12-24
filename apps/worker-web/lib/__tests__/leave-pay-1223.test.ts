// 2026-12-23 연차수당(결정 1B·2B·3A·카드 6절) — 앱 쪽 시험.
// 금액 계산은 DB(staff_month_calc v2)가 하고, 앱은 그 값을 검증·표시만 한다. 여기서는
// ① 일수 → 시간 환산(시행령 별표2)과 그날 계약 분 공식(DB 와 같은 공식의 미리보기)
// ② 급여 응답의 휴가 칸 해석(옛 응답 기본값·모양 검사·총액 = 근태 구간 + 휴가)
// ③ 화면·CSV 문구(유급휴가·무급 휴가·5인 미만 문구, 금지어 없음)을 고정한다.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminContext: vi.fn() }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => null, userClient: () => null }));
vi.mock('@/lib/supabase', () => ({ adminClient: () => null, userClient: () => null }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));

import { dailyCapMinutes, dayContractMinutes, GRANT_ROUND_UP_HOURS, grantMinutesFromDays, leaveBalanceText, leaveHoursText, roundGrantMinutes, weeklyContractMinutes } from '../../../admin-web/lib/leave-hours';
import { contractObligations } from '../../../admin-web/lib/fixed-term-contract';
import { readLeave } from '../../../admin-web/lib/db/payroll';
import {
  leaveExportCells, leaveNotInFrozenText, legacyLeaveLine, leavePayLine, paidLeaveWord, PAYROLL_EXPORT_HEADER, shiftExportRow, staffExportRow,
  UNPAID_LEAVE_NOTICE, unpaidLeaveLine,
} from '../../../admin-web/lib/payroll-export';
import { parseMyStaffMonthPay, staffLeaveLines } from '../staff-pay-estimate';
import { holidayLeaveWarning, holidaysInLeave, KR_PUBLIC_HOLIDAYS } from '../../../admin-web/lib/kr-holidays';
import { formatLeaveAmount } from '../leave-display';

const H = 60;

describe('그날 계약 근무 분 — 끝 − 시작 − 휴게, 0~480(DB private 함수와 같은 공식)', () => {
  it('결정 카드 예시', () => {
    expect(dayContractMinutes('09:00', '18:00', 60)).toBe(480); // H1 하루 8시간
    expect(dayContractMinutes('13:00', '17:00', 0)).toBe(240); // H2 약국 오후 파트 4시간
    expect(dayContractMinutes('08:00', '21:00', 60)).toBe(480); // H4 12시간 교대 → 소정 8시간 상한
    expect(dayContractMinutes('09:00', '16:00', 30)).toBe(390); // H6
    expect(dayContractMinutes('22:00', '07:00', 60)).toBe(480); // 야간(끝 ≤ 시작 → 다음 날)
    expect(dayContractMinutes('09:00', '09:30', 60)).toBe(0); // 휴게가 더 길면 0
  });
  it('주 소정 분: 요일별 시간 반영, 주 40시간 상한', () => {
    expect(weeklyContractMinutes({ weekdays: [1, 2, 3, 4, 5], defaultStart: '09:00:00', defaultEnd: '18:00:00', breakMinutes: 60 })).toBe(2400);
    expect(weeklyContractMinutes({ weekdays: [1, 2, 3, 4, 5], defaultStart: '13:00', defaultEnd: '17:00', breakMinutes: 0 })).toBe(1200);
    expect(weeklyContractMinutes({ weekdays: [1, 3, 5], defaultStart: '09:00', defaultEnd: '18:00', breakMinutes: 60 })).toBe(1440);
    // 평일 09–17 휴게 0(8시간) + 토요일 09–13(4시간) → 44시간이지만 40시간 상한
    expect(weeklyContractMinutes({ weekdays: [1, 2, 3, 4, 5, 6], defaultStart: '09:00', defaultEnd: '17:00', breakMinutes: 0, weekdayHours: { 6: { start: '09:00', end: '13:00' } } })).toBe(2400);
    expect(weeklyContractMinutes({ weekdays: [6], defaultStart: '09:00', defaultEnd: '17:00', breakMinutes: 0, weekdayHours: { 6: { start: '09:00', end: '13:00' } } })).toBe(240);
  });
});

describe('일수로 부여 → 시간(시행령 별표2 비례, 1시간 미만은 1시간)', () => {
  it('통상 근로자(주 40시간)·주 40시간을 모를 때는 일수 × 8시간 그대로', () => {
    expect(grantMinutesFromDays(15, 2400)).toBe(120 * H);
    expect(grantMinutesFromDays(15, 0)).toBe(120 * H);
    expect(grantMinutesFromDays(15, null)).toBe(120 * H);
    expect(grantMinutesFromDays(0.5, 2400)).toBe(4 * H);
  });
  it('단시간: 15일 × 주 20시간 = 60시간, 15일 × 주 24시간 = 72시간', () => {
    expect(grantMinutesFromDays(15, 1200)).toBe(60 * H);
    expect(grantMinutesFromDays(15, 1440)).toBe(72 * H);
  });
  it('월 개근 1일 × 주 24시간 = 4.8시간 → 5시간(올림) [확인 필요: 노무사]', () => {
    expect(grantMinutesFromDays(1, 1440)).toBe(5 * H);
    expect(grantMinutesFromDays(11, 1440)).toBe(53 * H); // 52.8 → 53
  });
  it('계약서 화면: 주 40시간 미만이면 최대 연차를 시간으로도 보인다(카드 6절)', () => {
    const span = { start: '2026-01-01', end: '2027-06-30' };
    const part = contractObligations({ span, weeklyHours: 24, fiveOrMore: true, weeklyContractMinutes: 1440 });
    expect(part.annualLeaveDays).toBe(26); // 11 + 15
    expect(part.annualLeaveMinutes).toBe(Math.ceil(26 * 1440 / 300) * H); // 124.8 → 125시간
    expect(part.annualLeaveReason).toContain('최대 26일');
    expect(part.annualLeaveReason).toContain('시간으로는 최대 125시간');
    const full = contractObligations({ span, weeklyHours: 40, fiveOrMore: true });
    expect(full.annualLeaveMinutes).toBe(26 * 480);
    expect(full.annualLeaveReason).not.toContain('시간으로는');
    const small = contractObligations({ span, weeklyHours: 24, fiveOrMore: false, weeklyContractMinutes: 1440 });
    expect(small.annualLeaveMinutes).toBeNull();
  });
});

describe('휴가 표시는 시간 먼저', () => {
  it('관리자·근무자 같은 규칙', () => {
    expect(leaveHoursText(90)).toBe('1시간 30분');
    expect(leaveBalanceText(7200)).toBe('120시간 (8시간 기준 15일)');
    expect(leaveBalanceText(240)).toBe('4시간');
    expect(formatLeaveAmount(7200)).toBe('120시간 (8시간 기준 15일)');
    expect(formatLeaveAmount(240)).toBe('4시간');
  });
});

describe('부여 끝수 올림·하루 상한은 한 곳(DB 와 같은 값)', () => {
  it('올림 함수: 켬 288 → 300, 끔 288 그대로 · 하루 상한 480', () => {
    expect(roundGrantMinutes(288)).toBe(300);
    expect(roundGrantMinutes(288, false)).toBe(288);
    expect(roundGrantMinutes(300)).toBe(300);
    expect(GRANT_ROUND_UP_HOURS).toBe(true);
    expect(dailyCapMinutes()).toBe(480);
    expect(dayContractMinutes('08:00', '21:00', 60)).toBe(dailyCapMinutes());
  });
});

describe('관리자 급여 응답의 휴가 칸(readLeave)', () => {
  it('옛 응답·v1 확정 행: 칸이 없으면 0·[] (금액이 미정이면 휴가 금액도 미정)', () => {
    expect(readLeave({ gross: 100_000 })).toEqual({ paidMinutes: 0, amount: 0, unpaidMinutes: 0, notInFrozen: null, lines: [], legacyMinutes: 0, warnings: [] });
    expect(readLeave({ gross: null })?.amount).toBeNull();
  });
  it('v2 응답을 그대로 읽는다', () => {
    const leave = readLeave({
      gross: 123_840, leave_minutes: 480, leave_amount: 82_560, unpaid_leave_minutes: 240, leave_not_in_frozen: null,
      leave_lines: [
        { work_date: '2026-12-14', leave_type: 'annual', paid: true, minutes: 480, day_minutes: 480, pay_basis: 'hourly', pay_rate: 10_320, amount: 82_560, note: null },
        { work_date: '2026-12-15', leave_type: 'sick', paid: false, minutes: 240, day_minutes: 240, pay_basis: 'hourly', pay_rate: 10_320, amount: 0, note: 'unpaid_type' },
      ],
    });
    expect(leave).toMatchObject({ paidMinutes: 480, amount: 82_560, unpaidMinutes: 240, lines: [{ amount: 82_560 }, { paid: false }] });
  });
  it('소수 분(390분 날 반반차 97.5분)은 받는다 · 옛 휴가·겹침 경고 칸', () => {
    const leave = readLeave({ gross: 17_388, leave_minutes: 97.5, leave_amount: 17_388, legacy_leave_minutes: 480,
      leave_warnings: [{ code: 'leave_overlap', work_date: '2027-01-05', minutes: 480, paid_minutes: 0 }],
      leave_lines: [{ work_date: '2027-01-04', leave_type: 'quarter_day', paid: true, minutes: 97.5, amount: 17_388, note: null }] });
    expect(leave).toMatchObject({ paidMinutes: 97.5, legacyMinutes: 480, warnings: [{ code: 'leave_overlap' }] });
    expect(legacyLeaveLine({ legacyMinutes: 480 })).toBe('유급휴가 8시간(연차수당 계산 전에 승인) · 금액에 넣지 않았어요. 따로 지급해 주세요.');
    expect(legacyLeaveLine({ legacyMinutes: 0 })).toBeNull();
  });
  it('모양이 틀리면 null(화면을 멈춘다)', () => {
    expect(readLeave({ gross: 1, leave_minutes: -1 })).toBeNull();
    expect(readLeave({ gross: 1, leave_amount: 1.5 })).toBeNull();
    expect(readLeave({ gross: 1, leave_lines: [{ work_date: '2026-12-14', leave_type: 'vacation', paid: true, minutes: 1, amount: 1 }] as never })).toBeNull();
  });
});

describe('관리자 화면·CSV 문구', () => {
  const leave = { paidMinutes: 240, amount: 41_280, unpaidMinutes: 480, notInFrozen: null, legacyMinutes: 0, warnings: [], lines: [{ work_date: '2026-12-14', leave_type: 'annual' as const, paid: true, minutes: 240, amount: 41_280 }] };
  it('유급휴가 줄 · 5인 미만은 사업장이 정한 유급휴가', () => {
    expect(leavePayLine(leave, true)).toBe('유급휴가 4시간 · 41,280원');
    expect(leavePayLine(leave, false)).toBe('사업장이 정한 유급휴가 4시간 · 41,280원');
    expect(paidLeaveWord(null)).toBe('유급휴가');
    expect(leavePayLine({ ...leave, lines: [{ ...leave.lines[0], note: 'monthly_included' as const, amount: 0 }], amount: 0 }, true)).toBe('유급휴가 4시간 · 월급에 포함');
    expect(leavePayLine({ ...leave, paidMinutes: 0 }, true)).toBeNull();
  });
  it('무급 휴가 줄과 안내(결정 3A)', () => {
    expect(unpaidLeaveLine(leave)).toBe('무급 휴가 8시간 · 0원');
    expect(UNPAID_LEAVE_NOTICE).toContain('배우자 출산휴가');
    expect(leaveNotInFrozenText(82_560)).toBe('이 달은 연차수당 계산 전에 확정됐어요 · 유급휴가 82,560원은 따로 지급해 주세요.');
    expect(leaveNotInFrozenText(null)).toBeNull();
  });
  it('CSV 새 칸 3개(급여 미반영 기록 다음) · 공고 행도 칸 수가 같다', () => {
    const i = PAYROLL_EXPORT_HEADER.indexOf('유급휴가 시간');
    expect(PAYROLL_EXPORT_HEADER.slice(i - 1, i + 4)).toEqual(['급여 미반영 기록(건)', '유급휴가 시간', '유급휴가 금액', '무급 휴가 시간', '세전 예상액']);
    expect(leaveExportCells(leave)).toEqual(['4시간 0분', 41_280, '8시간 0분']);
    expect(leaveExportCells(undefined)).toEqual(['', '', '']);
    const cells = staffExportRow({ saved: false, status: 'draft', needsProration: false, grossAmount: 41_280, netAmount: null, periodMonth: '2026-12-01', workerName: '김', workedMinutes: 0, excludedRecords: 0, bankName: null, accountLast4: null, leave }, undefined);
    expect(cells).toHaveLength(PAYROLL_EXPORT_HEADER.length);
    expect(cells.slice(i, i + 3)).toEqual(['4시간 0분', 41_280, '8시간 0분']);
    expect(String(cells[PAYROLL_EXPORT_HEADER.indexOf('확인 사항')])).toContain('배우자 출산휴가');
    expect(shiftExportRow({ grossAmount: 1, netAmount: 1, deductionStatus: 'unconfirmed', status: 'draft', paidDate: '' })).toHaveLength(PAYROLL_EXPORT_HEADER.length);
  });
});

describe('근무자 카드 — 총액 = 근태 구간 합 + 유급휴가 금액', () => {
  const row = (pay: Record<string, unknown>) => ({ rows: [{ staff_id: 's-1', facility_name: '잇닿 약국', worker_kind: 'staff', pay }] });
  const base = {
    state: 'draft', approvable: true, blockers: [], minutes: 240, days: 1, shortfall_total: 0, excluded_count: 0, outside_contract: [], unknown_year: false,
    segments: [{ pay_basis: 'hourly', pay_rate: 10_320, first_work_date: '2026-12-01', last_work_date: '2026-12-01', minutes: 240, days: 1, amount: 41_280 }],
  };
  it('시급 10,320 · 근무 4시간 + 연차 8시간 = 41,280 + 82,560', () => {
    const [card] = parseMyStaffMonthPay(row({ ...base, gross: 123_840, leave_minutes: 480, leave_amount: 82_560, unpaid_leave_minutes: 0,
      leave_lines: [{ work_date: '2026-12-14', leave_type: 'annual', half_day_period: null, paid: true, minutes: 480, amount: 82_560 }] }), '2026-12-01');
    expect(card.gross).toBe(123_840);
    expect(card.leave).toMatchObject({ paidMinutes: 480, amount: 82_560, lines: [{ workDate: '2026-12-14', leaveType: 'annual', paid: true }] });
    expect(staffLeaveLines(card)).toEqual({ paid: '유급휴가 8시간 · 82,560원', unpaid: null, notInFrozen: null, legacy: null });
  });
  it('휴가 금액을 빼먹은 총액은 멈춘다', () => {
    expect(() => parseMyStaffMonthPay(row({ ...base, gross: 123_840 }), '2026-12-01')).toThrow(/Segment amount sum mismatch/);
  });
  it('옛 응답(휴가 칸 없음)은 휴가 0 · 병가는 무급 줄', () => {
    const [old] = parseMyStaffMonthPay(row({ ...base, gross: 41_280 }), '2026-12-01');
    expect(old.leave).toEqual({ paidMinutes: 0, amount: 0, unpaidMinutes: 0, notInFrozen: null, lines: [], legacyMinutes: 0 });
    const [sick] = parseMyStaffMonthPay(row({ ...base, gross: 41_280, leave_minutes: 0, leave_amount: 0, unpaid_leave_minutes: 480, leave_lines: [] }), '2026-12-01');
    expect(staffLeaveLines(sick).unpaid).toBe('무급 휴가(병가·기타) 8시간 · 0원 — 사업장이 유급으로 정했다면 따로 지급돼요.');
  });
  it('소수 분 휴가(97.5분)·옛 휴가 줄', () => {
    const [card] = parseMyStaffMonthPay(row({ ...base, minutes: 0, days: 0, segments: [], gross: 17_388, leave_minutes: 97.5, leave_amount: 17_388,
      legacy_leave_minutes: 480, leave_lines: [{ work_date: '2027-01-04', leave_type: 'quarter_day', half_day_period: null, paid: true, minutes: 97.5, amount: 17_388 }] }), '2026-12-01');
    expect(card.leave).toMatchObject({ paidMinutes: 97.5, legacyMinutes: 480 });
    expect(staffLeaveLines(card).legacy).toBe('연차수당 계산 전에 승인된 휴가 8시간은 이 금액에 없어요. 사업장에 확인해 주세요.');
  });
  it('휴가 칸 모양이 틀리면 멈춘다', () => {
    expect(() => parseMyStaffMonthPay(row({ ...base, gross: 41_280, leave_minutes: 'x' }), '2026-12-01')).toThrow(/leave_minutes/);
    expect(() => parseMyStaffMonthPay(row({ ...base, gross: 41_280, leave_lines: [{ work_date: '2026-12-14', leave_type: 'annual', paid: 'yes', minutes: 1 }] }), '2026-12-01')).toThrow(/leave_lines/);
  });
});

describe('공휴일 경고(경고만, 계산 불변) — 앱 표 = DB 표', () => {
  it('앱 표와 마이그레이션 private.kr_public_holiday 표가 같다', () => {
    const sql = readFileSync(new URL('../../../../supabase/migrations/20261224020000_staff_holiday_pay.sql', import.meta.url), 'utf8');
    const body = sql.slice(sql.indexOf('FUNCTION private.kr_public_holiday'), sql.indexOf('REVOKE ALL ON FUNCTION private.kr_public_holiday'));
    const fromSql = Object.fromEntries([...body.matchAll(/\('(\d{4}-\d{2}-\d{2})', '([^']+)'\)/g)].map((m) => [m[1], m[2]]));
    expect(Object.keys(fromSql).length).toBeGreaterThan(30);
    expect(fromSql).toEqual(KR_PUBLIC_HOLIDAYS);
  });
  it('기간에 낀 공휴일: 근무요일만 · 날짜별 기록이 있으면 그 날짜만', () => {
    expect(holidaysInLeave({ start_date: '2026-12-30', end_date: '2027-01-04' }, [1, 2, 3, 4, 5])).toEqual([{ date: '2027-01-01', name: '신정' }]);
    expect(holidaysInLeave({ start_date: '2027-02-05', end_date: '2027-02-08' }, [1, 2, 3, 4, 5])).toEqual([{ date: '2027-02-05', name: '설날 연휴' }, { date: '2027-02-08', name: '대체공휴일' }]);
    expect(holidaysInLeave({ start_date: '2026-12-24', end_date: '2026-12-25', leave_days: [{ d: '2026-12-24', m: 480, b: 480 }] })).toEqual([]);
  });
  it('문구: 5인 이상·모름은 경고, 5인 미만은 없음', () => {
    const h = [{ date: '2027-01-01', name: '신정' }];
    expect(holidayLeaveWarning(h, true)).toBe('공휴일 1일(1/1 신정)까지 연차로 차감된 휴가예요. 바로잡으려면 승인을 취소하고 다시 등록해 주세요. 다시 등록하면 공휴일은 빼고 차감해요.');
    expect(holidayLeaveWarning(h, true, 'pending')).toBe('공휴일 1일이 끼어 있어요(1/1 신정). 승인하면 공휴일은 빼고 차감해요.');
    expect(holidayLeaveWarning(h, true, 'pending-single')).toBe('1/1 신정은 공휴일이라 연차를 쓰지 않아도 돼요. 반려해 주세요.');
    expect(holidayLeaveWarning(h, false, 'pending-single')).toBeNull();
    expect(holidayLeaveWarning(h, null)).not.toBeNull();
    expect(holidayLeaveWarning(h, false)).toBeNull();
    expect(holidayLeaveWarning([], true)).toBeNull();
  });
});

describe('근무자 카드 5인 미만 문구', () => {
  it('facility_is_5plus=false 면 사업장이 정한 유급휴가 · 모르면 유급휴가', () => {
    const pay = { state: 'draft', approvable: true, blockers: [], minutes: 0, days: 0, shortfall_total: 0, excluded_count: 0, outside_contract: [], unknown_year: false,
      segments: [], gross: 41_280, leave_minutes: 240, leave_amount: 41_280, leave_lines: [] };
    const [small] = parseMyStaffMonthPay({ rows: [{ staff_id: 's', facility_name: '잇닿 약국', facility_is_5plus: false, worker_kind: 'staff', pay }] }, '2026-12-01');
    expect(staffLeaveLines(small).paid).toBe('사업장이 정한 유급휴가 4시간 · 41,280원');
    const [unknown] = parseMyStaffMonthPay({ rows: [{ staff_id: 's', facility_name: '잇닿 약국', worker_kind: 'staff', pay }] }, '2026-12-01');
    expect(staffLeaveLines(unknown).paid).toBe('유급휴가 4시간 · 41,280원');
  });
});

describe('문구 규칙(해요체·금지어)', () => {
  const files = [
    '../../../admin-web/lib/leave-hours.ts', '../../../admin-web/app/leave/LeaveGrantFields.tsx', '../../../admin-web/app/leave/page.tsx',
    '../../../admin-web/lib/payroll-export.ts', '../../../admin-web/app/payroll/page.tsx', '../staff-pay-estimate.ts', '../leave-display.ts', '../../../admin-web/lib/kr-holidays.ts',
  ];
  it('매칭·추천·시프트 없음', () => {
    for (const f of files) {
      const text = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(text, f).not.toMatch(/매칭|추천|맞춰 드립니다|시프트/);
    }
  });
});
