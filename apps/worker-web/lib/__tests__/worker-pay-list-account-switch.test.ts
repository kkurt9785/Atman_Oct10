import { describe, expect, it } from 'vitest';
import { workerAccount } from '../worker-account';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSamePaymentListOwner, loadMyPaymentPage, type PaymentListOwner } from '../my-pay';

// 2판 01c — 지급 현황을 열어 둔 채 계정이 A → B 로 바뀐 뒤 '이전 지급 내역 더 보기'가 A 의 지급을 새로 읽던 문제(검증 01b-v2 반려).
// 가짜 클라이언트는 RLS 를 흉내 낸다: B 는 A 가 일하는 사업장의 소유자라 본인 조건이 없거나 A 의 id 로 물으면 A 의 지급이 돌아온다.

type Row = Record<string, unknown>;
const A = { auth: 'uA', worker: 'wA' };
const B = { auth: 'uB', worker: 'wB' }; // 사업장 소유자 겸 근무자

function pay(worker: string, n: number, amount = 120_000): Row {
  return { id: `${worker}-${String(n).padStart(4, '0')}`, worker_id: worker, status: 'paid', net_amount: amount, created_at: `2026-12-${String(1 + (n % 28)).padStart(2, '0')}T00:00:${String(n % 60).padStart(2, '0')}Z` };
}

function fakeClient(state: { authUserId: string | null }) {
  const tables: Record<string, Row[]> = {
    workers: [{ id: A.worker, auth_user_id: A.auth, deleted_at: null }, { id: B.worker, auth_user_id: B.auth, deleted_at: null }],
    // A 101건(가장 오래된 1건 98,765원 — 100건 첫 쪽 밖), B 본인 10건
    wage_payment_instructions: [
      ...Array.from({ length: 100 }, (_, i) => pay(A.worker, i + 1)),
      { ...pay(A.worker, 0, 98_765), created_at: '2026-11-01T00:00:00Z' },
      ...Array.from({ length: 10 }, (_, i) => pay(B.worker, i + 1)),
    ],
  };
  const paymentQueries: string[][] = [];
  // RLS: 본인 행 + B 는 A 의 사업장 소유자라 A 의 지급도 보인다
  const visible = (table: string, row: Row) => table !== 'wage_payment_instructions' || row.worker_id === (state.authUserId === A.auth ? A.worker : B.worker) || (state.authUserId === B.auth && row.worker_id === A.worker);
  class Query implements PromiseLike<{ data: unknown; error: unknown }> {
    private filters: Array<(row: Row) => boolean> = [];
    private names: string[] = [];
    private from = 0;
    private max = Infinity;
    private single = false;
    constructor(private table: string) {}
    select() { return this; }
    eq(column: string, value: unknown) { this.names.push(`${column}=${String(value)}`); this.filters.push((row) => row[column] === value); return this; }
    is(column: string, value: unknown) { this.filters.push((row) => (row[column] ?? null) === value); return this; }
    order() { return this; }
    range(a: number, b: number) { this.from = a; this.max = b - a + 1; return this; }
    maybeSingle() { this.single = true; return this; }
    then<X, Y>(resolve?: ((value: { data: unknown; error: unknown }) => X | PromiseLike<X>) | null, reject?: ((reason: unknown) => Y | PromiseLike<Y>) | null) {
      if (this.table === 'wage_payment_instructions') paymentQueries.push(this.names);
      const rows = (tables[this.table] ?? []).filter((row) => visible(this.table, row) && this.filters.every((fn) => fn(row)))
        .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)) || String(y.id).localeCompare(String(x.id)))
        .slice(this.from, this.from + Math.min(this.max, 1000));
      return Promise.resolve(this.single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null }).then(resolve, reject);
    }
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: state.authUserId ? { id: state.authUserId } : null }, error: null }) },
    from: (table: string) => new Query(table),
  };
  return { client: client as unknown as SupabaseClient, paymentQueries };
}

const FIELDS = 'id,worker_id,status,net_amount,created_at';

