import { describe, expect, it } from 'vitest';
import { effectiveStaffStart, staffInPayrollMonth } from '../../../admin-web/lib/staff-start';

// 2026-12-04 관리자 검증 #3: 입사일을 비우고 등록한 직원이 등록 전 달 급여에 월급 전액으로 잡혔다
describe('입사일이 빈 직원의 급여 시작일', () => {
  it('입사일이 있으면 그 날짜, 없으면 등록일(한국 날짜), 둘 다 없으면 제한 없음', () => {
    expect(effectiveStaffStart('2026-03-02', '2026-11-20T01:00:00Z')).toBe('2026-03-02');
    expect(effectiveStaffStart(null, '2026-11-20T01:00:00Z')).toBe('2026-11-20');
    // UTC 로는 9/30 이지만 한국 시간으로는 10/1 새벽에 등록한 직원
    expect(effectiveStaffStart(null, '2026-09-30T16:00:00Z')).toBe('2026-10-01');
    expect(effectiveStaffStart(null, null)).toBeNull();
    expect(effectiveStaffStart(undefined, '날짜 아님')).toBeNull();
  });
  const month = ['2026-09-01', '2026-09-30'] as const;
  it('등록한 달과 그 뒤 달에는 나오고, 등록 전 달에는 나오지 않는다', () => {
    const staff = { contract_start: null, contract_end: null, created_at: '2026-09-20T03:00:00Z' };
    expect(staffInPayrollMonth(staff, ...month, false)).toBe(true);
    expect(staffInPayrollMonth(staff, '2026-10-01', '2026-10-31', false)).toBe(true);
    expect(staffInPayrollMonth(staff, '2026-08-01', '2026-08-31', false)).toBe(false);
  });
  it('등록 전 달이라도 그 달 근태 기록이 있으면 나온다(옮겨 넣은 기록·매일 새로 만드는 시연 직원)', () => {
    const staff = { contract_start: null, contract_end: null, created_at: '2026-12-09T00:00:00Z' };
    expect(staffInPayrollMonth(staff, ...month, true)).toBe(true);
    expect(staffInPayrollMonth(staff, ...month, false)).toBe(false);
  });
  it('입사일을 넣은 직원은 예전 규칙 그대로 — 등록일·근태 기록과 상관없이 입사일만 본다', () => {
    expect(staffInPayrollMonth({ contract_start: '2026-08-01', created_at: '2026-12-09T00:00:00Z' }, ...month, false)).toBe(true);
    expect(staffInPayrollMonth({ contract_start: '2026-10-02', created_at: '2026-01-01T00:00:00Z' }, ...month, true)).toBe(false);
  });
  it('퇴사일이 그 달보다 앞이면 뺀다, 등록일을 모르면 예전처럼 넣는다', () => {
    expect(staffInPayrollMonth({ contract_start: null, contract_end: '2026-08-31', created_at: '2026-01-01T00:00:00Z' }, ...month, true)).toBe(false);
    expect(staffInPayrollMonth({ contract_start: null, contract_end: null }, ...month, false)).toBe(true);
  });
});
