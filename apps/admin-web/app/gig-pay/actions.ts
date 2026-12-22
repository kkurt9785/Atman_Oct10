'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { requireAdminContext } from '@/lib/admin-auth';
import { adminClient, userClient } from '@/lib/supabase';
import { dbGigPayPreview, summarizeWork } from '@/lib/db/gig-payouts';
import { readAllRows } from '@/lib/db/read-all-rows';
import { isGigStaff } from '@/lib/facility-mode';
import { withholding } from '@/lib/withholding';
import { nudgeNotificationDispatch } from '@/lib/notify-nudge';
import type { PayoutCoverage } from '../../lib/shared/gig-pay/calculation';
import { assertPayUntil } from '@/lib/gig-pay-period';
import { isBankDecryptError, sharedBankMap, type SharedBankRpcRow, type SharedBankView } from '@/lib/gig-shared-bank';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
function todayKST() { return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10); }
type AdminContext = Awaited<ReturnType<typeof requireAdminContext>>;
type Db = NonNullable<ReturnType<typeof adminClient>>;
type PayoutTerms = { mode: 'now' | 'later'; payAt: string | null; note: string | null; withhold: boolean; until: string; today: string };

// 지금 지급 / 나중에(날짜) 지급, 메모, 3.3%, 정산 기간 끝 — 한 명이든 여러 명이든 같은 규칙으로 읽는다.
function readTerms(form: FormData): PayoutTerms {
  const today = todayKST();
  const mode = text(form, 'mode') === 'later' ? 'later' : 'now';
  const payAt = text(form, 'pay_at') || null;
  if (mode === 'later' && (!payAt || !/^\d{4}-\d{2}-\d{2}$/.test(payAt))) throw new Error('지급 예정일을 골라 주세요.');
  if (mode === 'later' && (payAt ?? '') < today) throw new Error('지급 예정일은 오늘 이후로 선택해 주세요.');
  return { mode, payAt, note: text(form, 'note').slice(0, 80) || null, withhold: text(form, 'withhold') === '1', until: assertPayUntil(text(form, 'until'), today), today };
}

// 지급은 사업장 종류와 무관하게 '긱 근무자'에게만 기록한다. 직원 월급은 /payroll 이 맡는다.
async function requireFacility(sb: NonNullable<ReturnType<typeof adminClient>>, facilityId: string) {
  const { data: facility, error } = await sb.from('facilities').select('name').eq('id', facilityId).is('deleted_at', null).maybeSingle();
  if (error || !facility) throw new Error('근무지를 찾을 수 없어요.');
  return facility;
}

// 마지막 지급 이후 완료된 근무를 한 건으로 묶는다. mode=now 면 바로 지급 완료, later 면 pay_at 날짜에 지급 예정.
export async function createGigPayoutAction(form: FormData) {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (!context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const terms = readTerms(form);
  const banks = await loadReadableSharedBanks(context);
  await recordGigPayout(sb, context, text(form, 'staff_id'), text(form, 'expected_amount'), terms, banks);
  // The DB trigger saved the outbox atomically; failure to wake dispatch does not undo payment.
  await nudgeNotificationDispatch();
  revalidatePath('/gig-pay'); revalidatePath('/');
}

export type BulkPayoutResult = { staffId: string; ok: boolean; net?: number; error?: string };

// 단기근로 점검 기능 6: 정산 기간 끝까지 끝난 근무를 근무자마다 한 건씩, 버튼 하나로 기록한다.
// 근무자마다 한 명 기록과 같은 검증·금액 재계산을 거치고, 한 명이 실패해도 나머지는 기록한 뒤 사람별 결과를 돌려준다.
export async function createGigPayoutsBulkAction(form: FormData): Promise<{ results: BulkPayoutResult[] }> {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (!context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const terms = readTerms(form);
  let items: Array<{ staffId: string; expectedAmount: number }>;
  try { items = JSON.parse(text(form, 'items')); } catch { throw new Error('지급할 근무자 목록을 읽지 못했어요. 새로고침해 주세요.'); }
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) throw new Error('지급할 근무자를 1~200명 사이로 골라 주세요.');
  const ids = new Set<string>();
  for (const item of items) {
    if (typeof item?.staffId !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.staffId) || !Number.isSafeInteger(item.expectedAmount) || item.expectedAmount <= 0 || ids.has(item.staffId)) {
      throw new Error('지급할 근무자 목록이 올바르지 않아요. 새로고침해 주세요.');
    }
    ids.add(item.staffId);
  }
  const banks = await loadReadableSharedBanks(context);
  const results: BulkPayoutResult[] = [];
  for (const item of items) { // 순서대로: 같은 사업장 행을 동시에 많이 쓰지 않는다
    try {
      const { net } = await recordGigPayout(sb, context, item.staffId, String(item.expectedAmount), terms, banks);
      results.push({ staffId: item.staffId, ok: true, net });
    } catch (error) {
      results.push({ staffId: item.staffId, ok: false, error: error instanceof Error ? error.message : '기록하지 못했어요.' });
    }
  }
  if (results.some((r) => r.ok)) await nudgeNotificationDispatch();
  revalidatePath('/gig-pay'); revalidatePath('/');
  return { results };
}

