import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 보안 검토 2차(SECFIX2, 12/21) 회귀 시험
//  - GAP #1 후반: /staff 의 단기(긱) 근무자 계좌는 이 근무지에 '전달'한 지금 주 계좌일 때만 보낸다
//  - GAP #2: /timesheet 가 클라이언트 컴포넌트에 넘기는 직원 칸은 화면이 쓰는 것만
//  - SEC2 #6: 계좌 번호를 풀지 못한('계좌 확인 필요') 근무자는 서버 액션도 지급 기록을 만들지 않는다
//  - SEC #2: 복호화 실패 로그에 사업장·계좌 식별자를 남기지 않는다
// DB 쪽(SEC2 #5·#7, SEC #2 경고, GAP 사소)은 scripts/qa-secfix2-demo-license-anon-pglite.mjs 가 본다.
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');

const state = vi.hoisted(() => ({
  context: null as null | Record<string, unknown>,
  tables: [] as string[],
  rows: {} as Record<string, unknown>,
  single: {} as Record<string, unknown>,
  inserts: [] as Array<{ table: string; values: unknown }>,
  rpc: vi.fn(),
  userClient: vi.fn(),
  summarizeWork: vi.fn(),
}));

function query(table: string) {
  state.tables.push(table);
  const listResult = () => ({ data: state.rows[table] ?? [], error: null });
  const chain: any = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(listResult()).then(resolve, reject);
      if (prop === 'maybeSingle' || prop === 'single') return async () => ({ data: state.single[table] ?? null, error: null });
      if (prop === 'insert') return (values: unknown) => { state.inserts.push({ table, values }); return chain; };
      return () => chain;
    },
  });
  return chain;
}

const adminClient = () => ({ from: query });
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient, userClient: state.userClient }));
vi.mock('@/lib/supabase', () => ({ adminClient, userClient: state.userClient }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility-1' }));
vi.mock('../../../admin-web/lib/admin-auth', () => ({ getAdminContext: async () => state.context }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminContext: async () => state.context }));
// 7차 합본: 조각 2d-G 부터 지급 기록이 DB 미리보기(dbGigPayPreview)를 summarizeWork 에 넘긴다 — 금액은 summarizeWork 모의값 그대로
vi.mock('@/lib/db/gig-payouts', () => ({ summarizeWork: state.summarizeWork, dbGigPayPreview: () => ({}) }));
vi.mock('@/lib/db/read-all-rows', () => ({ readAllRows: async () => ({ data: [], error: null }) }));
vi.mock('@/lib/facility-mode', () => import('../../../admin-web/lib/facility-mode'));
vi.mock('@/lib/withholding', () => import('../../../admin-web/lib/withholding'));
vi.mock('@/lib/gig-pay-period', () => import('../../../admin-web/lib/gig-pay-period'));
vi.mock('@/lib/gig-shared-bank', () => import('../../../admin-web/lib/gig-shared-bank'));
vi.mock('@/lib/notify-nudge', () => ({ nudgeNotificationDispatch: async () => true }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }));
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => ({ unstable_rethrow: () => undefined }));

const { getClinicStaff } = await import('../../../admin-web/lib/db/clinic-workforce');
const { toAttendanceStaff, ATTENDANCE_STAFF_KEYS } = await import('../../../admin-web/lib/attendance-staff');
const actionsPath = '../../../admin-web/app/gig-pay/actions';
const { createGigPayoutAction, createGigPayoutsBulkAction } = await import(/* @vite-ignore */ actionsPath);

const staffRow = (id: string, extra: Record<string, unknown>) => ({
  id, name: id, role: 'nurse', source: 'direct', engagement_type: 'temporary', status: 'active', pay_basis: 'hourly', pay_rate: 15000,
  bank_name: null, account_last4: null, default_start_time: '09:00', default_end_time: '18:00', workers: { name: id }, ...extra,
});

beforeEach(() => {
  state.tables = []; state.inserts = []; state.single = {};
  state.rpc.mockReset(); state.userClient.mockReset(); state.summarizeWork.mockReset();
  state.userClient.mockReturnValue({ rpc: state.rpc });
});

