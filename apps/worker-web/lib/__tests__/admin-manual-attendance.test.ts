import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, writes: [] as Array<{ table: string; operation: string; values: Row }>,
  rpc: vi.fn(), authorize: vi.fn(), revalidate: vi.fn(), attendanceError: null as Row | null,
}));
// getClinicStaff 는 급여 열람 권한이 있을 때만 시급을 보여 준다(SEC2 #2) — 여기서는 소유자 문맥
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: state.authorize, getAdminContext: async () => ({ facilityId: 'facility', accessRole: 'owner', canViewPayroll: true }) }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: query, rpc: state.rpc }), userClient: vi.fn() }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ requireStaffCapacity: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: state.revalidate }));

// Execute the actual action/read models. This adapter only replaces DB I/O and
// applies the filters/projections, so missing snapshot SELECTs also fail the test.
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let columns = '*', single = false, maximum = Infinity, operation = '', values: Row | undefined;
  const orders: Array<{ column: string; ascending: boolean }> = [];
  const result = () => {
    if (operation) {
      state.writes.push({ table, operation, values: values! });
      return { data: null, error: null };
    }
    let rows = (state.tables[table] ?? []).filter(row => filters.every(test => test(row)));
    rows = [...rows].sort((a, b) => {
      for (const order of orders) {
        const comparison = String(a[order.column] ?? '').localeCompare(String(b[order.column] ?? ''));
        if (comparison) return order.ascending ? comparison : -comparison;
      }
      return 0;
    }).slice(0, maximum);
    if (!columns.includes('*')) rows = rows.map(row => Object.fromEntries(columns.split(',').map(key => [key, row[key]])));
    return { data: single ? rows[0] ?? null : rows, error: table === 'staff_attendances' ? state.attendanceError : null };
  };
  const builder: any = new Proxy({}, { get: (_, key) => {
    if (key === 'then') return (resolve: (value: unknown) => void) => Promise.resolve(result()).then(resolve);
    return (...args: any[]) => {
      const [column, value] = args;
      if (key === 'select') columns = column;
      if (key === 'maybeSingle' || key === 'single') single = true;
      if (key === 'eq') filters.push(row => row[column] === value);
      if (key === 'neq') filters.push(row => row[column] !== value);
      if (key === 'gte') filters.push(row => row[column] >= value);
      if (key === 'lte') filters.push(row => row[column] <= value);
      if (key === 'gt') filters.push(row => row[column] > value);
      if (key === 'in') filters.push(row => value.includes(row[column]));
      if (key === 'is') filters.push(row => (row[column] ?? null) === value);
      if (key === 'not' && value === 'is') filters.push(row => (row[column] ?? null) !== args[2]);
      if (key === 'order') orders.push({ column, ascending: value?.ascending !== false });
      if (key === 'limit') maximum = column;
      if (['insert', 'upsert', 'update'].includes(String(key))) { operation = String(key); values = column; }
      return builder;
    };
  } });
  return builder;
}

const { recordStaffAttendanceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
const { getClinicStaff } = await import('../../../admin-web/lib/db/clinic-workforce');
const { getGigOperationsBoard } = await import('../../../admin-web/lib/db/gig-operations');
const form = (event: string, date?: string) => {
  const data = new FormData(); data.set('staff_id', 'staff'); data.set('event', event);
  if (date) data.set('work_date', date);
  return data;
};
const writtenAttendance = () => state.writes.find(row => row.table === 'staff_attendances')?.values;
const openAttendance = (overrides: Row = {}) => ({
  id: 'attendance', staff_id: 'staff', facility_id: 'facility', work_date: '2026-11-20', status: 'working',
  check_in_at: '2026-11-20T12:00:00+09:00', check_out_at: null, scheduled_start: '12:00:00', scheduled_end: '21:00:00',
  gig_assignment_id: 'assignment', work_title_snapshot: '출근할 때 행사', pay_basis_snapshot: 'hourly', pay_rate_snapshot: 14000,
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-20T16:00:00+09:00')); vi.clearAllMocks();
  state.writes = []; state.attendanceError = null;
  state.authorize.mockResolvedValue({ facilityId: 'facility', user: { id: 'admin' } });
  state.rpc.mockResolvedValue({ data: [{ resolved_work_date: '2026-11-20', resolved_start: '2026-11-20T03:00:00Z', resolved_end: '2026-11-20T12:00:00Z', resolved_assignment_id: 'assignment' }], error: null });
  state.tables = {
    facility_staff: [{ id: 'staff', facility_id: 'facility', name: '근무자', worker_id: 'worker', worker_kind: 'gig', status: 'active', default_start_time: '09:00:00', default_end_time: '18:00:00', weekday_hours: {}, work_weekdays: [1,2,3,4,5,6,7], pay_basis: 'hourly', pay_rate: 12000 }],
    facility_attendance_settings: [{ id: 'settings', facility_id: 'facility', late_grace_minutes: 20, early_leave_grace_minutes: 10 }],
    facilities: [{ id: 'facility', facility_type: 'gigworker' }],
    gig_assignments: [{ id: 'assignment', facility_id: 'facility', staff_id: 'staff', title: '지금 바뀐 행사', starts_on: '2026-11-20', ends_on: '2026-11-21', work_weekdays: [1,2,3,4,5,6,7], start_time: '14:00:00', end_time: '23:00:00', status: 'active', source: 'admin', pay_basis: 'hourly', pay_rate: 20000 }],
  };
});
afterEach(() => vi.useRealTimers());

describe('관리자 수동 출퇴근의 배정 시간과 출근 당시 조건', () => {
  it('배정 시간을 기록하고 그 시간으로 지각을 계산한다', async () => {
    await recordStaffAttendanceAction(form('check_in', '2026-11-20'));
    expect(state.rpc).toHaveBeenCalledWith('resolve_staff_work_clock', { p_staff_id: 'staff', p_action: 'check_in', p_now: '2026-11-20T07:00:00.000Z', p_assignment_id: null, p_work_date: '2026-11-20' });
    expect(writtenAttendance()).toMatchObject({ gig_assignment_id: 'assignment', scheduled_start: '12:00:00', scheduled_end: '21:00:00', late_minutes: 220 });
  });
  it('배정 선택이 모호하면 사유를 보여 주고 저장하지 않는다', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: '출근할 근무를 먼저 골라 주세요.' } });
    await expect(recordStaffAttendanceAction(form('check_in'))).rejects.toThrow('출근할 근무를 먼저');
    expect(state.writes).toEqual([]);
  });
  it('퇴근은 수정된 배정이나 기본 시간이 아니라 출근 당시 시간으로 계산한다', async () => {
    state.tables.staff_attendances = [openAttendance()];
    await recordStaffAttendanceAction(form('check_out', '2026-11-20'));
    expect(writtenAttendance()).toMatchObject({ scheduled_start: '12:00:00', scheduled_end: '21:00:00', early_leave_minutes: 290, status: 'completed' });
    expect(writtenAttendance()).not.toHaveProperty('gig_assignment_id');
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it.each([true, false])('기본 시간이 주간이어도 다음 날 야간근무 퇴근을 처리한다(날짜 지정 %s)', async withDate => {
    vi.setSystemTime(new Date('2026-11-21T01:00:00+09:00'));
    state.tables.staff_attendances = [openAttendance({ check_in_at: '2026-11-20T22:00:00+09:00', scheduled_start: '22:00:00', scheduled_end: '02:00:00' })];
    await recordStaffAttendanceAction(form('check_out', withDate ? '2026-11-20' : undefined));
    expect(writtenAttendance()).toMatchObject({ work_date: '2026-11-20', scheduled_start: '22:00:00', scheduled_end: '02:00:00', early_leave_minutes: 50, status: 'completed' });
  });
  it('다른 시설의 열린 기록은 마무리하지 않는다', async () => {
    state.tables.staff_attendances = [openAttendance({ facility_id: 'another-facility' })];
    await expect(recordStaffAttendanceAction(form('check_out'))).rejects.toThrow('출근 기록이 없거나');
    expect(state.writes).toEqual([]);
  });
  it('출근 기록을 읽지 못하면 저장하지 않는다', async () => {
    state.attendanceError = { message: 'offline' };
    await expect(recordStaffAttendanceAction(form('check_out'))).rejects.toThrow('출근 기록을 확인하지 못했어요');
    expect(state.writes).toEqual([]);
  });
  it('의료 직원 수동 출근은 기존 요일별 시간을 유지한다', async () => {
    Object.assign(state.tables.facility_staff[0], { worker_kind: 'staff', weekday_hours: { '5': { start: '14:00', end: '20:00' } } });
    await recordStaffAttendanceAction(form('check_in'));
    expect(state.rpc).not.toHaveBeenCalled();
    expect(writtenAttendance()).toMatchObject({ scheduled_start: '14:00:00', scheduled_end: '20:00:00', late_minutes: 100 });
  });
  it('오늘 근태는 근무를 시작할 때 저장한 제목·시간·시급을 보여 준다', async () => {
    state.tables.staff_attendances = [openAttendance()];
    const [person] = await getClinicStaff();
    expect(person).toMatchObject({ department: '출근할 때 행사', defaultStart: '12:00:00', defaultEnd: '21:00:00', payBasis: 'hourly', payRate: 14000 });
  });
  it('오늘 홈도 현재 배정과 달라진 출근 기록의 제목·시간을 보존한다', async () => {
    state.tables.staff_attendances = [openAttendance()];
    const board = await getGigOperationsBoard('admin');
    expect(board.workers[0]).toMatchObject({ assignmentId: 'assignment', title: '출근할 때 행사', startTime: '12:00', endTime: '21:00', status: 'working' });
  });
});
