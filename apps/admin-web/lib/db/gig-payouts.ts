import { calculateRecordedPay, withLedgerTerms, type LedgerRateCoverage, type PayItem, type PayRecord } from '../shared/gig-pay/recorded-pay';
import { roundPay } from '../shared/gig-pay/shift-pay';
import { adminClient, userClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { currentWeekRangeKST } from '../pay';
import { readAllRows } from './read-all-rows';
import { isShortWork, payReviewFlags } from '../gig-pay-review';
import { effectiveBreakMinutes, isAttendanceCovered, type PayoutCoverage } from '../shared/gig-pay/calculation';
import { isBankDecryptError, needsCheckBankMap, sharedBankMap, type SharedBankRpcRow, type SharedBankView } from '../gig-shared-bank';
export { effectiveBreakMinutes } from '../shared/gig-pay/calculation';

// 긱워커 지급 보드. 근무자별로 '마지막 지급 이후 완료된 근무'를 묶어 금액을 계산한다.
// 하루가 끝나면 그날 것만, 일주일 뒤면 일주일치가 한 건으로 잡힌다. 실제 이체는 관리자가 하고 여기엔 기록만 남는다.

export type GigPayout = {
  id: string; staffId: string; periodStart: string; periodEnd: string; workedMinutes: number; workedDays: number;
  payBasis: string; payRate: number; amount: number; withholdingRate: number; withholdingAmount: number; netAmount: number;
  status: 'scheduled' | 'paid' | 'cancelled'; payAt: string | null; paidAt: string | null; note: string | null; createdAt: string;
  /** 이 지급에 포함된 마지막 퇴근 시각 — 다음 지급은 이 시각 이후 완료분부터 */
  coveredUntil: string | null;
  attendanceIds: string[] | null;
  calculationItems?: PayItem[];
  /** 근무자 입금 확인(received) / 못 받음(missing) */
  workerConfirmStatus: 'received' | 'missing' | null; workerConfirmedAt: string | null;
};
export type GigPayoutStaff = {
  staffId: string; name: string; workerLinked: boolean;
  status: 'active' | 'leave' | 'ended';
  payBasis: 'hourly' | 'daily' | 'monthly' | null; payRate: number | null;
  bankName: string | null; accountNumber: string | null; accountLast4: string | null;
  accountHolderName: string | null; bankSharedAt: string | null;
  /** 계좌는 전달됐지만 전체 번호를 읽지 못했다(복호화 실패) — 그 근무자만 '계좌 확인 필요', 지급은 막는다 */
  bankNeedsCheck: boolean;
  unpaidSince: string; unpaidUntil: string; unpaidMinutes: number; unpaidDays: number; unpaidAmount: number;
  /** 이번 미지급 계산에서 차감한 휴게 합계 */
  unpaidBreakMinutes: number;
  unpaidItems: PayItem[];
  unresolvedWork: UnresolvedWork[];
  rateReviewCount: number;
  assignments: WorkAssignment[];
  /** 같은 근무들의 예정 시간 합계(예정이 없는 근무가 섞이면 null) · 예정보다 길게 찍힌 근무 수 · 긴 근무인데 휴게 기록이 없는 근무 수 */
  unpaidScheduledMinutes: number | null; unpaidOverScheduleRows: number; unpaidNoBreakRows: number;
  /** 출근~퇴근 30분 미만(초 단위, 반올림 전)인 완료 근무 수 · 그중 근태에 저장된 일급으로 계산된 수(검토 표시만, 금액 그대로 — 2026-12-20 QA A-11) */
  unpaidShortRows: number; unpaidShortDailyRows: number;
  /** 이번 주(월~일) 인정 근무 분 — 주휴수당 안내용 */
  weekMinutes: number;
  weekHourlyRate?: number | null;
  /** 전날 시작한 야간근무 포함, 아직 퇴근 전인 근무가 있다 */
  openToday: boolean;
  payouts: GigPayout[];
};

function todayKST() { return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10); }

