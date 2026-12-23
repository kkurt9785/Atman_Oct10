import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { todayKST } from '../date';
import { readAllRows } from './read-all-rows';
import { getStaffWageMonth } from './payroll';

export type ShiftTemplateRow = {
  id: string;
  name: string;
  requiredRole: 'rn' | 'na' | 'dental_hygienist' | 'pharmacist' | 'pharmacy_staff' | 'any';
  weekdays: number[];
  startTime: string;
  endTime: string;
  hourlyWage: number;
  description: string;
  department: string | null;
  requiredHeadcount: number;
};

export type OperationsSummary = {
  monthEstimatedCost: number;
  openShiftCount: number;
  urgentUnfilledCount: number;
  expiringCredentialCount: number;
  pendingWageCount: number;
  /** 지급 대기가 있는 가장 이른 달(YYYY-MM) — 홈 카드가 그 달의 급여 화면으로 바로 연다 */
  pendingWageMonth: string | null;
  /** 그 달의 대기 건이 공고 지원 인력(shift)인지 직원 급여(staff)인지 — 급여 화면을 그 탭으로 연다 */
  pendingWageTab: 'shift' | 'staff' | null;
};

export type OperationsAlert = {
  shiftId: string | null;
  staffId: string | null;
  personName: string;
  employment: 'shift' | 'staff';
  kind: 'unfilled' | 'no_show';
  replacementEligible: boolean;
  shiftDate: string;
  startTime: string;
  department: string | null;
};

export type CoverageDay = {
  date: string;
  planned: number;
  filled: number;
  recruiting: number;
  scheduleGap: number;
};

export type WorkforceRecommendation = {
  key: string;
  requirementId: string;
  requirementName: string;
  date: string;
  startTime: string;
  endTime: string;
  role: ShiftTemplateRow['requiredRole'];
  department: string | null;
  shortage: number;
  scheduled: number;
  required: number;
  leaveCount: number;
  absentCount: number;
  candidateCount: number;
  candidateNames: string[];
  reason: string;
};

