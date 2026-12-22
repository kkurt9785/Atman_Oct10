import type { SupabaseClient } from '@supabase/supabase-js';
import { workerAccount, workerQuery, type WorkerRead } from './worker-account';
import { dateKST } from './date';
import { paymentDueDates } from './payment-due-dates';

// 근무자 개인 화면은 RLS 에만 기대지 않고 로그인한 근무자 본인(worker_id)으로 좁힌다(2026-12-21, 2판 01).
// RLS 는 "본인 행 또는 내가 관리하는 사업장의 행"을 함께 허용한다 — 사업장 관리자를 겸하는 근무자에게
// 그 사업장 직원의 지급·직장 연결이 개인 화면에 섞였다(BE-PERF 1절: 지급 1,000건 중 본인 10건, 연결 100건 중 본인 1건).
// RLS 는 그대로 두고 조회마다 본인 조건을 한 번 더 붙인다(이중 보호).

/** 로그인한 근무자의 workers.id. 근무자로 등록되지 않았거나(탈퇴 포함) 로그인 전이면 null — 이때 개인 화면은 빈 화면이다(남의 행으로 대신하지 않는다). */
export async function getMyWorkerId(client: SupabaseClient, authUserId?: string | null, scope?: WorkerRead): Promise<string | null> {
  const read = scope ?? await workerAccount(client).begin();
  const userId = read?.user?.id;
  if (!read || !userId || (authUserId && authUserId !== userId)) return null;
  const { data, error } = await workerQuery(read, client.from('workers').select('id').eq('auth_user_id', userId).is('deleted_at', null).maybeSingle());
  if (error) throw error;
  return (data as { id?: string } | null)?.id ?? null;
}

// 지금 화면 기준 그대로 — 지급 예정은 draft·approved·exported, 지급 완료는 paid·worker_confirmed. 확인 요청(disputed)은 어느 쪽에도 넣지 않는다.
export const UPCOMING_STATUSES = ['draft', 'approved', 'exported'] as const;
export const COMPLETED_STATUSES = ['paid', 'worker_confirmed'] as const;

export type StatusTotal = { status: string; count: number; amount: number; overdueDue: string | null; nextDue: string | null };
export type MyPayTotals = {
  upcomingAmount: number;
  upcomingCount: number;
  /** 지급 예정 중 예정일이 지난 가장 이른 날 */
  overdue: string | null;
  /** 지급 예정 중 오늘 이후 가장 이른 예정일 */
  nextDue: string | null;
  /** 사업장이 지급 완료로 바꿔 내 입금 확인을 기다리는 건(paid) */
  awaitingConfirmCount: number;
  /** 그 금액 — 사업장 지급 통보(내 확인 전) */
  awaitingConfirmAmount: number;
  /** 내가 입금을 확인한 건(worker_confirmed)과 그 금액 */
  confirmedCount: number;
  confirmedAmount: number;
  /** 지급 완료 = 사업장 지급 통보 + 내 입금 확인. 한 건은 둘 중 한 칸에만 든다(같은 돈을 두 번 세지 않는다) */
  completedAmount: number;
  completedCount: number;
  /** 본인 지급 내역 전체 건수(취소 포함) — 화면이 '내역 있음'을 판단할 때 쓴다 */
  totalCount: number;
};

function earliest(a: string | null, b: string | null) { return !a ? b : !b ? a : a < b ? a : b; }

export function summarizeStatusTotals(rows: readonly StatusTotal[]): MyPayTotals {
  const totals: MyPayTotals = { upcomingAmount: 0, upcomingCount: 0, overdue: null, nextDue: null, awaitingConfirmCount: 0, awaitingConfirmAmount: 0, confirmedCount: 0, confirmedAmount: 0, completedAmount: 0, completedCount: 0, totalCount: 0 };
  for (const row of rows) {
    totals.totalCount += row.count;
    if ((UPCOMING_STATUSES as readonly string[]).includes(row.status)) {
      totals.upcomingAmount += row.amount;
      totals.upcomingCount += row.count;
      totals.overdue = earliest(totals.overdue, row.overdueDue);
      totals.nextDue = earliest(totals.nextDue, row.nextDue);
    }
    if ((COMPLETED_STATUSES as readonly string[]).includes(row.status)) {
      totals.completedAmount += row.amount;
      totals.completedCount += row.count;
    }
    if (row.status === 'paid') { totals.awaitingConfirmCount += row.count; totals.awaitingConfirmAmount += row.amount; }
    if (row.status === 'worker_confirmed') { totals.confirmedCount += row.count; totals.confirmedAmount += row.amount; }
  }
  return totals;
}

type PaymentRow = { id: string; status: string; net_amount: number | null; due_date: string | null };

/** 행을 상태별로 묶는다 — 서버 함수와 같은 식(예정일은 paymentDueDates 와 같은 나눔: 오늘은 아직 지나지 않음). */
export function statusTotalsFromRows(rows: readonly PaymentRow[], today = dateKST()): StatusTotal[] {
  const byStatus = new Map<string, PaymentRow[]>();
  for (const row of rows) byStatus.set(row.status, [...(byStatus.get(row.status) ?? []), row]);
  return [...byStatus].map(([status, group]) => {
    const { overdue, nextDue } = paymentDueDates(group, today);
    return { status, count: group.length, amount: group.reduce((sum, row) => sum + (Number(row.net_amount) || 0), 0), overdueDue: overdue, nextDue };
  });
}

const PAGE = 1000;
const MAX_PAGES = 200;

