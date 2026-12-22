import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// 돈 P0(2026-12-22 v8 검토 위험 3): ① 공고 단기 근무 지급 승인을 상시 직원 월 근태 마감과 떼어 냄 ② 반복초대가 공고 한도를 함께 쓰지 않음
const m = vi.hoisted(() => ({
  context: vi.fn(), rpc: vi.fn(), revalidate: vi.fn(), tables: {} as Record<string, unknown>, calls: [] as Array<[string, string, unknown[]]>,
  consume: vi.fn(), release: vi.fn(), feature: vi.fn(), createShift: vi.fn(), redirect: vi.fn(),
}));

// 표 이름별로 고정 응답을 돌려주는 가짜 Supabase 체인. 호출한 표·메서드·인자를 모두 남긴다
function chain(table: string) {
  const q: any = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') {
        const value = m.tables[table];
        const data = typeof value === 'function' ? (value as () => unknown)() : value ?? null;
        return (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve, reject);
      }
      return (...args: unknown[]) => { m.calls.push([table, prop, args]); return q; };
    },
  });
  return q;
}
const client = () => ({ from: (table: string) => chain(table), rpc: m.rpc });

vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: client, userClient: client }));
vi.mock('@/lib/supabase', () => ({ adminClient: client, userClient: client }));
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: m.context }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminContext: m.context }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: m.revalidate }));
vi.mock('next/navigation', () => ({ redirect: m.redirect }));
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => ({ redirect: m.redirect }));
vi.mock('@/lib/facility-mode', () => ({ isGigworkerFacility: () => false }));
vi.mock('../../../admin-web/lib/facility-mode', () => ({ isGigworkerFacility: () => false }));
vi.mock('../../../admin-web/lib/db/shifts', () => ({ createShift: m.createShift }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ consumePlanUsage: m.consume, releasePlanUsage: m.release, requirePlanFeature: m.feature }));
vi.mock('../../../admin-web/lib/pay', () => ({ calcEstimatedShiftPay: () => 96000, shiftHourlyWageError: () => null }));
vi.mock('../../../admin-web/lib/posting-gate', () => ({ publicPostingBlockReason: () => null, shiftStartPassed: () => false }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => '2026-12-22' }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: async () => {} }));

const payrollPath = '../../../admin-web/app/payroll/actions';
const shiftsPath = '../../../admin-web/lib/actions/shifts';
const { updatePaymentStatus } = await import(payrollPath);
const { createShiftAction } = await import(shiftsPath);
const readAdmin = (rel: string) => readFileSync(new URL('../../../admin-web/' + rel, import.meta.url), 'utf8');

beforeEach(() => {
  vi.clearAllMocks();
  m.calls.length = 0;
  m.tables = {};
  m.context.mockResolvedValue({ canViewPayroll: true, facilityId: 'facility', accessToken: 'qa-token', user: { id: 'admin' }, accessRole: 'owner' });
  m.rpc.mockResolvedValue({ data: null, error: null });
  m.consume.mockResolvedValue(true);
  m.createShift.mockResolvedValue('shift-1');
  m.redirect.mockImplementation((to: string) => { throw new Error(`REDIRECT ${to}`); });
});

function approveForm() { const f = new FormData(); f.set('id', 'pay-1'); f.set('action', 'approve'); return f; }
const instruction = (shiftDate: string, bank = true) => ({
  bank_name_snapshot: bank ? '검증은행' : null, account_last4_snapshot: bank ? '1234' : null, shifts: { shift_date: shiftDate },
});

