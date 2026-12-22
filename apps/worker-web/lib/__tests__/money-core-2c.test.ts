// U-W4b: 실제 setStaffPayAction의 성공 처리와 DB 거절 전달을 각각 검사한다.
// 트리거를 TS로 다시 만들지 않는다. 10,320·10,700 복합 UPDATE의 실제 거절과 행 보존은
// supabase/tests/money_core_transaction.sql에서 PostgreSQL로 검증한다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], requests: [] as Record<string, unknown>[], revalidate: vi.fn(), dbError: null as { code: string; message: string } | null, rpcData: null as Record<string, unknown> | null }));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminContext: async () => ({ facilityId: 'facility', accessRole: 'owner', canViewPayroll: true, user: { id: 'admin' } }),
}));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: staffTable }), userClient: () => ({rpc: async (name:string, args:Row) => {
  expect(name).toBe('set_staff_pay_rate');
  expect(args).not.toHaveProperty('bank_name');
  state.requests.push(args);
  if(state.dbError)return {error:state.dbError,data:null};
  if(state.rpcData)return {data:state.rpcData,error:null};
  state.rows[0].pay_rate=args.p_pay_rate;
  return {data:{saved:true,staff_id:args.p_staff_id,message:'저장했어요.'},error:null};
}}) }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ requireStaffCapacity: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: state.revalidate }));

// facility_staff 한 표만 흉내 낸다. setStaffPayAction이 쓰는 select·eq·neq·maybeSingle·update를 지원한다.
// 쓰기 요청과 성공한 행 변경을 구분한다. 오류 주입은 A의 제출에만 적용한다.
function staffTable(table: string) {
  if (table !== 'facility_staff') throw new Error(`U-W4b 시험은 facility_staff만 흉내 낸다: ${table}`);
  const filters: Array<(row: Row) => boolean> = [];
  let columns = '*';
  let patch: Row | null = null;
  const pick = (row: Row): Row => (columns === '*' ? { ...row } : Object.fromEntries(columns.split(',').map(column => [column.trim(), row[column.trim()]])));
  const run = (single: boolean) => {
    const rows = state.rows.filter(row => filters.every(test => test(row)));
    if (patch) {
      state.requests.push({ ...patch });
      if (state.dbError) return { data: null, error: state.dbError, count: 0 };
      for (const row of rows) Object.assign(row, patch);
      return { data: rows[0]??null, error: null, count: rows.length };
    }
    return { data: single ? (rows[0] ? pick(rows[0]) : null) : rows.map(pick), error: null };
  };
  const query = {
    select: (list = '*') => { columns = list; return query; },
    update: (values: Row) => { patch = values; return query; },
    is: (column:string,value:unknown)=>query.eq(column,value),
    eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
    neq: (column: string, value: unknown) => { filters.push(row => row[column] !== value); return query; },
    maybeSingle: () => Promise.resolve(run(true)),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run(false)).then(resolve, reject),
  };
  return query;
}

const { setStaffPayAction,setStaffBankAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
const { roundPay } = await import('../../../admin-web/lib/pay');

const STAFF = 'staff-u-w4b';
type Shown = { pay_basis: unknown; pay_rate: unknown; bank_name: unknown; account_last4: unknown };
const current = (): Shown => {
  const row = state.rows.find(item => item.id === STAFF);
  return { pay_basis: row?.pay_basis, pay_rate: row?.pay_rate, bank_name: row?.bank_name, account_last4: row?.account_last4 };
};
// 복합 폼은 과거 판 번호를 보내도 계좌 입력 칸이 단가 RPC에 전달되지 않아야 한다.
function staffPayForm(shown: Shown, edit: Partial<Shown> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ staff_id: STAFF, pay_version:0, ...shown, ...edit })) form.set(key, String(value ?? ''));
  return form;
}
// 기존 무기한 시급 직원(연결 안 됨, 계좌 국민 1111). A가 양식을 연 뒤 B가 새 양식에서 12,000으로 저장한다. 그 뒤 A가 계좌만 고쳐 보낸다.
async function twoTabs(openedRate: number, aOpensAfterB: boolean, rejectMessage?: string) {
  state.rows = [{
    id: STAFF, facility_id: 'facility', status: 'active', worker_kind: 'staff', worker_id: null, name: 'U-W4b',
    pay_basis: 'hourly', pay_rate: openedRate, contract_start: '2026-11-01', contract_end: null, bank_name: '국민', account_last4: '1111',
  }];
  const openedEarly = current();
  await setStaffPayAction(staffPayForm(current(), { pay_rate: 12000 }));
  const before = current();
  const tabA = aOpensAfterB ? current() : openedEarly;
  state.requests = [];
  state.revalidate.mockClear();
  if (rejectMessage) state.dbError = { code: 'P0001', message: rejectMessage };
  const result = await (aOpensAfterB?setStaffBankAction:setStaffPayAction)(staffPayForm(tabA, { bank_name: '우리', account_last4: '2222' })).then(() => 'accepted', (error: Error) => error.message);
  return { tabA, before, result, requests: state.requests.length, after: current() };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T14:00:00+09:00'));
  state.dbError = null;
  state.rpcData = null;
  state.rows = [];
  state.requests = [];
});
afterEach(() => { vi.useRealTimers(); });

