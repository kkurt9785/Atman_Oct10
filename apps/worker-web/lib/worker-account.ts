import type { SupabaseClient, User } from '@supabase/supabase-js';

type Listener = () => void;

export type WorkerRead = {
  user: User | null;
  signal: AbortSignal;
  current: () => boolean;
  check: () => Promise<boolean>;
};

// 클라이언트 하나에 구독 하나. 첫 workers 응답 전에도, A → B → A로 돌아와도
// 인증 세대가 달라지면 이전 조회가 화면이나 캐시에 값을 남길 수 없다.
const accounts = new WeakMap<SupabaseClient, ReturnType<typeof createAccount>>();

function createAccount(client: SupabaseClient) {
  let userId: string | null | undefined;
  let version = 0;
  let controller = new AbortController();
  const listeners = new Set<Listener>();

  function change(id: string | null, force = false) {
    if (!force && userId === id) return;
    userId = id;
    version++;
    const previous = controller;
    controller = new AbortController();
    previous.abort();
    listeners.forEach((listener) => listener());
  }

  function subscribe(listener: Listener) {
    listen();
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    // 인증 콜백 안에서 Supabase를 다시 호출하지 않는다.
    try {
      client.auth.onAuthStateChange?.((event, session) => {
        const id = event === 'SIGNED_OUT' ? null : session?.user?.id ?? null;
        if (event === 'INITIAL_SESSION' && userId === undefined) userId = id;
        else change(id, event === 'USER_UPDATED' || event === 'SIGNED_OUT');
      });
    } catch {
      // 구독이 불가능해도 각 응답에서 세션을 대조한다.
    }
  }

  async function sessionUser(): Promise<User | null> {
    const auth = client.auth;
    if (typeof auth.getSession === 'function') return (await auth.getSession()).data.session?.user ?? null;
    return (await auth.getUser()).data.user ?? null;
  }

  // 세션을 읽는 동안에도 계정이 바뀔 수 있다. 늦게 끝난 getSession으로 새 세대를 되돌리지 않는다.
  async function begin(): Promise<WorkerRead | null> {
    listen();
    const start = version;
    const user = await sessionUser();
    if (start !== version) return null;
    const id = user?.id ?? null;
    if (userId === undefined) userId = id;
    else change(id);
    const generation = version;
    const current = () => generation === version && id === userId;
    // 이벤트가 누락된 경우도 다음 조회·표시 전에 저장된 세션과 대조한다.
    async function check() {
      if (!current()) return false;
      const latest = await sessionUser();
      if (!current()) return false;
      change(latest?.id ?? null);
      return current();
    }
    return { user, current, check, signal: controller.signal };
  }

  return { begin, subscribe, version: () => version };
}

export function workerAccount(client: SupabaseClient) {
  let account = accounts.get(client);
  if (!account) {
    account = createAccount(client);
    accounts.set(client, account);
  }
  return account;
}

// PostgREST 요청은 then이 호출될 때 출발한다. 전송 직전에도 세대를 확인하고,
// 같은 계정의 조회에만 연결된 취소 신호를 전달한다. 쓰기 요청에는 쓰지 않는다.
export async function workerQuery<T>(
  read: WorkerRead,
  query: PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => unknown },
): Promise<T> {
  if (!read.current()) throw new DOMException('Account changed', 'AbortError');
  query.abortSignal?.(read.signal);
  const result = await new Promise<T>((resolve, reject) => { query.then(resolve, reject); });
  // 취소를 지원하지 않는 전송 계층이나 이미 끝난 요청에도 같은 기준을 적용한다.
  if (!await read.check() || !read.current()) throw new DOMException('Account changed', 'AbortError');
  return result;
}

// 화면을 유지한 채 계정을 바꿔도 예전 내용을 즉시 지우고, 인증 잠금이 풀린 뒤 새로 읽는다.
export function watchWorkerAccount(client: SupabaseClient, clear: Listener, load: Listener) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = workerAccount(client).subscribe(() => {
    clearTimeout(timer);
    clear();
    timer = setTimeout(load, 0);
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}

// 한 화면의 연속 조회. 계정 전환뿐 아니라 경로·선택 변경으로 effect가 끝나도 후속 조회를 중단한다.
export function watchWorkerQuery(
  client: SupabaseClient,
  clear: Listener,
  query: (read: WorkerRead) => Promise<void>,
  onError: Listener,
) {
  let active = true;
  async function load() {
    const account = workerAccount(client);
    const version = account.version();
    try {
      const read = await account.begin();
      if (!active || !read?.current() || version !== account.version()) return;
      await query({
        ...read,
        current: () => active && read.current(),
        check: async () => active && await read.check() && active && read.current(),
      });
    } catch {
      if (active && version === account.version()) onError();
    }
  }
  const stop = watchWorkerAccount(client, clear, load);
  void load();
  return () => { active = false; stop(); };
}
