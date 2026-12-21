import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expiryAlerts, planRenewal, renewalCeiling, spanThrough } from '../../../admin-web/lib/fixed-term-contract';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 갈래 C(12/21 15:4x 사용자 결정 1·2·3) — HOLD.md §1.1 반려 사유마다 시험. DB 는 메모리(정원은 DB 트리거 규칙 흉내),
// 실제 동시 두 연결 시험은 out/2판/보류고침/CONFLEX-C-시험/capacity-two-connections.cjs (임베디드 Postgres).
type Row = Record<string, any>;
const state = vi.hoisted(() => ({ rows: [] as Row[] }));
const TODAY = '2026-12-20';
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: async () => ({ facilityId: 'f1', userId: 'u1', role: 'owner' }) }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ DEMO_BLOCKED_MESSAGE: '시연에서는 저장되지 않아요.', isDemoFacility: async () => false, assertNotDemoFacility: async () => undefined }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ getStaffCapacity: async () => ({ used: 0, limit: 50, remaining: 50, betaLocked: false }) }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => TODAY }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: query }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
function query() {
  const filters: Array<(row: Row) => boolean> = []; let update: Row | null = null; let wantRows = false; let columns = '*';
  const run = () => {
    const matched = state.rows.filter(row => filters.every(test => test(row)));
    if (update) { for (const row of matched) Object.assign(row, update); return { data: wantRows ? matched.map(row => ({ id: row.id })) : null, error: null }; }
    return { data: matched.map(row => columns === '*' ? { ...row } : Object.fromEntries(columns.split(',').map(k => [k, row[k]]))), error: null };
  };
  const builder: any = new Proxy({}, { get: (_, key) => {
    if (key === 'then') return (res: (v: unknown) => void) => Promise.resolve(run()).then(res);
    return (...args: any[]) => {
      const [column, value] = args;
      if (key === 'select') { if (update) wantRows = true; else columns = column; }
      if (key === 'update') update = column;
      if (key === 'eq') filters.push(row => row[column] === value);
      if (key === 'neq') filters.push(row => row[column] !== value);
      if (key === 'in') filters.push(row => value.includes(row[column]));
      return builder;
    };
  } });
  return builder;
}
const staff = (over: Row): Row => ({ id: 's', facility_id: 'f1', name: '예시', status: 'active', worker_id: null, phone: '010-1234-5678', worker_kind: 'staff', engagement_type: 'fixed_term', contract_start: '2026-01-01', contract_end: '2026-12-31', pay_basis: 'monthly', pay_rate: 3_000_000, ...over });
const form = (ids: string[], months: number) => { const data = new FormData(); for (const id of ids) data.append('renew', `${id}@${state.rows.find(r => r.id === id)?.contract_end}`); data.set('months', String(months)); return data; };
const twoYearsOk = (rows: Row[]) => {
  const periods = rows.map(r => ({ start: r.contract_start, end: r.contract_end }));
  for (const p of periods) {
    const span = spanThrough(p, periods.filter(q => q !== p));
    const [y, m, d] = span.start.split('-').map(Number);
    const last = new Date(Date.UTC(y + 2, m - 1, d - 1)).toISOString().slice(0, 10);
    if (span.end > last) return false;
  }
  return true;
};
beforeEach(() => { state.rows = []; });

describe('결정 1 · 재도전 v1 반려 1 — 갱신하면 미래 계약과 31일 안으로 이어져 2년을 넘는 경우', () => {
  it('C1: 지금 2025-04-01~2026-12-31 + 미래 2027-04-01~08-31, 3개월 갱신 → 미래 계약과 이어지지 않는 2027-02-27까지만', () => {
    const current = { start: '2025-04-01', end: '2026-12-31' }, future = { start: '2027-04-01', end: '2027-08-31' };
    expect(renewalCeiling(current, [future])).toBe('2027-02-27');
    const plan = planRenewal({ contractStart: current.start, contractEnd: current.end, history: [future] }, 3);
    expect(plan.newEnd).toBe('2027-02-27'); expect(plan.capped).toBe(true);
    // 다시 읽은 화면(갱신 뒤 행)에서도 2년 넘음 경고가 뜨지 않는다
    const after = { start: current.start, end: plan.newEnd };
    expect(spanThrough(after, [future])).toEqual(after);
    const [alert] = expiryAlerts([{ id: 'A', name: 'A', engagementType: 'fixed_term', status: 'active', contractStart: after.start, contractEnd: after.end, history: [future] }], '2027-02-10');
    expect(alert.kind).not.toBe('over_limit');
  });
  it('C1b: 미래 계약이 이미 31일 안으로 이어져 2년을 넘으면 갱신 0·2년 넘음 경고', () => {
    const current = { start: '2025-04-01', end: '2026-12-31' }, future = { start: '2027-01-15', end: '2027-08-31' };
    const plan = planRenewal({ contractStart: current.start, contractEnd: current.end, history: [future] }, 3);
    expect(plan.addedDays).toBe(0); expect(plan.mustConvert).toBe(true);
    const [alert] = expiryAlerts([{ id: 'A', name: 'A', engagementType: 'fixed_term', status: 'active', contractStart: current.start, contractEnd: current.end, history: [future] }], TODAY);
    expect(alert.kind).toBe('over_limit'); expect(alert.renewable).toBe(false);
  });
  it('C1c: 이어져도 2년 안이면 그대로 갱신(미래 계약과 겹쳐도 덩어리 2년 이하)', () => {
    const current = { start: '2026-01-01', end: '2026-12-31' }, future = { start: '2027-02-01', end: '2027-06-30' };
    const plan = planRenewal({ contractStart: current.start, contractEnd: current.end, history: [future] }, 3);
    expect(plan.newEnd).toBe('2027-03-31'); expect(plan.capped).toBe(false);
  });
});