describe('GAP #1 후반: /staff 단기 근무자 계좌는 전달된 것만', () => {
  beforeEach(() => {
    state.context = { facilityId: 'facility-1', accessRole: 'owner', canViewPayroll: true };
    state.rows = {
      facility_staff: [
        staffRow('직원', { worker_id: 'w-staff', worker_kind: 'staff', engagement_type: 'regular', pay_basis: 'monthly', pay_rate: 3100000 }),
        staffRow('전달안함', { worker_id: 'w-gig1', worker_kind: 'gig', bank_name: '카카오뱅크', account_last4: '8899' }),
        staffRow('전달함', { worker_id: 'w-gig2', worker_kind: 'gig' }),
        staffRow('옛계좌전달', { worker_id: 'w-gig3', worker_kind: 'gig' }),
        staffRow('미연결', { worker_id: null, worker_kind: 'gig', bank_name: '신한', account_last4: '1212' }),
      ],
      worker_bank_accounts: [
        { id: 'b-staff', worker_id: 'w-staff', bank_name: 'KB국민', account_number_last4: '3444' },
        { id: 'b-gig1', worker_id: 'w-gig1', bank_name: '카카오뱅크', account_number_last4: '8899' },
        { id: 'b-gig2', worker_id: 'w-gig2', bank_name: '토스뱅크', account_number_last4: '5566' },
        { id: 'b-gig3-new', worker_id: 'w-gig3', bank_name: '하나', account_number_last4: '7788' },
      ],
      gig_bank_account_shares: [
        { staff_id: '전달함', bank_account_id: 'b-gig2' },
        { staff_id: '옛계좌전달', bank_account_id: 'b-gig3-old' },
      ],
      facilities: [],
    };
    state.single = { facilities: { facility_type: 'clinic', registration_source: 'invite' } };
  });

  it('전달하지 않은(또는 바꾼 뒤 다시 전달하지 않은) 단기 근무자는 은행·끝 4자리를 보내지 않는다', async () => {
    const staff = await getClinicStaff();
    const by = new Map(staff.map((s) => [s.id, s]));
    expect(by.get('전달안함')).toMatchObject({ bankName: null, accountLast4: null, bankSource: 'none', bankNotShared: true, workerBankMissing: false });
    expect(by.get('옛계좌전달')).toMatchObject({ bankName: null, accountLast4: null, bankNotShared: true });
    expect(by.get('전달함')).toMatchObject({ bankName: '토스뱅크', accountLast4: '5566', bankSource: 'worker', bankNotShared: false });
    // 직원(긱 아님)과 앱 미연결 단기 근무자(사업장이 넣은 확인용 값)는 지금 그대로
    expect(by.get('직원')).toMatchObject({ bankName: 'KB국민', accountLast4: '3444', bankSource: 'worker', bankNotShared: false });
    expect(by.get('미연결')).toMatchObject({ bankName: '신한', accountLast4: '1212', bankSource: 'facility', bankNotShared: false });
    const hidden = JSON.stringify([by.get('전달안함'), by.get('옛계좌전달')]);
    for (const leak of ['카카오뱅크', '8899', '하나', '7788']) expect(hidden).not.toContain(leak);
  });

  it('급여 열람 권한이 없으면 전달 표도 계좌 표도 읽지 않는다(SECFIX 그대로)', async () => {
    state.context = { facilityId: 'facility-1', accessRole: 'operator', canViewPayroll: false };
    const staff = await getClinicStaff();
    expect(state.tables).not.toContain('worker_bank_accounts');
    expect(state.tables).not.toContain('gig_bank_account_shares');
    expect(staff.every((s) => s.payrollHidden && !s.bankNotShared && s.bankName === null)).toBe(true);
  });

  it('/staff 계좌 칸은 전달 전 안내를 보이고 문구 규칙을 지킨다', () => {
    const fields = read('apps/admin-web/app/staff/StaffBankFields.tsx');
    expect(fields).toContain('근무자가 아직 이 근무지에 지급 계좌를 전달하지 않았어요');
    expect(read('apps/admin-web/app/staff/page.tsx')).toContain('notShared={s.bankNotShared}');
    expect(fields).not.toContain('매칭');
  });
});

describe('GAP #2: /timesheet 클라이언트 props 는 화면이 쓰는 칸만', () => {
  it('급여 기준·계좌·연락처·초대 토큰을 떼어 낸다', async () => {
    state.context = { facilityId: 'facility-1', accessRole: 'owner', canViewPayroll: true };
    state.rows = {
      facility_staff: [staffRow('직원', { worker_id: 'w-staff', worker_kind: 'staff', pay_basis: 'monthly', pay_rate: 3100000, phone: '010-1234-5678' })],
      worker_bank_accounts: [{ id: 'b-staff', worker_id: 'w-staff', bank_name: 'KB국민', account_number_last4: '3444' }],
      facility_staff_invites: [{ staff_id: '직원', token: 'invite-secret-token', expires_at: '2099-01-01' }],
    };
    state.single = { facilities: { facility_type: 'clinic', registration_source: 'invite' } };
    const [full] = await getClinicStaff();
    expect(full).toMatchObject({ payRate: 3100000, bankName: 'KB국민' });
    const trimmed = toAttendanceStaff(full);
    expect(Object.keys(trimmed).sort()).toEqual([...ATTENDANCE_STAFF_KEYS].sort());
    const serialized = JSON.stringify(trimmed);
    for (const leak of ['3100000', 'KB국민', '3444', '010-1234-5678', 'invite-secret-token', 'payBasis', 'bankSource', 'workerBankMissing']) expect(serialized).not.toContain(leak);
    expect(trimmed).toMatchObject({ id: '직원', name: '직원', workerKind: 'staff', attendanceStatus: full.attendanceStatus });
  });

  it('TimesheetPage 는 AttendanceDashboard 에 줄인 칸만 넘기고, 대시보드는 ClinicStaff 를 받지 않는다', () => {
    const page = read('apps/admin-web/app/timesheet/page.tsx');
    expect(page).toContain('.map(toAttendanceStaff)}');
    const dashboard = read('apps/admin-web/app/timesheet/AttendanceDashboard.tsx');
    expect(dashboard).not.toContain('ClinicStaff');
    expect(dashboard).toContain('staff:AttendanceStaff[]');
  });
});

