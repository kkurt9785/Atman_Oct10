import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({
  accessRole: 'owner', member: {} as Record<string, unknown>, last: {} as Record<string, unknown>,
  eq: vi.fn(), pool: vi.fn(), failed: false,
}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  getAdminContext: async () => ({ facilityId: 'f', accessRole: state.accessRole }),
}));
vi.mock('../../../admin-web/lib/db/workforce', () => ({ getWorkforcePool: state.pool }));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => ({
    from: (table: string) => {
      expect(table).toBe('shift_applications');
      const query = {
        select: () => query, eq: state.eq.mockReturnThis(), not: () => query,
        order: () => query, limit: () => query,
        maybeSingle: async () => ({ data: { shifts: state.last }, error: state.failed }),
      };
      return query;
    },
  }),
}));
import { getRepeatInvite } from '../../../admin-web/lib/db/repeat-invite';

beforeEach(() => {
  vi.clearAllMocks();
  state.accessRole = 'owner';
  state.failed = false;
  state.member = { workerId: 'w', name: '가', role: 'na', status: 'active', completedShiftCount: 1, credentialStatus: 'valid', credentialBlocked: false };
  state.pool.mockImplementation(async () => [state.member]);
  state.last = { facility_id: 'f', required_role: 'na', shift_date: '2026-12-12', start_time: '22:00:00', end_time: '06:00:00', hourly_wage: 21000, status: 'completed', notes: '이전 안내' };
});

describe('한 사람에게 지난 근무 시간과 시급으로 다시 요청', () => {
  it('이 사업장에서 일한 당사자의 완료 건만 읽고 시간·시급 외에 근무일은 표시용으로만 돌려준다', async () => {
    expect((await getRepeatInvite('w'))?.previous).toEqual({ date: '2026-12-12', start: '22:00', end: '06:00', wage: 21000 });
    expect(state.pool).toHaveBeenCalledWith('w');
    expect(state.eq).toHaveBeenCalledWith('worker_id', 'w');
    expect(state.eq).toHaveBeenCalledWith('shifts.facility_id', 'f');
    expect(state.eq).toHaveBeenCalledWith('status', 'completed');
  });
  it('영업 권한에는 이력을 조회하지 않는다', async () => {
    state.accessRole = 'sales';
    expect(await getRepeatInvite('w')).toBeNull();
    expect(state.pool).not.toHaveBeenCalled();
  });
  it.each([{ status: 'paused' }, { status: 'do_not_invite' }, { credentialBlocked: true },
    { credentialStatus: 'unknown' }, { completedShiftCount: 0 }, { workerId: 'other' }])('요청할 수 없는 대상은 열지 않는다 (%o)', async change => {
    Object.assign(state.member, change);
    expect(await getRepeatInvite('w')).toBeNull();
    expect(state.eq).not.toHaveBeenCalled();
  });
  it.each([{ facility_id: 'other' }, { required_role: 'rn' }, { status: 'cancelled' }, { start_time: '21:00:23' },
    { hourly_wage: 0 }, { hourly_wage: 1.5 }, { end_time: '22:00:00' }])('잘못된 조건은 복사 없이 직접 적는다 (%o)', async change => {
    Object.assign(state.last, change);
    expect((await getRepeatInvite('w'))?.previous).toBeNull();
  });
  it('지난 조건 읽기가 실패해도 지정한 근무자를 유지한다', async () => {
    state.failed = true;
    expect(await getRepeatInvite('w')).toMatchObject({ id: 'w', previous: null });
  });
  it('조건 선택은 제출과 분리하고 날짜 입력과 사업장 검사를 남긴다', () => {
    const read = (file: string) => readFileSync(new URL('../../../admin-web/' + file, import.meta.url), 'utf8');
    const form = read('app/shifts/new/NewShiftForm.tsx');
    expect(form).toMatch(/previous && !startTime && !endTime && \(\s*<button type="button"[^]*?setStartTime\(previous.start\);\s*setEndTime\(previous.end\);\s*setHourlyWage\(previous.wage\);/);
    expect(form).not.toContain('setShiftDate(previous');
    expect(form).toContain("formData.set('invite_facility_id', invitedWorker.facilityId)");
    expect(read('lib/actions/shifts.ts')).toContain("formData.get('invite_facility_id') !== context.facilityId");
  });
});
