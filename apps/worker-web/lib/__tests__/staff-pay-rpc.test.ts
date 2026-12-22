import React, { type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockRouter = { replace: vi.fn(), push: vi.fn() };
const mockParams = new URLSearchParams();
vi.mock('next/navigation', () => ({ useRouter: () => mockRouter, useSearchParams: () => mockParams }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/use-staff-first', () => ({ useStaffFirst: () => false }));

function visible(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(visible).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return '';
  if (typeof node.type === 'function') {
    return visible((node.type as (props: unknown) => ReactNode)(node.props));
  }
  const text = visible(node.props.children);
  return typeof node.type === 'string' && ['p', 'h2', 'div', 'section', 'li', 'br'].includes(node.type)
    ? `\n${text}\n`
    : text;
}

// Mirrors out/2판/돈/합본-시험/parity.ts checkCard exact contract.
function assertCardParity(text: string, gross: number, minutes: number) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading = lines.findIndex((line) => /세전\)?$/.test(line));
  const inline = lines.filter((line) => /^세전\s*[₩\d]/.test(line));
  const fields = heading >= 0 ? lines.slice(heading + 1, heading + 2) : inline.length ? inline : lines;
  const money = /^(?:세전\s*)?(?:\d+시간\s*(?:\d+분\s*)?)?(?:₩\s*([\d,]+)|([\d,]+)\s*원)$/;
  const amounts = fields.flatMap((line) => {
    const match = money.exec(line);
    return match ? [match[1] ?? match[2]] : [];
  });
  expect(amounts, `card gross lines: ${JSON.stringify(fields)}`).toHaveLength(1);
  expect([String(gross), gross.toLocaleString('ko-KR')]).toContain(amounts[0]);

  const times = lines.filter((line) => /\d+시간|\d+분/.test(line));
  const totals = times.filter((line) => !line.includes('×') && /^(?:\d+시간|\d+분)|근무|근태|총\s*\d/.test(line));
  const labels = totals.length ? totals : times.filter((line) => line.includes('×'));
  expect(labels.length, `missing worked time in: ${text}`).toBeGreaterThan(0);
  expect(totals.length, `ambiguous worked time: ${JSON.stringify(totals)}`).toBeLessThanOrEqual(1);
  let worked = 0;
  for (const line of labels) {
    const parts = [...line.matchAll(/(?<![\d.,-])(?:(\d+)시간(?:\s*(\d+)분)?|(\d+)분)/g)];
    expect(parts).toHaveLength(totals.length ? 1 : line.split('×').length - 1);
    for (const [, hours, rest, mins] of parts) {
      expect(Number(rest ?? 0)).toBeLessThan(60);
      worked += Number(hours ?? 0) * 60 + Number(rest ?? mins ?? 0);
    }
  }
  expect(worked).toBe(minutes);
}

function mountWithHooks() {
  const values: unknown[] = [];
  const effects: Array<{ fn: () => void | (() => void); deps?: unknown[]; cleanup?: void | (() => void) }> = [];
  let index = 0;
  let effectIndex = 0;
  let mounted = false;

  function useState(initial: unknown) {
    const i = index++;
    if (!mounted) values[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
    return [values[i], (next: unknown) => { values[i] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(values[i]) : next; }];
  }

  function useCallback<T>(fn: T, deps?: unknown[]): T {
    const i = index++;
    const prev = values[i] as { fn: T; deps?: unknown[] } | undefined;
    const same = prev && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, idx) => Object.is(d, prev.deps![idx]));
    if (!mounted || !same) values[i] = { fn, deps };
    return (values[i] as { fn: T }).fn;
  }

  vi.stubGlobal('React', React);
  vi.doMock('react', () => ({
    ...React,
    default: React,
    useState,
    useCallback,
    useMemo: (fn: () => unknown) => fn(),
    useRef: (current: unknown) => useState({ current })[0],
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const i = effectIndex++;
      const prev = effects[i];
      if (!prev) {
        effects[i] = { fn, deps };
      } else {
        const changed = !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, idx) => !Object.is(d, prev.deps![idx]));
        if (changed) {
          prev.cleanup?.();
          effects[i] = { fn, deps, cleanup: fn() };
        }
      }
    },
  }));

  function findButtons(node: ReactNode, out: Array<{ label: string; onClick?: () => void; disabled?: boolean }> = []) {
    if (Array.isArray(node)) { node.forEach((child) => findButtons(child, out)); return out; }
    if (React.isValidElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>(node)) {
      if (node.type === 'button') out.push({ label: visible(node.props.children).trim(), onClick: node.props.onClick, disabled: Boolean(node.props.disabled) });
      findButtons(node.props.children, out);
    }
    return out;
  }

  return (component: () => ReactElement | null) => {
    function renderNode() {
      index = 0;
      effectIndex = 0;
      return component();
    }
    renderNode();
    mounted = true;
    for (const eff of effects) eff.cleanup = eff.fn();
    return {
      renderText: () => visible(renderNode()),
      buttons: () => findButtons(renderNode()),
      stop: () => effects.forEach((eff) => eff.cleanup?.()),
    };
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('react');
  vi.doUnmock('@/lib/supabase');
  vi.doUnmock('@/components/worker/StaffPayEstimate');
  vi.doUnmock('@/components/BackButton');
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('StaffPayEstimate — RPC 단일 호출 · 장애 복구 · KST 연도 경계 (U-P16·P17·U-W17·U-X6)', () => {
  it('W03: my_staff_month_pay 장애 시 0원·계산식을 숨기고 재시도 버튼으로 복구한다', async () => {
    let shouldFail = true;
    const rpcCalls: Array<{ name: string; args: unknown }> = [];
    const fromCalls: string[] = [];
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }) },
        from: (table: string) => { fromCalls.push(table); throw new Error(`unexpected table query: ${table}`); },
        rpc: (name: string, args: unknown) => {
          rpcCalls.push({ name, args });
          if (shouldFail) return Promise.resolve({ data: null, error: { message: 'rpc down' } });
          return Promise.resolve({
            data: [{
              staff_id: 's-1',
              facility_name: '시연 병원',
              state: 'draft',
              approvable: true,
              blockers: [],
              gross: 216_000,
              minutes: 960,
              days: 2,
              segments: [
                { pay_basis: 'hourly', pay_rate: 12_000, first_date: '2026-12-10', last_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
                { pay_basis: 'hourly', pay_rate: 15_000, first_date: '2026-12-18', last_date: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
              ],
            }],
            error: null,
          });
        },
      },
    }));

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T00:02:00+09:00'));

    const mount = mountWithHooks();
    const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
    const screen = mount(StaffPayEstimate);
    try {
      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain('불러오지 못했어요');
        expect(text).not.toMatch(/240,000|(^|[^\d,])0원|\d원\s*×|(^|\s)0원/);
      }, { interval: 5 });
      expect(fromCalls).toEqual([]);
      expect(rpcCalls).toEqual([{ name: 'my_staff_month_pay', args: { p_month: '2026-12-01' } }]);

      shouldFail = false;
      const retryBtn = screen.buttons().find((b) => b.label === '다시 불러오기');
      expect(retryBtn?.onClick).toBeDefined();
      retryBtn!.onClick!();
      // Trigger effect re-evaluation on next render
      screen.renderText();

      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain('216,000원');
        assertCardParity(text, 216_000, 960);
      }, { interval: 5 });
      expect(rpcCalls).toHaveLength(2);
      expect(fromCalls).toEqual([]);
    } finally {
      screen.stop();
    }
  });

  it('W03: 잘못된 RPC 응답 형태는 0원으로 대체하지 않고 오류 안내를 표시한다', async () => {
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-bad' } }, error: null }) },
        rpc: () => Promise.resolve({ data: 'corrupted-payload', error: null }),
      },
    }));
    const mount = mountWithHooks();
    const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
    const screen = mount(StaffPayEstimate);
    try {
      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain('불러오지 못했어요');
        expect(text).not.toMatch(/(^|[^\d,])0원/);
      }, { interval: 5 });
    } finally {
      screen.stop();
    }
  });

  it('직원 연결이 없거나 로그아웃 상태면 아무것도 그리지 않는다', async () => {
    for (const user of [null, { id: 'u-empty' }]) {
      vi.doMock('@/lib/supabase', () => ({
        supabase: {
          auth: { getUser: async () => ({ data: { user }, error: null }) },
          rpc: () => Promise.resolve({ data: [], error: null }),
        },
      }));
      const mount = mountWithHooks();
      const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
      const screen = mount(StaffPayEstimate);
      try {
        await vi.waitFor(() => {
          expect(screen.renderText()).toBe('');
        }, { interval: 5 });
      } finally {
        screen.stop();
        vi.doUnmock('react');
        vi.doUnmock('@/lib/supabase');
        vi.resetModules();
      }
    }
  });

  it.each([
    ['2026-12-31T14:59:59Z', '2026-12-01', '12월', 82_560, 0],
    ['2026-12-31T15:00:00Z', '2027-01-01', '1월', 82_560, 3_040],
  ])('U-W17: %s → p_month %s (%s) 으로 RPC를 호출하고 기준 결과를 표시한다', async (iso, expectedMonth, expectedLabel, gross, shortfall) => {
    const rpcCalls: Array<{ name: string; args: unknown }> = [];
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-w17' } }, error: null }) },
        rpc: (name: string, args: unknown) => {
          rpcCalls.push({ name, args });
          return Promise.resolve({
            data: [{
              staff_id: 's-w17',
              facility_name: '시연 병원',
              state: 'draft',
              approvable: shortfall === 0,
              blockers: shortfall > 0 ? [{ code: 'below_minimum' }] : [],
              gross,
              minutes: 480,
              days: 1,
              shortfall_total: shortfall,
              segments: [{ pay_basis: 'hourly', pay_rate: 10_320, first_date: expectedMonth, last_date: expectedMonth, minutes: 480, days: 1, amount: gross }],
            }],
            error: null,
          });
        },
      },
    }));

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));

    const mount = mountWithHooks();
    const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
    const screen = mount(StaffPayEstimate);
    try {
      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain(`${expectedLabel} 예상 급여`);
        assertCardParity(text, gross, 480);
        if (shortfall > 0) expect(text).toContain('3,040원');
        else expect(text).not.toContain('부족 예상액');
      }, { interval: 5 });
      expect(rpcCalls).toEqual([{ name: 'my_staff_month_pay', args: { p_month: expectedMonth } }]);
    } finally {
      screen.stop();
    }
  });

  it('U-X6 카드 파싱 전수 대조: 일급 220,000(900분)·월급 3,000,000(0분)·481분 82,732원·옛 확정·수동 승인 확정', async () => {
    vi.doMock('@/lib/supabase', () => ({ supabase: {} }));
    vi.stubGlobal('React', React);
    const { StaffPayCard } = await import('@/components/worker/StaffPayEstimate');
    const cases = [
      { gross: 220_000, minutes: 900, days: 2, state: 'draft' as const, segments: [
        { basis: 'daily' as const, rate: 100_000, from: '2026-11-10', to: '2026-11-10', minutes: 420, days: 1, amount: 100_000 },
        { basis: 'daily' as const, rate: 120_000, from: '2026-11-20', to: '2026-11-20', minutes: 480, days: 1, amount: 120_000 },
      ], stored: null },
      { gross: 3_000_000, minutes: 0, days: 0, state: 'draft' as const, segments: [
        { basis: 'monthly' as const, rate: 3_000_000, from: null, to: null, minutes: 0, days: 0, amount: 3_000_000 },
      ], stored: null },
      { gross: 82_732, minutes: 481, days: 1, state: 'draft' as const, segments: [
        { basis: 'hourly' as const, rate: 10_320, from: '2026-11-01', to: '2026-11-01', minutes: 481, days: 1, amount: 82_732 },
      ], stored: null },
      { gross: 3_000_000, minutes: 480, days: 1, state: 'frozen' as const, segments: [], stored: {
        grossAmount: 3_000_000, netAmount: 2_710_000, workedMinutes: 480, workedDays: 1, status: 'approved', hasCalcDetail: false,
      } },
      { gross: 1_520_000, minutes: 960, days: 2, state: 'frozen' as const, segments: [], stored: {
        grossAmount: 1_520_000, netAmount: 1_450_000, workedMinutes: 960, workedDays: 2, status: 'paid', hasCalcDetail: true,
      } },
      { gross: 170_560, minutes: 960, days: 2, state: 'draft' as const, segments: [
        { basis: 'hourly' as const, rate: 10_320, from: '2027-01-10', to: '2027-01-10', minutes: 480, days: 1, amount: 82_560 },
        { basis: 'hourly' as const, rate: 11_000, from: '2027-01-20', to: '2027-01-20', minutes: 480, days: 1, amount: 88_000 },
      ], stored: null, shortfallTotal: 3_040, blockers: [{ code: 'below_minimum' }] },
    ];

    for (const c of cases) {
      const node = StaffPayCard({
        label: '11월',
        periodMonth: '2026-11-01',
        endDate: '2026-11-30',
        card: {
          staffId: 's-1',
          facilityName: '시연 병원',
          contractStart: '2026-01-01',
          contractEnd: null,
          state: c.state,
          approvable: c.state === 'draft' && !(c.blockers?.length),
          blockers: c.blockers ?? [],
          gross: c.gross,
          minutes: c.minutes,
          days: c.days,
          segments: c.segments,
          belowMinimum: [],
          shortfallTotal: c.shortfallTotal ?? 0,
          excludedCount: 0,
          openCount: 0,
          breakExceedsCount: 0,
          outsideContractCount: 0,
          unknownYear: false,
          stored: c.stored,
          afterFreezeDiff: null,
        },
      });
      assertCardParity(visible(node), c.gross, c.minutes);
    }
  });
  it('U-P25·U-X9: my_staff_month_pay 확정 행에 worker_kind가 빠져도 단기(gig) 확정분(999,999원)은 제외하고 직원 카드만 보여 준다', async () => {
    const workerFilters: Array<{ table: string; col: string; val: unknown }> = [];
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-dual' } }, error: null }) },
        from: (table: string) => {
          const q = {
            abortSignal: () => q,
            select: () => q,
            is: () => q,
            eq: (col: string, val: unknown) => {
              workerFilters.push({ table, col, val });
              return q;
            },
            maybeSingle: () => Promise.resolve({
              data: table === 'workers' ? { id: 'w-dual' } : null,
              error: null,
            }),
            in: () => Promise.resolve({
              data: table === 'facility_staff' ? [{ id: 'gig-legacy-1', worker_kind: 'gig' }] : [],
              error: null,
            }),
          };
          return q;
        },
        rpc: () => Promise.resolve({
          data: {
            month: '2026-12-01',
            rows: [
              {
                staff_id: 'staff-1',
                facility_id: 'fac-1',
                facility_name: '직원 약국',
                month: '2026-12-01',
                pay: {
                  state: 'draft',
                  approvable: true,
                  blockers: [],
                  gross: 96_000,
                  minutes: 480,
                  days: 1,
                  segments: [{ pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-10', last_work_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 }],
                  lines: [],
                  below_minimum: [],
                  shortfall_total: 0,
                  excluded_count: 0,
                  outside_contract: [],
                  unknown_year: false,
                  stored: null,
                },
              },
              {
                staff_id: 'gig-legacy-1',
                facility_id: 'fac-2',
                facility_name: '다른 단기 사업장',
                month: '2026-12-01',
                pay: {
                  state: 'frozen',
                  approvable: false,
                  blockers: [],
                  gross: 999_999,
                  minutes: 480,
                  days: 1,
                  segments: [],
                  lines: [],
                  below_minimum: [],
                  shortfall_total: 0,
                  excluded_count: 0,
                  outside_contract: [],
                  unknown_year: false,
                  stored: { status: 'paid', gross_amount: 999_999, net_amount: 999_999, worked_minutes: 480, worked_days: 1, paid_at: '2026-12-15T00:00:00Z', legacy: true },
                },
              },
            ],
          },
          error: null,
        }),
      },
    }));

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T00:02:00+09:00'));

    const mount = mountWithHooks();
    const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
    const screen = mount(StaffPayEstimate);
    try {
      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain('직원 약국');
        expect(text).toContain('96,000원');
        expect(text).not.toContain('999,999');
        expect(text).not.toContain('다른 단기 사업장');
      }, { interval: 5 });
    } finally {
      screen.stop();
    }
  });

  it.each(['false', 'null', 'otherMonth', 'missing', 'duplicate', 'noRate', 'empty'] as const)(
    '§2-3 U-P19 live hook (%s): 불완전 응답은 부분 금액·0원·빈 화면 대신 오류와 재시도를 표시한다',
    async (fault) => {
      const baseRow = () => ({
        staff_id: 'staff-1',
        facility_id: 'fac-1',
        facility_name: '시연 병원',
        month: '2026-12-01',
        pay: {
          state: 'draft',
          approvable: true,
          blockers: [],
          gross: 216_000,
          minutes: 960,
          days: 2,
          segments: [
            { pay_basis: 'hourly', pay_rate: 12_000, first_work_date: '2026-12-10', last_work_date: '2026-12-10', minutes: 480, days: 1, amount: 96_000 },
            { pay_basis: 'hourly', pay_rate: 15_000, first_work_date: '2026-12-18', last_work_date: '2026-12-18', minutes: 480, days: 1, amount: 120_000 },
          ],
          lines: [],
          below_minimum: [],
          shortfall_total: 0,
          excluded_count: 0,
          outside_contract: [],
          unknown_year: false,
          stored: null,
        },
      });
      vi.doMock('@/lib/supabase', () => ({
        supabase: {
          auth: { getUser: async () => ({ data: { user: { id: 'u-fault' } }, error: null }) },
          rpc: () => {
            if (fault === 'null') return Promise.resolve({ data: null, error: null });
            const r = baseRow();
            const data: { month: string; rows: Array<ReturnType<typeof baseRow>> } = { month: '2026-12-01', rows: [r] };
            if (fault === 'false') (r.pay as Record<string, unknown>).gross = false;
            if (fault === 'otherMonth') { data.month = '2026-11-01'; r.month = '2026-11-01'; }
            if (fault === 'missing') r.pay.segments.pop();
            if (fault === 'noRate') (r.pay.segments[1] as Record<string, unknown>).pay_rate = null;
            if (fault === 'duplicate') data.rows.push(baseRow());
            if (fault === 'empty') r.pay.segments = [];
            return Promise.resolve({ data, error: null });
          },
        },
      }));
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-20T00:02:00+09:00'));

      const mount = mountWithHooks();
      const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
      const screen = mount(StaffPayEstimate);
      try {
        await vi.waitFor(() => {
          const text = screen.renderText();
          expect(text).toContain('불러오지 못했어요');
          expect(screen.buttons().some((b) => b.label === '다시 불러오기')).toBe(true);
          expect(text).not.toMatch(/216,000|96,000|(^|[^\d,])0원|(^|\s)0원/);
        }, { interval: 5 });
      } finally {
        screen.stop();
      }
    },
  );

  it('§2-2b U-P25·U-X9: 확정 행 두 건(96,000·120,000원)의 구분 조회에서 한 행이 누락되면 일부만 그리지 않고 재시도를 표시한다', async () => {
    const frozenRow = (id: string, fac: string, gross: number) => ({
      staff_id: id,
      facility_id: fac,
      facility_name: fac,
      month: '2026-12-01',
      pay: {
        state: 'frozen',
        approvable: false,
        blockers: [],
        gross,
        minutes: 480,
        days: 1,
        segments: [],
        lines: [],
        below_minimum: [],
        shortfall_total: 0,
        excluded_count: 0,
        outside_contract: [],
        unknown_year: false,
        stored: { status: 'approved', gross_amount: gross, net_amount: gross, worked_minutes: 480, worked_days: 1, paid_at: null, legacy: true },
      },
    });
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-two' } }, error: null }) },
        from: (table: string) => {
          const q = {
            abortSignal: () => q,
            select: () => q,
            is: () => q,
            eq: () => q,
            maybeSingle: () => Promise.resolve({ data: table === 'workers' ? { id: 'w-two' } : null, error: null }),
            in: () => Promise.resolve({
              // staff-2 가 누락된 부분 응답 주입
              data: table === 'facility_staff' ? [{ id: 'staff-1', worker_kind: 'staff' }] : [],
              error: null,
            }),
          };
          return q;
        },
        rpc: () => Promise.resolve({
          data: { month: '2026-12-01', rows: [frozenRow('staff-1', '병원 A', 96_000), frozenRow('staff-2', '병원 B', 120_000)] },
          error: null,
        }),
      },
    }));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T00:02:00+09:00'));

    const mount = mountWithHooks();
    const { StaffPayEstimate } = await import('@/components/worker/StaffPayEstimate');
    const screen = mount(StaffPayEstimate);
    try {
      await vi.waitFor(() => {
        const text = screen.renderText();
        expect(text).toContain('불러오지 못했어요');
        expect(screen.buttons().some((b) => b.label === '다시 불러오기')).toBe(true);
        expect(text).not.toContain('96,000');
      }, { interval: 5 });
    } finally {
      screen.stop();
    }
  });
});