export type StaffingRequirementRow = {
  id: string;
  name: string;
  department: string | null;
  requiredRole: ShiftTemplateRow['requiredRole'];
  weekdays: number[];
  startTime: string;
  endTime: string;
  requiredHeadcount: number;
  replacementHourlyWage: number;
  replacementDescription: string;
};

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function lastDayOfMonth(date: string) {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export async function getShiftTemplates(): Promise<ShiftTemplateRow[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const { data } = await sb.from('shift_templates')
    .select('id,name,required_role,weekdays,start_time,end_time,hourly_wage,description,department,required_headcount')
    .eq('facility_id', facilityId).eq('is_active', true).order('created_at', { ascending: false });
  return ((data ?? []) as any[]).map((row) => ({
    id: row.id, name: row.name, requiredRole: row.required_role, weekdays: row.weekdays ?? [],
    startTime: row.start_time, endTime: row.end_time, hourlyWage: row.hourly_wage,
    description: row.description, department: row.department ?? null, requiredHeadcount: row.required_headcount ?? 1,
  }));
}

export async function getStaffingRequirements(): Promise<StaffingRequirementRow[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const { data } = await sb.from('staffing_requirements')
    .select('id,name,department,required_role,weekdays,start_time,end_time,required_headcount,replacement_hourly_wage,replacement_description')
    .eq('facility_id', facilityId).eq('is_active', true).order('department').order('start_time');
  return ((data ?? []) as any[]).map((row) => ({
    id: row.id, name: row.name, department: row.department ?? null, requiredRole: row.required_role,
    weekdays: row.weekdays ?? [], startTime: row.start_time, endTime: row.end_time,
    requiredHeadcount: Number(row.required_headcount ?? 1), replacementHourlyWage: Number(row.replacement_hourly_wage),
    replacementDescription: row.replacement_description,
  }));
}

export async function getOperationsAlerts(): Promise<OperationsAlert[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const now = new Date();
  const today = todayKST(now);
  const alertStart = addDays(today, -1);
  const urgentEnd = addDays(today, 2);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  const [shiftResult, staffResult, staffAttendanceResult, leaveResult, graceResult] = await Promise.all([
    sb.from('shifts').select('id,shift_date,start_time,end_time,is_overnight,department,status,is_replacement')
    .eq('facility_id', facilityId).gte('shift_date', alertStart).lte('shift_date', urgentEnd)
    .in('status', ['open','matched']).order('shift_date').order('start_time'),
    sb.from('facility_staff').select('id,name,department,work_weekdays,default_start_time,contract_start,contract_end,status,worker_id')
      .eq('facility_id', facilityId).eq('status', 'active'),
    sb.from('staff_attendances').select('staff_id,check_in_at,status').eq('facility_id', facilityId).eq('work_date', today),
    sb.from('staff_leave_requests').select('staff_id').eq('facility_id', facilityId).eq('status', 'approved')
      .lte('start_date', today).gte('end_date', today),
    // 직원 미출근 경고는 시설의 지각 유예를 지난 뒤에만 — 긱 운영보드(lib/db/gig-operations.ts)와 같은 기준
    sb.from('facility_attendance_settings').select('late_grace_minutes').eq('facility_id', facilityId).maybeSingle(),
  ]);
  const staffNoShowMinutes = Math.max(5, Number(graceResult.data?.late_grace_minutes ?? 20));
  const baseError=[shiftResult.error,staffResult.error,staffAttendanceResult.error,leaveResult.error].find(Boolean);
  if(baseError)throw new Error(`오늘 운영 알림을 불러오지 못했어요: ${baseError.message}`);
  const shifts=shiftResult.data;
  const staff=staffResult.data;
  const staffAttendances=staffAttendanceResult.data;
  const leaves=leaveResult.data;
  const ids = (shifts ?? []).map((row: any) => row.id);
  const [applicationResult,attendanceResult] = await Promise.all([
    ids.length ? sb.from('shift_applications').select('shift_id,status,workers(name)').in('shift_id', ids).in('status', ['invited','applied','accepted']) : Promise.resolve({ data: [] }),
    ids.length ? sb.from('shift_attendances').select('shift_id,check_in_at').in('shift_id', ids).not('check_in_at', 'is', null) : Promise.resolve({ data: [] }),
  ]);
  if('error' in applicationResult&&applicationResult.error)throw new Error(`공고 지원 현황을 불러오지 못했어요: ${applicationResult.error.message}`);
  if('error' in attendanceResult&&attendanceResult.error)throw new Error(`근무 출근 현황을 불러오지 못했어요: ${attendanceResult.error.message}`);
  const apps=applicationResult.data;
  const attendances=attendanceResult.data;
  const appByShift = new Set((apps ?? []).filter((row: any) => row.status !== 'invited').map((row: any) => row.shift_id));
  // 결원 요청을 보내 놓고 답을 기다리는 근무는 '지원자 없음'이 아니라 '응답 대기'로 보여 준다
  const invitedByShift = new Map<string, number>();
  for (const row of (apps ?? []) as any[]) if (row.status === 'invited') invitedByShift.set(row.shift_id, (invitedByShift.get(row.shift_id) ?? 0) + 1);
  const checkedIn = new Set((attendances ?? []).map((row: any) => row.shift_id));
  const acceptedWorkerName = new Map((apps ?? []).filter((row: any) => row.status === 'accepted').map((row: any) => {
    const worker = Array.isArray(row.workers) ? row.workers[0] : row.workers;
    return [row.shift_id, worker?.name ?? '확정 근무자'];
  }));
  // 출근했거나 관리자가 결근·휴가로 처리한 직원은 '미출근' 알림 대상이 아니다 (이중 카운트 방지)
  const staffCheckedIn = new Set((staffAttendances ?? []).filter((row: any) => row.check_in_at || ['absent','leave'].includes(row.status)).map((row: any) => row.staff_id));
  const staffAlreadyResolved = new Set((staffAttendances ?? [])
    .filter((row: any) => ['absent','leave','completed','checkout_pending'].includes(row.status))
    .map((row: any) => row.staff_id));
  const staffOnLeave = new Set((leaves ?? []).map((row: any) => row.staff_id));
  const nowMs = now.getTime();
  const alerts: OperationsAlert[] = [];
  for (const shift of shifts as any[]) {
    if (shift.shift_date < today && !shift.is_overnight) continue;
    const startMs = Date.parse(`${shift.shift_date}T${shift.start_time}+09:00`);
    if (shift.status === 'open' && startMs >= nowMs && !appByShift.has(shift.id)) {
      alerts.push({ shiftId: shift.id, staffId: null, personName: invitedByShift.get(shift.id) ? `요청 ${invitedByShift.get(shift.id)}명 응답 대기` : '지원자 없음', employment: 'shift', kind: 'unfilled', replacementEligible: false, shiftDate: shift.shift_date, startTime: shift.start_time, department: shift.department ?? null });
      continue;
    }
    if (shift.status === 'matched' && !checkedIn.has(shift.id) && nowMs >= startMs + 5 * 60_000) {
      alerts.push({ shiftId: shift.id, staffId: null, personName: acceptedWorkerName.get(shift.id) ?? '확정 근무자', employment: 'shift', kind: 'no_show', replacementEligible: nowMs >= startMs + 30 * 60_000, shiftDate: shift.shift_date, startTime: shift.start_time, department: shift.department ?? null });
    }
  }
  for (const person of (staff ?? []) as any[]) {
    if (staffOnLeave.has(person.id) || staffCheckedIn.has(person.id) || staffAlreadyResolved.has(person.id)) continue;
    // 깎기11 ⑦(사용자 12/23 승인): 초대를 아직 수락하지 않은 직원(worker_id 없음)은 출근할 수 없으니 미출근 경고에서 뺀다 — 단기 사업장의 '초대 대기'와 같은 기준
    if (!person.worker_id) continue;
    if ((person.contract_start && person.contract_start > today) || (person.contract_end && person.contract_end < today)) continue;
    const workdays = Array.isArray(person.work_weekdays) && person.work_weekdays.length ? person.work_weekdays : [1, 2, 3, 4, 5];
    if (!workdays.includes(weekday)) continue;
    const startTime = String(person.default_start_time ?? '09:00:00');
    const startMs = Date.parse(`${today}T${startTime}+09:00`);
    if (nowMs >= startMs + staffNoShowMinutes * 60_000) {
      alerts.push({ shiftId: null, staffId: person.id, personName: person.name ?? '직원', employment: 'staff', kind: 'no_show', replacementEligible: false, shiftDate: today, startTime, department: person.department ?? null });
    }
  }
  alerts.sort((a, b) => a.shiftDate.localeCompare(b.shiftDate) || a.startTime.localeCompare(b.startTime) || a.personName.localeCompare(b.personName, 'ko'));
  return alerts;
}

/**
 * 반복 근무표와 실제 시프트를 함께 비교한다.
 * scheduleGap은 아직 공고조차 생성되지 않은 인원, recruiting은 생성됐지만
 * 워커가 확정되지 않은 인원이다. 두 상태를 섞지 않아 관리자가 다음 행동을
 * 한 번에 판단할 수 있게 한다.
 */
export async function getWorkforceCoverage(days = 7): Promise<CoverageDay[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const today = todayKST();
  const end = addDays(today, Math.max(1, days) - 1);
  const [{ data: templates, error: templateError }, { data: shifts, error: shiftError }] = await Promise.all([
    sb.from('shift_templates').select('id,weekdays,required_headcount').eq('facility_id', facilityId).eq('is_active', true),
    sb.from('shifts').select('id,template_id,shift_date,status').eq('facility_id', facilityId)
      .gte('shift_date', today).lte('shift_date', end).neq('status', 'cancelled'),
  ]);
  if (templateError || shiftError || (templates?.length ?? 0) >= 1000 || (shifts?.length ?? 0) >= 1000) throw new Error('근무표 전체를 확인하지 못했어요. 다시 불러와 주세요.');
  const rows = (shifts ?? []) as any[];
  return Array.from({ length: Math.max(1, days) }, (_, index) => {
    const date = addDays(today, index);
    // 달력 날짜 자체의 요일 — 서버 타임존과 무관하게 UTC로 고정 (생성 액션의 getUTCDay 규약과 동일)
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    const dueTemplates = ((templates ?? []) as any[]).filter((template) => (template.weekdays ?? []).includes(weekday));
    const expected = dueTemplates.reduce((sum, template) => sum + Number(template.required_headcount ?? 1), 0);
    const dayShifts = rows.filter((shift) => shift.shift_date === date);
    const generatedTemplateShifts = dayShifts.filter((shift) => shift.template_id && dueTemplates.some((template) => template.id === shift.template_id)).length;
    const recruiting = dayShifts.filter((shift) => shift.status === 'open').length;
    const filled = dayShifts.filter((shift) => ['matched', 'in_progress', 'completed'].includes(shift.status)).length;
    return {
      date,
      planned: Math.max(expected, dayShifts.length),
      filled,
      recruiting,
      scheduleGap: Math.max(0, expected - generatedTemplateShifts),
    };
  });
}

/**
 * 설명 가능한 규칙 기반 충원 추천이다. 시설이 고정한 최소 필요 인원에서
 * 근무 예정 고정 직원과 확정 단기 인력을 더하고 휴가·결근을 제외한다. 후보는 같은
 * 직군의 활성 인력풀 중 같은 날 확정 근무가 없는 워커를 최근 근무순으로 제시한다.
 */
export async function getWorkforceRecommendations(days = 7): Promise<WorkforceRecommendation[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];
  const today = todayKST();
  const end = addDays(today, Math.max(1, days) - 1);
  const [{ data: requirements, error: requirementError }, { data: shifts, error: shiftError }, { data: staff, error: staffError }, { data: leaves, error: leaveError }, { data: attendances, error: attendanceError }, { data: pool, error: poolError }] = await Promise.all([
    sb.from('staffing_requirements').select('id,name,required_role,weekdays,start_time,end_time,department,required_headcount').eq('facility_id', facilityId).eq('is_active', true),
    sb.from('shifts').select('id,shift_date,start_time,end_time,required_role,department,status').eq('facility_id', facilityId).gte('shift_date', today).lte('shift_date', end).neq('status', 'cancelled'),
    sb.from('facility_staff').select('id,role,department,work_weekdays,default_start_time,default_end_time,contract_start,contract_end,status').eq('facility_id', facilityId).neq('status', 'ended'),
    sb.from('staff_leave_requests').select('staff_id,start_date,end_date,leave_type,status').eq('facility_id', facilityId).eq('status', 'approved').in('leave_type', ['annual','sick','other']).lte('start_date', end).gte('end_date', today),
    sb.from('staff_attendances').select('staff_id,work_date,status').eq('facility_id', facilityId).gte('work_date', today).lte('work_date', end).eq('status', 'absent'),
    sb.from('facility_worker_pool').select('worker_id,completed_shift_count,last_worked_at').eq('facility_id', facilityId).eq('status', 'active'),
  ]);
  if ([requirementError,shiftError,staffError,leaveError,attendanceError,poolError].some(Boolean)
    || [requirements,shifts,staff,leaves,attendances,pool].some((rows)=>(rows?.length??0)>=1000)) throw new Error('부서별 인력 현황 전체를 확인하지 못했어요. 다시 불러와 주세요.');
  const workerIds = (pool ?? []).map((row: any) => row.worker_id);
  const [{ data: workers, error: workersError }, { data: busyShifts, error: busyShiftsError }] = await Promise.all([
    workerIds.length ? sb.from('workers').select('id,name,role').in('id', workerIds).eq('verification_status', 'approved').is('deleted_at', null) : Promise.resolve({ data: [], error: null }),
    sb.from('shifts').select('id,shift_date,start_time,end_time').gte('shift_date', addDays(today, -1)).lte('shift_date', end).in('status', ['matched','in_progress']),
  ]);
  if (workersError || busyShiftsError || (workers?.length??0)>=1000 || (busyShifts?.length??0)>=1000) throw new Error('충원 후보와 확정 근무를 모두 확인하지 못했어요.');
  const busyShiftIds = (busyShifts ?? []).map((row: any) => row.id);
  const { data: busyApplications, error: busyApplicationsError } = busyShiftIds.length
    ? await sb.from('shift_applications').select('worker_id,shift_id').in('shift_id', busyShiftIds).eq('status', 'accepted')
    : { data: [], error: null };
  if (busyApplicationsError || (busyApplications?.length??0)>=1000) throw new Error('후보자의 확정 근무를 모두 확인하지 못했어요.');
  const busyShiftById = new Map((busyShifts ?? []).map((row: any) => [row.id, row]));
  const busyByWorker = new Map<string, any[]>();
  for (const application of (busyApplications ?? []) as any[]) {
    const shift = busyShiftById.get(application.shift_id);
    if (!shift) continue;
    busyByWorker.set(application.worker_id, [...(busyByWorker.get(application.worker_id) ?? []), shift]);
  }
  const workerById = new Map((workers ?? []).map((row: any) => [row.id, row]));
  const rankedPool = [...(pool ?? [])].sort((a: any, b: any) =>
    Number(b.completed_shift_count ?? 0) - Number(a.completed_shift_count ?? 0)
      || String(b.last_worked_at ?? '').localeCompare(String(a.last_worked_at ?? '')));
  const recommendations: WorkforceRecommendation[] = [];
  for (let offset = 0; offset < Math.max(1, days); offset += 1) {
    const date = addDays(today, offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    for (const requirement of (requirements ?? []) as any[]) {
      if (!(requirement.weekdays ?? []).includes(weekday)) continue;
      const overlaps = (startA: string, endA: string, startB: string, endB: string) => {
        const toMinute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
        const aStart = toMinute(startA); let aEnd = toMinute(endA);
        const bStart = toMinute(startB); let bEnd = toMinute(endB);
        if (aEnd <= aStart) aEnd += 24 * 60;
        if (bEnd <= bStart) bEnd += 24 * 60;
        return aStart < bEnd && bStart < aEnd;
      };
      const matchingStaff = ((staff ?? []) as any[]).filter((person) =>
        person.status === 'active'
        && (!person.contract_start || person.contract_start <= date)
        && (!person.contract_end || person.contract_end >= date)
        && (person.work_weekdays ?? [1,2,3,4,5]).includes(weekday)
        && (requirement.required_role === 'any' || person.role === requirement.required_role)
        && (!requirement.department || person.department === requirement.department)
        && overlaps(requirement.start_time, requirement.end_time, person.default_start_time, person.default_end_time));
      const staffOnLeave = new Set(matchingStaff.filter((person) => (leaves ?? []).some((leave: any) => leave.staff_id === person.id && leave.start_date <= date && leave.end_date >= date)).map((person) => person.id));
      const leaveCount = staffOnLeave.size;
      const absentCount = matchingStaff.filter((person) => !staffOnLeave.has(person.id) && (attendances ?? []).some((attendance: any) => attendance.staff_id === person.id && attendance.work_date === date)).length;
      const availableFixedStaff = Math.max(0, matchingStaff.length - leaveCount - absentCount);
      const committedShiftCount = ((shifts ?? []) as any[]).filter((shift) =>
        shift.shift_date === date
        && ['open','matched','in_progress','completed'].includes(shift.status)
        && (shift.status !== 'open' || Date.parse(`${shift.shift_date}T${shift.start_time}+09:00`) > Date.now())
        && (requirement.required_role === 'any' || shift.required_role === requirement.required_role)
        && (!requirement.department || shift.department === requirement.department)
        && overlaps(requirement.start_time, requirement.end_time, shift.start_time, shift.end_time)).length;
      const scheduled = availableFixedStaff + committedShiftCount;
      const required = Number(requirement.required_headcount ?? 1);
      const shortage = Math.max(0, required - scheduled);
      if (!shortage) continue;
      const candidates = rankedPool.flatMap((entry: any) => {
        const worker: any = workerById.get(entry.worker_id);
        if (!worker) return [];
        const proposedStart = Date.parse(`${date}T${requirement.start_time}+09:00`);
        let proposedEnd = Date.parse(`${date}T${requirement.end_time}+09:00`);
        if (proposedEnd <= proposedStart) proposedEnd += 86_400_000;
        const hasConflict = (busyByWorker.get(entry.worker_id) ?? []).some((shift: any) => {
          const busyStart = Date.parse(`${shift.shift_date}T${shift.start_time}+09:00`);
          let busyEnd = Date.parse(`${shift.shift_date}T${shift.end_time}+09:00`);
          if (busyEnd <= busyStart) busyEnd += 86_400_000;
          return proposedStart < busyEnd && busyStart < proposedEnd;
        });
        if (hasConflict) return [];
        if (requirement.required_role !== 'any' && worker.role !== requirement.required_role) return [];
        return [worker];
      });
      const causes = [
        leaveCount ? `승인 휴가 ${leaveCount}명` : '',
        absentCount ? `결근 ${absentCount}명` : '',
        shortage ? `기준 대비 ${shortage}명 부족` : '',
      ].filter(Boolean);
      recommendations.push({
        key: `${requirement.id}:${date}`, requirementId: requirement.id, requirementName: requirement.name,
        date, startTime: requirement.start_time, endTime: requirement.end_time, role: requirement.required_role,
        department: requirement.department ?? null, shortage, scheduled, required, leaveCount, absentCount,
        candidateCount: candidates.length, candidateNames: candidates.slice(0, 3).map((worker: any) => worker.name),
        reason: causes.join(' · ') || `필요 ${required}명 중 ${scheduled}명 편성`,
      });
    }
  }
  return recommendations.sort((a, b) => a.date.localeCompare(b.date) || b.shortage - a.shortage || a.startTime.localeCompare(b.startTime));
}

export async function getOperationsSummary(): Promise<OperationsSummary> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return { monthEstimatedCost: 0, openShiftCount: 0, urgentUnfilledCount: 0, expiringCredentialCount: 0, pendingWageCount: 0, pendingWageMonth: null, pendingWageTab: null };
  const today = todayKST();
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = lastDayOfMonth(today);
  const urgentEnd = addDays(today, 2);

  const [shiftResult, urgentResult, poolResult, pendingWageResult, pendingStaffWageResult] = await Promise.all([
    readAllRows(() => sb.from('shifts').select('id,estimated_total_pay,status').eq('facility_id', facilityId).gte('shift_date', monthStart).lte('shift_date', monthEnd).neq('status', 'cancelled')),
    readAllRows(() => sb.from('shifts').select('id').eq('facility_id', facilityId).eq('status', 'open').gte('shift_date', today).lte('shift_date', urgentEnd)),
    readAllRows(() => sb.from('facility_worker_pool').select('id,worker_id').eq('facility_id', facilityId).eq('status', 'active')),
    // 대기 건은 월과 무관하게 세되, 어느 달인지 같이 가져온다 — 급여 화면은 달 단위라 홈 숫자와 어긋나지 않게 그 달로 연다
    readAllRows(() => sb.from('wage_payment_instructions').select('id,shifts!inner(shift_date)').eq('facility_id', facilityId).in('status', ['draft','approved','exported','disputed'])),
    // 직원 종류를 같이 읽는다 — 단기(gig) 근무자의 승인 전 임시 행(draft)은 급여 화면에 안 나오므로 대기로 세지 않는다(2026-12-21 A-04)
    readAllRows(() => sb.from('staff_wage_payments').select('id,period_month,status,facility_staff(worker_kind)').eq('facility_id',facilityId).in('status',['draft','approved','exported'])),
  ]);
  const shifts = shiftResult.data;
  const urgent = urgentResult.data;
  const pool = poolResult.data;
  const pendingWageRows = (pendingWageResult.data ?? []) as any[];
  // 급여 화면(payroll.ts excludeGigFromStaffPayroll)과 같은 기준: gig 는 승인·이체된 행만 남는다. DB 의 gig draft 는 마이그레이션 20261221120000 이 정리한다
  const pendingStaffWageRows = ((pendingStaffWageResult.data ?? []) as any[]).filter((row: any) => {
    const staff = Array.isArray(row.facility_staff) ? row.facility_staff[0] : row.facility_staff;
    return !(row.status === 'draft' && staff?.worker_kind === 'gig');
  });
  const pendingWageCount = pendingWageRows.length;
  // 지난달 직원 급여는 승인 전까지 저장된 행이 없다(급여 화면의 '검토 전 예상'). 그래서 홈 '지급 대기'가 0건으로 이번 달을 열고,
  // 관리자가 ‹ 지난달로 돌아가야 했다(2026-12-07 관리자 검증 T6). 급여 화면과 같은 계산으로 지난달 처리할 직원을 세고 그 달로 연다.
  // 지난달 한 달만 센다(그 전 달의 저장 안 된 예상치까지 끌어오지 않는다). 못 읽으면 예전처럼 저장된 행만 센다.
  const lastMonthDate = new Date(`${monthStart}T00:00:00Z`); lastMonthDate.setUTCMonth(lastMonthDate.getUTCMonth() - 1);
  const lastMonth = lastMonthDate.toISOString().slice(0, 7);
  const lastMonthStaffTodo = await getStaffWageMonth(lastMonth)
    .then(({ rows }) => rows.filter((row) => ['draft', 'approved', 'exported'].includes(row.status)).length)
    .catch(() => null);
  const staffRowsOtherMonths = lastMonthStaffTodo === null ? pendingStaffWageRows : pendingStaffWageRows.filter((row: any) => String(row.period_month ?? '').slice(0, 7) !== lastMonth);
  const pendingStaffWageCount = staffRowsOtherMonths.length + (lastMonthStaffTodo ?? 0);
  const shiftMonths = pendingWageRows.map((row: any) => String((Array.isArray(row.shifts) ? row.shifts[0] : row.shifts)?.shift_date ?? '').slice(0, 7)).filter((month) => /^\d{4}-\d{2}$/.test(month));
  const staffMonths = [...staffRowsOtherMonths.map((row: any) => String(row.period_month ?? '').slice(0, 7)), ...(lastMonthStaffTodo ? [lastMonth] : [])].filter((month) => /^\d{4}-\d{2}$/.test(month));
  const pendingWageMonth = [...shiftMonths, ...staffMonths].sort()[0] ?? null;
  // 홈 '지급 대기 N건'이 여는 탭 — 가장 이른 달에 처리할 것이 있는 탭으로(같은 달에 둘 다 있으면 공고 지원 인력)
  const pendingWageTab: 'shift' | 'staff' | null = !pendingWageMonth ? null : shiftMonths.includes(pendingWageMonth) ? 'shift' : 'staff';

  const urgentIds = (urgent ?? []).map((row: any) => row.id);
  let urgentUnfilledCount = urgentIds.length;
  if (urgentIds.length) {
    const withApplicant = new Set<string>();
    // Keep URL filters bounded as well as paginating returned rows.
    for (let offset = 0; offset < urgentIds.length; offset += 100) {
      const { data: apps } = await readAllRows(() => sb.from('shift_applications').select('id,shift_id').in('shift_id', urgentIds.slice(offset, offset + 100)).eq('status', 'applied'));
      apps.forEach((row: any) => withApplicant.add(row.shift_id));
    }
    urgentUnfilledCount = urgentIds.filter((id: string) => !withApplicant.has(id)).length;
  }

  const workerIds = [...new Set((pool ?? []).map((row: any) => row.worker_id))];
  let expiringCredentialCount = 0;
  if (workerIds.length) {
    const limit = addDays(today, 30);
    for (let offset = 0; offset < workerIds.length; offset += 100) {
      const { count, error } = await sb.from('worker_credentials').select('id', { count: 'exact', head: true })
        .in('worker_id', workerIds.slice(offset, offset + 100)).lte('expires_at', limit).in('verification_status', ['approved','expired']);
      if (error || count === null) throw new Error('자격 만료 현황을 불러오지 못했어요.');
      expiringCredentialCount += count;
    }
  }

  return {
    monthEstimatedCost: (shifts ?? []).reduce((sum: number, row: any) => sum + (row.estimated_total_pay ?? 0), 0),
    openShiftCount: (shifts ?? []).filter((row: any) => row.status === 'open').length,
    urgentUnfilledCount,
    expiringCredentialCount,
    pendingWageCount: pendingWageCount + pendingStaffWageCount,
    pendingWageMonth,
    pendingWageTab,
  };
}
