import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readAllRows } from '../../../admin-web/lib/db/read-all-rows';

const state = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, queries: [] as string[] }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'site-a' }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => '2026-10-19' }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: (table: string) => query(table) }) }));

// Execute the real read model against a deterministic read-only query adapter.
function query(table: string) {
  let columns = '', cursor = '', limit = Infinity;
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  const result = () => {
    let rows = [...(state.tables[table] ?? [])].filter(row => filters.every(test => test(row)));
    if (table === 'staff_attendances' && columns === 'id,staff_id,work_date,check_out_at') rows = rows.filter(row => row.status === 'completed');
    rows.sort((a,b) => String(a.id).localeCompare(String(b.id)));
    rows = rows.filter(row => !cursor || String(row.id) > cursor).slice(0, limit);
    return { data: table === 'facility_attendance_settings' ? { late_grace_minutes: 20 } : rows, error: null };
  };
  const builder: any = new Proxy({}, { get: (_, key) => {
    if (key === 'then') return (resolve: (value: unknown) => void) => resolve(result());
    return (...args: any[]) => {
      if (key === 'select') columns = args[0];
      if (key === 'limit') limit = args[0];
      if (key === 'gt' && args[0] === 'id') cursor = args[1];
      if (key === 'eq') { filters.push(row => row[args[0]] === args[1]); if(args[0] === 'facility_id') state.queries.push(`${table}:${args[1]}`); }
      if (key === 'neq') filters.push(row => row[args[0]] !== args[1]);
      if (key === 'in') filters.push(row => args[1].includes(row[args[0]]));
      return builder;
    };
  }});
  return builder;
}

const { getGigOperationsBoard } = await import('../../../admin-web/lib/db/gig-operations');
const { summarizeWork } = await import('../../../admin-web/lib/db/gig-payouts');
const { fakeGigPreview } = await import('./support/gig-preview-fake');
const staff = (id: string) => ({ id, facility_id: 'site-a', name: id, worker_id: `worker-${id}`, default_start_time: '22:00', default_end_time: '06:00', status: 'active' });
const attendance = (id: string, staffId: string, status = 'completed') => ({ id, facility_id: 'site-a', staff_id: staffId, work_date: '2026-10-18', status, check_in_at: '2026-10-18T13:00:00Z', check_out_at: status === 'completed' ? '2026-10-18T21:00:00Z' : null });

beforeEach(() => { state.tables = { facility_staff: [staff('night'), staff('owed')], staff_attendances: [attendance('a1','night','working'), attendance('a2','owed')], gig_bank_account_shares: [{ id:'bank', facility_id:'site-a', staff_id:'owed' }] }; state.queries = []; });

describe('관리자 운영 홈의 자정·미지급·대량 데이터', () => {
  it('전날 출근한 야간 근무는 자정 뒤에도 근무 중이다', async () => {
    const board = await getGigOperationsBoard('admin');
    expect(board.workers.find(row => row.staffId === 'night')).toMatchObject({ status:'working', checkInAt:'2026-10-18T13:00:00Z' });
    expect(board.summary.working).toBe(1);
  });
  it('전날 조기퇴근 승인 대기는 검토 대상으로 남는다', async () => {
    state.tables.staff_attendances[0].status = 'checkout_pending';
    expect((await getGigOperationsBoard('admin')).summary.issue).toBe(1);
  });
  it('오늘 근무하지 않아도 미지급 근무는 지급 준비에 포함한다', async () => {
    const board = await getGigOperationsBoard('admin');
    expect(board.workers.find(row => row.staffId === 'owed')).toMatchObject({ status:'pay', unpaidDays:1 });
    expect(board.summary.pay).toBe(1);
  });
  it('근무 중이면서 미지급 근무가 있으면 양쪽 할 일에 포함한다', async () => {
    state.tables.staff_attendances.push(attendance('a3','night'));
    const board = await getGigOperationsBoard('admin');
    expect(board.summary).toMatchObject({ working:1, pay:2 });
  });
  // 2026-11-17 단기 근로 QA A2 — '초대 대기'가 일하는 사람보다 위에 나와 근무 중인 사람이 화면 두 장째로 밀렸다
  it('목록은 확인 필요 → 근무 중 → 출근 예정 → 지급 관련 → 초대 대기 순이다', async () => {
    state.tables.facility_staff.push(staff('early'), staff('later'), { ...staff('invited'), worker_id: null });
    state.tables.staff_attendances.push(attendance('a9','early','checkout_pending'));
    // 2026-10-19(월) 하루 근무. 시작 23:59 라 시험을 돌리는 시각과 상관없이 '출근 예정'이다
    state.tables.gig_assignments = [{ id:'g1', facility_id:'site-a', staff_id:'later', title:'행사', starts_on:'2026-10-19', ends_on:'2026-10-19', work_weekdays:[1], start_time:'23:59:00', end_time:'23:59:00', status:'planned', source:'admin' }];
    const board = await getGigOperationsBoard('admin');
    expect(board.workers.map(row => `${row.staffId}:${row.status}`)).toEqual(['early:review','night:working','later:scheduled','owed:pay','invited:invite']);
  });
  it('1001개 완료근태와 1001개 지급을 누락 없이 읽고 현장 범위를 지킨다', async () => {
    state.tables.staff_attendances = Array.from({length:1001},(_,i) => attendance(`a${String(i).padStart(5,'0')}`,'owed'));
    state.tables.gig_payouts = Array.from({length:1001},(_,i) => ({ id:`p${String(i).padStart(5,'0')}`, facility_id:'site-a', staff_id:'owed', status:'paid', attendance_ids:[`a${String(i).padStart(5,'0')}`] }));
    state.tables.staff_attendances.push({...attendance('other-site','owed'),facility_id:'site-b'});
    expect((await getGigOperationsBoard('admin')).summary.pay).toBe(0);
    expect(state.queries.filter(value => value.startsWith('staff_attendances:')).length).toBeGreaterThan(3);
    expect(state.queries.every(value => value.endsWith(':site-a'))).toBe(true);
  });
  it('지급 계산도 1001개 근태를 모두 계산한다', async () => {
    state.tables.staff_attendances = Array.from({length:1001},(_,i) => attendance(`a${String(i).padStart(5,'0')}`,'owed'));
    const preview = fakeGigPreview(state.tables.staff_attendances as any);
    const result = await summarizeWork({ from: query } as any, 'site-a', 'owed', '2020-01-01', '2026-10-19', { preview });
    expect(result.attendanceIds).toHaveLength(1001);
    expect(result.minutes).toBe(1001 * 480);
    expect(preview.calls).toHaveLength(1); // 금액은 DB 미리보기 한 번에 1001건 전부(돈 P0 조각 2)
    expect(preview.calls[0]).toHaveLength(1001);
  });
});

