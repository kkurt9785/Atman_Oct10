// 7차 v3: Gemini 교차 검증 2·3·W1.
// 2. 단기(gig) 근무자의 /staff 카드 급여 기준 넣기·바꾸기를 6차처럼 되살린다(이력 없음 · 판 번호 대조 · 근태 있는 계약은 DB 가 막음).
// 3. 터치 영역 44px·표 머리 scope. W1. 직원 카드 요약은 이력의 오늘 단가.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({
  updates: [] as Array<{ values: Record<string, unknown>; filters: Array<[string, string, unknown]> }>,
  result: { data: { id: 'gig-1' } as unknown, error: null as null | { code?: string; message: string } },
  rpc: vi.fn(),
}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminContext: async () => ({ facilityId: 'facility', accessRole: 'owner', canViewPayroll: true, accessToken: 't', user: { id: 'admin' } }),
}));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => ({ from: (table: string) => {
    expect(table).toBe('facility_staff');
    const entry = { values: {} as Record<string, unknown>, filters: [] as Array<[string, string, unknown]> };
    const q: any = {
      update: (values: Record<string, unknown>) => { entry.values = values; io.updates.push(entry); return q; },
      eq: (c: string, v: unknown) => { entry.filters.push(['eq', c, v]); return q; },
      neq: (c: string, v: unknown) => { entry.filters.push(['neq', c, v]); return q; },
      is: (c: string, v: unknown) => { entry.filters.push(['is', c, v]); return q; },
      select: () => q,
      maybeSingle: async () => io.result,
    };
    return q;
  } }),
  userClient: () => ({ rpc: io.rpc }),
}));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ requireStaffCapacity: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: vi.fn() }));

const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };
const card = (extra: Record<string, string> = {}) => form({ staff_id: 'gig-1', gig_rate: 'staff_card', pay_version: '4', pay_basis: 'hourly', pay_rate: '11000', ...extra });
beforeEach(() => { io.updates = []; io.result = { data: { id: 'gig-1' }, error: null }; io.rpc.mockReset(); });

describe('7차 v3 · 단기 근무자 카드 급여 기준(6차 동작 되살림)', () => {
  it('카드에서 이미 있는 단가를 바꾼다: 단기·재직·같은 판일 때만, 미설정 조건(pay_rate is null) 없이', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    expect(await runWorkforceAction('set_staff_pay', card())).toEqual({ ok: true });
    expect(io.rpc).not.toHaveBeenCalled();
    const [u] = io.updates;
    expect(u.values).toMatchObject({ pay_basis: 'hourly', pay_rate: 11000 });
    expect(Object.keys(u.values).sort()).toEqual(['pay_basis', 'pay_rate', 'updated_at']);
    expect(u.filters).toEqual(expect.arrayContaining([['eq', 'facility_id', 'facility'], ['eq', 'id', 'gig-1'], ['eq', 'worker_kind', 'gig'], ['neq', 'status', 'ended'], ['eq', 'pay_version', '4']]));
    expect(u.filters.some(([op, c]) => op === 'is' && c === 'pay_rate')).toBe(false);
  });
  it('카드는 월급도 넣을 수 있다(6차와 같음). 단기 지급 보드의 최초 입력은 시급·일급만', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    expect(await runWorkforceAction('set_staff_pay', card({ pay_basis: 'monthly', pay_rate: '2500000' }))).toEqual({ ok: true });
    const board = await runWorkforceAction('set_staff_pay', form({ staff_id: 'gig-1', pay_basis: 'monthly', pay_rate: '2500000' }));
    expect(board).toMatchObject({ ok: false, error: '계산 방식과 금액을 확인해 주세요.' });
    expect(io.updates).toHaveLength(1);
  });
  it('단기 지급 보드의 최초 입력은 그대로 미설정 계약만(pay_rate is null)', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    expect(await runWorkforceAction('set_staff_pay', form({ staff_id: 'gig-1', pay_basis: 'daily', pay_rate: '120000' }))).toEqual({ ok: true });
    expect(io.updates[0].filters).toEqual(expect.arrayContaining([['is', 'pay_rate', null], ['eq', 'worker_kind', 'gig']]));
    expect(io.updates[0].filters.some(([, c]) => c === 'pay_version')).toBe(false);
  });
  it('카드에 판 번호가 없거나 숫자가 아니면 저장하지 않는다', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    for (const v of ['', 'x']) expect(await runWorkforceAction('set_staff_pay', card({ pay_version: v }))).toMatchObject({ ok: false, error: '화면을 다시 열어 주세요.' });
    expect(io.updates).toHaveLength(0);
  });
  it('다른 화면이 먼저 바꿨으면(판 불일치 → 0행) 다시 열라고 한다', async () => {
    io.result = { data: null, error: null };
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    expect(await runWorkforceAction('set_staff_pay', card())).toMatchObject({ ok: false, error: '급여 기준이 바뀌었어요. 화면을 다시 열어 주세요.' });
  });
  it('근태가 기록된 계약(DB 거절 P0001)은 DB 문구 그대로', async () => {
    io.result = { data: null, error: { code: 'P0001', message: '근태 기록이 있는 계약의 급여 기준은 변경할 수 없어요. 기존 근무를 정산한 뒤 새 단가의 계약을 등록해 주세요.' } };
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    expect(await runWorkforceAction('set_staff_pay', card())).toMatchObject({ ok: false, error: expect.stringContaining('근태 기록이 있는 계약의 급여 기준은 변경할 수 없어요') });
  });
});

