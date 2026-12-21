import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const method = 'record_unified_attendance';
const header = 'x-itdot-device';
let client: typeof import('../supabase');

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'local-test');
  client = await import('../supabase');
  vi.unstubAllEnvs();
});

afterEach(() => vi.unstubAllGlobals());

function fakeBrowser() {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  vi.stubGlobal('window', { localStorage, crypto: globalThis.crypto });
  return values;
}

// 실제 Supabase 빌더가 fetch에 넘기는 요청을 네트워크 직전에서 검사한다.
function capture() {
  const requests: Array<{ device: string | null; inBody: boolean }> = [];
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const device = new Headers(init.headers).get(header);
    requests.push({ device, inBody: !!device && String(init.body).includes(device) });
    return Response.json({ ok: true });
  });
  return requests;
}

describe('출퇴근 기기 표식', () => {
  it('두 기록 RPC만 같은 난수를 전송하고 정책 조회와 본문에는 싣지 않는다', async () => {
    const saved = fakeBrowser();
    const requests = capture();
    await client.recordAttendance(method, { p_action: 'check_in' });
    await client.recordAttendance('record_unified_attendance_v2', { p_action: 'check_out' });
    await client.supabase.rpc('get_my_attendance_policy', {});
    expect(requests).toHaveLength(3);
    const first = requests[0].device;
    expect(!!first && /^[0-9a-f]{32}$/.test(first)).toBe(true);
    expect(first === [...saved.values()][0] && first === requests[1].device).toBe(true);
    expect(requests.every(r => !r.inBody) && requests[2].device === null).toBe(true);
  });

  it('저장소를 지우거나 다른 브라우저를 쓰면 새 값을 만들고 잘못된 저장값은 보내지 않는다', async () => {
    const saved = fakeBrowser();
    const requests = capture();
    await client.recordAttendance(method, {});
    saved.set([...saved.keys()][0], 'bad\nvalue');
    await client.recordAttendance(method, {});
    saved.clear();
    await client.recordAttendance(method, {});
    fakeBrowser();
    await client.recordAttendance(method, {});
    expect(requests.every(r => !!r.device && /^[0-9a-f]{32}$/.test(r.device))).toBe(true);
    expect(new Set(requests.map(r => r.device)).size).toBe(4);
  });

  it.each(['SSR', '읽기 차단', '쓰기 차단', '난수 미지원'])('%s 환경에서는 헤더 없이 기록한다', async kind => {
    const requests = capture();
    if (kind !== 'SSR') {
      vi.stubGlobal('window', {
        crypto: kind === '난수 미지원' ? undefined : globalThis.crypto,
        get localStorage() {
          if (kind === '읽기 차단') throw new Error('blocked');
          return { getItem: () => null, setItem: () => { throw new Error('quota'); } };
        },
      });
    }
    const { error } = await client.recordAttendance(method, {});
    expect(error).toBeNull();
    expect(requests.length === 1 && requests[0].device === null).toBe(true);
  });
});
