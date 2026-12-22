import { describe, expect, it } from 'vitest';
import { approvedLeaveMinutesInMonth, PAYROLL_EXPORT_HEADER, staffExportAmounts, staffExportRow } from '../../../admin-web/lib/payroll-export';
const row = { saved: false, status: 'draft', needsProration: false, grossAmount: 3000000, netAmount: 2900000 };
describe('payroll CSV amount review status', () => {
  it('leaves unreviewed payment amounts empty, even for saved drafts', () => {
    for (const saved of [false, true]) for (const status of ['draft', 'collecting', 'config_required']) {
      expect(staffExportAmounts({ ...row, saved, status }).net).toBe('');
    }
  });
  it('leaves a draft requiring a manual gross empty, even with a stale monthly rate', () => {
    expect(staffExportAmounts({ ...row, needsProration: true })).toEqual({ gross: '', net: '', basis: '최종 세전액 입력 필요' });
  });
  it('preserves confirmed amounts including prorated and zero amounts', () => {
    for (const status of ['approved', 'exported', 'paid']) {
      expect(staffExportAmounts({ ...row, saved: true, status, needsProration: true })).toEqual({ gross: 3000000, net: 2900000, basis: '확정' });
    }
    expect(staffExportAmounts({ ...row, saved: true, status: 'approved', netAmount: 0 }).net).toBe(0);
  });
});

const weekdays = {work_weekdays:[1,2,3,4,5], updated_at:'2026-10-01T00:00:00Z'};
const leave = {
  start_date:'2026-11-27', end_date:'2026-12-01', created_at:'2026-11-24T00:00:00Z',
  requested_minutes:1440, facility_staff:weekdays,
};
const november = ['2026-11-01', '2026-11-30'] as const;
const december = ['2026-12-01', '2026-12-31'] as const;

describe('월간 급여 CSV의 승인 휴가', () => {
  it.each([60, 120, 240, 480, 960])('같은 달이면 승인분 %i를 그대로 집계한다', minutes => {
    const record = {...leave, start_date:'2026-11-24', end_date:'2026-11-25', requested_minutes:minutes, facility_staff:null};
    expect(approvedLeaveMinutesInMonth(record, ...november)).toBe(minutes);
    expect(approvedLeaveMinutesInMonth(record, ...december)).toBe(0);
  });
  it('평일 근무자의 금~화 휴가는 주말을 빼며 양월의 합은 신청 승인분과 같다', () => {
    const first = approvedLeaveMinutesInMonth(leave, ...november);
    const second = approvedLeaveMinutesInMonth(leave, ...december);
    expect([first, second]).toEqual([960, 480]);
    expect(first! + second!).toBe(leave.requested_minutes);
  });
  it('토·일·화 근무인 직원은 자신의 근무요일로 나눈다', () => {
    const record = {...leave, start_date:'2026-11-29', requested_minutes:960, facility_staff:[{...weekdays,work_weekdays:[6,7,2]}]};
    expect([approvedLeaveMinutesInMonth(record, ...november), approvedLeaveMinutesInMonth(record, ...december)]).toEqual([480, 480]);
  });
  it('옛 달력일 기준 요청은 직원 근무요일 이력이 없어도 양월의 분을 확정할 수 있다', () => {
    const old = {...leave, requested_minutes:5*480, facility_staff:null};
    expect([approvedLeaveMinutesInMonth(old, ...november), approvedLeaveMinutesInMonth(old, ...december)]).toEqual([4*480, 480]);
  });
  it('요청 후 근무요일이 바뀌거나 승인분과 계산이 다르면 월별 합계를 확인 대상으로 표시한다', () => {
    const changed = {...leave, facility_staff:{work_weekdays:[5,6,7], updated_at:'2026-12-02T00:00:00Z'}};
    const mismatch = {...leave, requested_minutes:480};
    for (const record of [changed, mismatch, {...leave, facility_staff:null}]) {
      expect(approvedLeaveMinutesInMonth(record, ...november)).toBeNull();
      expect(approvedLeaveMinutesInMonth(record, ...december)).toBeNull();
    }
    const employee = {...row,status:'draft' as const,periodMonth:'2026-11-01',workerName:'담당자',workedMinutes:0,excludedRecords:0,bankName:null,accountLast4:null};
    const column = PAYROLL_EXPORT_HEADER.indexOf('휴가 사용(일)');
    expect(staffExportRow(employee, undefined, null)[column]).toBe('월별 사용일 확인 필요');
    expect(staffExportRow(employee, undefined)[column]).toBe(0);
  });
});
