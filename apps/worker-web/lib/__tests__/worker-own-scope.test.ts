import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

// 2판 01 — 근무자 개인 화면은 로그인한 근무자 본인(worker_id)만 본다(2026-12-21).
// RLS 는 "본인 행 또는 내가 관리하는 사업장의 행"을 허용한다. 사업장 관리자를 겸하는 근무자에게는 그 사업장 직원의
// 지급·직장 연결이 개인 화면에 섞였다(BE-PERF 1절, 승-04 반려: 남의 확인 요청 77,777원 합산).
// 아래 가짜 클라이언트는 그 RLS 를 그대로 흉내 낸다 — 조회에 본인 조건이 없으면 남의 행이 돌아온다.

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
const MAX_ROWS = 1000; // supabase/config.toml max_rows 와 같다

function fakeClient(opts: { authUserId: string | null; tables: Tables; visible: (table: string, row: Row) => boolean; rpc?: (name: string, args: unknown) => { data: unknown; error: unknown } }) {
  const calls: Array<{ table: string; filters: string[] }> = [];
  class Query implements PromiseLike<{ data: unknown; error: unknown }> {
    private filters: Array<(row: Row) => boolean> = [];
    private filterNames: string[] = [];
    private orders: Array<{ column: string; ascending: boolean }> = [];
    private max = Infinity;
    private from = 0;
    private single = false;
    constructor(private table: string) {}
    select() { return this; }
    private add(name: string, fn: (row: Row) => boolean) { this.filters.push(fn); this.filterNames.push(name); return this; }
    eq(column: string, value: unknown) { return this.add(`eq:${column}`, (row) => row[column] === value); }
    neq(column: string, value: unknown) { return this.add(`neq:${column}`, (row) => row[column] !== value); }
    is(column: string, value: unknown) { return this.add(`is:${column}`, (row) => (row[column] ?? null) === value); }
    in(column: string, values: unknown[]) { return this.add(`in:${column}`, (row) => values.includes(row[column])); }
    gt(column: string, value: string) { return this.add(`gt:${column}`, (row) => String(row[column]) > value); }
    order(column: string, options?: { ascending?: boolean }) { this.orders.push({ column, ascending: options?.ascending ?? true }); return this; }
    limit(n: number) { this.max = n; return this; }
    range(a: number, b: number) { this.from = a; this.max = b - a + 1; return this; }
    maybeSingle() { this.single = true; return this; }
    then<A, B>(resolve?: ((value: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null) {
      calls.push({ table: this.table, filters: this.filterNames });
      let rows = (opts.tables[this.table] ?? []).filter((row) => opts.visible(this.table, row)).filter((row) => this.filters.every((fn) => fn(row)));
      for (const { column, ascending } of [...this.orders].reverse()) {
        rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1));
      }
      rows = rows.slice(this.from, this.from + Math.min(this.max, MAX_ROWS));
      const result = this.single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
      return Promise.resolve(result).then(resolve, reject);
    }
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: opts.authUserId ? { id: opts.authUserId, email: 'dual@example.invalid' } : null } }) },
    from: (table: string) => new Query(table),
    rpc: async (name: string, args: unknown) => opts.rpc?.(name, args) ?? { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

// 겸직 시나리오 — 근무자 W1(로그인 u1)이 사업장 F1 의 소유자이기도 하다. F1 에는 다른 근무자 W2 의 지급·연결이 있다.
const ME = { auth: 'u1', worker: 'w1' };
const OTHER = 'w2';
const MANAGED = 'f1';
const MINE = 'f9';
const TODAY = '2026-12-21';

const pad = (n: number) => String(n).padStart(6, '0');
function payment(id: string, worker: string, facility: string, status: string, net: number, due: string | null, created: string): Row {
  return { id, worker_id: worker, facility_id: facility, status, net_amount: net, due_date: due, created_at: created };
}
function rlsVisible(table: string, row: Row) {
  if (table === 'workers') return row.auth_user_id === ME.auth;
  // 본인 행 + 관리하는 사업장의 행(can_view_facility_payroll / facility_access_role)
  return row.worker_id === ME.worker || row.facility_id === MANAGED;
}

function scenario(own: Row[]) {
  const others: Row[] = [];
  for (let i = 0; i < 1000; i += 1) others.push(payment(`o${pad(i)}`, OTHER, MANAGED, i % 2 ? 'paid' : 'draft', 1000, '2026-12-25', `2026-12-20T00:${pad(i)}`));
  others.push(payment('o-disputed', OTHER, MANAGED, 'disputed', 77_777, '2026-12-01', '2026-12-21T09:00:00'));
  return {
    workers: [{ id: ME.worker, auth_user_id: ME.auth, deleted_at: null, role: 'rn' }, { id: OTHER, auth_user_id: 'u2', deleted_at: null, role: 'other' }],
    wage_payment_instructions: [...own, ...others],
    facility_staff: [
      { id: 's-me-gig', worker_id: ME.worker, facility_id: MANAGED, status: 'active', worker_kind: 'gig', facilities: { id: MANAGED } },
      { id: 's-me-staff', worker_id: ME.worker, facility_id: MINE, status: 'active', worker_kind: 'staff', facilities: { id: MINE } },
      ...Array.from({ length: 99 }, (_, i) => ({ id: `s-other-${i}`, worker_id: `w-other-${i}`, facility_id: MANAGED, status: 'active', worker_kind: 'gig', facilities: { id: MANAGED } })),
    ],
  } satisfies Tables;
}

beforeEach(() => { vi.resetModules(); });

describe('getMyWorkerId — 로그인한 근무자 본인', () => {
  it('auth 사용자에 연결된 workers.id 만 돌려주고, 없으면 null(남의 행으로 대신하지 않는다)', async () => {
    const { getMyWorkerId } = await import('@/lib/my-pay');
    const tables = scenario([]);
    expect(await getMyWorkerId(fakeClient({ authUserId: ME.auth, tables, visible: rlsVisible }).client)).toBe(ME.worker);
    expect(await getMyWorkerId(fakeClient({ authUserId: null, tables, visible: rlsVisible }).client)).toBeNull();
    expect(await getMyWorkerId(fakeClient({ authUserId: 'u-unregistered', tables, visible: () => false }).client)).toBeNull();
  });
});

describe('loadMyPayTotals — 겸직 계정의 받을 돈은 본인 것만, 기간 상한 없이', () => {
  it('서버 함수가 없는 DB(나눠 읽기)에서도 관리 사업장의 남의 지급 1,001건을 빼고 본인 것만 더한다 — 51건 경계', async () => {
    const { loadMyPayTotals } = await import('@/lib/my-pay');
    // 본인 draft 51건 × 10,000 (예전 홈은 최근 50건만 더해 500,000원), 오래된 paid 1건, 확인 요청 1건(지금 기준: 예정에서 뺀다)
    const own = [
      ...Array.from({ length: 51 }, (_, i) => payment(`m${pad(i)}`, ME.worker, MINE, 'draft', 10_000, i === 0 ? '2026-12-19' : '2026-12-26', `2026-12-${String(10 + (i % 10)).padStart(2, '0')}T00:${pad(i)}`)),
      payment('m-paid', ME.worker, MINE, 'paid', 30_000, '2026-11-30', '2026-11-01T00:00:00'),
      payment('m-confirmed', ME.worker, MINE, 'worker_confirmed', 20_000, '2026-11-30', '2026-11-02T00:00:00'),
      payment('m-disputed', ME.worker, MINE, 'disputed', 12_000, '2026-12-01', '2026-11-03T00:00:00'),
      payment('m-cancelled', ME.worker, MINE, 'cancelled', 99_999, '2026-12-01', '2026-11-04T00:00:00'),
    ];
    const { client, calls } = fakeClient({ authUserId: ME.auth, tables: scenario(own), visible: rlsVisible });
    const totals = await loadMyPayTotals(client, ME.worker, TODAY);
    expect(totals).toEqual({
      upcomingAmount: 510_000, upcomingCount: 51, overdue: '2026-12-19', nextDue: '2026-12-26',
      awaitingConfirmCount: 1, awaitingConfirmAmount: 30_000, confirmedCount: 1, confirmedAmount: 20_000, completedAmount: 50_000, completedCount: 2, totalCount: 55,
    });
    // 지급지시 조회는 모두 본인 조건을 단다
    const paymentCalls = calls.filter((call) => call.table === 'wage_payment_instructions');
    expect(paymentCalls.length).toBeGreaterThan(0);
    for (const call of paymentCalls) expect(call.filters).toContain('eq:worker_id');
  });

  it('1,001건(서버 한도 1,000 넘김)도 빠짐없이 — 가장 오래된 확인 요청은 지금 기준대로 예정에 넣지 않는다', async () => {
    const { loadMyPayTotals } = await import('@/lib/my-pay');
    const own = [
      ...Array.from({ length: 1001 }, (_, i) => payment(`m${pad(i)}`, ME.worker, MINE, 'draft', 1_000, '2026-12-28', `2026-12-20T01:${pad(i)}`)),
      payment('m-old-disputed', ME.worker, MINE, 'disputed', 12_000, '2026-10-01', '2026-10-01T00:00:00'),
    ];
    const { client } = fakeClient({ authUserId: ME.auth, tables: scenario(own), visible: rlsVisible });
    const totals = await loadMyPayTotals(client, ME.worker, TODAY);
    expect(totals.upcomingAmount).toBe(1_001_000);
    expect(totals.upcomingCount).toBe(1001);
    expect(totals.overdue).toBeNull();
    expect(totals.totalCount).toBe(1002);
  });

  it('본인 지급이 0건이면 0 — 관리 사업장의 남의 확인 요청 77,777원·paid 500건이 들어오지 않는다(승-04 반려 재현)', async () => {
    const { loadMyPayTotals } = await import('@/lib/my-pay');
    const { client } = fakeClient({ authUserId: ME.auth, tables: scenario([]), visible: rlsVisible });
    expect(await loadMyPayTotals(client, ME.worker, TODAY)).toEqual({
      upcomingAmount: 0, upcomingCount: 0, overdue: null, nextDue: null, awaitingConfirmCount: 0, awaitingConfirmAmount: 0, confirmedCount: 0, confirmedAmount: 0, completedAmount: 0, completedCount: 0, totalCount: 0,
    });
  });

  it('서버 함수가 있으면 그 상태별 합계를 쓴다(bigint 가 글자로 와도) — 같은 화면 기준으로 나눈다', async () => {
    const { loadMyPayTotals } = await import('@/lib/my-pay');
    const rpc = vi.fn(() => ({ data: [
      { status: 'draft', payment_count: 51, net_total: '510000', overdue_due: '2026-12-19', next_due: '2026-12-26' },
      { status: 'approved', payment_count: 1, net_total: 15000, overdue_due: null, next_due: '2026-12-22' },
      { status: 'paid', payment_count: 3, net_total: 90000, overdue_due: null, next_due: null },
      { status: 'worker_confirmed', payment_count: 1, net_total: 20000, overdue_due: null, next_due: null },
      { status: 'disputed', payment_count: 1, net_total: 12000, overdue_due: '2026-12-01', next_due: null },
    ], error: null }));
    const { client, calls } = fakeClient({ authUserId: ME.auth, tables: scenario([]), visible: rlsVisible, rpc });
    const totals = await loadMyPayTotals(client, ME.worker, TODAY);
    expect(rpc).toHaveBeenCalledWith('get_my_wage_payment_status_totals', { p_today: TODAY });
    expect(calls.filter((call) => call.table === 'wage_payment_instructions')).toHaveLength(0);
    expect(totals).toEqual({
      upcomingAmount: 525_000, upcomingCount: 52, overdue: '2026-12-19', nextDue: '2026-12-22',
      awaitingConfirmCount: 3, awaitingConfirmAmount: 90_000, confirmedCount: 1, confirmedAmount: 20_000, completedAmount: 110_000, completedCount: 4, totalCount: 57,
    });
  });

  it('나눠 읽기 중 한 쪽이라도 실패하면 일부 합계를 내지 않는다', async () => {
    const { loadMyPayTotals } = await import('@/lib/my-pay');
    const { client } = fakeClient({ authUserId: ME.auth, tables: scenario([]), visible: rlsVisible });
    const broken = { ...client, from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: 'boom' } }) }) }) }) }) } as unknown as SupabaseClient;
    await expect(loadMyPayTotals(broken, ME.worker, TODAY)).rejects.toBeTruthy();
  });
});

