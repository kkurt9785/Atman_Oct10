'use server';

import { assertNotDemoFacility } from '../demo-guard';
import { minimumWageSaveError, staffHourlyWageError } from '../pay';
import { isGigStaff, isGigworkerFacility } from '../facility-mode';
import { revalidatePath } from 'next/cache';
import { requireAdminContext } from '../admin-auth';
import { adminClient, userClient } from '../supabase';
import { todayKST, yesterdayKST } from '../date';
import { normalizeGigSchedule, parseWeekdayHours, staffHoursOn, validDate } from '../staff-schedule';
import { leaveTypeLabel, splitLeaveChoice } from '../leave-label';
import { leaveCancelInputError } from '../leave-cancel';
import { STAFF_ROLE_KEYS } from '../constants';
import { requireStaffCapacity } from '../billing-gates';
import { nudgeNotificationDispatch } from '../notify-nudge';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
// 시설이 따로 정하지 않았을 때의 지각 유예. DB(facility_attendance_settings.late_grace_minutes) 기본값과 같게 유지할 것.
const DEFAULT_LATE_GRACE_MINUTES = 20;
// 시설이 따로 정하지 않았을 때의 조퇴 유예. DB(facility_attendance_settings.early_leave_grace_minutes) 기본값과 같게 유지할 것.
const DEFAULT_EARLY_LEAVE_GRACE_MINUTES = 10;

async function enqueueStaffingReviewAlert(
  facilityId: string,
  staffId: string,
  eventKey: string,
  date: string,
  reason: 'leave' | 'absent',
) {
  const sb = adminClient();
  if (!sb) return;
  const { data: staff } = await sb.from('facility_staff')
    .select('name,role,department,default_start_time,default_end_time')
    .eq('id', staffId).eq('facility_id', facilityId).maybeSingle();
  if (!staff) return;
  const { data: requirements } = await sb.from('staffing_requirements')
    .select('id,required_role,department,start_time,end_time,weekdays')
    .eq('facility_id', facilityId).eq('is_active', true)
    .in('required_role', [staff.role, 'any']);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const toMinute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const overlaps = (startA: string, endA: string, startB: string, endB: string) => {
    const aStart = toMinute(startA); let aEnd = toMinute(endA);
    const bStart = toMinute(startB); let bEnd = toMinute(endB);
    if (aEnd <= aStart) aEnd += 24 * 60;
    if (bEnd <= bStart) bEnd += 24 * 60;
    return aStart < bEnd && bStart < aEnd;
  };
  const affectsRequirement = (requirements ?? []).some((requirement: any) =>
    (requirement.weekdays ?? []).includes(weekday)
    && (!requirement.department || requirement.department === staff.department)
    && overlaps(requirement.start_time, requirement.end_time, staff.default_start_time, staff.default_end_time));
  if (!affectsRequirement) return;
  const [{ data: facility }, { data: delegated }] = await Promise.all([
    sb.from('facilities').select('admin_user_id').eq('id', facilityId).maybeSingle(),
    sb.from('facility_admin_access').select('user_id').eq('facility_id', facilityId).in('access_role', ['owner','operator','super']),
  ]);
  const recipients = new Set<string>();
  if (facility?.admin_user_id) recipients.add(facility.admin_user_id);
  for (const row of delegated ?? []) if (row.user_id) recipients.add(row.user_id);
  if (!recipients.size) return;
  await sb.from('notification_outbox').upsert([...recipients].map((authUserId) => ({
    worker_auth_user_id: authUserId,
    event_type: 'staffing.gap_review',
    dedupe_key: `staffing.gap_review:${eventKey}:${authUserId}`,
    title: '인력 기준을 다시 확인해 주세요',
    body: `${staff.name}님의 ${reason === 'leave' ? '휴가가' : '결근이'} 반영됐어요. 부족 인원이 있는지 확인해 주세요.`,
    data: { url: '/operations#staffing-recommendations', facilityId, staffId, date, reason },
  })), { onConflict: 'dedupe_key', ignoreDuplicates: true });
  await nudgeNotificationDispatch();
}

const shortDate = (value: string) => `${Number(value.slice(5,7))}/${Number(value.slice(8,10))}`;

// 휴가 결과를 직원 본인에게 알린다 — 직원 화면은 다시 열기 전까지 '대기'라 푸시가 유일한 신호
async function notifyStaffLeave(staffId: string, dedupeKey: string, title: string, body: string, decision: string) {
  const sb = adminClient();
  if (!sb) return;
  const { data: staffRow } = await sb.from('facility_staff').select('worker_id, workers(auth_user_id)').eq('id', staffId).maybeSingle();
  const authUserId = (Array.isArray(staffRow?.workers) ? staffRow?.workers[0] : staffRow?.workers)?.auth_user_id as string | undefined;
  if (!authUserId) return;
  await sb.from('notification_outbox').upsert({
    worker_auth_user_id: authUserId, event_type: 'leave.decided', dedupe_key: dedupeKey, title, body,
    data: { url: `/workplace?staffId=${staffId}`, kind: 'leave.decided', decision, staff_id: staffId },
  }, { onConflict: 'dedupe_key', ignoreDuplicates: true });
  await nudgeNotificationDispatch();
}

