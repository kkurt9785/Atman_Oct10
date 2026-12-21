import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  canPay: true, remaining: 2, capacity: vi.fn(), trigger: false,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminContext: async () => ({ facilityId: 'local', user: { id: 'admin' }, canViewPayroll: state.canPay }),
}));
vi.mock('../../../admin-web/lib/billing-gates', () => ({
  requireStaffCapacity: state.capacity,
  getStaffCapacity: async () => ({ remaining: state.remaining, limit: 10 }),
}));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => ({ from(table: string) {
    return {
      select() { return this; }, eq() { return this; },
      maybeSingle: async () => ({ data: table === 'gig_projects'
        ? { title: '근무', starts_on: '2026-12-21', ends_on: '2026-12-21', status: 'active', work_weekdays: [1] }
        : { facility_type: 'clinic' } }),
      insert(row: Record<string, unknown>) { state.inserts.push({ table, row }); return this; },
      single: async () => state.trigger && table === 'facility_staff'
        ? { error: { code: 'P0001', message: '관리 인원 한도를 확인해 주세요.' } }
        : { data: { id: 'staff', token: 'local-invite' } },
    };
  } }),
}));

const { addClinicStaffAction, setStaffPayAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
const { inviteGigParticipantsAction } = await import('../../../admin-web/lib/actions/gig-projects');
const form = (values: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: '직원', role: 'na', engagement_type: 'regular', ...values })) data.set(key, value);
  return data;
};
beforeEach(() => {
  state.inserts = []; state.canPay = true; state.remaining = 2; state.trigger = false;
  state.capacity.mockReset();
});

describe('직원 초대와 급여 입력을 나눠요', () => {
  it('상시 직원은 세 칸으로 초대를 만들고 급여·계좌·입사일은 비워 둬요', async () => {
    state.canPay = false;
    await expect(addClinicStaffAction(form())).resolves.toMatchObject({ staffId: 'staff', inviteToken: 'local-invite' });
    expect(state.capacity).toHaveBeenCalledOnce();
    expect(state.inserts[0].row).toMatchObject({
      worker_kind: 'staff', worker_id: null, phone: null, pay_basis: null, pay_rate: null, bank_name: null,
      account_last4: null, contract_start: null, contract_end: null, work_weekdays: [1, 2, 3, 4, 5],
      default_start_time: '09:00', default_end_time: '18:00', default_break_minutes: 60,
    });
    expect(state.inserts[1]).toMatchObject({ table: 'facility_staff_invites', row: { staff_id: 'staff', phone_normalized: null } });
  });

  it.each(['name', 'role', 'engagement_type'])('%s은 생략할 수 없어요', async key => {
    await expect(addClinicStaffAction(form({ [key]: '' }))).rejects.toThrow();
    expect(state.inserts).toHaveLength(0);
  });

  it.each(['fixed_term', 'temporary', 'daily'])('%s은 시작일과 종료일을 모두 검사해요', async engagement_type => {
    const contract_start = '2026-12-21';
    for (const contract_end of ['', '2026-12-20', '2026-02-30']) {
      await expect(addClinicStaffAction(form({ engagement_type, contract_start, contract_end }))).rejects.toThrow('종료일');
    }
    await expect(addClinicStaffAction(form({ engagement_type, contract_end: contract_start }))).rejects.toThrow('시작일');
    expect(state.inserts).toHaveLength(0);
    await addClinicStaffAction(form({ engagement_type, contract_start, contract_end: contract_start }));
    expect(state.inserts[0].row).toMatchObject({ engagement_type, contract_start, contract_end: contract_start, pay_rate: null });
  });

  it('급여 일부만 보내거나 0·잘못된 금액·최저시급 미만을 보내면 거절해요', async () => {
    for (const [pay_basis, pay_rate] of [['monthly', ''], ['', '3000000'], ['', '0'], ['', 'abc'], ['hourly', '1'], ['daily', '-1']]) {
      await expect(addClinicStaffAction(form({ pay_basis, pay_rate }))).rejects.toThrow();
    }
    expect(state.inserts).toHaveLength(0);
    await addClinicStaffAction(form({ pay_basis: 'monthly', pay_rate: '3000000' }));
    expect(state.inserts[0].row).toMatchObject({ pay_basis: 'monthly', pay_rate: 3000000 });
  });

  it('권한이 없으면 등록과 직원 카드 모두 급여·계좌를 쓰지 못해요', async () => {
    state.canPay = false;
    const pay = form({ pay_basis: 'monthly', pay_rate: '3000000' });
    await expect(addClinicStaffAction(pay)).rejects.toThrow('급여 관리 권한');
    await expect(addClinicStaffAction(form({ bank_name: '은행', account_last4: '1234' }))).rejects.toThrow('급여 관리 권한');
    await expect(setStaffPayAction(pay)).rejects.toThrow('급여 관리 권한');
    expect(state.inserts).toHaveLength(0);
  });

  it('사전 정원 검사와 DB 정원 오류 모두 초대 전에 멈춰요', async () => {
    state.capacity.mockRejectedValueOnce(new Error('정원 초과'));
    await expect(addClinicStaffAction(form())).rejects.toThrow('정원 초과');
    expect(state.inserts).toHaveLength(0);
    state.trigger = true;
    await expect(addClinicStaffAction(form())).rejects.toThrow('관리 인원');
    expect(state.inserts.map(x => x.table)).toEqual(['facility_staff']);
  });
});

it.each([1, 2])('단기 2명 일괄 초대에서 남은 %i자리만큼 한 명씩 정원을 확인해요', async remaining => {
  state.remaining = remaining;
  const people = JSON.stringify([{ name: '가' }, { name: '나' }]);
  const result = await inviteGigParticipantsAction(form({ project_id: 'project', people }));
  expect(state.capacity).toHaveBeenCalledTimes(remaining);
  expect(state.inserts.filter(x => x.table === 'facility_staff_invites')).toHaveLength(remaining);
  expect(result.results.map(x => x.ok)).toEqual([true, remaining === 2]);
  if (remaining === 1) expect(result.results[1]).toMatchObject({ name: '나', overCapacity: true });
});
