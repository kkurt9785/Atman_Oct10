import { beforeEach, describe, expect, it, vi } from 'vitest';
// 2026-12-21 QA A-04 검증 반려(12-v1·v2): 패치 전부터 저장된 단기(gig) 근무자의 직원 월 급여 draft 는 급여 화면에서 빠진다.
// 홈 '지급 대기'도 같은 기준으로 세야 '1건 → 눌러 보면 0건'이 되지 않는다(지난달 외의 달·지난달 계산 실패 때 모두).
const state = vi.hoisted(() => ({ staffWage: [] as any[], staffRows: [] as Array<{ status: string }>, staffFail: false, selects: [] as string[] }));
vi.mock('../../../admin-web/lib/db/payroll', () => ({ getStaffWageMonth: async () => { if (state.staffFail) throw new Error('offline'); return { rows: state.staffRows, hiddenBeforeStart: 0 }; } }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => '2026-12-20' }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from(table: string) {
  let cursor = '';
  const q: any = {
    select: (columns: string) => { if (table === 'staff_wage_payments') state.selects.push(columns); return q; },
    eq: () => q, neq: () => q, gte: () => q, lte: () => q, in: () => q, order: () => q, limit: () => q,
    gt: (_: string, value: string) => { cursor = value; return q; },
    then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
      const rows = table === 'staff_wage_payments' ? state.staffWage : [];
      return Promise.resolve({ data: rows.filter((row: any) => row.id > cursor), count: 0, error: null }).then(resolve, reject);
    },
  };
  return q;
} }) }));
import { getOperationsSummary } from '../../../admin-web/lib/db/operations';

const row = (id: string, month: string, status: string, kind: 'gig' | 'staff') => ({ id, period_month: `${month}-01`, status, facility_staff: { worker_kind: kind } });
beforeEach(() => { state.staffWage = []; state.staffRows = []; state.staffFail = false; state.selects = []; });

describe('홈 지급 대기 — 저장된 gig 직원 월 급여 draft(A-04)', () => {
  it('두 달 전 gig draft 만 있으면 대기 0건·여는 달 없음(급여 화면 0행과 같음)', async () => {
    state.staffWage = [row('a', '2026-10', 'draft', 'gig')];
    expect(await getOperationsSummary()).toMatchObject({ pendingWageCount: 0, pendingWageMonth: null, pendingWageTab: null });
    expect(state.selects[0]).toContain('facility_staff(worker_kind)');
  });
  it('일반 직원 draft 와 이미 승인된 gig 행은 그대로 센다', async () => {
    state.staffWage = [row('a', '2026-09', 'draft', 'gig'), row('b', '2026-10', 'draft', 'staff'), row('c', '2026-08', 'approved', 'gig'), { id: 'd', period_month: '2026-07-01', status: 'exported', facility_staff: [{ worker_kind: 'gig' }] }];
    const result = await getOperationsSummary();
    expect(result.pendingWageCount).toBe(3);
    expect(result).toMatchObject({ pendingWageMonth: '2026-07', pendingWageTab: 'staff' });
  });
  it('지난달 계산을 못 읽어 저장된 행만 셀 때도 gig draft 는 빼고 센다', async () => {
    state.staffFail = true;
    state.staffWage = [row('a', '2026-11', 'draft', 'gig'), row('b', '2026-11', 'draft', 'staff')];
    expect(await getOperationsSummary()).toMatchObject({ pendingWageCount: 1, pendingWageMonth: '2026-11', pendingWageTab: 'staff' });
  });
});
