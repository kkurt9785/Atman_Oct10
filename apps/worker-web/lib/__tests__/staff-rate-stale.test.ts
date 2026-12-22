// 조각 4r-f · U-W11(3f 방식): 관리자 단가 양식이 3f 의 양식 번호를 그대로 보내고,
// STALE 뒤에는 화면을 새로 열어 새 양식 번호를 받기 전까지 다시 낼 수 없어야 한다.
// 하한 미달 거절(P0001, 같은 양식의 오타 정정)은 3f 가 같은 양식의 재시도를 허용하므로 잠그지 않는다.
import React, { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({
  rpc: [] as Record<string, unknown>[],
  dbError: null as { code: string; message: string } | null,
  refresh: vi.fn(),
  results: [] as Array<{ ok: boolean; error?: string; data?: unknown }>,
  submitted: [] as FormData[],
  throwNext: false,
}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminContext: async () => ({ facilityId: 'facility', accessRole: 'owner', canViewPayroll: true, accessToken: 't', user: { id: 'admin' } }),
}));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => null,
  userClient: () => ({ rpc: async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe('set_staff_pay_rate');
    io.rpc.push(args);
    if (io.dbError) return { data: null, error: io.dbError };
    return { data: { saved: true, staff_id: args.p_staff_id, pay_version: 1, message: '저장했어요.' }, error: null };
  } }),
}));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({ assertNotDemoFacility: vi.fn() }));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ requireStaffCapacity: vi.fn() }));
vi.mock('../../../admin-web/lib/notify-nudge', () => ({ nudgeNotificationDispatch: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: vi.fn() }));

const STALE_DB = 'STALE: 다른 화면에서 이 직원의 단가·계약을 저장하거나 정정을 시도했어요. 화면을 다시 열어 주세요.';
const BELOW = '2026-11-06 근무의 시급 10,319원이 그 근무의 최저시급 10,320원보다 낮아요. 저장하지 않았어요.';
// 3f: 미달 정정 양식 번호 = (저장 판 + 1) × 2^32 + 양식 일련번호
const TOKEN = 1 * 4294967296 + 7;

function payForm(version: string | number, rate = 10320) {
  const f = new FormData();
  for (const [k, v] of Object.entries({ staff_id: 'staff-1', pay_version: String(version), pay_basis: 'hourly', pay_rate: String(rate), effective_from: '2026-11-01', until: '2026-11-30', reason: '' })) f.set(k, v);
  return f;
}

beforeEach(() => { io.throwNext = false; io.rpc = []; io.dbError = null; io.results = []; io.submitted = []; io.refresh.mockClear(); });
afterEach(() => { vi.doUnmock('react'); vi.doUnmock('next/navigation'); vi.doUnmock('../../../admin-web/node_modules/react/index.js'); vi.doUnmock('../../../admin-web/node_modules/next/navigation.js'); vi.doUnmock('../../../admin-web/lib/actions/clinic-workforce'); vi.resetModules(); });

describe('U-W11 서버 액션: 3f 양식 번호와 STALE 표식', () => {
  it('미달 정정 양식 번호(2^32 이상)를 자르지 않고 p_expected_version 으로 그대로 보낸다', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    const result = await runWorkforceAction('set_staff_pay', payForm(TOKEN));
    expect(result.ok).toBe(true);
    expect(io.rpc).toEqual([expect.objectContaining({ p_expected_version: TOKEN, p_until: '2026-11-30' })]);
  });

  it('DB STALE 은 stale 표식과 접두어 없는 안내로 돌려준다', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    io.dbError = { code: 'P0001', message: STALE_DB };
    const result = await runWorkforceAction('set_staff_pay', payForm(TOKEN));
    expect(result.ok).toBe(false);
    expect(result.data).toEqual({ stale: true });
    expect(result.error).toBe('다른 화면에서 이 직원의 단가·계약을 저장하거나 정정을 시도했어요. 화면을 다시 열어 주세요.');
  });

  it('판 번호가 없거나 숫자가 아니면 RPC 전에 stale 로 돌려준다', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    const bad = payForm('abc');
    const result = await runWorkforceAction('set_staff_pay', bad);
    expect(result).toMatchObject({ ok: false, data: { stale: true } });
    expect(io.rpc).toHaveLength(0);
  });

  it('하한 미달 거절은 stale 이 아니다(같은 양식에서 오타를 고쳐 다시 낼 수 있다)', async () => {
    const { runWorkforceAction } = await import('../../../admin-web/lib/actions/clinic-workforce');
    io.dbError = { code: 'P0001', message: BELOW };
    const result = await runWorkforceAction('set_staff_pay', payForm(TOKEN, 10319));
    expect(result).toEqual({ ok: false, error: BELOW });
  });
});

// ── 화면: 훅을 흉내 낸 최소 렌더러 ─────────────────────────────────────────────
type El = React.ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function walk(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) { node.forEach(n => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  if (typeof el.type === 'function') return walk((el.type as (p: unknown) => ReactNode)(el.props), out);
  out.push(el);
  walk(el.props.children, out);
  return out;
}
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!React.isValidElement(node)) return '';
  const el = node as El;
  if (typeof el.type === 'function') return text((el.type as (p: unknown) => ReactNode)(el.props));
  return text(el.props.children);
}