export async function addClinicStaffAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const name = text(form, 'name');
  const role = text(form, 'role');
  const engagementType = text(form, 'engagement_type');
  const contractStart = text(form, 'contract_start') || null;
  const contractEnd = text(form, 'contract_end') || null;
  const phone = text(form, 'phone') || null;
  const normalizedPhone = phone?.replace(/\D/g,'') ?? '';
  const payBasis = text(form,'pay_basis');
  const rateText = text(form,'pay_rate');
  const payRate = Number(rateText);
  const breakMinutes = Number(text(form,'default_break_minutes') || '60');
  const bankName=text(form,'bank_name')||null;
  const accountLast4=text(form,'account_last4')||null;
  const { data: facility } = await sb.from('facilities').select('facility_type,registration_source').eq('id',context.facilityId).maybeSingle();
  // 긱 근무자 = 긱 사업장 소속이거나, 병원·약국이 '외부 단기근로자 초대'로 등록한 사람 (facility_staff.worker_kind)
  const isGigworker=isGigworkerFacility(facility)||text(form,'worker_kind')==='gig';
  if (!name || !STAFF_ROLE_KEYS.includes(role)) throw new Error('직원 이름과 직종을 확인해 주세요.');
  if(facility?.facility_type==='pharmacy'&&!['pharmacist','pharmacy_staff','admin','other'].includes(role)){
    throw new Error('약국 직원은 약사·약국 전산/사무직·관리 직종으로 등록해 주세요.');
  }
  if (!['regular','fixed_term','temporary','daily'].includes(engagementType)) throw new Error('근무 형태를 확인해 주세요.');
  // 초대할 때는 급여를 비워 둘 수 있다. 금액만 넣거나 0·잘못된 값을 보낸 요청은 거절한다.
  const hasPay = Boolean(payBasis || rateText);
  if ((hasPay || bankName || accountLast4) && !context.canViewPayroll) throw new Error('급여 관리 권한이 없어요.');
  if (hasPay && (!['monthly','hourly','daily'].includes(payBasis) || !Number.isInteger(payRate) || payRate <= 0)) throw new Error('급여 계산 방식과 금액을 확인해 주세요.');
  if (payBasis === 'hourly') {
    // DB 저장 검사(guard_year_aware_minimum_wage)와 같은 기간·문구: 종료일이 없으면 표의 마지막 해(2027)까지 본다(7차 v3.1).
    // 옛 staffPayPeriod(오늘 하루)로는 10,320~10,699원이 앱을 지나 DB 에서 막혔다.
    const wageError = staffHourlyWageError(payRate, contractStart, contractEnd);
    if (wageError) throw new Error(wageError);
  }
  if(accountLast4&&!/^\d{4}$/.test(accountLast4))throw new Error('계좌 끝 4자리를 확인해 주세요.');
  if(!Number.isInteger(breakMinutes)||breakMinutes<0||breakMinutes>720)throw new Error('휴게시간을 확인해 주세요.');
  if (engagementType === 'regular' && contractStart && !validDate(contractStart)) throw new Error('입사일을 확인해 주세요.');
  if (engagementType !== 'regular' && (!contractStart || !contractEnd || !validDate(contractStart) || !validDate(contractEnd) || contractEnd < contractStart)) throw new Error('계약 시작일과 종료일을 확인해 주세요.');
  if (phone && (isGigworker ? !/^010\d{8}$/.test(normalizedPhone) : normalizedPhone.length < 10)) throw new Error('휴대전화 번호를 정확히 입력해 주세요.');
  let workWeekdays = form.getAll('work_weekdays').map(Number).filter((day)=>day>=1&&day<=7);
  if(isGigworker&&text(form,'schedule_mode')){
    workWeekdays=normalizeGigSchedule(text(form,'schedule_mode'),contractStart??'',contractEnd??'',workWeekdays);
  }else if(isGigworker&&contractStart&&contractStart===contractEnd){
    workWeekdays=[new Date(`${contractStart}T00:00:00Z`).getUTCDay()||7];
  }
  if(isGigworker&&contractStart!==contractEnd&&workWeekdays.length===0)throw new Error('반복 근무 요일을 하나 이상 선택해 주세요.');
  // 직원 카드에서 바꾸기 전에는 기본 근무시간과 요일을 쓴다. 기존 폼에서 보낸 일정도 검사한다.
  const staffWeekdays = workWeekdays.length ? workWeekdays : [1,2,3,4,5];
  const weekdayHours = isGigworker ? null : parseWeekdayHours(form, staffWeekdays);
  await requireStaffCapacity(sb, context.facilityId);
  const { data: created, error } = await sb.from('facility_staff').insert({
    facility_id: context.facilityId, worker_id: null, name, phone,
    worker_kind: isGigworker ? 'gig' : 'staff',
    role, department: text(form, 'department') || null, source: 'direct',
    engagement_type: engagementType, contract_start: contractStart, contract_end: contractEnd,
    default_start_time: text(form, 'default_start_time') || '09:00',
    default_end_time: text(form, 'default_end_time') || '18:00',
    default_break_minutes: breakMinutes,
    pay_basis: payBasis||null, pay_rate:Number.isInteger(payRate)&&payRate>0?payRate:null, bank_name:bankName, account_last4:accountLast4,
    work_weekdays: staffWeekdays,
    ...(weekdayHours ? { weekday_hours: weekdayHours } : {}),
    created_by: context.user.id,
  }).select('id').single();
  // 정원 트리거(20261222232000)와 최저시급 저장 검사의 안내는 그대로 보여 준다(7차 v3.1)
  if (error) throw new Error(error.code === 'P0001' && String(error.message).includes('관리 인원') ? String(error.message) : minimumWageSaveError(error) ?? '직원을 등록하지 못했어요.');
  // 전화번호가 기존 가입자와 같아도 자동 연결하지 않는다. 일회용 링크를 연 본인이 직접 수락해야 한다.
  const { data:invite,error: inviteError } = await sb.from('facility_staff_invites').insert({
    facility_id: context.facilityId, staff_id: created.id,
    phone_normalized: normalizedPhone || null, created_by: context.user.id,
  }).select('token').single();
  if (inviteError) throw new Error('직원은 등록됐지만 초대 링크를 만들지 못했어요. 직원 목록에서 다시 발급해 주세요.');
  const inviteToken=invite?.token??null;
  revalidatePath('/staff'); revalidatePath('/timesheet');
  return {staffId:created.id,name,inviteToken};
}

