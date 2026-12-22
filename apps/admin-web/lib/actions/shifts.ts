'use server';

import { isGigworkerFacility } from '@/lib/facility-mode';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createShift } from '../db/shifts';
import { adminClient } from '../supabase';
import { requireAdminContext } from '../admin-auth';
import { calcEstimatedShiftPay, shiftHourlyWageError } from '../pay';
import { consumePlanUsage, releasePlanUsage, requirePlanFeature } from '../billing-gates';
import { todayKST } from '../date';
import { nudgeNotificationDispatch } from '../notify-nudge';
import { publicPostingBlockReason, shiftStartPassed, type PostingFacility } from '../posting-gate';

const ALL_ROLES = ['rn', 'na', 'dental_hygienist', 'pharmacist', 'pharmacy_staff'] as const;
const ROLE_LABEL: Record<string, string> = {
  rn: '간호사', na: '간호조무사', dental_hygienist: '치과위생사', pharmacist: '약사',
  pharmacy_staff: '약국 전산·사무직', any: '직군 무관',
};
const PHARMACY_STAFF_LICENSED_TASK = /(조제|복약\s*지도|복약지도|의약품\s*(판매|조제)|처방\s*(검토|감사)|최종\s*(검수|확인))/;

export type ShiftActionResult = { ok: false; message: string } | void;

