import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { holidayLeaveWarning, holidayMessages, holidaysInLeave } from '../../../admin-web/lib/kr-holidays';
import { holidayNotInFrozenText, holidayPayLine } from '../../../admin-web/lib/payroll-export';
import { parseMyStaffMonthPay, staffHolidayLines } from '../staff-pay-estimate';

const base = { state: 'draft', approvable: true, blockers: [], minutes: 480, days: 1, shortfall_total: 0, excluded_count: 0, outside_contract: [], unknown_year: false,
  segments: [{ pay_basis: 'hourly', pay_rate: 10320, first_work_date: '2026-12-22', last_work_date: '2026-12-22', minutes: 480, days: 1, amount: 82_560 }], gross: 165_120 };
const row = (pay: object) => ({ rows: [{ staff_id: 's', facility_name: '잇닿 약국', worker_kind: 'staff', pay }] });
const holiday = { holiday_minutes: 480, holiday_amount: 82_560, holiday_lines: [{ work_date: '2026-12-25', name: '성탄절', minutes: 480, amount: 82_560 }], holiday_not_in_frozen: null };

describe('근무자 카드 공휴일 유급(2026-12-24)', () => {
  it('총액 = 근태 + 공휴일, 줄에 날짜와 금액', () => {
    const [card] = parseMyStaffMonthPay(row({ ...base, ...holiday }), '2026-12-01');
    expect(card.gross).toBe(165_120);
    expect(staffHolidayLines(card).paid).toBe('공휴일 유급 8시간(12/25 성탄절) · 82,560원');
  });
  it('공휴일 칸이 없는 옛 DB 에서도 그대로 읽는다(앱 먼저 배포)', () => {
    const [card] = parseMyStaffMonthPay(row({ ...base, gross: 82_560 }), '2026-12-01');
    expect(staffHolidayLines(card)).toEqual({ paid: null, notInFrozen: null });
  });
  it('합이 다르거나 모양이 틀리면 멈춘다', () => {
    expect(() => parseMyStaffMonthPay(row({ ...base, ...holiday, holiday_amount: 82_559 }), '2026-12-01')).toThrow(/amount sum/);
    expect(() => parseMyStaffMonthPay(row({ ...base, ...holiday, holiday_lines: 'x' }), '2026-12-01')).toThrow(/holiday_lines/);
  });
  it('계산 전에 확정된 달은 따로 알린다', () => {
    const [card] = parseMyStaffMonthPay(row({ ...base, gross: 82_560, holiday_not_in_frozen: 82_560 }), '2026-12-01');
    expect(staffHolidayLines(card).notInFrozen).toContain('82,560원은 사업장에 확인');
  });
});

describe('관리자 공휴일 줄·알림', () => {
  it('유급 줄', () => {
    expect(holidayPayLine({ minutes: 480, amount: 82_560, lines: holiday.holiday_lines })).toMatch(/^공휴일 유급 8시간.*\(12\/25 성탄절\) · 82,560원$/);
    expect(holidayPayLine({ minutes: 0, amount: 0, lines: [] })).toBeNull();
    expect(holidayPayLine({ minutes: 480, amount: null, lines: holiday.holiday_lines }, true)).toContain('최종액에 포함');
    expect(holidayNotInFrozenText(82_560)).toContain('82,560원은 따로 지급');
    expect(holidayNotInFrozenText(null)).toBeNull();
  });
  it('일한 공휴일: 더 줄 금액 · 월급 · 노동절은 휴일대체 문구 없음', () => {
    const [m] = holidayMessages({ holiday_work: [{ work_date: '2026-12-25', name: '성탄절', worked_minutes: 480, holiday_amount: 82_560, premium_amount: 41_280 }] });
    expect(m).toBe('12/25 성탄절에 일했어요. 123,840원을 더 지급해야 해요(유급휴일분 82,560원 + 휴일 가산 41,280원). 이 금액은 총액에 없어요. 근로자대표와 서면으로 휴일을 바꿨다면 해당 없어요.');
    const [may] = holidayMessages({ holiday_work: [{ work_date: '2027-05-01', name: '노동절', worked_minutes: 480, holiday_amount: 82_560, premium_amount: 0 }] });
    expect(may).not.toContain('서면으로');
    const [month] = holidayMessages({ holiday_work: [{ work_date: '2026-12-25', name: '성탄절', worked_minutes: 480, pay_basis: 'monthly', holiday_amount: null, premium_amount: null }] });
    expect(month).toContain('월급과 별도로');
    const [mayMonth] = holidayMessages({ holiday_work: [{ work_date: '2027-05-01', name: '노동절', worked_minutes: 480, pay_basis: 'monthly', premium_applies: false, holiday_amount: null, premium_amount: null }] });
    expect(mayMonth).toBe('5/1 노동절에 일했어요. 월급과 별도로 그날 일한 임금을 계산해 주세요.');
    expect(holidayMessages({ holiday_warnings: [{ code: 'legacy_leave', work_date: '2026-12-25', name: '성탄절' }] })[0]).toContain('이미 포함돼');
    expect(holidayMessages({ holiday_warnings: [{ code: 'unpaid_leave', work_date: '2026-12-25', name: '성탄절' }] })[0]).toContain('병가·기타 휴가 기간이라 넣지 않았어요');
  });
  it('5인 미만도 노동절은 연차를 쓰지 않는다', () => {
    const h = holidaysInLeave({ start_date: '2028-05-01', end_date: '2028-05-05' }, [1, 2, 3, 4, 5]);
    expect(holidayLeaveWarning([{ date: '2027-05-01', name: '노동절' }], false, 'pending-single')).toContain('노동절');
    expect(holidayLeaveWarning([{ date: '2027-05-05', name: '어린이날' }], false)).toBeNull();
    expect(h).toEqual([]); // 2028 표는 아직 없음 — 해마다 늘릴 것
  });
});