// 보안 검토 SEC2 #6 (12/21): 화면은 '계좌 확인 필요'(전체 번호를 풀지 못함)인 근무자의 지급 버튼을 막지만, 열어 둔 탭이나
// 서버 액션을 바로 부르면 지급 기록이 저장됐다. 기록 전에 지급 화면과 같은 RPC(관리자 JWT, 권한 검사 포함)로
// 전달된 계좌의 전체 번호를 실제로 읽을 수 있는지 서버에서 다시 본다. 확인하지 못하면 기록하지 않는다.
async function loadReadableSharedBanks(context: Pick<AdminContext, 'accessToken' | 'facilityId'>): Promise<Map<string, SharedBankView>> {
  const scoped = userClient(context.accessToken);
  if (!scoped) throw new Error('관리자 로그인을 다시 확인해 주세요.');
  const { data, error } = await scoped.rpc('get_gig_shared_bank_accounts', { p_facility_id: context.facilityId });
  if (error) {
    throw new Error(isBankDecryptError(error.message)
      ? '지급 계좌 번호를 확인하지 못해 지급을 기록하지 않았어요. 계좌 확인이 끝난 뒤 다시 기록해 주세요.'
      : '지급 계좌를 확인하지 못했어요. 새로고침 후 다시 시도해 주세요.');
  }
  return sharedBankMap(data as SharedBankRpcRow[] | null);
}

async function recordGigPayout(sb: Db, context: AdminContext, staffId: string, expectedAmount: string, terms: PayoutTerms, banks: Map<string, SharedBankView>): Promise<{ net: number }> {
  const { mode, payAt, note, withhold, until, today } = terms;
  const [{ data: staff, error: staffError }, , { data: payouts, error: payoutError }, { data: bankShare, error: bankError }] = await Promise.all([
    sb.from('facility_staff').select('id,name,worker_id,worker_kind,pay_basis,pay_rate,contract_start,default_break_minutes').eq('id', staffId).eq('facility_id', context.facilityId).maybeSingle(),
    requireFacility(sb, context.facilityId),
    readAllRows(() => sb.from('gig_payouts').select('id,period_start,period_end,covered_until,attendance_ids,status').eq('facility_id', context.facilityId).eq('staff_id', staffId)
      .neq('status', 'cancelled')),
    sb.from('gig_bank_account_shares').select('bank_account_id').eq('facility_id', context.facilityId).eq('staff_id', staffId).maybeSingle(),
  ]);
  if (staffError || payoutError || bankError) throw new Error('지급 정보를 모두 확인하지 못했어요. 새로고침 후 다시 시도해 주세요.');
  if (!staff) throw new Error('근무자를 찾을 수 없어요.');
  if (!isGigStaff(staff)) throw new Error('직원 급여는 [급여 지급]에서 처리해 주세요. 지급 관리는 단기 근무자만 쓸 수 있어요.');
  if (!bankShare?.bank_account_id || !staff.worker_id) throw new Error('근무자가 지급 계좌를 전달한 뒤 지급할 수 있어요.');
  const { data: activeBank } = await sb.from('worker_bank_accounts').select('id').eq('id', bankShare.bank_account_id)
    .eq('worker_id', staff.worker_id).eq('is_primary', true).is('deleted_at', null).maybeSingle();
  if (!activeBank) throw new Error('근무자가 변경한 지급 계좌를 다시 전달해야 해요.');
  const readable = banks.get(staffId);
  if (!readable || readable.needsCheck || !readable.accountNumber) throw new Error('계좌 확인이 필요해요. 전체 계좌번호를 확인하기 전에는 이 근무자 지급을 기록할 수 없어요.');
  const since = '2020-01-01';
  // 금액은 DB 미리보기(지급 기록 트리거와 같은 계산)로 다시 받는다 — 관리자 JWT 로 불러 DB 가 권한을 확인한다.
  const scoped = userClient(context.accessToken);
  if (!scoped) throw new Error('관리자 로그인을 다시 확인해 주세요.');
  const work = await summarizeWork(sb, context.facilityId, staffId, since, until, { payouts: payouts as PayoutCoverage[], preview: dbGigPayPreview(scoped, context.facilityId) });
  const amount = work.amount;
  if (work.days === 0) throw new Error(until < today ? `${until}까지 지급할 근무가 없어요.` : '마지막 지급 이후 완료된 근무가 없어요.');
  if (work.unresolvedWork.length > 0 || !work.items.length) throw new Error('급여 기준 확인이 필요한 근무가 있어요. 지급 관리에서 확인한 뒤 다시 기록해 주세요.');
  const pay = work.items[0];
  if (amount <= 0) throw new Error('인정 근무가 0분이라 지급액이 0원이에요. 휴게시간 설정을 확인해 주세요.');
  if (expectedAmount !== String(amount)) throw new Error('근태 또는 급여가 바뀌었어요. 화면을 새로고침해 금액을 확인한 뒤 다시 기록해 주세요.');
  const tax = withholding(amount, withhold);

  const { data: created, error } = await sb.from('gig_payouts').insert({
    facility_id: context.facilityId, staff_id: staffId, period_start: work.firstDate ?? since, period_end: work.lastDate ?? until, covered_until: work.lastCheckOut,
    attendance_ids: work.attendanceIds,
    worked_minutes: work.minutes, worked_days: work.days, pay_basis: pay.payBasis, pay_rate: pay.payRate, calculation_items: work.items, amount,
    withholding_rate: tax.rate, withholding_amount: tax.total, net_amount: tax.net,
    status: mode === 'now' ? 'paid' : 'scheduled', pay_at: mode === 'now' ? today : payAt,
    paid_at: mode === 'now' ? new Date().toISOString() : null, note, created_by: context.user.id,
  }).select('id').single();
  if (error?.code === '23505') throw new Error('같은 기간의 지급 기록이 이미 있어요. 화면을 새로고침해 주세요.');
  if (error?.code === 'P0001') throw new Error(error.message);
  if (error || !created) throw new Error('지급 기록을 저장하지 못했어요.');
  return { net: tax.net };
}