export function amountFor(basis: string | null, rate: number | null, minutes: number, days: number) {
  if (!basis || !rate || !Number.isFinite(rate) || rate <= 0 || days <= 0) return 0;
  if (basis === 'hourly') return roundPay(minutes, rate);
  if (basis === 'daily') return days * rate;
  return 0; // 월급은 근무 건마다 반복 지급할 수 없으므로 별도 급여 검토가 필요하다.
}

export type WorkAssignment = { id: string; title: string; starts_on: string; ends_on: string; work_weekdays: number[] };
export type UnresolvedWork = { id: string; workDate: string; assignmentId: string | null; confirmable: boolean };
export type WorkSummary = { amount: number; items: PayItem[]; unresolvedWork: UnresolvedWork[]; attendanceIds: string[]; minutes: number; days: number; breakMinutes: number; firstDate: string | null; lastDate: string | null; lastCheckOut: string | null; scheduledMinutes: number | null; overScheduleRows: number; noBreakRows: number; shortRows: number; shortDailyRows: number };
const EMPTY_WORK: WorkSummary = { amount: 0, items: [], unresolvedWork: [], attendanceIds: [], minutes: 0, days: 0, breakMinutes: 0, firstDate: null, lastDate: null, lastCheckOut: null, scheduledMinutes: 0, overScheduleRows: 0, noBreakRows: 0, shortRows: 0, shortDailyRows: 0 };

// 완료된 근무 기록을 묶어 시간·일수를 센다. 서버 액션도 같은 함수로 다시 계산한다 (클라이언트 값은 믿지 않는다).
// 지급에 실제로 포함한 근태 ID로 제외한다. 중간 지급 취소·늦게 등록한 근태도 다시 계산한다.
export async function summarizeWork(
  sb: NonNullable<ReturnType<typeof adminClient>>, facilityId: string, staffId: string, since: string, until: string,
  options: { payouts?: PayoutCoverage[]; defaultBreakMinutes?: number | null } = {},
): Promise<WorkSummary> {
  const { data, error } = await readAllRows(() => sb.from('staff_attendances').select('id,work_date,check_in_at,check_out_at,break_minutes,status,scheduled_start,scheduled_end,gig_assignment_id,pay_basis_snapshot,pay_rate_snapshot,pay_terms_source')
    .eq('facility_id', facilityId).eq('staff_id', staffId).eq('status', 'completed').gte('work_date', since).lte('work_date', until));
  if (error) throw new Error('근태를 불러오지 못해 지급 계산을 중단했어요. 다시 시도해 주세요.');
  const out: WorkSummary = { ...EMPTY_WORK, attendanceIds: [], items: [], unresolvedWork: [] }; const eligible: PayRecord[] = []; const days = new Set<string>(); const shortDailyIds: string[] = [];
  for (const row of (data ?? []) as Array<{ id: string; work_date: string; check_in_at: string | null; check_out_at: string | null; break_minutes: number | null; scheduled_start: string | null; scheduled_end: string | null; status: string; gig_assignment_id: string | null; pay_basis_snapshot: string | null; pay_rate_snapshot: number | null }>) {
    if (!row.check_in_at || !row.check_out_at) continue;
    const checkedOut = Date.parse(row.check_out_at);
    if (isAttendanceCovered(row, options.payouts ?? [])) continue;
    if (!Number.isFinite(checkedOut) || !Number.isFinite(Date.parse(row.check_in_at)) || checkedOut < Date.parse(row.check_in_at)) throw new Error('출퇴근 기록을 확인한 뒤 지급해 주세요.');
    const raw = Math.max(0, Math.round((checkedOut - Date.parse(row.check_in_at)) / 60000));
    const brk = effectiveBreakMinutes(raw, row.break_minutes, options.defaultBreakMinutes);
    out.minutes += Math.max(0, raw - brk); out.breakMinutes += brk; days.add(row.work_date);
    // 금액 규칙은 그대로 — 지급 전에 사장님이 볼 근무만 센다(예정보다 길게 찍힘 · 긴 근무인데 휴게 기록 없음)
    const review = payReviewFlags(raw, brk, row.scheduled_start, row.scheduled_end);
    out.scheduledMinutes = out.scheduledMinutes === null || review.scheduled === null ? null : out.scheduledMinutes + review.scheduled;
    if (review.overSchedule) out.overScheduleRows += 1;
    if (review.noBreak) out.noBreakRows += 1;
    // 짧은 근무 판정은 반올림 전 경과 분으로(29분 30초~59초도 30분 미만). 금액용 raw 는 그대로
    if (isShortWork((checkedOut - Date.parse(row.check_in_at)) / 60000)) {
      out.shortRows += 1;
      // '1일로 계산' 안내는 현재 직원 설정이 아니라 이 근태에 저장된 계산 기준(금액 계산과 같은 값)이 일급일 때만
      if (row.pay_basis_snapshot === 'daily') shortDailyIds.push(row.id);
    }
    eligible.push(row);
    out.attendanceIds.push(row.id);
    if (!out.firstDate || row.work_date < out.firstDate) out.firstDate = row.work_date;
    if (!out.lastDate || row.work_date > out.lastDate) out.lastDate = row.work_date;
    if (!out.lastCheckOut || checkedOut > Date.parse(out.lastCheckOut)) out.lastCheckOut = row.check_out_at;
  }
  const calculation = calculateRecordedPay(eligible);
  out.amount = calculation.amount; out.items = calculation.items;
  out.shortDailyRows = shortDailyIds.filter(id => !calculation.unresolvedIds.includes(id)).length;
  out.unresolvedWork = eligible.filter(row => calculation.unresolvedIds.includes(row.id ?? '')).map(row => ({ id: row.id!, workDate: row.work_date, assignmentId: (row as PayRecord & { gig_assignment_id?: string | null }).gig_assignment_id ?? null, confirmable: row.pay_basis_snapshot == null || row.pay_rate_snapshot == null || (row as PayRecord & { pay_terms_source?: string }).pay_terms_source === 'review' }));
  out.days = days.size;
  return out;
}

