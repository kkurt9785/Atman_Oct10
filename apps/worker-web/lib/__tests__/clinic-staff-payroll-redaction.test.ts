import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 보안 검토 SEC2 #2 · GAP #1 (12/21): /staff 가 쓰는 getClinicStaff() 는 service_role 로 읽어 RLS 가 막아 주지 않는다.
// 급여 열람 권한(canViewPayroll)이 없는 관리자에게는 근무자 계좌를 읽지도 않고, 급여 기준·계좌를 비워 보낸다.
const state = vi.hoisted(() => ({
  context: null as null | { facilityId: string; accessRole: string; canViewPayroll: boolean },
  tables: [] as string[],
}));

const ROWS: Record<string, unknown[]> = {
  facility_staff: [
    { id: 's1', worker_id: 'w1', name: '김하나', role: 'nurse', source: 'direct', engagement_type: 'regular', worker_kind: 'staff', status: 'active', pay_basis: 'monthly', pay_rate: 3100000, bank_name: null, account_last4: null, default_start_time: '09:00', default_end_time: '18:00', workers: { name: '김하나' } },
    { id: 's2', worker_id: null, name: '이둘', role: 'nurse', source: 'direct', engagement_type: 'temporary', worker_kind: 'gig', status: 'active', pay_basis: 'hourly', pay_rate: 15000, bank_name: '카카오뱅크', account_last4: '8899', default_start_time: '09:00', default_end_time: '18:00', workers: null },
  ],
  worker_bank_accounts: [{ worker_id: 'w1', bank_name: 'KB국민', account_number_last4: '3444' }],
  facilities: [{ facility_type: 'clinic', registration_source: 'invite' }],
};

function query(table: string) {
  state.tables.push(table);
  const result = { data: table === 'facilities' ? ROWS.facilities[0] : (ROWS[table] ?? []), error: null };
  const chain: any = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
      return () => chain;
    },
  });
  return chain;
}

vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: query }), userClient: vi.fn() }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility-1' }));
vi.mock('../../../admin-web/lib/admin-auth', () => ({ getAdminContext: async () => state.context }));

const { getClinicStaff } = await import('../../../admin-web/lib/db/clinic-workforce');

beforeEach(() => { state.tables = []; });

describe('getClinicStaff 급여·계좌 가리기 (SEC2 #2)', () => {
  it('급여 열람 권한이 없는 운영 관리자: 계좌 표를 읽지 않고 급여 기준·계좌를 null 로', async () => {
    state.context = { facilityId: 'facility-1', accessRole: 'operator', canViewPayroll: false };
    const staff = await getClinicStaff();
    expect(staff).toHaveLength(2);
    expect(state.tables).not.toContain('worker_bank_accounts');
    for (const s of staff) {
      expect(s).toMatchObject({ payBasis: null, payRate: null, bankName: null, accountLast4: null, bankSource: 'none', workerBankMissing: false, payrollHidden: true });
    }
    const serialized = JSON.stringify(staff);
    for (const leak of ['3100000', '15000', 'KB국민', '3444', '카카오뱅크', '8899']) expect(serialized).not.toContain(leak);
    // 급여와 무관한 정보는 그대로
    expect(staff.map(s => s.name)).toEqual(['김하나', '이둘']);
  });

  it('영업 계정·문맥 없음·다른 사업장 문맥도 같은 방식으로 가린다', async () => {
    for (const context of [
      { facilityId: 'facility-1', accessRole: 'sales', canViewPayroll: false },
      null,
      { facilityId: 'other-facility', accessRole: 'owner', canViewPayroll: true },
    ]) {
      state.context = context;
      state.tables = [];
      const staff = await getClinicStaff();
      expect(state.tables).not.toContain('worker_bank_accounts');
      expect(staff.every(s => s.payrollHidden && s.payRate === null && s.bankName === null)).toBe(true);
    }
  });

  it('급여 열람 권한이 있으면 지금처럼 급여 기준·계좌를 보여 준다', async () => {
    state.context = { facilityId: 'facility-1', accessRole: 'operator', canViewPayroll: true };
    const [linked, unlinked] = await getClinicStaff();
    expect(state.tables).toContain('worker_bank_accounts');
    expect(linked).toMatchObject({ payBasis: 'monthly', payRate: 3100000, bankName: 'KB국민', accountLast4: '3444', bankSource: 'worker', payrollHidden: false });
    expect(unlinked).toMatchObject({ payBasis: 'hourly', payRate: 15000, bankName: '카카오뱅크', accountLast4: '8899', bankSource: 'facility', payrollHidden: false });
  });
});

describe('/staff 화면 (SEC2 #2)', () => {
  const page = readFileSync(new URL('../../../admin-web/app/staff/page.tsx', import.meta.url), 'utf8');
  it('영업 계정은 직원 화면을 열지 않는다(인력 운영·운영 관리와 같은 방식)', () => {
    expect(page).toContain("if (!context || context.accessRole === 'sales') {");
    expect(page.indexOf("context.accessRole === 'sales'")).toBeLessThan(page.indexOf('getClinicStaff()'));
  });
  it('권한이 없으면 급여 기준 폼 대신 안내만 보이고, 매칭 표현은 쓰지 않는다', () => {
    expect(page).toContain('급여 열람 권한이 없어요');
    // 7차 합본(조각 4r-f): 급여 기준은 이력 화면 링크·계좌 확인 묶음으로 바뀌었고, 권한 없는 직원 행에서는 여전히 숨긴다
    expect(page).toContain('canEditPay&&!gigworkerMode&&!s.payrollHidden&&<div');
    expect(page).not.toContain('매칭');
  });
});

// 7차 v2: owner·operator·super 가 아니면서 급여 열람 권한이 있는 계정도 현재 단가 요약 한 줄을 읽기 전용으로 본다
describe('7차 v2 · 직원 카드 급여 요약 한 줄',()=>{
  const src=readFileSync(new URL('../../../admin-web/app/staff/page.tsx',import.meta.url),'utf8');
  it('편집 권한이 없어도 급여 열람 권한이 있으면 요약을 읽기 전용으로 보인다',()=>{
    expect(src).toContain('{!gigworkerMode&&!s.payrollHidden&&!canEditPay&&<p');
    expect(src).toContain('<span className="text-sub">조회만 가능</span>');
  });
  it('편집 권한 계정은 링크 옆에 같은 요약을 본다',()=>{
    // 7차 v3 W1: 요약은 이력의 오늘 단가(staff_pay_today_list)에서, 없으면 저장된 값
    expect(src).toContain(`<span>급여 기준 · {payText(s)??'설정 필요'}</span><span className="shrink-0 text-primary">적용일·이력·기간 정정 ›</span>`);
  });
});