async function mountForm() {
  const values: unknown[] = [];
  let index = 0;
  let mounted = false;
  const fakeReact = () => ({
    ...React, default: React,
    useState: (initial: unknown) => {
      const i = index++;
      if (!mounted) values[i] = initial;
      return [values[i], (next: unknown) => { values[i] = typeof next === 'function' ? (next as (p: unknown) => unknown)(values[i]) : next; }];
    },
  });
  const nav = () => ({ useRouter: () => ({ refresh: io.refresh, push: vi.fn(), replace: vi.fn() }) });
  vi.stubGlobal('React', React);
  // 관리자 앱 파일은 관리자 앱의 react·next 를 불러온다. 두 경로 모두 바꾼다.
  vi.doMock('react', fakeReact);
  vi.doMock('../../../admin-web/node_modules/react/index.js', fakeReact);
  vi.doMock('next/navigation', nav);
  vi.doMock('../../../admin-web/node_modules/next/navigation.js', nav);
  vi.doMock('../../../admin-web/lib/actions/clinic-workforce', () => ({
    runWorkforceAction: async (_kind: string, form: FormData) => { io.submitted.push(form); if (io.throwNext) throw new Error('network'); return io.results.shift() ?? { ok: true, data: { ok: true, message: '저장했어요.' } }; },
  }));
  vi.doMock('../../../admin-web/app/payroll/actions', () => ({ runPayrollAction: vi.fn() }));
  vi.stubGlobal('FormData', class extends globalThis.FormData { constructor() { super(); this.set('pay_version', 'from-form'); } });
  // 관리자 앱의 '@/…' 경로는 근무자 앱 tsc 가 풀 수 없으므로 형식 검사 없이 불러온다(실행은 vitest 가 푼다).
  const formModule = '../../../admin-web/app/payroll/PayrollActionForm';
  const { StaffRateForm } = await import(/* @vite-ignore */ formModule) as { StaffRateForm: (p: { version: number; children: ReactNode }) => ReactNode };
  const render = (version: number) => {
    index = 0;
    const tree = StaffRateForm({ version, children: React.createElement('input', { name: 'pay_rate' }) });
    mounted = true;
    const els = walk(tree);
    const form = els.find(e => e.type === 'form')!;
    const buttons = els.filter(e => e.type === 'button');
    const submit = buttons.find(b => b.props.type === 'submit')!;
    const fieldset = els.find(e => e.type === 'fieldset')!;
    return {
      text: text(tree),
      submitDisabled: Boolean(submit.props.disabled),
      fieldsetDisabled: Boolean(fieldset.props.disabled),
      reopen: buttons.find(b => /새로 열기/.test(text(b.props.children))),
      submit: async () => { await (form.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} }); },
      change: () => (form.props.onChange as () => void)(),
    };
  };
  return render;
}

describe('U-W11 화면: STALE 뒤에는 새로 열기 전까지 다시 낼 수 없다', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('STALE 이면 저장 버튼·입력이 잠기고 새로 열기 안내가 나오며, 입력을 바꿔도 같은 양식으로는 다시 보내지 않는다', async () => {
    const render = await mountForm();
    render(TOKEN);
    io.results.push({ ok: false, error: '다른 화면에서 저장했어요. 화면을 다시 열어 주세요.', data: { stale: true } });
    await render(TOKEN).submit();
    expect(io.submitted).toHaveLength(1);
    let view = render(TOKEN);
    expect(view.submitDisabled).toBe(true);
    expect(view.fieldsetDisabled).toBe(true);
    expect(view.text).toMatch(/다시 열어/);
    expect(view.reopen).toBeTruthy();
    view.change();
    view = render(TOKEN);
    expect(view.submitDisabled).toBe(true);
    expect(view.text).toMatch(/다시 열어/);
    await view.submit();
    expect(io.submitted).toHaveLength(1);
    (view.reopen!.props.onClick as () => void)();
    expect(io.refresh).toHaveBeenCalledTimes(1);
  });

  it('새로 열어 새 양식 번호가 오면 잠금이 풀리고 다시 낼 수 있다', async () => {
    const render = await mountForm();
    render(TOKEN);
    io.results.push({ ok: false, error: '화면을 다시 열어 주세요.', data: { stale: true } });
    await render(TOKEN).submit();
    const view = render(TOKEN + 1);
    expect(view.submitDisabled).toBe(false);
    expect(view.fieldsetDisabled).toBe(false);
    expect(view.reopen).toBeFalsy();
    await view.submit();
    expect(io.submitted).toHaveLength(2);
  });

  it('하한 미달 거절 뒤에는 잠그지 않는다(같은 양식에서 10,320원으로 고쳐 낸다)', async () => {
    const render = await mountForm();
    render(TOKEN);
    io.results.push({ ok: false, error: BELOW });
    await render(TOKEN).submit();
    const view = render(TOKEN);
    expect(view.submitDisabled).toBe(false);
    expect(view.text).toContain(BELOW);
    await view.submit();
    expect(io.submitted).toHaveLength(2);
  });

  it('결과를 모르는 실패(통신 오류)도 새로 열기 전까지 잠근다', async () => {
    const render = await mountForm();
    render(TOKEN);
    io.throwNext = true;
    await render(TOKEN).submit();
    const view = render(TOKEN);
    expect(view.submitDisabled).toBe(true);
    expect(view.reopen).toBeTruthy();
  });
});