/** `until` = 정산 기간 끝(그날까지 끝난 근무만 묶는다). 기본은 오늘. 이후 근무는 다음 지급에 남는다. */
export async function getGigPayoutBoard(accessToken?: string, until?: string): Promise<GigPayoutStaff[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const today = todayKST();
  const periodEnd = until && until <= today ? until : today;
  const [{ data: staff, error: staffError }, { data: payouts, error: payoutError }] = await Promise.all([
    // 병원·약국에서는 직원과 긱 근무자가 섞여 있다 — 지급 보드는 긱 근무자만 다룬다
    readAllRows(() => sb.from('facility_staff').select('id,name,worker_id,pay_basis,pay_rate,contract_start,status,default_break_minutes,gig_assignments(id,title,starts_on,ends_on,work_weekdays)')
      .eq('facility_id', facilityId).eq('worker_kind', 'gig')),
    readAllRows(() => sb.from('gig_payouts').select('*').eq('facility_id', facilityId).neq('status', 'cancelled')),
  ]);
  if (staffError || payoutError) throw new Error('단기 근무 지급 정보를 모두 불러오지 못했어요.');
  staff.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
  payouts.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  // 전체 계좌번호는 워커가 근무 완료 후 명시적으로 전달한 경우에만,
  // 현재 관리자 JWT로 권한 검증하는 RPC를 통해 가져온다.
  const scoped = accessToken ? userClient(accessToken) : null;
  if (!scoped) throw new Error('관리자 로그인을 다시 확인해 주세요.');
  const { data: sharedBanks, error: bankError } = await scoped.rpc('get_gig_shared_bank_accounts', { p_facility_id: facilityId });
  let bankByStaff: Map<string, SharedBankView>;
  if (bankError) {
    // 계좌 한 건을 풀지 못해 DB 함수 전체가 실패한 경우(예전 정의) — 화면은 그대로 열고, 계좌를 전달한 근무자만 '계좌 확인 필요'로 둔다.
    // 권한 오류 등 다른 오류는 예전처럼 화면 오류로 둔다.
    if (!isBankDecryptError(bankError.message)) throw new Error(bankError.message.replace(/^.*?: /, '') || '근무자 지급 계좌를 불러오지 못했어요.');
    console.error('[gig-pay] 지급 계좌 복호화 실패 — 계좌 전달 근무자를 계좌 확인 필요로 표시', facilityId);
    const { data: shares, error: shareError } = await sb.from('gig_bank_account_shares').select('staff_id').eq('facility_id', facilityId);
    if (shareError) throw new Error('근무자 지급 계좌를 불러오지 못했어요.');
    bankByStaff = needsCheckBankMap(((shares ?? []) as Array<{ staff_id: string }>).map((row) => row.staff_id));
  } else {
    bankByStaff = sharedBankMap(sharedBanks as SharedBankRpcRow[] | null);
  }
  const byStaff = new Map<string, GigPayout[]>();
  for (const row of (payouts ?? []) as Array<Record<string, unknown>>) {
    const item: GigPayout = {
      id: row.id as string, staffId: row.staff_id as string, periodStart: row.period_start as string, periodEnd: row.period_end as string,
      workedMinutes: Number(row.worked_minutes), workedDays: Number(row.worked_days), payBasis: row.pay_basis as string, payRate: Number(row.pay_rate),
      amount: Number(row.amount), withholdingRate: Number(row.withholding_rate ?? 0), withholdingAmount: Number(row.withholding_amount ?? 0), netAmount: Number(row.net_amount ?? row.amount),
      status: row.status as GigPayout['status'], payAt: (row.pay_at as string | null) ?? null, paidAt: (row.paid_at as string | null) ?? null,
      note: (row.note as string | null) ?? null, createdAt: row.created_at as string,
      coveredUntil: (row.covered_until as string | null) ?? null,
      attendanceIds: (row.attendance_ids as string[] | null) ?? null,
      calculationItems: (row.calculation_items as PayItem[] | null) ?? [],
      workerConfirmStatus: (row.worker_confirm_status as 'received' | 'missing' | null) ?? null, workerConfirmedAt: (row.worker_confirmed_at as string | null) ?? null,
    };
    (byStaff.get(item.staffId) ?? byStaff.set(item.staffId, []).get(item.staffId)!).push(item);
  }
  const rows: GigPayoutStaff[] = [];
  // 야간근무를 포함해 아직 퇴근 전인 사람 — 지급 버튼 위에 '퇴근 뒤 지급'을 권한다
  const staffIds = ((staff ?? []) as Array<{ id: string }>).map((item) => item.id);
  const { data: openRows } = staffIds.length
    ? await readAllRows(() => sb.from('staff_attendances').select('id,staff_id').eq('facility_id', facilityId).lte('work_date', today).in('status', ['working', 'late', 'checkout_pending']).not('check_in_at', 'is', null).is('check_out_at', null))
    : { data: [] as Array<{ staff_id: string }> };
  const openTodayIds = new Set(((openRows ?? []) as Array<{ staff_id: string }>).map((item) => item.staff_id));
  // 이번 주 인정 근무(주휴수당 안내용) — 정산과 같은 휴게 규칙
  const week = currentWeekRangeKST();
  const defaultBreakByStaff = new Map(((staff ?? []) as Array<{ id: string; default_break_minutes: number | null }>).map((item) => [item.id, Number(item.default_break_minutes ?? 0)]));
  const { data: weekRows } = staffIds.length
    ? await readAllRows(() => sb.from('staff_attendances').select('id,staff_id,work_date,status,check_in_at,check_out_at,break_minutes,pay_basis_snapshot,pay_rate_snapshot').eq('facility_id', facilityId).eq('status', 'completed').gte('work_date', week.start).lte('work_date', week.end))
    : { data: [] as Array<{ staff_id: string; check_in_at: string | null; check_out_at: string | null; break_minutes: number | null }> };
  const weekMinutesByStaff = new Map<string, number>();
  for (const row of (weekRows ?? []) as Array<{ staff_id: string; check_in_at: string | null; check_out_at: string | null; break_minutes: number | null }>) {
    if (!row.check_in_at || !row.check_out_at) continue;
    const raw = Math.max(0, Math.round((Date.parse(row.check_out_at) - Date.parse(row.check_in_at)) / 60000));
    const brk = effectiveBreakMinutes(raw, row.break_minutes, defaultBreakByStaff.get(row.staff_id));
    weekMinutesByStaff.set(row.staff_id, (weekMinutesByStaff.get(row.staff_id) ?? 0) + Math.max(0, raw - brk));
  }
  for (const row of (staff ?? []) as Array<Record<string, unknown>>) {
    const staffId = row.id as string;
    const list = byStaff.get(staffId) ?? [];
    const since = '2020-01-01';
    const coverage = list.map((p) => ({ attendance_ids: p.attendanceIds, period_start: p.periodStart, period_end: p.periodEnd, covered_until: p.coveredUntil, status: p.status }));
    const work = since <= periodEnd
      ? await summarizeWork(sb, facilityId, staffId, since, periodEnd, { payouts: coverage })
      : EMPTY_WORK;
    const sharedBank = bankByStaff.get(staffId);
    const basis = (row.pay_basis as GigPayoutStaff['payBasis']) ?? null;
    const rate = row.pay_rate == null ? null : Number(row.pay_rate);
    const weekPay = calculateRecordedPay(((weekRows ?? []) as Array<PayRecord & { staff_id: string }>).filter(item => item.staff_id === staffId)
      .map(item => withLedgerTerms(item, ((payouts ?? []) as Array<LedgerRateCoverage & { staff_id: string }>).filter(payout => payout.staff_id === staffId))));
    const weekHourlyRate = !weekPay.unresolvedIds.length && weekPay.items.length === 1 && weekPay.items[0].payBasis === 'hourly' ? weekPay.items[0].payRate : null;
    rows.push({
      staffId, name: row.name as string, workerLinked: Boolean(row.worker_id),
      status: row.status as GigPayoutStaff['status'],
      payBasis: basis, payRate: rate,
      bankName: sharedBank?.bankName ?? null,
      accountNumber: sharedBank?.accountNumber ?? null,
      accountLast4: sharedBank?.accountLast4 ?? null,
      accountHolderName: sharedBank?.accountHolderName ?? null,
      bankSharedAt: sharedBank?.sharedAt ?? null,
      bankNeedsCheck: sharedBank?.needsCheck ?? false,
      unpaidSince: work.firstDate ?? since, unpaidUntil: work.lastDate ?? periodEnd, unpaidMinutes: work.minutes, unpaidDays: work.days,
      unpaidScheduledMinutes: work.scheduledMinutes, unpaidOverScheduleRows: work.overScheduleRows, unpaidNoBreakRows: work.noBreakRows, unpaidShortRows: work.shortRows, unpaidShortDailyRows: work.shortDailyRows,
      unpaidBreakMinutes: work.breakMinutes, weekMinutes: weekMinutesByStaff.get(staffId) ?? 0, weekHourlyRate, openToday: openTodayIds.has(staffId),
      unpaidAmount: work.amount, unpaidItems: work.items, unresolvedWork: work.unresolvedWork, rateReviewCount: work.unresolvedWork.length,
      assignments: (row.gig_assignments ?? []) as WorkAssignment[],
      payouts: list,
    });
  }
  return rows;
}