describe('U-W4b 급여 기준 복합 양식의 계좌 변경', () => {
  it('대조군: 12,000을 본 새 양식에서 계좌만 바꾸면 12,000·새 계좌(1회 저장)', async () => {
    const run = await twoTabs(10700, true);
    expect(run.before).toEqual({ pay_basis: 'hourly', pay_rate: 12000, bank_name: '국민', account_last4: '1111' });
    expect(run.result).toBe('accepted');
    expect(run.requests).toBe(1);
    expect(run.after).toEqual({ pay_basis: 'hourly', pay_rate: 12000, bank_name: '우리', account_last4: '2222' });
    expect(roundPay(480, Number(run.after.pay_rate))).toBe(96000);
  });

  it.each([
    [10320, 'STALE: 다른 화면에서 단가가 바뀌었어요.'],
    [10700, 'STALE: 단가를 다시 확인해 주세요.'],
  ] as const)('옛 %i원 양식의 DB 거절을 그대로 알리고 재시도·성공 처리를 하지 않는다', async (rate, message) => {
    const run = await twoTabs(rate, false, message);
    expect(run.tabA.pay_rate).toBe(rate);
    expect(run.before).toEqual({ pay_basis: 'hourly', pay_rate: 12000, bank_name: '국민', account_last4: '1111' });
    expect(state.requests).toEqual([expect.objectContaining({ p_pay_basis:'hourly',p_pay_rate:rate,p_expected_version:0 })]);
    expect(state.requests[0]).not.toHaveProperty('account_last4');
    expect(run.result).toBe(message);
    expect(state.revalidate).not.toHaveBeenCalled();
    expect(run.after).toEqual(run.before);
    expect(roundPay(480, Number(run.after.pay_rate))).toBe(96000);
  });
});

it('판 번호가 없는 구판은 단가·계좌 모두 쓰기 전에 거절한다',async()=>{
 const f=staffPayForm({pay_basis:'hourly',pay_rate:10700,bank_name:'우리',account_last4:'2222'});
 f.delete('pay_version');
 await expect(setStaffPayAction(f)).rejects.toThrow(/다시/);
 expect(state.requests).toHaveLength(0);
});

it('조각 3c U-W11: 기간 정정 하한 위반 응답(saved:false, 422/직접 반환)을 그대로 실패로 알리고 재검증하지 않는다', async () => {
  const msg = '2026-11-04 근무의 시급 10,100원이 그 근무의 최저시급 10,320원보다 낮아요. 저장하지 않았어요. 화면을 다시 열어 주세요.';
  state.rows = [{ id: STAFF, facility_id: 'facility', status: 'active', worker_kind: 'staff', worker_id: null, pay_basis: 'hourly', pay_rate: 10000 }];
  state.revalidate.mockClear();
  state.rpcData = { saved: false, code: 'P0001', reason: 'below_minimum', message: msg, staff_id: STAFF, pay_version: 1 };
  const f = staffPayForm({ pay_basis: 'hourly', pay_rate: 10100, bank_name: '', account_last4: '' });
  f.set('effective_from', '2026-11-01');
  f.set('until', '2026-11-14');
  await expect(setStaffPayAction(f)).rejects.toThrow(msg);
  expect(state.revalidate).not.toHaveBeenCalled();

  state.rpcData = null;
  state.dbError = { code: 'P0001', message: msg };
  await expect(setStaffPayAction(f)).rejects.toThrow(msg);
  expect(state.revalidate).not.toHaveBeenCalled();
});