describe('HomePayCard — U-X9 입금 확인 연타 방지 및 연속 확인', () => {
  it('같은 틱에서 입금 확인을 두 번 눌러도 1회만 보내고, 첫 건 완료 뒤 다음 건도 정상 확인한다', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const confirmCalls: Array<{ p_instruction_id: string }> = [];
    const remaining = [
      { id: 'wpi-1', net_amount: 120_000, status: 'paid', shifts: { shift_date: '2026-12-10', facilities: { name: '시연 병원 A' } } },
      { id: 'wpi-2', net_amount: 150_000, status: 'paid', shifts: { shift_date: '2026-12-11', facilities: { name: '시연 병원 B' } } },
    ];

    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }) },
        from: (table: string) => {
          const q = {
            select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
            maybeSingle: async () => ({ data: { id: 'w-1' }, error: null }),
            then: (resolve: (v: unknown) => void) => Promise.resolve({
              data: table === 'wage_payment_instructions' ? [...remaining] : [],
              error: null,
            }).then(resolve),
          };
          return q;
        },
        rpc: async (name: string, args: { p_instruction_id: string }) => {
          if (name === 'get_my_wage_payment_status_totals') {
            return {
              data: remaining.length
                ? [{ status: 'paid', payment_count: remaining.length, net_total: remaining.reduce((s, r) => s + r.net_amount, 0), overdue_due: null, next_due: null }]
                : [],
              error: null,
            };
          }
          if (name === 'update_wage_payment_status') {
            confirmCalls.push(args);
            if (args.p_instruction_id === 'wpi-1') await firstGate;
            const idx = remaining.findIndex((r) => r.id === args.p_instruction_id);
            if (idx >= 0) remaining.splice(idx, 1);
            return { data: null, error: null };
          }
          return { data: [], error: null };
        },
      },
    }));

    const mount = mountWithHooks();
    const { HomePayCard } = await import('@/components/worker/HomePayCard');
    const screen = mount(HomePayCard);
    try {
      await vi.waitFor(() => {
        expect(screen.buttons().filter((b) => b.label === '입금 확인했어요')).toHaveLength(2);
      }, { interval: 5 });

      const firstBtn = screen.buttons().find((b) => b.label === '입금 확인했어요');
      expect(firstBtn?.onClick).toBeDefined();
      firstBtn!.onClick!();
      firstBtn!.onClick!();
      releaseFirst();
      await vi.waitFor(() => {
        expect(screen.renderText()).toContain('입금 확인을 마쳤어요.');
        expect(screen.buttons().filter((b) => b.label === '입금 확인했어요')).toHaveLength(1);
      }, { interval: 5 });
      expect(confirmCalls).toHaveLength(1);

      const secondBtn = screen.buttons().find((b) => b.label === '입금 확인했어요');
      expect(secondBtn?.onClick).toBeDefined();
      secondBtn!.onClick!();
      await vi.waitFor(() => {
        expect(confirmCalls).toHaveLength(2);
      }, { interval: 5 });
      expect(confirmCalls.map((c) => c.p_instruction_id)).toEqual(['wpi-1', 'wpi-2']);
    } finally {
      releaseFirst();
      screen.stop();
    }
  });
});