describe('SEC2 #6: 계좌 확인 필요인 근무자는 서버 액션도 지급을 기록하지 않는다', () => {
  const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };
  beforeEach(() => {
    state.context = { facilityId: 'facility-1', accessRole: 'owner', canViewPayroll: true, accessToken: 'admin-jwt', user: { id: 'admin-1' } };
    state.rows = {};
    state.single = {
      facility_staff: { id: 'staff-1', name: '단기', worker_id: 'w1', worker_kind: 'gig', pay_basis: 'hourly', pay_rate: 12500 },
      facilities: { name: '사업장' },
      gig_bank_account_shares: { bank_account_id: 'b1' },
      worker_bank_accounts: { id: 'b1' },
      gig_payouts: { id: 'payout-1' },
    };
    state.summarizeWork.mockResolvedValue({ amount: 100000, days: 1, minutes: 480, unresolvedWork: [], items: [{ payBasis: 'hourly', payRate: 12500 }], firstDate: '2026-12-01', lastDate: '2026-12-01', lastCheckOut: '2026-12-01T09:00:00Z', attendanceIds: ['a1'] });
  });
  const bankRow = (accountNumber: string | null) => ({ staff_id: 'staff-1', bank_name: '카카오뱅크', account_number: accountNumber, account_last4: '0001', account_holder_name: '단기', shared_at: '2026-12-01T00:00:00Z' });

  it('전체 번호가 비어 있으면(복호화 실패) 한 명 지급은 거절하고 gig_payouts 에 쓰지 않는다', async () => {
    state.rpc.mockResolvedValue({ data: [bankRow(null)], error: null });
    await expect(createGigPayoutAction(form({ staff_id: 'staff-1', expected_amount: '100000' }))).rejects.toThrow('계좌 확인이 필요해요');
    expect(state.userClient).toHaveBeenCalledWith('admin-jwt');
    expect(state.rpc).toHaveBeenCalledWith('get_gig_shared_bank_accounts', { p_facility_id: 'facility-1' });
    expect(state.inserts).toHaveLength(0);
  });

  it('여러 명 지급: 계좌 확인 필요인 사람만 실패로 돌려주고 기록하지 않는다', async () => {
    const id = '00000000-0000-0000-0000-000000000001';
    state.rpc.mockResolvedValue({ data: [{ ...bankRow(null), staff_id: id }], error: null });
    const { results } = await createGigPayoutsBulkAction(form({ items: JSON.stringify([{ staffId: id, expectedAmount: 100000 }]) }));
    expect(results).toEqual([expect.objectContaining({ ok: false, error: expect.stringContaining('계좌 확인이 필요해요') })]);
    expect(state.inserts).toHaveLength(0);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });

  it('계좌 조회 자체가 실패하면(예전 DB 함수의 복호화 오류·권한 오류) 기록하지 않는다', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { message: 'Wrong key or corrupt data' } });
    await expect(createGigPayoutAction(form({ staff_id: 'staff-1', expected_amount: '100000' }))).rejects.toThrow('지급 계좌 번호를 확인하지 못해');
    state.rpc.mockResolvedValue({ data: null, error: { message: '지급 계좌를 볼 권한이 없어요' } });
    await expect(createGigPayoutAction(form({ staff_id: 'staff-1', expected_amount: '100000' }))).rejects.toThrow('지급 계좌를 확인하지 못했어요');
    expect(state.inserts).toHaveLength(0);
  });

  it('전체 번호를 읽을 수 있으면 지금처럼 기록한다', async () => {
    state.rpc.mockResolvedValue({ data: [bankRow('999988880001')], error: null });
    await createGigPayoutAction(form({ staff_id: 'staff-1', expected_amount: '100000' }));
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ table: 'gig_payouts', values: expect.objectContaining({ staff_id: 'staff-1', amount: 100000, status: 'paid' }) });
  });
});

describe('SEC #2: 복호화 실패 기록에 식별자를 남기지 않는다', () => {
  it('지급 화면 로그는 사업장 id 없이 분류 문구만', () => {
    const board = read('apps/admin-web/lib/db/gig-payouts.ts');
    expect(board).toContain("console.error('[gig-pay] 지급 계좌 복호화 실패 — 계좌 전달 근무자를 계좌 확인 필요로 표시');");
    expect(board).not.toMatch(/console\.(error|warn|log)\([^)]*facilityId/);
  });
  it('새 마이그레이션의 DB 경고는 건수·SQLSTATE 만', () => {
    const migration = read('supabase/migrations/20261223020000_demo_license_guard_anon_revoke_bank_log.sql');
    const fn = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.get_gig_shared_bank_accounts'), migration.indexOf('-- ── 4.'));
    expect(fn).not.toContain('bank_id');
    expect(fn).toContain("RAISE WARNING 'get_gig_shared_bank_accounts: % shared account(s) not readable (%)', v_failed, v_state;");
    expect(migration).not.toContain('매칭');
  });
});