export async function recordStaffAttendanceAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId = text(form, 'staff_id');
  const event = text(form, 'event');
  if (!['check_in','check_out','absent'].includes(event)) throw new Error('근태 처리 유형이 올바르지 않아요.');
  const { data: staffRow } = await sb.from('facility_staff').select('id,worker_kind,default_start_time,default_end_time,weekday_hours')
    .eq('id', staffId).eq('facility_id', context.facilityId).eq('status', 'active').maybeSingle();
  if (!staffRow) throw new Error('근태 처리할 직원을 찾지 못했어요.');
  const now = new Date().toISOString();
  const kstTime = new Date(Date.now()+9*60*60*1000).toISOString().slice(11,19);
  const overnight = staffRow.default_end_time <= staffRow.default_start_time;
  const suggestedDate = overnight && kstTime < staffRow.default_end_time ? yesterdayKST() : todayKST();
  const suppliedDate = text(form,'work_date');
  let requestedDate = suppliedDate || suggestedDate;
  if (suppliedDate && ![todayKST(),yesterdayKST()].includes(suppliedDate)) {
    throw new Error('처리할 근무일이 올바르지 않아요.');
  }
  let assignmentId: string | null = null;
  let resolvedHours: { start: string; end: string } | null = null;
  if (isGigStaff(staffRow) && event !== 'check_out') {
    // 근무자가 직접 찍는 것과 같은 배정 선택 규칙. 기본 시간이 다른 행사·야간근무도 그 근무 건으로 기록한다.
    const { data, error } = await sb.rpc('resolve_staff_work_clock', {
      p_staff_id: staffId, p_action: 'check_in', p_now: now,
      p_assignment_id: text(form,'assignment_id') || null, p_work_date: suppliedDate || null,
    });
    if (error) throw new Error(error.code === 'P0001' ? error.message : '배정된 근무 시간을 확인하지 못했어요. 다시 시도해 주세요.');
    const clock = Array.isArray(data) ? data[0] : data;
    if (!clock || ![todayKST(),yesterdayKST()].includes(clock.resolved_work_date)
      || !Number.isFinite(Date.parse(clock.resolved_start)) || !Number.isFinite(Date.parse(clock.resolved_end))) {
      throw new Error('배정된 근무 시간을 확인하지 못했어요. 다시 시도해 주세요.');
    }
    requestedDate = clock.resolved_work_date;
    assignmentId = clock.resolved_assignment_id;
    const localTime = (value: string) => new Date(Date.parse(value) + 9*60*60*1000).toISOString().slice(11,19);
    resolvedHours = { start: localTime(clock.resolved_start), end: localTime(clock.resolved_end) };
  } else if (event !== 'check_out' && requestedDate === yesterdayKST() && !overnight) {
    throw new Error('처리할 근무일이 올바르지 않아요.');
  }
  let attendanceQuery = sb.from('staff_attendances').select('id,work_date,check_in_at,check_out_at,scheduled_start,scheduled_end')
    .eq('facility_id',context.facilityId).eq('staff_id',staffId);
  if (event === 'check_out') {
    // 자정 뒤에도 기본 시간으로 날짜를 추측하지 않는다. 수동 퇴근은 이미 출근한 기록을 마무리한다.
    attendanceQuery = attendanceQuery.not('check_in_at','is',null).is('check_out_at',null)
      .gte('work_date',yesterdayKST()).lte('work_date',todayKST());
    if (suppliedDate) attendanceQuery = attendanceQuery.eq('work_date',suppliedDate);
    attendanceQuery = attendanceQuery.order('check_in_at',{ascending:false}).limit(1);
  } else attendanceQuery = attendanceQuery.eq('work_date',requestedDate);
  const { data: attendance, error: attendanceError } = await attendanceQuery.maybeSingle();
  if (attendanceError) throw new Error('출근 기록을 확인하지 못했어요. 다시 시도해 주세요.');
  if (event === 'check_out' && attendance) requestedDate = attendance.work_date;
  const dayHours = staffHoursOn({ defaultStart: staffRow.default_start_time, defaultEnd: staffRow.default_end_time, weekdayHours: staffRow.weekday_hours }, requestedDate);
  const hours = attendance?.check_in_at
    ? { start: attendance.scheduled_start ?? dayHours.start, end: attendance.scheduled_end ?? dayHours.end }
    : resolvedHours ?? dayHours;
  const staff = { id: staffRow.id, default_start_time: hours.start, default_end_time: hours.end };
  const base: Record<string, unknown> = {
    facility_id: context.facilityId, staff_id: staffId, work_date: requestedDate,
    scheduled_start: staff.default_start_time, scheduled_end: staff.default_end_time,
    corrected_by: context.user.id, correction_reason: '사업장 관리자 간편 근태 처리', updated_at: now,
    approved_by:context.user.id,approved_at:now,
    ...(event === 'check_in' && assignmentId ? { gig_assignment_id: assignmentId } : {}),
  };
  if(event==='check_in'&&attendance?.check_in_at) throw new Error('이미 출근 처리된 직원이에요.');
  if(event==='check_out'&&(!attendance?.check_in_at||attendance?.check_out_at)) throw new Error('출근 기록이 없거나 이미 퇴근 처리됐어요.');
  if(event==='absent'&&attendance?.check_in_at) throw new Error('출근한 직원은 결근 처리할 수 없어요.');
  // 관리자 수동 처리도 예정 시간 대비 지각·조퇴 분을 남긴다 (요약·급여 검토에서 사람이 찍은 기록과 같은 기준)
  // 계산은 워커가 직접 찍는 record_unified_attendance 와 같아야 한다 — 내림(floor) + 시설별 지각 유예.
  // 반올림이면 30초만 지나도 1분 지각이 되어 관리자 수동 출근이 사실상 항상 지각으로 찍혔다.
  const { data: graceSetting } = await sb.from('facility_attendance_settings')
    .select('late_grace_minutes,early_leave_grace_minutes').eq('facility_id', context.facilityId).maybeSingle();
  const graceMinutes = Math.max(0, Number(graceSetting?.late_grace_minutes ?? DEFAULT_LATE_GRACE_MINUTES));
  const earlyGraceMinutes = Math.max(0, Number(graceSetting?.early_leave_grace_minutes ?? DEFAULT_EARLY_LEAVE_GRACE_MINUTES));
  const startAt = new Date(`${requestedDate}T${staff.default_start_time}+09:00`);
  const endAt = new Date(`${requestedDate}T${staff.default_end_time}+09:00`); if (staff.default_end_time <= staff.default_start_time) endAt.setDate(endAt.getDate() + 1);
  const lateMinutes = Math.max(0, Math.floor((Date.now() - startAt.getTime()) / 60000) - graceMinutes);
  const earlyLeaveMinutes = Math.max(0, Math.floor((endAt.getTime() - Date.now()) / 60000) - earlyGraceMinutes);
  if (event === 'check_in') Object.assign(base, { check_in_at: now, status: lateMinutes > 0 ? 'late' : 'working', check_in_method:'ADMIN', check_in_status:'SUCCESS', late_minutes: lateMinutes });
  if (event === 'check_out') Object.assign(base, { check_out_at: now, status: 'completed', check_out_method:'ADMIN', check_out_status:'SUCCESS', early_leave_minutes: earlyLeaveMinutes });
  if (event === 'absent') Object.assign(base, { status: 'absent' });
  const query=event==='check_out'
    ? sb.from('staff_attendances').update(base).eq('id',attendance!.id)
    : sb.from('staff_attendances').upsert(base, { onConflict: 'staff_id,work_date' });
  const { error } = await query;
  if (error) throw new Error('근태를 저장하지 못했어요.');
  if(event!=='absent')await sb.from('attendance_auth_logs').insert({
    user_id:context.user.id,staff_id:staffId,facility_id:context.facilityId,target_type:'staff',
    action:event,authentication_method:'ADMIN',result:'SUCCESS',detail:'사업장 관리자 수동 처리',
  });
  if (event === 'absent') await enqueueStaffingReviewAlert(context.facilityId, staffId, `absence:${staffId}:${requestedDate}`, requestedDate, 'absent');
  revalidatePath('/timesheet'); revalidatePath('/staff'); revalidatePath('/operations'); revalidatePath('/');
}

export async function recordShiftAdminAttendanceAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const applicationId=text(form,'application_id');
  const event=text(form,'event');
  if(!applicationId||!['check_in','check_out'].includes(event))throw new Error('단기인력 근태 요청이 올바르지 않아요.');
  const {data:application}=await sb.from('shift_applications')
    .select('id,worker_id,shift_id,status,shifts!inner(facility_id,shift_date)')
    .eq('id',applicationId).eq('shifts.facility_id',context.facilityId).maybeSingle();
  if(!application||!['accepted','completed'].includes(application.status))throw new Error('이 사업장에 확정된 단기인력이 아니에요.');
  const {data:existing}=await sb.from('shift_attendances').select('id,check_in_at,check_out_at')
    .eq('application_id',applicationId).maybeSingle();
  const now=new Date().toISOString();
  let attendanceId=existing?.id??null;
  if(event==='check_in'){
    if(existing?.check_in_at)throw new Error('이미 출근 처리된 단기인력이에요.');
    const {data,error}=await sb.from('shift_attendances').insert({
      shift_id:application.shift_id,worker_id:application.worker_id,application_id:application.id,
      check_in_at:now,check_in_method:'ADMIN',check_in_status:'SUCCESS',
      manual_override_by:context.user.id,manual_override_reason:'관리자 출근 승인',approved_at:now,
    }).select('id').single();
    if(error)throw new Error('단기인력 출근을 저장하지 못했어요.');
    attendanceId=data.id;
    await sb.from('shift_applications').update({checked_in_at:now}).eq('id',application.id);
    await sb.from('shifts').update({status:'in_progress',updated_at:now}).eq('id',application.shift_id);
  }else{
    if(!existing?.check_in_at||existing.check_out_at)throw new Error('출근 기록이 없거나 이미 퇴근 처리됐어요.');
    const {error}=await sb.from('shift_attendances').update({
      check_out_at:now,check_out_method:'ADMIN',check_out_status:'SUCCESS',
      manual_override_by:context.user.id,manual_override_reason:'관리자 퇴근 승인',approved_at:now,updated_at:now,
    }).eq('id',existing.id);
    if(error)throw new Error('단기인력 퇴근을 저장하지 못했어요.');
    await sb.from('shift_applications').update({checked_out_at:now,status:'completed'}).eq('id',application.id);
    await sb.from('shifts').update({status:'completed',updated_at:now}).eq('id',application.shift_id);
  }
  await sb.from('attendance_auth_logs').insert({
    user_id:context.user.id,worker_id:application.worker_id,application_id:application.id,
    facility_id:context.facilityId,shift_attendance_id:attendanceId,target_type:'shift',
    action:event,authentication_method:'ADMIN',result:'SUCCESS',detail:'사업장 관리자 수동 처리',
  });
  revalidatePath('/timesheet');revalidatePath('/payroll');revalidatePath('/');
}