describe('EarningsPage (/store/credits) — U-X9 입금 확인 연타 방지 및 연속 확인', () => {
  it('같은 틱에서 입금 확인을 두 번 눌러도 1회만 보내고, 첫 건 완료 뒤 다음 건도 정상 확인한다', async () => {
    vi.doMock('@/components/worker/StaffPayEstimate', () => ({ StaffPayEstimate: () => null }));
    vi.doMock('@/components/BackButton', () => ({ BackButton: () => null }));
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const confirmCalls: Array<{ p_instruction_id: string }> = [];
    const items = [
      {
        id: 'wpi-1', shift_id: null, wage_calculation_id: null, gross_amount: 120_000, net_amount: 120_000,
        deduction_status: 'confirmed', due_date: '2026-12-31', status: 'paid', created_at: '2026-12-10T00:00:00Z',
        dispute_reason: null, shifts: { shift_date: '2026-12-10', start_time: '09:00', end_time: '18:00', facilities: { name: '시연 병원 A' } },
        shift_attendances: null,
      },
      {
        id: 'wpi-2', shift_id: null, wage_calculation_id: null, gross_amount: 150_000, net_amount: 150_000,
        deduction_status: 'confirmed', due_date: '2026-12-31', status: 'paid', created_at: '2026-12-11T00:00:00Z',
        dispute_reason: null, shifts: { shift_date: '2026-12-11', start_time: '09:00', end_time: '18:00', facilities: { name: '시연 병원 B' } },
        shift_attendances: null,
      },
    ];

    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: { user: { id: 'u-1' } } }, error: null }),
          getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }),
        },
        from: (table: string) => {
          const q = {
            abortSignal: () => q,
            select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, range: () => q, limit: () => q,
            maybeSingle: async () => ({ data: { id: 'w-1' }, error: null }),
            then: (resolve: (v: unknown) => void) => Promise.resolve({
              data: table === 'wage_payment_instructions' ? items.map((item) => ({ ...item })) : [],
              error: null,
            }).then(resolve),
          };
          return q;
        },
        rpc: async (name: string, args: { p_instruction_id: string }) => {
          if (name === 'get_my_wage_payment_status_totals') {
            const paidItems = items.filter((i) => i.status === 'paid');
            return {
              data: paidItems.length
                ? [{ status: 'paid', payment_count: paidItems.length, net_total: paidItems.reduce((s, r) => s + r.net_amount, 0), overdue_due: null, next_due: null }]
                : [],
              error: null,
            };
          }
          if (name === 'update_wage_payment_status') {
            confirmCalls.push(args);
            if (args.p_instruction_id === 'wpi-1') await firstGate;
            const target = items.find((i) => i.id === args.p_instruction_id);
            if (target) target.status = 'worker_confirmed';
            return { data: null, error: null };
          }
          return { data: [], error: null };
        },
      },
    }));

    const mount = mountWithHooks();
    const EarningsPage = (await import('@/app/store/credits/page')).default;
    const screen = mount(EarningsPage);
    try {
      await vi.waitFor(() => {
        expect(screen.buttons().filter((b) => b.label === '입금 확인했어요')).toHaveLength(2);
      }, { interval: 5 });

      const firstBtn = screen.buttons().find((b) => b.label === '입금 확인했어요');
      expect(firstBtn?.onClick).toBeDefined();
      firstBtn!.onClick!();
      firstBtn!.onClick!();
      // 첫 건 처리 중에는 다른 건의 입금 확인 버튼도 비활성 상태로 표시된다(검증 v1 §1-1)
      expect(screen.buttons().filter((b) => b.label === '입금 확인했어요').every((b) => b.disabled)).toBe(true);
      releaseFirst();
      await vi.waitFor(() => {
        expect(screen.buttons().filter((b) => b.label === '입금 확인했어요')).toHaveLength(1);
      }, { interval: 5 });
      expect(confirmCalls).toHaveLength(1);

      const secondBtn = screen.buttons().find((b) => b.label === '입금 확인했어요');
      expect(secondBtn?.onClick).toBeDefined();
      secondBtn!.onClick!();
      await vi.waitFor(() => {
        expect(confirmCalls).toHaveLength(2);
      }, { interval: 5 });
      expect(confirmCalls.map((c) => c.p_instruction_id)).toEqual(['wpi-1', 'wpi-2']);
    } finally {
      releaseFirst();
      screen.stop();
    }
  });
});