describe('지급 현황 더 보기 — 쪽마다 지금 로그인한 사람으로 다시 확인', () => {
  it('A 로 연 목록에서 B 로 바뀐 뒤 더 보기 → B 의 worker_id 로만 읽고, 주인이 달라 목록에 붙이지 않는다', async () => {
    const state = { authUserId: A.auth as string | null };
    const { client, paymentQueries } = fakeClient(state);
    const first = await loadMyPaymentPage<Row>(client, FIELDS, 0, 100);
    expect(first.rows).toHaveLength(100);
    expect(first.rows.every((row) => row.worker_id === A.worker)).toBe(true);
    expect(first.rows.some((row) => row.net_amount === 98_765)).toBe(false);
    const owner: PaymentListOwner = { userId: first.userId!, workerId: first.workerId! };

    state.authUserId = B.auth; // 화면을 열어 둔 채 계정 전환
    const more = await loadMyPaymentPage<Row>(client, FIELDS, first.rows.length, 100);
    expect(more.userId).toBe(B.auth);
    expect(more.workerId).toBe(B.worker);
    expect(paymentQueries.at(-1)).toEqual([`worker_id=${B.worker}`]);
    // A 의 98,765원(첫 쪽 밖)이 새로 읽히지 않는다 — B 의 조건으로 offset 100 은 빈 쪽
    expect(more.rows.filter((row) => row.worker_id !== B.worker)).toHaveLength(0);
    expect(more.rows.some((row) => row.net_amount === 98_765)).toBe(false);
    // 주인이 달라 화면은 붙이지 않고 비운 뒤 다시 읽는다
    expect(isSamePaymentListOwner(owner, more)).toBe(false);

    const reopened = await loadMyPaymentPage<Row>(client, FIELDS, 0, 100);
    expect(reopened.rows).toHaveLength(10);
    expect(reopened.rows.every((row) => row.worker_id === B.worker)).toBe(true);
    expect(reopened.rows.reduce((sum, row) => sum + Number(row.net_amount), 0)).toBe(1_200_000);
  });

  it('같은 계정이면 그대로 다음 쪽을 붙인다(일반 근무자 변화 없음) — A 의 101번째 98,765원', async () => {
    const state = { authUserId: A.auth as string | null };
    const { client } = fakeClient(state);
    const first = await loadMyPaymentPage<Row>(client, FIELDS, 0, 100);
    const owner: PaymentListOwner = { userId: first.userId!, workerId: first.workerId! };
    const more = await loadMyPaymentPage<Row>(client, FIELDS, 100, 100);
    expect(isSamePaymentListOwner(owner, more)).toBe(true);
    expect(more.rows.map((row) => row.net_amount)).toEqual([98_765]);
  });

  it('로그아웃 뒤 더 보기 → 아무것도 읽지 않는다', async () => {
    const state = { authUserId: A.auth as string | null };
    const { client, paymentQueries } = fakeClient(state);
    const first = await loadMyPaymentPage<Row>(client, FIELDS, 0, 100);
    const before = paymentQueries.length;
    state.authUserId = null;
    const more = await loadMyPaymentPage<Row>(client, FIELDS, 100, 100);
    expect(more).toMatchObject({ userId: null, workerId: null, rows: [] });
    expect(paymentQueries.length).toBe(before);
    expect(isSamePaymentListOwner({ userId: first.userId!, workerId: first.workerId! }, more)).toBe(false);
  });

  it('첫 응답 전에도 다른 계정·로그아웃이면 무효화하고, 같은 계정 갱신은 유지한다', async () => {
    const { client } = fakeClient({ authUserId: A.auth });
    let emit!: (event: string, session: { user: { id: string } } | null) => void;
    Object.assign(client.auth, { onAuthStateChange: (listener: typeof emit) => { emit = listener; } });
    const account = workerAccount(client);
    const read = await account.begin();
    for (const event of ['INITIAL_SESSION', 'TOKEN_REFRESHED', 'SIGNED_IN']) {
      emit(event, { user: { id: A.auth } });
      expect(read?.current()).toBe(true);
    }
    emit('SIGNED_IN', { user: { id: B.auth } });
    expect(read?.current()).toBe(false);
    emit('SIGNED_IN', { user: { id: A.auth } });
    expect(read?.current()).toBe(false);
    const again = await account.begin();
    emit('SIGNED_OUT', null);
    expect(again?.current()).toBe(false);
  });
});