describe('결정 1 · 재도전 v2 반려 3 — 긴 이력 안에 짧은 임시 계약이 끼어도 앞의 긴 이력을 놓치지 않는다', () => {
  it('C3: 지난 2024-03-01~2026-02-28 안에 2025-06-01~06-30 + 지금 2026-03-01~2026-12-31 → 2024-03-01부터 센다, 갱신 0', () => {
    const history = [{ start: '2024-03-01', end: '2026-02-28' }, { start: '2025-06-01', end: '2025-06-30' }];
    const current = { start: '2026-03-01', end: '2026-12-31' };
    expect(spanThrough(current, history)).toEqual({ start: '2024-03-01', end: '2026-12-31' });
    const plan = planRenewal({ contractStart: current.start, contractEnd: current.end, history }, 3);
    expect(plan.addedDays).toBe(0);
    const [alert] = expiryAlerts([{ id: 'A', name: 'A', engagementType: 'fixed_term', status: 'active', contractStart: current.start, contractEnd: current.end, history }], TODAY);
    expect(alert.kind).toBe('over_limit');
  });
});

describe('결정 1 · 재도전 v2 반려 2 — 같은 폼에서 같은 사람의 두 행을 차례로 갱신하면 앞 결과를 다음 계산에 반영', () => {
  it('C2: A(2025-01-01~12-31)·B(2026-04-01~12-31) 같은 전화번호, 한 폼 3개월 → 늘린 뒤에도 이어진 기간 2년 이하', async () => {
    const { renewFixedTermContractsAction } = await import('../../../admin-web/lib/actions/fixed-term-renewal');
    state.rows = [
      staff({ id: 'A', contract_start: '2025-01-01', contract_end: '2025-12-31' }),
      staff({ id: 'B', contract_start: '2026-04-01', contract_end: '2026-12-31' }),
    ];
    const result = await renewFixedTermContractsAction(form(['A', 'B'], 3));
    expect(result.renewed).toBeGreaterThanOrEqual(1);
    expect(twoYearsOk(state.rows)).toBe(true);
    // A 를 2026-03-31까지 늘리면 B 와 이어져 2025-01-01부터 센다 → B 는 2026-12-31(한도)을 넘지 못한다
    expect(state.rows.find(r => r.id === 'A')!.contract_end).toBe('2026-03-31');
    expect(state.rows.find(r => r.id === 'B')!.contract_end).toBe('2026-12-31');
    expect(result.lines.find(l => l.staffId === 'B')?.outcome).toBe('skipped');
  });
  it('C2b: 순서를 바꿔(B 먼저) 보내도 이어진 기간 2년 이하', async () => {
    const { renewFixedTermContractsAction } = await import('../../../admin-web/lib/actions/fixed-term-renewal');
    state.rows = [
      staff({ id: 'B', contract_start: '2026-04-01', contract_end: '2026-12-31' }),
      staff({ id: 'A', contract_start: '2025-01-01', contract_end: '2025-12-31' }),
    ];
    await renewFixedTermContractsAction(form(['B', 'A'], 3));
    expect(twoYearsOk(state.rows)).toBe(true);
  });
  it('C2c: worker_id 로 같은 사람(전화번호 다름)도 묶는다', async () => {
    const { renewFixedTermContractsAction } = await import('../../../admin-web/lib/actions/fixed-term-renewal');
    state.rows = [
      staff({ id: 'A', worker_id: 'w1', phone: null, contract_start: '2025-01-01', contract_end: '2025-12-31' }),
      staff({ id: 'B', worker_id: 'w1', phone: '010-9999-0000', contract_start: '2026-04-01', contract_end: '2026-12-31' }),
    ];
    await renewFixedTermContractsAction(form(['A', 'B'], 12));
    expect(twoYearsOk(state.rows)).toBe(true);
  });
});

describe('결정 3 · 2판 반려 ③ — 갱신 뒤 결과 폼이 사라지지 않는다', () => {
  const root = resolve(__dirname, '../../../admin-web/app/staff/contracts');
  it('C4: RenewalForm 은 router.refresh() 를 부르지 않고, 페이지는 알림 0건에서도 같은 RenewalForm 안에 빈 안내를 넣는다', () => {
    const form = readFileSync(resolve(root, 'RenewalForm.tsx'), 'utf8');
    expect(form).not.toMatch(/router\.refresh\(/);
    expect(form).not.toMatch(/useRouter/);
    const page = readFileSync(resolve(root, 'page.tsx'), 'utf8');
    expect(page.match(/<RenewalForm/g)?.length).toBe(1);
    expect(page).toMatch(/<RenewalForm footer=\{footer\}>\{alerts\.length === 0 \?/);
  });
});

describe('결정 2 — 정원 트리거 마이그레이션', () => {
  it('C5: 마이그레이션 이름이 운영 마지막(20261222230000)보다 뒤, advisory xact lock · is_demo 제외 · 갱신/신규 둘 다', () => {
    const dir = resolve(__dirname, '../../../../supabase/migrations');
    const sql = readFileSync(resolve(dir, '20261222232000_facility_staff_capacity_guard.sql'), 'utf8');
    expect('20261222232000' > '20261222230000').toBe(true);
    expect(sql).toMatch(/pg_advisory_xact_lock/);
    expect(sql).toMatch(/is_demo/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OF status, contract_end, facility_id ON public\.facility_staff/);
  });
});