// 프로덕션은 서버 액션 throw 메시지를 마스킹하므로, 검증·한도 안내는 결과 객체로 돌려준다.
export async function createShiftAction(formData: FormData): Promise<ShiftActionResult> {
  const shiftDate = String(formData.get('shift_date') ?? '');
  const startTime = String(formData.get('start_time') ?? '');
  const endTime = String(formData.get('end_time') ?? '');
  const hourlyWage = Number(formData.get('hourly_wage'));
  const requiredRole = String(formData.get('required_role') ?? '') as 'rn' | 'na' | 'dental_hygienist' | 'pharmacist' | 'pharmacy_staff' | 'any';
  const description = String(formData.get('description') ?? '').trim();
  const department = String(formData.get('department') ?? '').trim() || null;
  const notes = String(formData.get('notes') ?? '').trim() || null;
  const invitedWorkerId = String(formData.get('invited_worker_id') ?? '').trim() || null;

  if (!shiftDate || !startTime || !endTime || !requiredRole || !description) return { ok: false, message: '필수 항목을 모두 입력해 주세요.' };
  if (![...ALL_ROLES,'any'].includes(requiredRole)) return { ok: false, message: '필요 직군이 올바르지 않아요.' };
  if (requiredRole === 'pharmacy_staff' && PHARMACY_STAFF_LICENSED_TASK.test([description, department, notes].filter(Boolean).join(' '))) {
    return { ok: false, message: '약국 전산·사무직 공고에는 조제·복약지도·의약품 판매 등 약사 면허 업무를 포함할 수 없어요.' };
  }
  const wageError = shiftHourlyWageError(hourlyWage, shiftDate, startTime, endTime);
  if (wageError) return { ok: false, message: wageError };
  const estimatedTotalPay = calcEstimatedShiftPay(startTime, endTime, hourlyWage, shiftDate);
  if (estimatedTotalPay == null) return { ok: false, message: '근무 시간을 확인해 주세요.' };
  if (startTime.slice(0, 5) === endTime.slice(0, 5)) return { ok: false, message: '시작과 종료 시각이 같아요. 근무 시간을 확인해 주세요.' };
  // 지난 시각 공고는 '모집 중'으로 저장되고 알림까지 갔다(2026-11-05 QA) — 지원할 수 없는 공고는 올리지 않는다
  if (shiftStartPassed(shiftDate, startTime)) return { ok: false, message: '이미 시작 시각이 지난 근무예요. 날짜와 시작 시각을 확인해 주세요.' };

  const context = await requireAdminContext(['owner','operator','super']);
  if (invitedWorkerId && formData.get('invite_facility_id') !== context.facilityId) {
    return { ok: false, message: '사업장이 바뀌었어요. 함께한 근무자에서 다시 선택해 주세요.' };
  }
  const sb = adminClient();
  if (sb) {
    // 게재 판정 컬럼이 늘어도(posting_suspended_at) 마이그레이션 전후 모두 읽히게 '*'
    const { data: facility } = await sb.from('facilities').select('*').eq('id', context.facilityId).maybeSingle();
    if (isGigworkerFacility(facility)) {
      return { ok: false, message: '단기·행사 근태 무료 베타는 출퇴근 관리 전용이에요. 인력 모집은 병원·약국 사업장을 등록한 뒤 이용해 주세요.' };
    }
    // 직업안정법 §25(2026-12-10 시행) 게재 판정 — 셀프 미승인·국세청 휴업·폐업·미확인이면 막는다(공개 공고 경로 공통)
    const blocked = publicPostingBlockReason(facility as PostingFacility | null);
    if (blocked) return { ok: false, message: blocked };
    if (requiredRole === 'pharmacy_staff' && facility?.facility_type !== 'pharmacy') {
      return { ok: false, message: '약국 전산·사무직 공고는 약국 사업장에서만 등록할 수 있어요.' };
    }
    if (facility?.facility_type === 'pharmacy' && !['pharmacist','pharmacy_staff'].includes(requiredRole)) {
      return { ok: false, message: '약국 공고는 약사 또는 약국 전산·사무직을 선택해 주세요.' };
    }
  }
  let invitedWorker: { id: string; auth_user_id: string | null; name: string; role: string } | null = null;
  if (invitedWorkerId) {
    if (!sb) return { ok: false, message: '서버 설정을 확인해 주세요.' };
    try {
      await requirePlanFeature(sb, context.facilityId, 'repeat_invite');
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '요금제를 확인해 주세요.' };
    }
    const { data: poolMember } = await sb.from('facility_worker_pool')
      .select('worker_id,status,completed_shift_count,workers(id,auth_user_id,name,role,verification_status,deleted_at)')
      .eq('facility_id', context.facilityId).eq('worker_id', invitedWorkerId).eq('status', 'active').maybeSingle();
    const worker = (poolMember as any)?.workers;
    if (!worker || Number((poolMember as any)?.completed_shift_count ?? 0) < 1 || worker.deleted_at || worker.verification_status !== 'approved') return { ok: false, message: '반복 초대는 이 사업장에서 근무를 완료한 인력에게만 가능해요. 처음 만나는 근무자는 공개 공고로 모집해 주세요.' };
    if (requiredRole !== 'any' && worker.role !== requiredRole) return { ok: false, message: '근무자 직군과 공고 직군이 일치하지 않아요.' };
    invitedWorker = worker;
  }
  const shiftId = await createShift({
    shift_date: shiftDate,
    start_time: startTime,
    end_time: endTime,
    required_role: requiredRole,
    hourly_wage: hourlyWage,
    estimated_total_pay: estimatedTotalPay,
    description,
    department,
    notes,
    audience: invitedWorker ? 'invited' : 'public',
    invited_worker_id: invitedWorker?.id ?? null,
  });

  if (!sb) {
    return { ok: false, message: '서버 설정을 확인해 주세요.' };
  }
  const monthKey = todayKST().slice(0, 7);
  // 한도는 하나만 쓴다: 공개 공고는 '월 공고', 반복근무 요청(특정 1명)은 '반복초대 대상'(같은 달 같은 사람은 1명으로).
  // 요청받은 사람만 보는 근무는 공고가 아니다 — 결원 '사람 골라 요청'(vacancy/actions.ts)과 같은 규칙(돈 P0 ②, 2026-12-22)
  const postingUsageKey = invitedWorker ? null : `job_posting:${context.facilityId}:${shiftId}`;
  const inviteUsageKey = invitedWorker
    ? `repeat_invite_worker:${context.facilityId}:${monthKey}:${invitedWorker.id}`
    : null;
  let inviteUsageCreated = false;
  try {
    if (postingUsageKey) await consumePlanUsage(sb, context.facilityId, 'job_posting_slot', 1, postingUsageKey);
    if (inviteUsageKey) {
      inviteUsageCreated = await consumePlanUsage(sb, context.facilityId, 'active_worker', 1, inviteUsageKey);
    }
  } catch (error) {
    await sb.from('shifts').delete().eq('id', shiftId).eq('facility_id', context.facilityId);
    if (postingUsageKey) await releasePlanUsage(sb, postingUsageKey);
    if (inviteUsageKey && inviteUsageCreated) await releasePlanUsage(sb, inviteUsageKey);
    // 플랜 한도·업그레이드 안내가 프로덕션에서 마스킹되지 않도록 결과 객체로
    return { ok: false, message: error instanceof Error ? error.message : '요금제 한도를 확인해 주세요.' };
  }

  if (invitedWorker) {
    const { error: applicationError } = await sb.from('shift_applications').insert({
      shift_id: shiftId, worker_id: invitedWorker.id, status: 'invited',
    });
    if (applicationError) {
      await sb.from('shifts').delete().eq('id', shiftId).eq('facility_id', context.facilityId);
      if (inviteUsageKey && inviteUsageCreated) await releasePlanUsage(sb, inviteUsageKey);
      return { ok: false, message: '반복근무 요청을 만들지 못했어요. 다시 시도해 주세요.' };
    }
  }

  // Notification failures do not roll back the shift; durable outbox is retried by cron.
  try {
    if (sb) {
      let workers: Array<{ auth_user_id: string | null }> = [];
      if (invitedWorker) {
        workers = [{ auth_user_id: invitedWorker.auth_user_id }];
      } else {
        const { data, error: workerError } = await sb.rpc('get_shift_notification_recipients', {
          p_shift_id: shiftId,
        });
        if (workerError) throw workerError;
        workers = data ?? [];
      }

      const title = invitedWorker ? `${invitedWorker.name}님, 반복 근무 요청이 왔어요` : `새 근무 공고 — ${ROLE_LABEL[requiredRole]}`;
      const body = `${shiftDate} ${startTime.slice(0,5)}~${endTime.slice(0,5)} · ${estimatedTotalPay.toLocaleString('ko-KR')}원`;
      const rows = (workers ?? [])
        .filter((worker: { auth_user_id: string | null }) => Boolean(worker.auth_user_id))
        .map((worker: { auth_user_id: string | null }) => ({
          worker_auth_user_id: worker.auth_user_id,
          event_type: invitedWorker ? 'shift.invited' : 'shift.created',
          dedupe_key: `${invitedWorker ? 'shift.invited' : 'shift.created'}:${shiftId}:${worker.auth_user_id}`,
          title,
          body,
          data: { type: 'new_shift', shiftId },
        }));
      if (rows.length > 0) {
        const { error: outboxError } = await sb.from('notification_outbox').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true });
        if (outboxError) throw outboxError;
        await nudgeNotificationDispatch();
      }
    }
  } catch (error) {
    console.error('[shift/outbox] enqueue failed', error);
  }

  // 공개 공고는 올린 뒤 바로 그 근무의 '사람 골라 요청' 화면으로 — 공고 목록에서 다시 찾아 들어가던 것을 없앤다(2026-12-09, 공고 6 → 4).
  // 같은 직군 직원·함께한 근무자에게 요청을 더 보낼 수 있고, 없으면 공개 공고로 열려 있다는 안내만 보인다. 반복근무 요청(특정 1명)은 예전처럼 목록으로
  redirect(invitedWorker ? '/shifts' : `/vacancy?shift=${shiftId}&posted=1`);
}

