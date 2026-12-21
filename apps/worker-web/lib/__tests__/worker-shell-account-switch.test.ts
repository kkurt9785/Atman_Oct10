import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 2판 01 검증 v2 반려: 셸 판단 캐시가 15초 동안 계정 구분 없이 재사용돼, 같은 앱에서 계정을 바꾸면
// 이전 사람의 직원 연결(gigStaffIds)이 남았다. 여기서는 캐시를 직접 비우지 않고 인증 주체만 바꾼 뒤
// 인수 있는 호출·없는 호출 모두 새 계정의 연결만 돌려주는지 본다.

type Row = Record<string, unknown>;
type AuthUser = { id: string; email: string };
const A: AuthUser = { id: 'u-a', email: 'a@example.invalid' };
const B: AuthUser = { id: 'u-b', email: 'b@example.invalid' };

const WORKERS: Row[] = [
  { id: 'w-a', auth_user_id: A.id, deleted_at: null, role: 'rn' },
  { id: 'w-b', auth_user_id: B.id, deleted_at: null, role: 'rn' },
];
const STAFF: Row[] = [
  { id: 's-a-gig', worker_id: 'w-a', status: 'active', worker_kind: 'gig', facilities: { id: 'f-1' } },
  { id: 's-b-gig', worker_id: 'w-b', status: 'active', worker_kind: 'gig', facilities: { id: 'f-1' } },
  { id: 's-b-staff', worker_id: 'w-b', status: 'active', worker_kind: 'staff', facilities: { id: 'f-2' } },
];

type AuthListener = (event: string, session: { user: AuthUser } | null) => void;

function fakeSupabase(mode: 'session' | 'getUser') {
  const state = { current: A as AuthUser | null, queries: [] as string[], listeners: [] as AuthListener[], failNext: null as null | Promise<void> };
  function from(table: string) {
    const filters: [string, unknown][] = [];
    const run = async () => {
      state.queries.push(table);
      if (state.failNext) {
        const gate = state.failNext;
        state.failNext = null;
        await gate;
        return { data: null, error: { message: 'late failure' } };
      }
      const source = table === 'workers' ? WORKERS : table === 'facility_staff' ? STAFF : [];
      // RLS 흉내: 두 계정 모두 f-1 의 관리자라고 보고 표 전체를 보여 준다 — 본인 조건이 없으면 남의 연결이 섞인다
      const rows = source.filter((row) => filters.every(([key, value]) => row[key] === value));
      return { data: rows, error: null };
    };
    const builder = {
      select: () => builder,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
      maybeSingle: async () => {
        const result = await run();
        if (result.error) throw new Error(String((result.error as { message: string }).message));
        return { data: (result.data as Row[])[0] ?? null, error: null };
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => run().then(resolve, reject),
    };
    return builder;
  }
  const auth: Record<string, unknown> = {
    getUser: async () => ({ data: { user: state.current }, error: null }),
    onAuthStateChange: (listener: AuthListener) => {
      state.listeners.push(listener);
      return { data: { subscription: { unsubscribe: () => undefined } } };
    },
  };
  if (mode === 'session') {
    auth.getSession = async () => ({ data: { session: state.current ? { user: state.current } : null }, error: null });
    // 세션이 있으면 getUser(네트워크)는 부르지 않는다
    auth.getUser = async () => { throw new Error('getUser should not be needed when a session is stored'); };
  }
  return { client: { auth, from }, state };
}

async function loadModule(mode: 'session' | 'getUser') {
  const fake = fakeSupabase(mode);
  const prefs = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: { getItem: (key: string) => prefs.get(key) ?? null, setItem: (key: string, value: string) => prefs.set(key, value), removeItem: (key: string) => prefs.delete(key) },
    addEventListener: () => undefined,
    dispatchEvent: () => true,
  });
  vi.doMock('@/lib/supabase', () => ({ supabase: fake.client }));
  const worker = await import('@/lib/worker-mode');
  return { worker, fake };
}

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.doUnmock('@/lib/supabase');
  vi.unstubAllGlobals();
});