describe('돈 P0 ① 공고 단기 근무 지급 승인 — 그달에도, 월 근태 마감 없이', () => {
  it.each([
    ['오늘 근무(그달)', '2026-12-22'],
    ['이번 달 초 근무', '2026-12-02'],
    ['지난달 근무', '2026-11-28'],
  ])('%s도 근무 한 건만 승인하고 그달 근태를 마감하지 않는다', async (_label, shiftDate) => {
    m.tables.wage_payment_instructions = instruction(shiftDate);
    await updatePaymentStatus(approveForm());
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith('update_wage_payment_status', { p_instruction_id: 'pay-1', p_action: 'approve', p_payment_reference: null, p_dispute_reason: null });
    expect(m.rpc.mock.calls.some(([name]) => name === 'set_attendance_period_state')).toBe(false);
    expect(m.calls.some(([table]) => table === 'attendance_period_closures')).toBe(false);
    expect(m.revalidate).toHaveBeenCalledWith('/payroll');
  });
  it('지급 계좌가 없으면 예전처럼 RPC 전에 거절한다', async () => {
    m.tables.wage_payment_instructions = instruction('2026-12-22', false);
    await expect(updatePaymentStatus(approveForm())).rejects.toThrow('지급 은행과 계좌 끝 4자리');
    expect(m.rpc).not.toHaveBeenCalled();
  });
  it('다른 사업장·없는 지급 요청은 거절한다', async () => {
    m.tables.wage_payment_instructions = null;
    await expect(updatePaymentStatus(approveForm())).rejects.toThrow('지급 요청을 찾지 못했어요');
    expect(m.calls).toContainEqual(['wage_payment_instructions', 'eq', ['facility_id', 'facility']]);
  });
  it('화면: 공고 탭 승인 버튼은 달과 무관하게 보이고 마감 문구가 없다. 직원 탭(월 마감 겸 승인)은 그대로', () => {
    const page = readAdmin('app/payroll/page.tsx');
    expect(page).toContain(`canManage&&row.status==='draft'&&<PayrollActionForm kind="marketplace" action="approve" values={{id:row.id}} label="금액 검토 후 지급 승인"`);
    expect(page).not.toContain('selectedMonth<currentMonth||shop.isDemo');
    expect(page).toContain("approveClosesMonth?'근태 마감하고 지급 승인'");
    const actions = readAdmin('app/payroll/actions.ts');
    expect(actions).not.toContain('마감된 이전 달 근무부터');
    expect(actions).not.toContain('closeMarketplaceMonth');
  });
  it('DB 근거: 승인 뒤 금액은 근무 한 건 단위로 고정된다(재계산은 draft·disputed 만, 정정은 승인 건 거절)', () => {
    const sql = (name: string) => readFileSync(new URL('../../../../supabase/migrations/' + name, import.meta.url), 'utf8');
    const h10 = sql('20261222230000_h10_headcount.sql');
    const recompute = h10.slice(h10.indexOf('CREATE OR REPLACE FUNCTION public.recompute_shift_wage'));
    expect(recompute.slice(0, recompute.indexOf('$function$;'))).toContain("WHERE public.wage_payment_instructions.status IN ('draft', 'disputed')");
    expect(sql('20261113110000_attendance_ip_shift_correction_payroll.sql')).toContain("IF v_pay_status IN ('approved', 'exported', 'paid', 'worker_confirmed') THEN");
  });
});

function shiftForm(invite: boolean) {
  const f = new FormData();
  f.set('shift_date', '2026-12-26'); f.set('start_time', '09:00'); f.set('end_time', '18:00'); f.set('hourly_wage', '12000');
  f.set('required_role', 'pharmacist'); f.set('description', '토요일 약사 근무');
  if (invite) { f.set('invited_worker_id', 'worker-1'); f.set('invite_facility_id', 'facility'); }
  return f;
}
function setupShiftTables() {
  m.tables.facilities = { facility_type: 'pharmacy' };
  m.tables.facility_worker_pool = { worker_id: 'worker-1', status: 'active', completed_shift_count: 2, workers: { id: 'worker-1', auth_user_id: 'auth-1', name: '검증 약사', role: 'pharmacist', verification_status: 'approved', deleted_at: null } };
  m.tables.shift_applications = null;
}
const usageTypes = () => m.consume.mock.calls.map((call) => call[2]);

describe('돈 P0 ② 반복초대는 반복초대 대상 한도만 쓴다', () => {
  it('반복근무 요청(특정 1명)은 공고 한도를 쓰지 않고 반복초대 대상 1명만 쓴다', async () => {
    setupShiftTables();
    await expect(createShiftAction(shiftForm(true))).rejects.toThrow('REDIRECT /shifts');
    expect(m.feature).toHaveBeenCalledWith(expect.anything(), 'facility', 'repeat_invite');
    expect(usageTypes()).toEqual(['active_worker']);
    expect(m.consume.mock.calls[0][4]).toBe('repeat_invite_worker:facility:2026-12:worker-1');
    expect(m.createShift).toHaveBeenCalledWith(expect.objectContaining({ audience: 'invited', invited_worker_id: 'worker-1' }));
  });
  it('공개 공고는 예전처럼 월 공고 1건만 쓴다', async () => {
    setupShiftTables();
    await expect(createShiftAction(shiftForm(false))).rejects.toThrow('REDIRECT /vacancy?shift=shift-1&posted=1');
    expect(usageTypes()).toEqual(['job_posting_slot']);
    expect(m.consume.mock.calls[0][4]).toBe('job_posting:facility:shift-1');
    expect(m.feature).not.toHaveBeenCalled();
  });
  it('반복초대 한도에 걸리면 근무를 지우고 공고 한도는 건드리지 않는다', async () => {
    setupShiftTables();
    m.consume.mockRejectedValueOnce(new Error('Pharmacy 요금제의 인력풀 반복초대 대상 한도(5)에 도달했어요.'));
    const result = await createShiftAction(shiftForm(true));
    expect(result).toEqual({ ok: false, message: 'Pharmacy 요금제의 인력풀 반복초대 대상 한도(5)에 도달했어요.' });
    expect(usageTypes()).toEqual(['active_worker']);
    expect(m.release).not.toHaveBeenCalled();
    expect(m.calls).toContainEqual(['shifts', 'delete', []]);
  });
  it('같은 달 같은 사람을 매주 다시 불러도(4주) 공고 한도는 0건이다', async () => {
    setupShiftTables();
    m.consume.mockResolvedValueOnce(true).mockResolvedValue(false); // 2주째부터 같은 키 = 중복
    for (let week = 0; week < 4; week += 1) await expect(createShiftAction(shiftForm(true))).rejects.toThrow('REDIRECT');
    expect(usageTypes()).toEqual(['active_worker', 'active_worker', 'active_worker', 'active_worker']);
  });
});
