import React, { type ReactElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/use-staff-first', () => ({ useStaffFirst: () => false }));

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

// 조회 결과를 먼저 만든 뒤 전달만 보류한다. B는 A의 사업장 관리자라
// worker_id가 A인 잘못된 후속 요청도 성공한다. 화면과 요청을 따로 검사한다.
function fixture(target: string, kind = 'gig') {
  let user = 'A';
  const started = gate(), release = gate();
  const foreign: string[] = [];
  const signals: AbortSignal[] = [];
  const events: Array<(event: string, session: { user: { id: string } }) => void> = [];
  const session = () => ({ user: { id: user } });
  const auth = {
    getSession: async () => {
      const value = session();
      if (target === 'session' && user === 'A') { started.open(); await release.promise; }
      return { data: { session: value } };
    },
    getUser: async () => ({ data: session() }),
    onAuthStateChange: (fn: typeof events[number]) => { events.push(fn); },
  };
  async function reply(table: string, data: unknown) {
    if (user === 'A' && table === target) { started.open(); await release.promise; }
    return { data, error: null };
  }
  function from(table: string) {
    const filters = new Map<string, string>();
    let offset = 0, limit = 100;
    const q = {
      abortSignal: (signal: AbortSignal) => { signals.push(signal); return q; },
      lte: () => q, select: () => q, order: () => q, is: () => q, neq: () => q, not: () => q, gte: () => q, in: () => q,
      eq: (key: string, id: string) => { filters.set(key, id); return q; },
      range: (a: number, b: number) => { offset = a; limit = b - a + 1; return q; },
      limit: (n: number) => { limit = n; return q; },
      maybeSingle: () => reply(table, { id: filters.get('auth_user_id'), role: 'rn' }),
      then(resolve: (result: unknown) => void) {
        const id = filters.get('worker_id');
        if (id && id !== user) foreign.push(table);
        const facilities = { id: 'f', name: 'site-' + id };
        if (table === 'facility_staff') return reply(table, [{
          id: 'staff-' + id, worker_kind: kind, facilities, status: 'active', name: 'name-' + id,
          default_start_time: '09:00', default_end_time: '18:00',
        }]).then(resolve);
        if (table !== 'wage_payment_instructions') return reply(table, []).then(resolve);
        const rows = Array.from({ length: id === 'A' ? 101 : 10 }, (_, i) => ({
          id: id + '-' + i, status: 'paid', gross_amount: 120000, net_amount: i === 100 ? 98765 : 120000,
          shifts: { facilities, shift_date: '2026-12-20' },
        }));
        return reply(table, rows.slice(offset, offset + limit)).then(resolve);
      },
    };
    return q;
  }
  function rpc(name: string) {
    const req = {
      abortSignal: (signal: AbortSignal) => { signals.push(signal); return req; },
      then(resolve: (result: unknown) => void, reject?: (err: unknown) => void) {
        if (name === 'get_my_notifications') return reply(name, []).then(resolve, reject);
        if (name === 'my_staff_month_pay') {
          const currentUser = user;
          return reply('my_staff_month_pay', [{
            staff_id: 'staff-' + currentUser,
            facility_name: 'site-' + currentUser,
            state: 'draft',
            approvable: true,
            blockers: [],
            gross: currentUser === 'A' ? 216000 : 144000,
            minutes: currentUser === 'A' ? 960 : 480,
            days: currentUser === 'A' ? 2 : 1,
            segments: [{
              pay_basis: 'hourly',
              pay_rate: currentUser === 'A' ? 12000 : 18000,
              first_date: '2026-12-10',
              last_date: '2026-12-10',
              minutes: currentUser === 'A' ? 960 : 480,
              days: currentUser === 'A' ? 2 : 1,
              amount: currentUser === 'A' ? 216000 : 144000,
            }],
          }]).then(resolve, reject);
        }
        return reply('totals', [{ status: 'paid', payment_count: user === 'A' ? 101 : 10, net_total: user === 'A' ? 12098765 : 1200000 }]).then(resolve, reject);
      },
    };
    return req;
  }
  vi.doMock('@/lib/supabase', () => ({ supabase: { auth, from, rpc } }));
  function signInB(notify = true) {
    user = 'B';
    if (notify) events.forEach((fn) => fn('SIGNED_IN', session()));
  }
  return { started, release, foreign, signInB, signals, hold: (next: string) => { target = next; } };
}

// 실제 페이지의 effect와 렌더 함수를 사용한다. DOM 없이 같은 마운트의 상태·ref를 유지한다.
function hooks() {
  const values: unknown[] = [];
  const effects: Array<() => void | (() => void)> = [];
  let index = 0, mounted = false;
  function useState(initial: unknown) {
    const i = index++;
    if (!mounted) values[i] = initial;
    return [values[i], (next: unknown) => { values[i] = typeof next === 'function' ? next(values[i]) : next; }];
  }
  vi.stubGlobal('React', React);
  vi.doMock('react', () => ({
    ...React, default: React, useState, useCallback: (fn: unknown) => fn,
    useRef: (current: unknown) => useState({ current })[0],
    useEffect: (fn: typeof effects[number]) => { if (!mounted) effects.push(fn); },
  }));
  let more: (() => void) | undefined;
  function text(n: ReactNode): string {
    if (Array.isArray(n)) return n.map(text).join('');
    if (React.isValidElement<{ children?: ReactNode; onClick?: () => void }>(n)) {
      if (n.type === 'button' && n.props.children === '이전 지급 내역 더 보기') more = n.props.onClick;
      return text(n.props.children);
    }
    return typeof n === 'string' || typeof n === 'number' ? String(n) : '';
  }
  return (component: () => ReactElement | null) => {
    function render() {
      index = 0;
      const root = component();
      return text(root?.type === React.Suspense ? root.props.children.type() : root);
    }
    render();
    mounted = true;
    const cleanup = effects.map((fn) => fn());
    return { render, more: () => more!(), stop: () => cleanup.forEach((fn) => fn?.()) };
  };
}

afterEach(() => {
  vi.doUnmock('react');
  vi.doUnmock('@/lib/supabase');
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  ['earnings', 'session'], ['earnings', 'workers'], ['earnings', 'wage_payment_instructions'], ['earnings', 'totals'],
  ['home', 'workers'], ['home', 'wage_payment_instructions'], ['home', 'totals'],
  ['estimate', 'session'], ['estimate', 'my_staff_month_pay'],
  ['gig', 'staff_attendances'], ['workplace', 'staff_attendances'],
  ['gig', 'workers'], ['gig', 'facility_staff'], ['workplace', 'workers'], ['workplace', 'facility_staff'],
])('%s에서 A의 %s 응답이 B보다 늦어도 B 본인만 보인다', async (page, target) => {
  const io = fixture(target, page === 'workplace' || page === 'estimate' ? 'staff' : 'gig');
  const mount = hooks();
  const component = page === 'earnings' ? (await import('@/app/earnings/page')).default
    : page === 'estimate' ? (await import('@/components/worker/StaffPayEstimate')).StaffPayEstimate
    : page === 'home' ? (await import('@/components/worker/HomePayCard')).HomePayCard
    : page === 'gig' ? (await import('@/app/gig/page')).default : (await import('@/app/workplace/page')).default;
  const screen = mount(component);
  try {
    await io.started.promise;
    io.signInB();
    expect(io.signals.every((signal) => signal.aborted)).toBe(true);
    expect(screen.render()).not.toContain('site-A');
    await vi.waitFor(() => expect(screen.render()).toContain('site-B'), { interval: 5 });
    io.release.open();
    await new Promise((resolve) => setImmediate(resolve));
    const result = screen.render();
    expect(io.foreign).toEqual([]);
    expect(result).not.toContain('site-A');
    expect(result).not.toContain('12,098,765');
    expect(result).toContain('site-B');
    if (page === 'earnings') {
      expect(result.match(/site-B/g)).toHaveLength(10);
      // 지급 완료는 '사업장 지급 통보'·'내 입금 확인' 두 칸(구조 S3) — B 의 paid 10건이 통보 칸에만 든다(릴리스5: W2-04 '…원' 표기로 합침)
      expect(result).toContain('사업장 지급 통보1,200,000원');
      expect(result).toContain('내 입금 확인0원');
    }
    if (page === 'home') {
      expect(result.match(/site-B/g)).toHaveLength(2);
      expect(result).toContain('입금 확인할 건 8건 더');
    }
  } finally { io.release.open(); screen.stop(); }
});

it.each(['workers', 'facility_staff'])('셸 %s 대기 중 A → B 전환 시 진행 중인 두 호출과 캐시를 무효화한다', async (target) => {
  const io = fixture(target);
  const { loadWorkerShellContext } = await import('@/lib/worker-mode');
  const a = loadWorkerShellContext();
  await io.started.promise;
  const cached = loadWorkerShellContext();
  await new Promise((resolve) => setImmediate(resolve));
  io.signInB();
  io.release.open();
  expect(await Promise.all([a, cached])).toEqual([null, null]);
  expect(await loadWorkerShellContext({ id: 'A' } as never)).toBeNull();
  expect((await loadWorkerShellContext())?.gigStaffIds).toEqual(['staff-B']);
  expect(io.foreign).toEqual([]);
});

it.each(['workers', 'wage_payment_instructions', 'silent'])('더 보기와 계정 전환이 겹쳐도 A의 101번째 항목은 섞이지 않는다 (%s)', async (stage) => {
  const io = fixture('');
  const mount = hooks();
  const screen = mount((await import('@/app/earnings/page')).default);
  try {
    await vi.waitFor(() => expect(screen.render().match(/site-A/g)).toHaveLength(100), { interval: 5 });
    expect(screen.render()).toContain('12,098,765');
    if (stage === 'silent') {
      io.signInB(false);
      screen.more();
    } else {
      io.hold(stage);
      screen.more();
      await io.started.promise;
      io.signInB();
      expect(io.signals.length).toBeGreaterThan(0);
      expect(io.signals.every((signal) => signal.aborted)).toBe(true);
      expect(screen.render()).not.toContain('site-A');
      io.release.open();
    }
    await vi.waitFor(() => expect(screen.render().match(/site-B/g)).toHaveLength(10), { interval: 5 });
    expect(screen.render()).not.toContain('site-A');
    screen.more(); // A 화면에 그려졌던 버튼의 지연 콜백
    await new Promise((resolve) => setImmediate(resolve));
    expect(screen.render().match(/site-B/g)).toHaveLength(10);
    expect(screen.render()).not.toContain('site-A');
    expect(screen.render()).not.toContain('98,765');
    expect(screen.render()).toContain('사업장 지급 통보1,200,000원'); // 구조 S3: 지급 완료 → 사업장 지급 통보·내 입금 확인 두 칸(릴리스5: '…원' 표기)
    expect(io.foreign).toEqual([]);
  } finally { io.release.open(); screen.stop(); }
});
