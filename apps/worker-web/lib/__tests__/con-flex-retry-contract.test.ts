import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expiryAlerts, planRenewal, spanThrough } from '../../../admin-web/lib/fixed-term-contract';

// 재도전(12/20 23:4x) — 2판 검증 CON-FLEX v1·v2 반려 반례. DB 는 메모리, 관리 인원은 행에서 바로 센다(한도 5명).
type Row = Record<string, any>;
const state = vi.hoisted(() => ({ rows: [] as Row[] }));
const TODAY = '2026-12-20';
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: async () => ({ facilityId: 'f1', userId: 'u1', role: 'owner' }) }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ DEMO_BLOCKED_MESSAGE: '시연에서는 저장되지 않아요.', isDemoFacility: async () => false, assertNotDemoFacility: async () => undefined }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({
  getStaffCapacity: async () => {
    await new Promise(resolve => setTimeout(resolve, 5)); // 읽기와 쓰기 사이에 다른 요청이 끼어들 틈
    const used = state.rows.filter(r => r.facility_id === 'f1' && r.status !== 'ended' && (!r.contract_end || r.contract_end >= TODAY)).length;
    return { used, limit: 5, remaining: Math.max(0, 5 - used), betaLocked: false };
  },
}));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => TODAY }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: query }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
function query() {
  const filters: Array<(row: Row) => boolean> = []; let update: Row | null = null; let wantRows = false; let columns = '*';
  const run = () => {
    const matched = state.rows.filter(row => filters.every(test => test(row)));
    if (update) {
      // 갈래 C: 정원은 DB 트리거(20261222232000_facility_staff_capacity_guard.sql)가 쓰는 순간 잠금 안에서 다시 센다 — 같은 규칙을 흉내 낸다.
      // (실제 Postgres 두 연결 시험은 out/2판/보류고침/CONFLEX-C-시험/capacity-two-connections.cjs)
      const counts = (row: Row) => row.status !== 'ended' && (!row.contract_end || row.contract_end >= TODAY);
      for (const row of matched) {
        const next = { ...row, ...update };
        if (counts(next) && !counts(row) && state.rows.filter(r => r !== row && counts(r)).length >= 5) {
          return { data: null, error: { code: 'P0001', message: '관리 인원 5명이 다 찼어요(무료 요금제). 끝난 계약을 정리하거나 이용 현황에서 문의해 주세요.' } };
        }
      }
      for (const row of matched) Object.assign(row, update);
      return { data: wantRows ? matched.map(row => ({ id: row.id })) : null, error: null };
    }
    return { data: matched.map(row => columns === '*' ? { ...row } : Object.fromEntries(columns.split(',').map(k => [k, row[k]]))), error: null };
  };
  const builder: any = new Proxy({}, { get: (_, key) => {
    if (key === 'then') return (resolve: (v: unknown) => void) => new Promise(r => setTimeout(r, 1)).then(run).then(resolve);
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
const staff = (over: Row): Row => ({ id: 's', facility_id: 'f1', name: '예시', status: 'active', worker_id: null, phone: null, worker_kind: 'staff', engagement_type: 'fixed_term', contract_start: '2026-01-01', contract_end: '2026-12-19', pay_basis: 'monthly', pay_rate: 3_000_000, ...over });
const form = (ids: string[], months = 3) => { const data = new FormData(); for (const id of ids) data.append('renew', `${id}@${state.rows.find(r => r.id === id)?.contract_end}`); data.set('months', String(months)); return data; };
const used = () => state.rows.filter(r => r.status !== 'ended' && (!r.contract_end || r.contract_end >= TODAY)).length;
beforeEach(() => { state.rows = []; });

describe('계약 — 미래 계약이 끼어도 지금 계약의 2년 한도', () => {
  it('v2: 2025-01-01~2026-12-31 + 같은 사람 2027-04-01~08-31 → 갱신 0, 3년으로 늘지 않음', () => {
    const current = { start: '2025-01-01', end: '2026-12-31' }, future = { start: '2027-04-01', end: '2027-08-31' };
    expect(spanThrough(current, [future])).toEqual(current);
    const plan = planRenewal({ contractStart: current.start, contractEnd: current.end, history: [future] }, 12);
    expect(plan.newEnd).toBe('2026-12-31'); expect(plan.addedDays).toBe(0); expect(plan.mustConvert).toBe(true);
    const [alert] = expiryAlerts([{ id: 'A', name: 'A', engagementType: 'fixed_term', status: 'active', contractStart: current.start, contractEnd: current.end, history: [future] }], TODAY);
    expect(alert.renewable).toBe(false); expect(alert.limitEnd).toBe('2026-12-31');
  });
  it('v1: 끝난 2024-03-01~2026-02-28 + 지금 2026-03-01~2027-01-10 + 미래 2027-04-01~05-31 → 2년 넘음, 갱신 0', () => {
    const history = [{ start: '2024-03-01', end: '2026-02-28' }, { start: '2027-04-01', end: '2027-05-31' }];
    expect(spanThrough({ start: '2026-03-01', end: '2027-01-10' }, history)).toEqual({ start: '2024-03-01', end: '2027-01-10' });
    const plan = planRenewal({ contractStart: '2026-03-01', contractEnd: '2027-01-10', history }, 12);
    expect(plan.newEnd).toBe('2027-01-10');
    const [alert] = expiryAlerts([{ id: 'A', name: 'A', engagementType: 'fixed_term', status: 'active', contractStart: '2026-03-01', contractEnd: '2027-01-10', history }], TODAY);
    expect(alert.kind).toBe('over_limit');
  });
});

describe('계약 — 마지막 한 자리를 두 요청이 같이 쓰지 않음', () => {
  it('4/5명에서 어제 만료한 A·B를 동시에 따로 보내면 1명만 늘고 5/5명(DB 정원 트리거 규칙)', async () => {
    const { renewFixedTermContractsAction } = await import('../../../admin-web/lib/actions/fixed-term-renewal');
    state.rows = [staff({ id: 'A' }), staff({ id: 'B' }), ...[1, 2, 3, 4].map(n => staff({ id: `x${n}`, contract_end: '2027-06-30' }))];
    expect(used()).toBe(4);
    const results = await Promise.all([renewFixedTermContractsAction(form(['A'])), renewFixedTermContractsAction(form(['B']))]);
    expect(results.reduce((sum, r) => sum + r.renewed, 0)).toBe(1);
    expect(results.flatMap(r => r.lines).find(line => line.outcome === 'failed')?.text).toContain('관리 인원 5명이 다 찼어요');
    expect(used()).toBe(5);
  });
  it('한 요청에 A·B → 1명만 늘고 5/5명(회귀)', async () => {
    const { renewFixedTermContractsAction } = await import('../../../admin-web/lib/actions/fixed-term-renewal');
    state.rows = [staff({ id: 'A' }), staff({ id: 'B' }), ...[1, 2, 3, 4].map(n => staff({ id: `x${n}`, contract_end: '2027-06-30' }))];
    const result = await renewFixedTermContractsAction(form(['A', 'B']));
    expect(result.renewed).toBe(1); expect(used()).toBe(5);
  });
});