describe('7차 v3 · 직원 화면 소스', () => {
  const page = readFileSync(new URL('../../../admin-web/app/staff/page.tsx', import.meta.url), 'utf8');
  const form = readFileSync(new URL('../../../admin-web/app/payroll/PayrollActionForm.tsx', import.meta.url), 'utf8');
  it('단기 카드: 넣기·바꾸기 양식(방식 3개·판 번호·staff_card 표시), 직원은 이력 화면 링크 그대로', () => {
    expect(page).toContain("values={{staff_id:s.id,gig_rate:'staff_card',pay_version:String(s.payVersion??'')}}");
    expect(page).toContain('<option value="hourly">시급</option><option value="monthly">월급</option><option value="daily">일급</option>');
    expect(page).toContain("급여 기준 {payText(s)?'바꾸기':'넣기'} ›");
    expect(page).toContain("{s.workerKind!=='gig'?<Link href={`/staff?view=${view}&pay_staff=${s.id}#staff-pay`}");
  });
  it('W1: 요약 한 줄은 staff_pay_today_list(이력의 오늘 줄), 단기·실패는 저장된 값', () => {
    expect(page).toContain("sb.rpc('staff_pay_today_list',{p_facility_id:context.facilityId})");
    expect(page).toContain("const today=s.workerKind!=='gig'?todayRates?.get(s.id):undefined;");
    expect(page).not.toMatch(/급여 기준 · \{s\.payBasis&&s\.payRate\?/);
  });
  it('터치 영역 44px 이상·표 머리 scope', () => {
    expect(page).toContain('className="inline-flex min-h-11 items-center text-label font-bold text-primary">{selected} 급여 다시 보기</Link>');
    expect(page).toContain('<summary className="flex min-h-11 cursor-pointer list-none items-center text-[0.8125rem] font-bold">지급 계좌 확인');
    expect(page).toContain('<th scope="col">적용일</th><th scope="col">세전 단가</th><th scope="col">상태·사유</th>');
    expect(form).toContain('className="col-span-2 min-h-11 text-label">취소</button>');
    expect(form).not.toContain('min-h-10');
  });
  it('7차 v3.1: 단가 양식 체크박스 라벨 2개·단기 지급의 새 인라인 링크 2개도 44px', () => {
    expect(page).toContain('<label className="col-span-2 flex min-h-11 items-center gap-2 text-label"><input type="checkbox" name="from_start"/>');
    expect(page).toContain('<label className="col-span-2 flex min-h-11 items-center gap-2 text-label"><input type="checkbox" name="confirm_decrease"/>');
    expect(page).not.toMatch(/<label className="col-span-2 text-label"><input type="checkbox"/);
    const gigPay = readFileSync(new URL('../../../admin-web/app/gig-pay/page.tsx', import.meta.url), 'utf8');
    expect(gigPay).toContain('<Link href="/attendance-history" className="inline-flex min-h-11 items-center underline">근태 내역에서 휴게를 고쳐</Link>');
    expect(gigPay).toContain('<Link href="/staff?view=contract&entry=gigworker#staff-register" className="inline-flex min-h-11 items-center underline">최저시급 이상 단가로 새 계약을 등록</Link>');
    expect(gigPay).not.toContain('className="underline"');
  });
});

describe('7차 v3 · 오늘 단가 목록 SQL', () => {
  const sql = readFileSync(new URL('../../../../supabase/migrations/20261223031000_staff_pay_history.sql', import.meta.url), 'utf8');
  const rollback = readFileSync(new URL('../../../../supabase/rollback/20261223_7차_되돌림.sql', import.meta.url), 'utf8');
  it('권한 확인·staff_pay_rate_on(KST 오늘)·직원만, 되돌림은 실행 권한 회수', () => {
    const fn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.staff_pay_today_list'), sql.indexOf('$today_grants$;'));
    expect(fn).toContain("public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']) IS NOT TRUE");
    expect(fn).toContain('public.can_view_facility_payroll(p_facility_id) IS NOT TRUE');
    expect(fn).toContain("private.staff_pay_rate_on(s.id, (now() AT TIME ZONE 'Asia/Seoul')::date)");
    expect(fn).toContain("s.worker_kind = 'staff'");
    expect(fn).toContain("EXECUTE 'REVOKE ALL ON FUNCTION public.staff_pay_today_list(uuid) FROM anon'");
    expect(rollback).toContain('REVOKE EXECUTE ON FUNCTION public.staff_pay_today_list(uuid) FROM authenticated;');
  });
});