export async function addStaffLeaveAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId = text(form, 'staff_id');
  const startDate = text(form, 'start_date');
  const endDate = text(form, 'end_date') || startDate;
  // 반차는 화면에서 '오전 반차'·'오후 반차'를 한 칸으로 고른다(half_day:am|pm)
  const { type: leaveType, period: halfDayPeriod } = splitLeaveChoice(text(form, 'leave_type') || 'annual');
  const hourlyMinutes = leaveType === 'hourly' ? Number(text(form, 'hourly_minutes')) : null;
  if (!staffId || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) {
    throw new Error('휴가 날짜와 직원을 확인해 주세요.');
  }
  const args = {
    p_facility_id: context.facilityId, p_staff_id: staffId, p_leave_type: leaveType,
    p_start_date: startDate, p_end_date: endDate, p_hourly_minutes: hourlyMinutes,
    p_reason: text(form, 'reason') || null,
  };
  let { data: requestId, error } = await sb.rpc('create_approved_staff_leave_v2', { ...args, p_half_day_period: halfDayPeriod });
  // 새 함수가 아직 DB 에 없으면(PGRST202) 예전 함수로 등록한다 — 오전·오후 표시만 빠진다
  if (error?.code === 'PGRST202') ({ data: requestId, error } = await sb.rpc('create_approved_staff_leave', args));
  if (error || !requestId) throw new Error(error?.message || '휴가를 등록하지 못했어요.');
  await notifyStaffLeave(staffId, `leave.decided:${requestId}:registered`, `${leaveTypeLabel(leaveType, halfDayPeriod, '기타 휴가')}가 등록됐어요`,
    `${shortDate(startDate)}${endDate !== startDate ? `~${shortDate(endDate)}` : ''} ${leaveTypeLabel(leaveType, halfDayPeriod, '기타 휴가')}를 관리자가 등록했어요.`, 'approved');
  if (['annual','sick','other'].includes(leaveType)) {
    await enqueueStaffingReviewAlert(context.facilityId, staffId, `leave:${requestId}`, startDate, 'leave');
  }
  revalidatePath('/leave'); revalidatePath('/timesheet'); revalidatePath('/operations');
}

export async function setStaffLeaveBalanceAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId = text(form, 'staff_id');
  const yearText = text(form, 'leave_year') || todayKST().slice(0,4);
  const year = Number(yearText);
  if (!staffId || !/^\d{4}$/.test(yearText) || year < 2020 || year > 2100) throw new Error('휴가 부여 연도와 직원을 확인해 주세요.');
  // 2026-12-23(결정 1B·카드 6절): 시간으로 주면 그대로, 일수로 주면 DB 가 주 소정근로시간에 비례해(시행령 별표2) 시간으로 바꿔 저장한다
  const hoursText = text(form, 'granted_hours');
  if (text(form, 'grant_unit') === 'hours' || (hoursText && !text(form, 'granted_days'))) {
    const grantedHours = Number(hoursText);
    const minutes = Math.round(grantedHours * 60);
    if (!hoursText || !Number.isFinite(grantedHours) || grantedHours < 0 || minutes > 175200 || Math.abs(grantedHours * 60 - minutes) > 1e-6) {
      throw new Error('부여할 연차 시간을 확인해 주세요.');
    }
    const { error } = await sb.rpc('set_staff_leave_grant_minutes', {
      p_facility_id: context.facilityId, p_staff_id: staffId, p_year: year, p_granted_minutes: minutes,
    });
    if (error?.code === 'PGRST202') throw new Error('시간으로 부여하는 기능이 아직 준비되지 않았어요. 일수로 넣어 주세요.');
    if (error) throw new Error(error.message || '연차 시간을 저장하지 못했어요.');
    revalidatePath('/leave'); revalidatePath('/staff');
    return;
  }
  const daysText = text(form, 'granted_days');
  const grantedDays = Number(daysText);
  if (!daysText || !Number.isFinite(grantedDays) || grantedDays < 0 || grantedDays > 365) throw new Error('휴가 부여일수를 확인해 주세요.');
  const { error } = await sb.rpc('set_staff_leave_grant', {
    p_facility_id: context.facilityId, p_staff_id: staffId, p_year: year, p_granted_days: grantedDays,
  });
  if (error) throw new Error(error.message || '휴가 부여일수를 저장하지 못했어요.');
  revalidatePath('/leave'); revalidatePath('/staff');
}

export async function decideStaffLeaveAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const requestId = text(form, 'request_id');
  const decision = text(form, 'decision');
  if (!['approved','rejected'].includes(decision)) throw new Error('승인 여부를 확인해 주세요.');
  const adminSb = adminClient();
  const { data: request } = adminSb ? await adminSb.from('staff_leave_requests')
    .select('*').eq('id', requestId).eq('facility_id', context.facilityId).maybeSingle() : { data: null };
  const { error } = await sb.rpc('decide_staff_leave_request', { p_request_id: requestId, p_decision: decision });
  // DB 가 일부러 낸 안내(P0001: 잔여 부족·이미 처리됨 등)는 그대로 보여 준다 — 뭉뚱그리면 관리자가 무엇을 고쳐야 할지 모른다
  if (error) throw new Error(error.code === 'P0001' && error.message ? `${error.message}${error.message.includes('잔여') ? ' 연차 관리의 [연차 부여하기]에서 연차를 먼저 넣어 주세요.' : ''}` : '휴가 신청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  if (request) {
    const period = `${shortDate(request.start_date)}${request.end_date !== request.start_date ? `~${shortDate(request.end_date)}` : ''} ${leaveTypeLabel(request.leave_type, request.half_day_period, '기타 휴가')}`;
    await notifyStaffLeave(request.staff_id, `leave.decided:${request.id}:${decision}`,
      decision === 'approved' ? `${leaveTypeLabel(request.leave_type, request.half_day_period, '기타 휴가')} 신청이 승인됐어요` : `${leaveTypeLabel(request.leave_type, request.half_day_period, '기타 휴가')} 신청이 반려됐어요`,
      decision === 'approved' ? `${period} 신청이 승인됐어요.` : `${period} 신청이 반려됐어요. 관리자에게 사유를 확인해 주세요.`, decision);
  }
  if (decision === 'approved' && request && ['annual','sick','other'].includes(request.leave_type)) await enqueueStaffingReviewAlert(context.facilityId, request.staff_id, `leave:${request.id}`, request.start_date, 'leave');
  revalidatePath('/leave'); revalidatePath('/timesheet'); revalidatePath('/operations');
}

// 승인한 휴가 취소(관리자) — 사유 3개 중 하나. 잠금(근태 마감·급여 승인 달 거절)·잔여 복원·감사 로그·근무자 알림은
// DB cancel_approved_staff_leave 가 한 트랜잭션에서 한다(20261223130000). 여기서는 같은 입력 규칙으로 먼저 걸러 준다.
export async function cancelApprovedLeaveAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const requestId = text(form, 'request_id');
  const reasonCode = text(form, 'reason_code');
  const reason = text(form, 'cancel_reason');
  const startDate = text(form, 'start_date');
  if (!requestId) throw new Error('취소할 휴가를 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  const inputError = leaveCancelInputError({ reasonCode, reason, startDate, today: todayKST() });
  if (inputError) throw new Error(inputError);
  const { data, error } = await sb.rpc('cancel_approved_staff_leave', { p_request_id: requestId, p_reason_code: reasonCode, p_reason: reason || null });
  // 새 함수가 아직 DB 에 없으면(PGRST202) 안내만 — 옛 방식(잔여 직접 수정)으로 넘기지 않는다
  if (error?.code === 'PGRST202') throw new Error('승인한 휴가 취소는 아직 쓸 수 없어요. 잠시 후 다시 시도해 주세요.');
  // DB 가 일부러 낸 안내(P0001: 마감 달·급여 승인 달·이미 처리됨 등)는 그대로 보여 준다
  if (error) throw new Error(error.code === 'P0001' && error.message ? error.message : '휴가를 취소하지 못했어요. 잠시 후 다시 시도해 주세요.');
  await nudgeNotificationDispatch();
  revalidatePath('/leave'); revalidatePath('/timesheet'); revalidatePath('/operations'); revalidatePath('/payroll'); revalidatePath('/staff');
  return data;
}