describe('안전한 커서 페이지 조회', () => {
  it('중간 오류를 부분 성공으로 처리하지 않는다', async () => {
    let count=0;
    const factory=()=>{ const q:any={order:()=>q,limit:()=>q,gt:()=>q,then:(resolve:any)=>resolve(++count===1?{data:[{id:'1'}],error:null}:{data:null,error:{message:'offline'}})};return q; };
    await expect(readAllRows(factory)).rejects.toThrow('전체 운영 데이터');
  });
  it('서버가 커서를 무시하면 무한 반복하지 않는다', async () => {
    const factory=()=>{ const q:any={order:()=>q,limit:()=>q,gt:()=>q,then:(resolve:any)=>resolve({data:[{id:'1'}],error:null})};return q; };
    await expect(readAllRows(factory)).rejects.toThrow('조회 순서');
  });
});

describe('단기 운영판 지각 칩(v2.3: 라벨 문구 대신 isLate 로 판정)', () => {
  // 칩이 호박인지: 예전 규칙(라벨이 '지각'으로 시작) == 새 규칙(isLate). 어느 행이 호박인지 바뀌면 안 된다.
  const amberOld = (row: { status: string; statusLabel: string }) => row.status === 'working' && row.statusLabel.startsWith('지각');
  const amberNew = (row: { status: string; isLate: boolean }) => row.status === 'working' && row.isLate;
  it('근태 상태마다 호박 칩 행이 예전과 같다', async () => {
    const statuses = ['working', 'late', 'checkout_pending', 'absent', 'completed'];
    state.tables = {
      facility_staff: [...statuses.map(status => staff(status)), staff('late-missing'), staff('none')],
      staff_attendances: [
        ...statuses.map((status, index) => attendance(`s${index}`, status, status)),
        { ...attendance('s-miss', 'late-missing', 'late'), missing_checkout_at: '2026-10-19T00:00:00Z' },
      ],
      gig_bank_account_shares: [],
    };
    const board = await getGigOperationsBoard('admin');
    expect(board.workers).toHaveLength(statuses.length + 2);
    for (const row of board.workers) expect(amberNew(row)).toBe(amberOld(row));
    expect(board.workers.filter(amberNew).map(row => row.staffId)).toEqual(['late']);
    expect(board.workers.find(row => row.staffId === 'late')).toMatchObject({ status: 'working', isLate: true, statusLabel: '지각 · 근무 중' });
    expect(board.workers.find(row => row.staffId === 'working')).toMatchObject({ status: 'working', isLate: false, statusLabel: '근무 중' });
    expect(board.workers.find(row => row.staffId === 'late-missing')).toMatchObject({ status: 'review', isLate: false });
  });
});