// 7차 v2(V2 낮은 지적): 처리 중 두 버튼(입금 확인·확인 요청) 잠금을 지연을 건 상태로 본다 + 지급 목록 날짜 한 형식(kstDate)
describe('EarningsPage (/store/credits) — 7차 v2 처리 중 두 버튼 잠금 · 날짜 한 형식', () => {
  it('첫 건 입금 확인이 지연되는 동안 모든 행의 입금 확인·확인 요청 버튼이 잠기고, 다른 행을 눌러도 보내지 않는다', async () => {
    vi.doMock('@/components/worker/StaffPayEstimate', () => ({ StaffPayEstimate: () => null }));
    vi.doMock('@/components/BackButton', () => ({ BackButton: () => null }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const calls: string[] = [];
    const items = [
      { id: 'wpi-a', shift_id: null, wage_calculation_id: null, gross_amount: 100_000, net_amount: 100_000, deduction_status: 'confirmed',
        due_date: '2026-12-31', status: 'paid', created_at: '2026-12-21T03:00:00Z', dispute_reason: null, shifts: null, shift_attendances: null },
      { id: 'wpi-b', shift_id: 's-b', wage_calculation_id: null, gross_amount: 90_000, net_amount: 90_000, deduction_status: 'confirmed',
        due_date: '2026-12-31', status: 'paid', created_at: '2026-12-03T03:00:00Z', dispute_reason: null,
        shifts: { shift_date: '2026-12-02', start_time: '09:00', end_time: '18:00', facilities: { name: '시연 병원 B' } }, shift_attendances: null },
    ];
    vi.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: { user: { id: 'u-1' } } }, error: null }),
          getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }),
        },
        from: (table: string) => {
          const q = {
            abortSignal: () => q,
            select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, range: () => q, limit: () => q,
            maybeSingle: async () => ({ data: { id: 'w-1' }, error: null }),
            then: (resolve: (v: unknown) => void) => Promise.resolve({
              data: table === 'wage_payment_instructions' ? items.map((item) => ({ ...item })) : [],
              error: null,
            }).then(resolve),
          };
          return q;
        },
        rpc: async (name: string, args: { p_instruction_id: string }) => {
          if (name === 'get_my_wage_payment_status_totals') return { data: [], error: null };
          if (name === 'update_wage_payment_status') {
            calls.push(args.p_instruction_id);
            await gate; // 지연
            const target = items.find((i) => i.id === args.p_instruction_id);
            if (target) target.status = 'worker_confirmed';
            return { data: null, error: null };
          }
          return { data: [], error: null };
        },
      },
    }));

    const mount = mountWithHooks();
    const EarningsPage = (await import('@/app/store/credits/page')).default;
    const screen = mount(EarningsPage);
    const confirmButtons = () => screen.buttons().filter((b) => b.label === '입금 확인했어요');
    const disputeButtons = () => screen.buttons().filter((b) => b.label === '금액·입금 문제 확인 요청');
    try {
      await vi.waitFor(() => { expect(confirmButtons()).toHaveLength(2); }, { interval: 5 });
      // 날짜: 공고 없는 행(작성일)과 공고 있는 행(근무일)이 같은 한국식 형식
      const text = screen.renderText();
      expect(text).toContain('2026. 12. 21.');
      expect(text).toContain('2026. 12. 2.');
      expect(text).not.toMatch(/2026-12-02/);
      expect(confirmButtons().some((b) => b.disabled) || disputeButtons().some((b) => b.disabled)).toBe(false);

      const [first, second] = confirmButtons();
      first.onClick!();
      // 지연 중: 두 행의 두 버튼 모두 잠김
      expect(confirmButtons().every((b) => b.disabled)).toBe(true);
      expect(disputeButtons()).toHaveLength(2);
      expect(disputeButtons().every((b) => b.disabled)).toBe(true);
      // 잠긴 화면이 늦게 그려진 탭이라도 busyRef 가 막는다: 다른 행·같은 행을 눌러도 추가 요청 없음
      second.onClick!();
      first.onClick!();
      await new Promise((r) => setTimeout(r, 20));
      expect(calls).toEqual(['wpi-a']);
      release();
      await vi.waitFor(() => {
        expect(confirmButtons()).toHaveLength(1);
        expect(confirmButtons().every((b) => !b.disabled)).toBe(true);
        expect(disputeButtons().every((b) => !b.disabled)).toBe(true);
      }, { interval: 5 });
      expect(calls).toEqual(['wpi-a']);
    } finally {
      release();
      screen.stop();
    }
  });
});