describe.each(['session', 'getUser'] as const)('계정 전환 직후 셸 캐시 (현재 계정을 %s 로 앎)', (mode) => {
  it('A 를 읽은 직후 B 로 바꾸면 인수 있는 호출·없는 호출 모두 B 의 연결만 돌려준다', async () => {
    const { worker, fake } = await loadModule(mode);
    const first = await worker.loadWorkerShellContext(A as never);
    expect(first?.gigStaffIds).toEqual(['s-a-gig']);
    // 같은 계정의 재호출은 캐시를 쓴다(추가 조회 0)
    const before = fake.state.queries.length;
    expect((await worker.loadWorkerShellContext())?.gigStaffIds).toEqual(['s-a-gig']);
    expect(fake.state.queries.length).toBe(before);

    // 캐시를 직접 비우지 않는다. 같은 모드 선택(캐시를 지우지 않는 경로)도 거친다.
    worker.setGigworkerModePreference(false);
    fake.state.current = B;
    worker.rememberWorkerShell('medical');

    const withUser = await worker.loadWorkerShellContext(B as never);
    const implicit = await worker.loadWorkerShellContext();
    for (const context of [withUser, implicit]) {
      expect(context?.user.id).toBe(B.id);
      expect(context?.gigStaffIds).toEqual(['s-b-gig']);
      expect(context?.gigStaffIds).not.toContain('s-a-gig');
      expect(context?.kinds.sort()).toEqual(['gig', 'staff']);
    }
  });

  it('인수 없는 호출이 먼저 와도 B 의 연결만 돌려준다', async () => {
    const { worker, fake } = await loadModule(mode);
    expect((await worker.loadWorkerShellContext())?.gigStaffIds).toEqual(['s-a-gig']);
    fake.state.current = B;
    expect((await worker.loadWorkerShellContext())?.gigStaffIds).toEqual(['s-b-gig']);
    expect((await worker.loadWorkerShellContext(B as never))?.gigStaffIds).toEqual(['s-b-gig']);
  });

  it('로그아웃하면 이전 캐시를 버리고, 로그인하지 않은 동안은 null 이다', async () => {
    const { worker, fake } = await loadModule(mode);
    await worker.loadWorkerShellContext(A as never);
    fake.state.current = null;
    fake.state.listeners.forEach((listener) => listener('SIGNED_OUT', null));
    expect(await worker.loadWorkerShellContext()).toBeNull();
    // 같은 계정으로 다시 로그인해도 새로 읽는다(로그아웃 전 캐시를 되살리지 않는다)
    fake.state.current = A;
    const before = fake.state.queries.length;
    expect((await worker.loadWorkerShellContext())?.gigStaffIds).toEqual(['s-a-gig']);
    expect(fake.state.queries.length).toBeGreaterThan(before);
  });
});

describe('인증 상태 알림으로 캐시 무효화', () => {
  it('onAuthStateChange 를 구독하고, 다른 계정 로그인·로그아웃·계정 변경 때 캐시를 버린다', async () => {
    const { worker, fake } = await loadModule('session');
    expect(fake.state.listeners).toHaveLength(1);
    await worker.loadWorkerShellContext(A as never);
    const count = () => fake.state.queries.length;

    // 같은 계정의 토큰 갱신: 캐시 유지
    fake.state.listeners[0]('TOKEN_REFRESHED', { user: A });
    let before = count();
    await worker.loadWorkerShellContext(A as never);
    expect(count()).toBe(before);

    // 다른 계정 로그인 알림: 캐시 버림 → A 로 물어도 다시 읽는다
    fake.state.listeners[0]('SIGNED_IN', { user: B });
    before = count();
    await worker.loadWorkerShellContext(A as never);
    expect(count()).toBeGreaterThan(before);

    // 로그아웃·계정 정보 변경 알림: 캐시 버림
    for (const event of ['SIGNED_OUT', 'USER_UPDATED']) {
      fake.state.listeners[0](event, event === 'SIGNED_OUT' ? null : { user: A });
      before = count();
      await worker.loadWorkerShellContext(A as never);
      expect(count()).toBeGreaterThan(before);
    }
  });

  it('늦게 실패한 A 의 조회가 그 사이 채운 B 의 캐시를 지우지 않는다', async () => {
    const { worker, fake } = await loadModule('session');
    let release: () => void = () => undefined;
    fake.state.failNext = new Promise<void>((resolve) => { release = resolve; });
    const slowA = worker.loadWorkerShellContext(A as never).catch((error: Error) => error);
    // 세션 확인 후 실제 A 조회가 시작된 시점에서 응답을 보류한다.
    await vi.waitFor(() => expect(fake.state.queries).toEqual(['workers']));
    fake.state.current = B;
    const contextB = await worker.loadWorkerShellContext(B as never);
    expect(contextB?.gigStaffIds).toEqual(['s-b-gig']);
    release();
    expect(await slowA).toBeInstanceOf(Error);
    const before = fake.state.queries.length;
    expect((await worker.loadWorkerShellContext())?.gigStaffIds).toEqual(['s-b-gig']);
    expect(fake.state.queries.length).toBe(before);
  });
});