describe('loadWorkerShellContext — 셸 판단·알림 분류는 내 직장 연결만', () => {
  it('관리 사업장의 남의 긱 연결 99건이 gigStaffIds 에 들어가지 않는다', async () => {
    const fake = fakeClient({ authUserId: ME.auth, tables: scenario([]), visible: rlsVisible });
    vi.doMock('@/lib/supabase', () => ({ supabase: fake.client }));
    const { loadWorkerShellContext, invalidateWorkerShellContext } = await import('@/lib/worker-mode');
    invalidateWorkerShellContext();
    const context = await loadWorkerShellContext({ id: ME.auth, email: 'dual@example.invalid' } as never);
    expect(context?.gigStaffIds).toEqual(['s-me-gig']);
    expect(context?.gigFacilityIds).toEqual([MANAGED]);
    expect(context?.kinds.sort()).toEqual(['gig', 'staff']);
    const staffCalls = fake.calls.filter((call) => call.table === 'facility_staff');
    expect(staffCalls).toHaveLength(1);
    expect(staffCalls[0].filters).toContain('eq:worker_id');
    vi.doUnmock('@/lib/supabase');
  });

  it('근무자로 등록되지 않은 계정(관리자만)은 연결 0건 — 사업장 직원 연결로 긱 셸이 되지 않는다', async () => {
    const tables = scenario([]);
    const fake = fakeClient({ authUserId: 'u-admin-only', tables: { ...tables, workers: [] }, visible: (table, row) => table !== 'workers' && row.facility_id === MANAGED });
    vi.doMock('@/lib/supabase', () => ({ supabase: fake.client }));
    const { loadWorkerShellContext, invalidateWorkerShellContext } = await import('@/lib/worker-mode');
    invalidateWorkerShellContext();
    const context = await loadWorkerShellContext({ id: 'u-admin-only', email: 'admin@example.invalid' } as never);
    expect(context?.kinds).toEqual([]);
    expect(context?.shell).toBe('medical');
    expect(fake.calls.filter((call) => call.table === 'facility_staff')).toHaveLength(0);
    vi.doUnmock('@/lib/supabase');
  });
});

// 다음에 새 화면이 본인 조건 없이 이 표를 읽지 않게 — 근무자 앱 화면 코드의 조회문마다 worker_id 조건이 있는지 본다.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '__tests__' || name === 'api' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

describe('근무자 화면 조회문 — 직장 연결·지급지시는 본인 worker_id 조건을 단다', () => {
  it.each(['facility_staff', 'wage_payment_instructions'])('%s', (table) => {
    const files = ['app', 'components', 'lib'].flatMap((dir) => sourceFiles(join(ROOT, dir)));
    expect(files.length).toBeGreaterThan(50);
    const found: string[] = [];
    const missing: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const pattern = new RegExp(`\\.from\\('${table}'\\)`, 'g');
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const end = text.indexOf(';', match.index);
        const statement = text.slice(match.index, end === -1 ? undefined : end);
        found.push(file);
        if (!/\.eq\(\s*'worker_id'/.test(statement)) missing.push(`${file.slice(ROOT.length)}: ${statement.slice(0, 120)}`);
      }
    }
    expect(found.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