// 근무자의 취소 요청 반려(관리자) — 휴가는 그대로 두고 근무자에게 알린다
export async function declineLeaveCancelRequestAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const requestId = text(form, 'request_id');
  const note = text(form, 'decline_note');
  // 화면이 본 요청 시각 — DB 가 지금 요청 시각과 대조한다(낡은 화면이 새 요청을 반려하지 않게)
  const requestedAt = text(form, 'requested_at');
  if (!requestId || !requestedAt) throw new Error('취소 요청을 찾지 못했어요. 새로고침 후 다시 시도해 주세요.');
  if (note.length > 200) throw new Error('반려 메모는 200자까지 적을 수 있어요.');
  const { error } = await sb.rpc('decline_staff_leave_cancel_request', { p_request_id: requestId, p_requested_at: requestedAt, p_note: note || null });
  if (error?.code === 'PGRST202') throw new Error('취소 요청 반려는 아직 쓸 수 없어요. 잠시 후 다시 시도해 주세요.');
  if (error) throw new Error(error.code === 'P0001' && error.message ? error.message : '취소 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  await nudgeNotificationDispatch();
  revalidatePath('/leave');
}

export async function decideEarlyCheckoutAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId = text(form, 'staff_id');
  const workDate = text(form,'work_date') || todayKST();
  const decision = text(form, 'decision');
  if (!['approved','rejected'].includes(decision)) throw new Error('승인 여부를 확인해 주세요.');
  const { data: attendance } = await sb.from('staff_attendances')
    .select('id,checkout_requested_at').eq('facility_id', context.facilityId).eq('staff_id', staffId)
    .eq('work_date', workDate).eq('status', 'checkout_pending').maybeSingle();
  if (!attendance?.checkout_requested_at) throw new Error('처리할 조기 퇴근 요청이 없어요.');
  const patch = decision === 'approved'
    ? { check_out_at: attendance.checkout_requested_at, status: 'completed', check_out_method:'ADMIN',check_out_status:'SUCCESS',approved_by:context.user.id,approved_at:new Date().toISOString(),corrected_by: context.user.id, correction_reason: '관리자 조기 퇴근 승인', updated_at: new Date().toISOString() }
    : { checkout_requested_at: null, status: 'working', corrected_by: context.user.id, correction_reason: '관리자 조기 퇴근 반려', updated_at: new Date().toISOString() };
  const { error } = await sb.from('staff_attendances').update(patch).eq('id', attendance.id);
  if (error) throw new Error('조기 퇴근 요청을 처리하지 못했어요.');
  // 결정 결과를 워커에게 알린다 — 워커 화면은 새로고침 전까지 '승인 대기 중'이라 푸시가 유일한 신호
  const { data: staffRow } = await sb.from('facility_staff').select('name, worker_id, workers(auth_user_id)').eq('id', staffId).maybeSingle();
  const authUserId = (Array.isArray(staffRow?.workers) ? staffRow?.workers[0] : staffRow?.workers)?.auth_user_id as string | undefined;
  if (authUserId) {
    await sb.from('notification_outbox').insert({
      worker_auth_user_id: authUserId, event_type: 'attendance.checkout_decided',
      // Date.now() 를 넣으면 호출할 때마다 키가 달라져 중복 방지가 아예 동작하지 않는다.
      // 요청 시각을 쓰면 같은 요청·같은 결정은 한 번만 나가고, 반려 후 재요청은 새 알림이 된다.
      dedupe_key: `attendance.checkout_decided:${attendance.id}:${decision}:${attendance.checkout_requested_at}`,
      title: decision === 'approved' ? '조기 퇴근이 승인됐어요' : '조기 퇴근 요청이 반려됐어요',
      body: decision === 'approved' ? '요청한 시각으로 퇴근이 확정됐어요. 근무시간이 반영돼요.' : '관리자가 반려했어요. 근무를 이어가고 예정 시간에 다시 퇴근을 눌러 주세요.',
      // staff_id 가 있어야 워커 앱이 이 알림을 긱 근무지/병원 중 어느 셸에 보여 줄지 가를 수 있다
      data: { url: '/workplace', kind: 'attendance.checkout_decided', decision, staff_id: staffId },
    });
    await nudgeNotificationDispatch();
  }
  revalidatePath('/timesheet'); revalidatePath('/staff'); revalidatePath('/');
}

export async function decideShiftEarlyCheckoutAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const applicationId=text(form,'application_id');
  const decision=text(form,'decision');
  if(!applicationId||!['approved','rejected'].includes(decision))throw new Error('단기 근무자 조기 퇴근 승인 정보를 확인해 주세요.');
  const {error}=await sb.rpc('decide_shift_early_checkout',{p_application_id:applicationId,p_decision:decision});
  if(error)throw new Error(error.message||'단기 근무자 조기 퇴근 요청을 처리하지 못했어요.');
  // RPC 가 notification_outbox 에 결과 알림을 넣는다. 워커 화면은 새로고침 전까지 '승인 대기 중'이라 푸시가 유일한 신호.
  await nudgeNotificationDispatch();
  revalidatePath('/timesheet');revalidatePath('/payroll');revalidatePath('/');
}

export async function createStaffInviteAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  const sb=adminClient();
  if(!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId=text(form,'staff_id');
  const {data:staff}=await sb.from('facility_staff').select('id,phone,worker_id')
    .eq('id',staffId).eq('facility_id',context.facilityId).neq('status','ended').maybeSingle();
  if(!staff) throw new Error('직원을 찾지 못했어요.');
  if(staff.worker_id) throw new Error('이미 직원 계정과 연결돼 있어요.');
  const normalized=String(staff.phone??'').replace(/\D/g,'');
  const {data:previousInvite}=await sb.from('facility_staff_invites').select('intended_worker_id')
    .eq('staff_id',staffId).not('intended_worker_id','is',null).order('created_at',{ascending:false}).limit(1).maybeSingle();
  await sb.from('facility_staff_invites').update({status:'cancelled'})
    .eq('staff_id',staffId).eq('status','pending');
  const {error}=await sb.from('facility_staff_invites').insert({
    facility_id:context.facilityId,staff_id:staffId,phone_normalized:normalized||null,
    intended_worker_id:previousInvite?.intended_worker_id??null,
    created_by:context.user.id,expires_at:new Date(Date.now()+7*86_400_000).toISOString(),
  });
  if(error) throw new Error('직원 초대를 만들지 못했어요.');
  revalidatePath('/staff');
}