export async function cancelShiftAction(shiftId: string): Promise<ShiftActionResult> {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) return { ok: false, message: '서버 설정을 확인해 주세요.' };
  // 확정(matched)된 근무를 취소하면 근무자의 일정이 사라진다 — 취소 전 확정 근무자를 확보해 알린다
  const { data: before } = await sb.from('shifts')
    .select('id, shift_date, start_time, status, matched_worker_id, workers:matched_worker_id ( auth_user_id )')
    .eq('id', shiftId).eq('facility_id', context.facilityId).maybeSingle();
  // 이미 출근한 근무를 취소하면 근태·정산이 근무 없이 남는다 — 근태 화면에서 처리하게 한다
  const { data: started } = await sb.from('shift_attendances').select('id')
    .eq('shift_id', shiftId).not('check_in_at', 'is', null).limit(1).maybeSingle();
  if (started) return { ok: false, message: '이미 출근한 근무는 취소할 수 없어요. 근태 화면에서 조기 퇴근으로 처리해 주세요.' };
  const now = new Date().toISOString();
  const { data, error } = await sb.from('shifts')
    .update({ status: 'cancelled', cancelled_at: now, updated_at: now })
    .eq('id', shiftId)
    .eq('facility_id', context.facilityId)
    .in('status', ['open','matched'])
    .select('id')
    .maybeSingle();
  if (error || !data) return { ok: false, message: '이미 마감됐거나 취소된 공고예요. 목록을 새로 확인해 주세요.' };
  // 확정 지원도 사업장 취소로 닫는다 — 그대로 두면 근무자 앱에 '채용 확정·출근하기'가, 관리자 근태에 '출근 예정'이 남았다(2026-11-05 QA)
  await sb.from('shift_applications')
    .update({ status: 'cancelled', responded_at: now })
    .eq('shift_id', shiftId).eq('status', 'accepted');
  // 진행 중인 대타 요청도 닫고, 맡겠다고 한 동료에게 알린다
  const { data: covers } = await sb.from('shift_cover_requests')
    .update({ status: 'cancelled', decided_at: now, updated_at: now })
    .eq('shift_id', shiftId).in('status', ['open', 'claimed'])
    .select('id, status, claimer:claimer_worker_id ( auth_user_id )');
  const claimerIds = ((covers ?? []) as Array<{ claimer: { auth_user_id: string | null } | Array<{ auth_user_id: string | null }> | null }>)
    .map((row) => (Array.isArray(row.claimer) ? row.claimer[0] : row.claimer)?.auth_user_id ?? null)
    .filter((id): id is string => Boolean(id));
  if (claimerIds.length) {
    await sb.from('notification_outbox').upsert(claimerIds.map((authId) => ({
      worker_auth_user_id: authId,
      event_type: 'shift.cancelled',
      dedupe_key: `shift.cancelled:cover:${shiftId}:${authId}`,
      title: '맡기로 한 대타 근무가 취소됐어요',
      body: `${(before as { shift_date?: string } | null)?.shift_date ?? ''} 근무가 사업장 사정으로 취소됐어요.`,
      data: { url: '/applications', shiftId },
    })), { onConflict: 'dedupe_key', ignoreDuplicates: true });
  }
  // 아직 답하지 않은 요청·확정 전 지원은 마감한다 — 그대로 두면 근무자 앱에 수락 버튼이 남는다
  const { data: pending } = await sb.from('shift_applications')
    .update({ status: 'expired', responded_at: new Date().toISOString() })
    .eq('shift_id', shiftId).in('status', ['invited', 'applied'])
    .select('id, workers ( auth_user_id )');
  const pendingRows = ((pending ?? []) as Array<{ id: string; workers: { auth_user_id: string | null } | Array<{ auth_user_id: string | null }> | null }>)
    .map((row) => ({ id: row.id, authId: (Array.isArray(row.workers) ? row.workers[0] : row.workers)?.auth_user_id ?? null }))
    .filter((row): row is { id: string; authId: string } => Boolean(row.authId));
  if (pendingRows.length) {
    await sb.from('notification_outbox').upsert(pendingRows.map((row) => ({
      worker_auth_user_id: row.authId,
      event_type: 'shift.cancelled',
      dedupe_key: `shift.cancelled:${shiftId}:${row.authId}`,
      title: '요청·지원한 근무가 취소됐어요',
      body: `${(before as { shift_date?: string } | null)?.shift_date ?? ''} 근무가 사업장 사정으로 취소됐어요.`,
      data: { url: '/applications', shiftId },
    })), { onConflict: 'dedupe_key', ignoreDuplicates: true });
  }
  const matchedAuthId = (before as unknown as { status?: string; workers?: { auth_user_id?: string | null } | null } | null)
    ?.status === 'matched'
    ? (before as unknown as { workers?: { auth_user_id?: string | null } | null }).workers?.auth_user_id
    : null;
  if (matchedAuthId && before) {
    await sb.from('notification_outbox').upsert([{
      worker_auth_user_id: matchedAuthId,
      event_type: 'shift.cancelled',
      dedupe_key: `shift.cancelled:${shiftId}:${matchedAuthId}`,
      title: '확정된 근무가 취소됐어요',
      body: `${(before as { shift_date?: string }).shift_date ?? ''} 근무가 사업장 사정으로 취소됐어요. 다른 근무를 확인해 보세요.`,
      data: { url: '/applications', shiftId },
    }], { onConflict: 'dedupe_key', ignoreDuplicates: true });
  }
  await nudgeNotificationDispatch();
  revalidatePath('/');
  revalidatePath('/applications');
  revalidatePath('/timesheet');
  redirect('/shifts?cancelled=1');
}