// 예정이던 지급을 완료로 바꾼다
export async function markGigPayoutPaidAction(form: FormData) {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (!context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  await requireFacility(sb, context.facilityId);
  const payoutId = text(form, 'payout_id');
  const { data: payout, error } = await sb.from('gig_payouts')
    .update({ status: 'paid', paid_at: new Date().toISOString(), pay_at: todayKST(), updated_at: new Date().toISOString() })
    .eq('id', payoutId).eq('facility_id', context.facilityId).eq('status', 'scheduled')
    .select('id,staff_id,amount,net_amount').maybeSingle();
  if (error) throw new Error('지급 완료 처리를 하지 못했어요.');
  if (!payout) throw new Error('이미 처리됐거나 지급 예정 상태가 아니에요. 화면을 새로고침해 주세요.');
  // The DB trigger saved the outbox atomically; failure to wake dispatch does not undo payment.
  await nudgeNotificationDispatch();
  revalidatePath('/gig-pay'); revalidatePath('/');
}

export async function cancelGigPayoutAction(form: FormData) {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (!context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  await requireFacility(sb, context.facilityId);
  const payoutId = text(form, 'payout_id');
  const { data, error } = await sb.from('gig_payouts').update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', payoutId).eq('facility_id', context.facilityId).eq('status', 'scheduled').select('id').maybeSingle();
  if (error) throw new Error('지급 예정을 취소하지 못했어요.');
  if (!data) throw new Error('이미 처리됐거나 지급 예정 상태가 아니에요. 화면을 새로고침해 주세요.');
  revalidatePath('/gig-pay'); revalidatePath('/');
}

export async function confirmGigAttendanceTermsAction(form: FormData) {
  const context = await requireAdminContext(['owner', 'operator', 'super']);
  if (!context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const id = text(form, 'attendance_id'), basis = text(form, 'pay_basis'), rate = Number(text(form, 'pay_rate'));
  const assignment = text(form, 'assignment_id'), reason = text(form, 'reason');
  if (!id || !['hourly', 'daily'].includes(basis) || !Number.isSafeInteger(rate) || rate <= 0 || rate > 2147483647 || reason.length < 5 || reason.length > 500) {
    throw new Error('급여 기준·금액·확인 사유를 다시 확인해 주세요.');
  }
  const { error } = await sb.rpc('confirm_gig_attendance_terms', {
    p_facility_id: context.facilityId, p_attendance_id: id, p_pay_basis: basis,
    p_pay_rate: rate, p_assignment_id: assignment || null, p_reason: reason,
  });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '급여 기준을 저장하지 못했어요. 다시 확인해 주세요.');
  revalidatePath('/gig-pay'); revalidatePath('/attendance-history'); revalidatePath('/');
}

// 서버 액션이 던진 문구는 운영 빌드에서 'An error occurred in the Server Components render…'로 가려진다.
// 지급 화면(PayoutForm·PayPeriodPanel)이 거절 사유(계좌 재전달·금액 바뀜·이미 처리됨)를 그대로 보이도록 결과로 돌려준다
// (lib/actions/facility.ts asResult·runGigProjectAction 과 같은 방식).
export type GigPayActionKind = 'create' | 'create_bulk' | 'mark_paid' | 'cancel' | 'confirm_terms';
export async function runGigPayAction(kind: GigPayActionKind, form: FormData): Promise<{ ok: boolean; error?: string; data?: unknown }> {
  try {
    const actions: Record<GigPayActionKind, (data: FormData) => Promise<unknown>> = {
      confirm_terms: confirmGigAttendanceTermsAction, create: createGigPayoutAction, create_bulk: createGigPayoutsBulkAction, mark_paid: markGigPayoutPaidAction, cancel: cancelGigPayoutAction,
    };
    const data = await actions[kind](form);
    return { ok: true, data };
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, error: error instanceof Error && error.message ? error.message : '저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.' };
  }
}