// 초대 링크는 소지자 인증이라 엉뚱한 사람이 수락할 수 있다. 연결을 끊고 계좌 공유를 회수한 뒤 새 일회용 초대를 돌려준다.
export async function unlinkStaffWorkerAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  await assertNotDemoFacility(context.facilityId);
  const sb=adminClient();
  if(!sb) throw new Error('서버 설정을 확인해 주세요.');
  const staffId=text(form,'staff_id');
  const {data:staff}=await sb.from('facility_staff').select('id,worker_id,status')
    .eq('id',staffId).eq('facility_id',context.facilityId).neq('status','ended').maybeSingle();
  if(!staff) throw new Error('근무자를 찾지 못했어요.');
  if(!staff.worker_id) throw new Error('아직 연결된 계정이 없어요.');
  const {data:token,error}=await sb.rpc('admin_unlink_facility_staff_worker',{p_staff_id:staffId,p_actor:context.user.id});
  if(error||!token) throw new Error(error?.message??'연결을 해제하지 못했어요.');
  revalidatePath('/staff');revalidatePath('/timesheet');revalidatePath('/workroom');revalidatePath('/gig-pay');revalidatePath('/');
  return {staffId,inviteToken:String(token)};
}

// 단기(gig) 근무자의 급여 기준. 직원(staff)이 아니라 이력(staff_pay_rates)을 쓰지 않고 facility_staff 한 칸 그대로다(6차와 같음).
// - 단기 지급 보드: 미설정 계약의 최초 입력만(시급·일급).
// - 직원 화면 카드(gig_rate=staff_card, 7차 v3): 6차처럼 넣기·바꾸기(시급·월급·일급). 양식의 판 번호(pay_version)가 같을 때만 저장한다.
// 근태가 기록된 계약의 단가 변경은 DB(protect_worked_gig_contract_rate)가, 최저시급은 DB(guard_year_aware_minimum_wage)가 막고 그 문구를 그대로 보인다.
async function setGigRate(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  if(!context.canViewPayroll)throw new Error('급여 관리 권한이 없어요.');
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const card=text(form,'gig_rate')==='staff_card';
  const basis=text(form,'pay_basis'),rate=text(form,'pay_rate');
  if(!(card?['hourly','daily','monthly']:['hourly','daily']).includes(basis)||!/^\d+$/.test(rate)||Number(rate)<=0||Number(rate)>2147483647)throw new Error('계산 방식과 금액을 확인해 주세요.');
  const version=text(form,'pay_version');
  if((card||form.has('pay_version'))&&!/^\d+$/.test(version))throw new Error('화면을 다시 열어 주세요.');
  let query=sb.from('facility_staff').update({pay_basis:basis,pay_rate:Number(rate),updated_at:new Date().toISOString()})
    .eq('facility_id',context.facilityId).eq('id',text(form,'staff_id')).eq('worker_kind','gig')
    .neq('status','ended');
  if(!card)query=query.is('pay_rate',null);
  if(version)query=query.eq('pay_version',version);
  const {data,error}=await query.select('id').maybeSingle();
  if(error||!data)throw new Error(error?.code==='P0001'?error.message:'급여 기준이 바뀌었어요. 화면을 다시 열어 주세요.');
  revalidatePath('/gig-pay');revalidatePath('/staff');
}

const STAFF_PAY_STALE='STALE:';

export async function setStaffPayAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  if(!context.canViewPayroll)throw new Error('급여 관리 권한이 없어요.');
  const staffId=text(form,'staff_id'),version=text(form,'pay_version');
  const basis=text(form,'pay_basis'),rate=text(form,'pay_rate');
  const start=text(form,'effective_from'),until=text(form,'until');
  const checked=(name:string)=>['on','true','1'].includes(text(form,name));
  const fromStart=checked('from_start');
  // 조각 3f: pay_version 은 이력 조회가 준 양식 번호(미달 정정 양식은 2^32 이상)다. 자르지 않고 그대로 보낸다.
  if(!staffId||!/^\d+$/.test(version)||!Number.isSafeInteger(Number(version)))throw new Error(`${STAFF_PAY_STALE}급여 기준을 새로 불러온 뒤 다시 저장해 주세요.`);
  if(!['hourly','daily','monthly'].includes(basis)||!/^\d+$/.test(rate)||Number(rate)<=0||Number(rate)>2147483647)throw new Error('급여 계산 방식과 금액을 확인해 주세요.');
  if((start&&!validDate(start))||(until&&(!validDate(until)||!start||until<start))||(fromStart&&(start||until)))throw new Error('적용일과 정정 끝 날짜를 확인해 주세요.');
  const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const {data,error}=await sb.rpc('set_staff_pay_rate',{
    p_facility_id:context.facilityId,p_staff_id:staffId,p_pay_basis:basis,p_pay_rate:Number(rate),
    p_effective_from:start||null,p_expected_version:Number(version),p_reason:text(form,'reason')||null,
    p_confirm_decrease:checked('confirm_decrease'),p_confirm_initial:checked('confirm_initial'),
    p_from_start:fromStart,p_until:until||null,
  });
  if(error)throw new Error(error.code==='P0001'?error.message:'단가를 저장하지 못했어요. 다시 불러와 주세요.');
  if(data?.saved===false&&data.needs_confirm_initial){
    const impact=data.affected;
    const amount=impact.amount==null?'':` · ${impact.amount.toLocaleString('ko-KR')}원`;
    return {ok:false,needsConfirmInitial:true,error:`${data.message} ${impact.dates.join(', ')} · ${impact.count}건${amount}`};
  }
  // 조각 3e는 하한 미달·STALE을 P0001 예외로 던지며, 비정상 saved:false 응답도 저장 실패로 차단한다.
  if(data?.saved===false){
    const message=typeof data.message==='string'&&data.message.trim()?data.message.trim():'단가를 저장하지 못했어요. 화면을 다시 열어 주세요.';
    throw new Error(message);
  }
  if(data?.saved!==true||data.staff_id!==staffId)throw new Error('저장 결과를 확인하지 못했어요. 다시 불러와 주세요.');
  revalidatePath('/staff');revalidatePath('/payroll');
  return {ok:true,message:String(data.message)};
}

// 계좌 양식은 급여·계약 칸을 보내지 않는다. 연결된 직원의 계좌는 본인이 관리한다.
export async function setStaffBankAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  if(!context.canViewPayroll)throw new Error('급여 관리 권한이 없어요.');
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const bank=text(form,'bank_name'),last4=text(form,'account_last4');
  if(!form.has('bank_name')||!form.has('account_last4')||bank.length>40||Boolean(bank)!==Boolean(last4)||last4&&!/^\d{4}$/.test(last4)){
    throw new Error('지급 은행과 계좌 끝 4자리를 함께 입력하거나 모두 비워 주세요.');
  }
  const {data,error}=await sb.from('facility_staff').update({bank_name:bank||null,account_last4:last4||null,updated_at:new Date().toISOString()})
    .eq('id',text(form,'staff_id')).eq('facility_id',context.facilityId).is('worker_id',null).neq('status','ended')
    .select('id').maybeSingle();
  if(error||!data)throw new Error('계좌를 저장하지 못했어요. 직원 연결 상태를 다시 확인해 주세요.');
  revalidatePath('/staff');revalidatePath('/payroll');
}

export async function endGigStaffAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  await assertNotDemoFacility(context.facilityId);
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const staffId=text(form,'staff_id');
  const {data:staff}=await sb.from('facility_staff').select('id,name,status,worker_kind').eq('id',staffId).eq('facility_id',context.facilityId).maybeSingle();
  if(!isGigStaff(staff))throw new Error('단기·긱 근무자만 종료할 수 있어요. 직원은 직원 관리에서 퇴사 처리해 주세요.');
  if(!staff||staff.status==='ended')throw new Error('이미 종료됐거나 찾을 수 없는 근무자예요.');
  const {count,error:attendanceError}=await sb.from('staff_attendances').select('id',{count:'exact',head:true})
    .eq('staff_id',staffId).in('status',['working','late','checkout_pending']);
  if(attendanceError)throw new Error('진행 중인 근태를 확인하지 못했어요.');
  if((count??0)>0)throw new Error('출근 중이거나 조기 퇴근 승인 대기인 기록을 먼저 확정해 주세요.');
  const now=new Date().toISOString();
  const {error}=await sb.from('facility_staff').update({status:'ended',updated_at:now})
    .eq('id',staffId).eq('facility_id',context.facilityId).neq('status','ended');
  if(error)throw new Error('근무 종료를 저장하지 못했어요.');
  await sb.from('facility_staff_invites').update({status:'cancelled'})
    .eq('staff_id',staffId).eq('status','pending');
  revalidatePath('/staff');revalidatePath('/timesheet');revalidatePath('/workroom');revalidatePath('/gig-pay');revalidatePath('/');
}