/**
 * 본인 지급 합계(기간 상한 없음). ① 서버 함수 get_my_wage_payment_status_totals(본인 조건 + RLS)
 * ② 함수가 아직 없는 DB(앱이 마이그레이션보다 먼저 배포된 경우)면 본인 행을 id 순으로 끝까지 나눠 읽어 같은 식으로 더한다.
 * 중간에 하나라도 실패하면 throw — 일부만 더한 금액을 보여 주지 않는다.
 */
export async function loadMyPayTotals(client: SupabaseClient, workerId: string, today = dateKST(), scope?: WorkerRead): Promise<MyPayTotals> {
  const hasAuth = Boolean((client as { auth?: unknown } | null)?.auth);
  const read = scope ?? (hasAuth ? await workerAccount(client).begin() : null);
  if (scope || hasAuth) {
    if (!read?.user || (!scope && await getMyWorkerId(client, read.user.id, read) !== workerId)) {
      throw new Error('Worker account mismatch');
    }
  } else if (!workerId) {
    throw new Error('Worker account mismatch');
  }
  const run = <T,>(query: PromiseLike<T> & { abortSignal?: (signal: AbortSignal) => unknown }) =>
    read ? workerQuery(read, query) : Promise.resolve(query);
  const { data, error } = await run(client.rpc('get_my_wage_payment_status_totals', { p_today: today }));
  if (!error && Array.isArray(data)) {
    return summarizeStatusTotals((data as Array<{ status: string; payment_count: number | string; net_total: number | string | null; overdue_due: string | null; next_due: string | null }>).map((row) => ({
      status: row.status,
      count: Number(row.payment_count) || 0,
      amount: Number(row.net_total) || 0,
      overdueDue: row.overdue_due ?? null,
      nextDue: row.next_due ?? null,
    })));
  }
  const rows: PaymentRow[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let query = client.from('wage_payment_instructions').select('id,status,net_amount,due_date').eq('worker_id', workerId);
    if (after) query = query.gt('id', after);
    const { data: chunk, error: chunkError } = await run(query.order('id', { ascending: true }).limit(PAGE));
    if (chunkError) throw chunkError;
    const list = (chunk ?? []) as PaymentRow[];
    // 서버 한도가 PAGE 보다 작아도 빠뜨리지 않게 빈 쪽이 나올 때까지 읽는다
    if (!list.length) return summarizeStatusTotals(statusTotalsFromRows(rows, today));
    const lastId = list[list.length - 1].id;
    if (after && lastId <= after) throw new Error('wage payment totals: non-monotonic page');
    rows.push(...list);
    after = lastId;
  }
  throw new Error('wage payment totals: too many pages');
}

// 지급 현황 목록의 '이전 지급 내역 더 보기'(2026-12-21, 2판 01c — 검증 01b-v2 반려).
// 화면을 열어 둔 채 계정이 바뀌면 화면이 들고 있던 옛 worker_id 로 다음 쪽을 읽어, 직전 계정의 지급이 새로 붙었다.
// 그래서 쪽마다 지금 로그인한 사람을 다시 확인해 그 사람의 worker_id 로만 읽고, 목록 주인과 다르면 화면이 목록을 비우고 다시 읽는다.

/** 목록의 주인 — 이 목록을 읽은 로그인 계정과 그 근무자 id */
export type PaymentListOwner = { userId: string; workerId: string };

export type MyPaymentPage<Row> = {
  /** 이 쪽을 읽을 때 로그인해 있던 계정(없으면 로그아웃) */
  userId: string | null;
  /** 그 계정의 근무자 id(근무자가 아니면 null — 이때 rows 는 비어 있다) */
  workerId: string | null;
  rows: Row[];
  error: unknown;
};

/** 지금 로그인한 사람을 다시 확인해 그 사람의 지급을 최근순으로 한 쪽 읽는다. 화면이 가진 옛 id 는 받지 않는다. */
export async function loadMyPaymentPage<Row>(client: SupabaseClient, fields: string, offset: number, limit: number, scope?: WorkerRead): Promise<MyPaymentPage<Row>> {
  const read = scope ?? await workerAccount(client).begin();
  const empty = { userId: null, workerId: null, rows: [], error: null };
  if (!read?.current()) return empty;
  const { data: auth, error: authError } = await client.auth.getUser();
  const userId = auth?.user?.id ?? null;
  if (!await read.check()) return empty;
  if (authError || !userId) return { userId: null, workerId: null, rows: [], error: authError ?? null };
  if (userId !== read.user?.id) return empty;
  let workerId: string | null = null;
  try {
    workerId = await getMyWorkerId(client, userId, read);
    if (!workerId) return { userId, workerId: null, rows: [], error: null };
    const { data, error } = await workerQuery(read, client.from('wage_payment_instructions').select(fields).eq('worker_id', workerId)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit - 1));
    return { userId, workerId, rows: (error ? [] : data ?? []) as Row[], error: error ?? null };
  } catch (error) {
    return read.current() ? { userId, workerId, rows: [], error } : empty;
  }
}

/** 읽은 쪽이 지금 목록의 주인 것인가 — 아니면(로그아웃·다른 계정·근무자 id 다름) 목록에 붙이지 않는다. */
export function isSamePaymentListOwner(owner: PaymentListOwner | null, page: { userId: string | null; workerId: string | null }) {
  return Boolean(owner && page.userId && page.workerId && owner.userId === page.userId && owner.workerId === page.workerId);
}