// 직원 기본 정보 수정 — 이름·직종·부서·근무시간·휴게시간·근무요일·요일별 시간·입사일. 급여 기준은 setStaffPayAction 이 따로 맡는다.
export async function updateClinicStaffAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const staffId=text(form,'staff_id');
  const name=text(form,'name');
  const role=text(form,'role');
  const phone=text(form,'phone')||null;
  const start=text(form,'default_start_time');
  const end=text(form,'default_end_time');
  const hireDate=text(form,'contract_start')||null;
  // 휴게시간 칸이 없는 옛 화면에서 저장하면 건드리지 않는다
  const breakRaw=text(form,'default_break_minutes');
  const breakMinutes=breakRaw===''?null:Number(breakRaw);
  if(breakMinutes!==null&&(!Number.isInteger(breakMinutes)||breakMinutes<0||breakMinutes>720))throw new Error('휴게시간을 확인해 주세요.');
  const timeOk=(value:string)=>/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
  const [{data:staff},{data:facility}]=await Promise.all([
    sb.from('facility_staff').select('id,status,worker_kind,engagement_type,contract_end').eq('id',staffId).eq('facility_id',context.facilityId).maybeSingle(),
    sb.from('facilities').select('facility_type').eq('id',context.facilityId).maybeSingle(),
  ]);
  if(!staff||staff.status==='ended')throw new Error('수정할 직원을 찾지 못했어요.');
  if(isGigStaff(staff))throw new Error('단기·긱 근무자는 근무 일정에서 수정해 주세요.');
  if(!name||name.length>40||!STAFF_ROLE_KEYS.includes(role))throw new Error('직원 이름과 직종을 확인해 주세요.');
  if(facility?.facility_type==='pharmacy'&&!['pharmacist','pharmacy_staff','admin','other'].includes(role)){
    throw new Error('약국 직원은 약사·약국 전산/사무직·관리 직종으로 등록해 주세요.');
  }
  if(!timeOk(start)||!timeOk(end))throw new Error('기본 출근·퇴근 시간을 확인해 주세요.');
  if(phone&&phone.replace(/\D/g,'').length<10)throw new Error('휴대전화 번호를 정확히 입력해 주세요.');
  if(hireDate&&(!validDate(hireDate)||(staff.contract_end&&hireDate>staff.contract_end)))throw new Error('입사일을 확인해 주세요.');
  const workWeekdays=[...new Set(form.getAll('work_weekdays').map(Number).filter((day)=>Number.isInteger(day)&&day>=1&&day<=7))].sort();
  if(!workWeekdays.length)throw new Error('근무요일을 하나 이상 선택해 주세요.');
  const weekdayHours=parseWeekdayHours(form,workWeekdays);
  const patch:Record<string,unknown>={
    name,role,phone,department:text(form,'department')||null,
    default_start_time:start,default_end_time:end,work_weekdays:workWeekdays,weekday_hours:weekdayHours,
    updated_at:new Date().toISOString(),
  };
  // 기간제·임시 계약의 시작일은 계약 조건이라 여기서 바꾸지 않는다. 상시 직원만 입사일로 쓴다(연차 계산 기준).
  if(staff.engagement_type==='regular')patch.contract_start=hireDate;
  if(breakMinutes!==null)patch.default_break_minutes=breakMinutes;
  const {error}=await sb.from('facility_staff').update(patch).eq('id',staffId).eq('facility_id',context.facilityId).neq('status','ended');
  if(error)throw new Error(error.code==='P0001'?error.message:'직원 정보를 저장하지 못했어요.');
  revalidatePath('/staff');revalidatePath('/timesheet');revalidatePath('/leave');revalidatePath('/payroll');revalidatePath('/');
}

// 직원 퇴사 처리 — 기록(근태·급여·휴가)은 남기고 목록·출퇴근·워크룸에서만 뺀다. 되돌리려면 다시 등록한다.
export async function retireClinicStaffAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);
  await assertNotDemoFacility(context.facilityId);
  const sb=adminClient();
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const staffId=text(form,'staff_id');
  const lastDay=text(form,'last_day')||todayKST();
  if(text(form,'confirm_name')===''||!validDate(lastDay)||lastDay>todayKST())throw new Error('직원 이름과 마지막 근무일(오늘 또는 지난 날짜)을 확인해 주세요.');
  const {data:staff}=await sb.from('facility_staff').select('id,name,status,worker_kind,contract_start,contract_end').eq('id',staffId).eq('facility_id',context.facilityId).maybeSingle();
  if(!staff||staff.status==='ended')throw new Error('이미 퇴사 처리됐거나 찾을 수 없는 직원이에요.');
  if(isGigStaff(staff))throw new Error('단기·긱 근무자는 근무 종료로 처리해 주세요.');
  if(text(form,'confirm_name')!==staff.name)throw new Error('확인용 이름이 직원 이름과 달라요. 정확히 입력해 주세요.');
  if(staff.contract_start&&lastDay<staff.contract_start)throw new Error('마지막 근무일이 입사일보다 빨라요.');
  const {count,error:attendanceError}=await sb.from('staff_attendances').select('id',{count:'exact',head:true})
    .eq('staff_id',staffId).in('status',['working','late','checkout_pending']);
  if(attendanceError)throw new Error('진행 중인 근태를 확인하지 못했어요.');
  if((count??0)>0)throw new Error('출근 중이거나 조기 퇴근 승인 대기인 기록을 먼저 확정해 주세요.');
  const now=new Date().toISOString();
  const {error}=await sb.from('facility_staff').update({
    status:'ended',updated_at:now,
    // 급여 화면이 마지막 달을 '기간 중 종료'로 표시하도록 종료일을 남긴다
    contract_end:staff.contract_end&&staff.contract_end<lastDay?staff.contract_end:lastDay,
  }).eq('id',staffId).eq('facility_id',context.facilityId).neq('status','ended');
  if(error)throw new Error(error.code==='P0001'?error.message:'퇴사 처리를 저장하지 못했어요.');
  await sb.from('facility_staff_invites').update({status:'cancelled'}).eq('staff_id',staffId).eq('status','pending');
  // 답을 기다리는 휴가 신청은 더 처리할 수 없으니 닫아 둔다
  await sb.from('staff_leave_requests').update({status:'rejected',decided_by:context.user.id,decided_at:now,updated_at:now})
    .eq('staff_id',staffId).eq('facility_id',context.facilityId).eq('status','pending');
  revalidatePath('/staff');revalidatePath('/timesheet');revalidatePath('/leave');revalidatePath('/payroll');revalidatePath('/workroom');revalidatePath('/');
}

export type WorkforceActionKind='add_staff'|'attendance'|'shift_attendance'|'add_leave'|'set_balance'|'decide_leave'|'cancel_leave'|'decline_leave_cancel'|'early_checkout'|'shift_early_checkout'|'rotate_qr'|'convert_worker'|'create_invite'|'unlink_worker'|'set_staff_pay'|'set_staff_bank'|'end_staff'|'update_staff'|'retire_staff';
export async function runWorkforceAction(kind:WorkforceActionKind,form:FormData):Promise<{ok:boolean;error?:string;data?:unknown}>{
  try{
    const actions:Record<Exclude<WorkforceActionKind,'set_staff_pay'>,(data:FormData)=>Promise<unknown>>={
      add_staff:addClinicStaffAction,attendance:recordStaffAttendanceAction,shift_attendance:recordShiftAdminAttendanceAction,add_leave:addStaffLeaveAction,
      set_balance:setStaffLeaveBalanceAction,decide_leave:decideStaffLeaveAction,
      cancel_leave:cancelApprovedLeaveAction,decline_leave_cancel:declineLeaveCancelRequestAction,
      early_checkout:decideEarlyCheckoutAction,shift_early_checkout:decideShiftEarlyCheckoutAction,rotate_qr:async()=>rotateFacilityAttendanceQrAction(),
      convert_worker:convertMatchedWorkerToStaffAction,create_invite:createStaffInviteAction,unlink_worker:unlinkStaffWorkerAction,set_staff_bank:setStaffBankAction,end_staff:endGigStaffAction,update_staff:updateClinicStaffAction,retire_staff:retireClinicStaffAction,
    };
    // 단기 보드·직원 화면 단기 카드에는 적용일·계좌 입력이 없다. DB에서도 단기(gig) 계약으로 한정한다.
    if(kind==='set_staff_pay'&&!['bank_name','account_last4','effective_from','until','from_start','reason'].some(k=>form.has(k))){
      await setGigRate(form);
      return {ok:true};
    }
    if(kind==='set_staff_pay'){
      try{
        const result=await setStaffPayAction(form);
        return result.ok?{ok:true,data:result}:{ok:false,error:result.error,data:result};
      }catch(error){
        // 조각 3f 의 STALE(다른 화면 저장·정정 거절 뒤의 옛 양식)은 새로 열기 전까지 같은 양식을 다시 낼 수 없다.
        // 화면이 버튼을 잠그도록 표식을 붙인다. 하한 미달 거절은 같은 양식의 오타 정정이 허용되므로 표식이 없다.
        const message=error instanceof Error?error.message:'';
        if(message.startsWith(STAFF_PAY_STALE))return {ok:false,error:message.slice(STAFF_PAY_STALE.length).trim()||'화면을 다시 열어 주세요.',data:{stale:true}};
        throw error;
      }
    }
    const data=await actions[kind](form);
    return {ok:true,data};
  }catch(error){
    return {ok:false,error:error instanceof Error?error.message:'처리하지 못했어요. 다시 시도해 주세요.'};
  }
}

export async function rotateFacilityAttendanceQrAction() {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const { error } = await sb.from('facility_attendance_qr').upsert({
    facility_id: context.facilityId, token: crypto.randomUUID(), is_active: true,
    rotated_at: new Date().toISOString(), rotated_by: context.user.id,
  }, { onConflict: 'facility_id' });
  if (error) throw new Error('사업장 QR을 갱신하지 못했어요.');
  revalidatePath('/attendance-qr');
}

export async function convertMatchedWorkerToStaffAction(form: FormData) {
  const context = await requireAdminContext(['owner','operator','super']);
  const sb = adminClient();
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  const workerId = text(form, 'worker_id');
  // 이 병원과 실제 매칭(수락/완료) 이력이 있는 워커만 전환 가능.
  // 임의 worker_id로 남의 PII 조회·무단 고용레코드 생성(IDOR)을 서버에서 차단한다.
  const { data: match } = await sb.from('shift_applications')
    .select('id,shift_id, shifts!inner(facility_id,hourly_wage)')
    .eq('worker_id', workerId)
    .eq('shifts.facility_id', context.facilityId)
    .in('status', ['accepted', 'completed'])
    .limit(1)
    .maybeSingle();
  if (!match) throw new Error('우리 사업장에서 근무한 이력이 있는 근무자만 직원으로 전환할 수 있어요.');
  const { data: worker } = await sb.from('workers').select('id,name,phone,role')
    .eq('id', workerId).is('deleted_at', null).maybeSingle();
  if (!worker) throw new Error('전환할 지원자 정보를 찾지 못했어요.');
  const shift = Array.isArray((match as any).shifts) ? (match as any).shifts[0] : (match as any).shifts;
  const { data: existing } = await sb.from('facility_staff').select('id,pay_basis,pay_rate')
    .eq('facility_id', context.facilityId).eq('worker_id', worker.id).neq('status','ended').maybeSingle();
  if (existing) {
    await sb.from('facility_staff').update({
      pay_basis:existing.pay_basis??'hourly',
      pay_rate:existing.pay_rate??(Number(shift?.hourly_wage)||null),
      updated_at:new Date().toISOString(),
    }).eq('id',existing.id).eq('facility_id',context.facilityId);
    revalidatePath('/staff'); revalidatePath('/payroll');
    return { staffId: existing.id, inviteToken: null };
  }
  // 같은 사람을 두 번 전환하지 않는다. 전화번호가 아니라 이미 알고 있는 워커 계정 ID로 지정 초대를 찾는다.
  const normalizedPhone = String(worker.phone ?? '').replace(/\D/g, '');
  const { data: pendingInvite } = await sb.from('facility_staff_invites').select('staff_id,token')
    .eq('facility_id', context.facilityId).eq('intended_worker_id', worker.id).eq('status','pending')
    .gt('expires_at', new Date().toISOString()).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if (pendingInvite) {
    const {data:pendingRow}=await sb.from('facility_staff').select('id').eq('id',pendingInvite.staff_id)
      .eq('facility_id',context.facilityId).eq('source','atman').is('worker_id',null).neq('status','ended').maybeSingle();
    if(pendingRow)return {staffId:pendingRow.id,inviteToken:pendingInvite.token as string};
  }
  await requireStaffCapacity(sb, context.facilityId);
  const role = ['rn','na','pharmacist','pharmacy_staff','dental_hygienist','care_worker'].includes(worker.role) ? worker.role : 'other';
  // 계정·계좌 연결은 워커 본인이 초대를 수락할 때만 이루어진다 (긱 초대와 같은 원칙). 전화번호는 관리자 메모.
  const { data: created, error } = await sb.from('facility_staff').insert({
    facility_id: context.facilityId, worker_id: null, name: worker.name,
    phone: worker.phone ?? null, role, source: 'atman', engagement_type: 'temporary',
    default_start_time: text(form, 'default_start_time') || '09:00',
    default_end_time: text(form, 'default_end_time') || '18:00',
    default_break_minutes: 60, pay_basis: 'hourly', pay_rate: Number(shift?.hourly_wage) || null,
    created_by: context.user.id,
  }).select('id').single();
  if (error || !created) throw new Error(error?.code === 'P0001' && String(error.message).includes('관리 인원') ? String(error.message) : '직원으로 전환하지 못했어요.');
  const { data: invite, error: inviteError } = await sb.from('facility_staff_invites').insert({
    facility_id: context.facilityId, staff_id: created.id, phone_normalized: normalizedPhone || null,
    intended_worker_id: worker.id, created_by: context.user.id,
  }).select('token').single();
  if (inviteError || !invite?.token) throw new Error('직원은 등록됐지만 초대 링크를 만들지 못했어요. 직원 목록에서 다시 발급해 주세요.');
  revalidatePath('/staff'); revalidatePath('/timesheet');
  return { staffId: created.id as string, inviteToken: invite.token as string };
}
