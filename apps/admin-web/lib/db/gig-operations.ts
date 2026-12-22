import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { todayKST } from '../date';
import { readAllRows } from './read-all-rows';
import { isAttendanceCovered, type PayoutCoverage } from '../shared/gig-pay/calculation';

export type GigOperationStatus = 'invite'|'scheduled'|'late'|'working'|'review'|'completed'|'bank'|'pay'|'paid'|'off';

export type GigOperationWorker = {
  staffId: string;
  assignmentId: string | null;
  name: string;
  title: string;
  workerLinked: boolean;
  invitePending: boolean;
  startTime: string;
  endTime: string;
  status: GigOperationStatus;
  statusLabel: string;
  // 지각해서 출근한 뒤 근무 중(status 'working'). 칩 색(호박)은 이 값으로 정한다 — 라벨 문구와 분리(v2.3)
  isLate: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  bankShared: boolean;
  unpaidDays: number;
  unreadMessages: number;
  nextDate: string | null;
};

export type GigScheduleDay = {
  date: string;
  dayLabel: string;
  dateLabel: string;
  workers: Array<{ staffId: string; name: string; title: string; startTime: string; endTime: string }>;
};

export type GigOperationsBoard = {
  today: string;
  workers: GigOperationWorker[];
  days: GigScheduleDay[];
  summary: { invite: number; working: number; issue: number; pay: number };
};

type AssignmentRow = {
  id: string; staff_id: string; title: string; starts_on: string; ends_on: string;
  work_weekdays: number[]; start_time: string; end_time: string; status: string; source?: string;
};

function addDays(date: string, days: number) {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}
function weekday(date: string) { return new Date(`${date}T00:00:00Z`).getUTCDay() || 7; }
// 근무 건(source='admin') 참여가 하나라도 있으면 사람별 호환 건(staff_compat)은 일정으로 치지 않는다 — 호환 건은 계약 범위 전체를 덮어 매일 '출근 예정'이 되기 때문
function scheduleRows(rows: AssignmentRow[]) {
  return rows.some((row) => row.source === 'admin') ? rows.filter((row) => row.source === 'admin') : rows;
}
function assignmentOn(allRows: AssignmentRow[], date: string) {
  const rows = scheduleRows(allRows);
  return rows.find((row) => ['planned','active'].includes(row.status) && row.starts_on <= date && row.ends_on >= date && row.work_weekdays.map(Number).includes(weekday(date))) ?? null;
}

// 모바일 관리자 첫 화면용 읽기 모델. 여러 화면에서 따로 읽던 초대·근무·근태·계좌·지급·대화를 한 번에 묶는다.
export async function getGigOperationsBoard(adminUserId?: string): Promise<GigOperationsBoard> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  const today = todayKST();
  const empty: GigOperationsBoard = { today, workers: [], days: [], summary: { invite: 0, working: 0, issue: 0, pay: 0 } };
  if (!sb || !facilityId) return empty;
  const until = addDays(today, 6);

  const { data: staffRows, error: staffError } = await readAllRows(() => sb.from('facility_staff')
    .select('id,name,worker_id,department,default_start_time,default_end_time,contract_start')
    .eq('facility_id', facilityId).neq('status', 'ended'));
  if (staffError) throw new Error('단기 근무 운영 현황을 불러오지 못했어요.');
  const staffIds = (staffRows ?? []).map((row) => row.id as string);
  if (staffIds.length === 0) return empty;

  const [assignmentResult,attendanceResult,inviteResult,bankResult,payoutResult,messageResult,readResult,graceResult] = await Promise.all([
    readAllRows(() => sb.from('gig_assignments').select('id,staff_id,title,starts_on,ends_on,work_weekdays,start_time,end_time,status,source')
      .eq('facility_id', facilityId).lte('starts_on', until).gte('ends_on', addDays(today, -1)).in('status', ['planned','active'])),
    readAllRows(() => sb.from('staff_attendances').select('id,staff_id,work_date,status,check_in_at,check_out_at,missing_checkout_at,gig_assignment_id,scheduled_start,scheduled_end,work_title_snapshot')
      .eq('facility_id', facilityId).lte('work_date', today).or(`work_date.eq.${today},status.in.(working,late,checkout_pending)`)),
    sb.from('facility_staff_invites').select('staff_id').eq('facility_id', facilityId).eq('status', 'pending').gt('expires_at', new Date().toISOString()).in('staff_id', staffIds),
    sb.from('gig_bank_account_shares').select('staff_id').eq('facility_id', facilityId).in('staff_id', staffIds),
    readAllRows(() => sb.from('gig_payouts').select('id,staff_id,period_start,period_end,covered_until,attendance_ids,status').eq('facility_id', facilityId).neq('status', 'cancelled')),
    sb.from('facility_workroom_messages').select('staff_id,created_at,sender_user_id').eq('facility_id', facilityId).in('staff_id', staffIds).order('created_at', { ascending: false }).limit(500),
    adminUserId ? sb.from('facility_workroom_thread_reads').select('staff_id,last_read_at').eq('facility_id', facilityId).eq('user_id', adminUserId) : Promise.resolve({ data: [] }),
    // '미출근 확인'은 시설의 지각 유예를 지난 뒤에만 띄운다 — 정각에 바로 빨간 표시가 뜨면 사장님이 매번 헛걸음한다
    sb.from('facility_attendance_settings').select('late_grace_minutes').eq('facility_id', facilityId).maybeSingle(),
  ]);
  const failed = [assignmentResult.error, attendanceResult.error, inviteResult.error, bankResult.error, payoutResult.error, messageResult.error, 'error' in readResult ? readResult.error : null, graceResult.error].find(Boolean);
  if (failed) throw new Error('단기 근무 운영 데이터를 한 번에 불러오지 못했어요.');

  const assignments = ((assignmentResult.data ?? []) as AssignmentRow[]).sort((a,b) => a.starts_on.localeCompare(b.starts_on));
  const assignmentsByStaff = new Map<string, AssignmentRow[]>();
  for (const row of assignments) (assignmentsByStaff.get(row.staff_id) ?? assignmentsByStaff.set(row.staff_id, []).get(row.staff_id)!).push(row);
  const attendances = (attendanceResult.data ?? []) as Array<{ staff_id:string;work_date:string;status:string;check_in_at:string|null;check_out_at:string|null;missing_checkout_at?:string|null;gig_assignment_id?:string|null;scheduled_start?:string|null;scheduled_end?:string|null;work_title_snapshot?:string|null }>;
  // Keep yesterday's overnight work and unresolved checkout visible after midnight.
  const todayAttendance = new Map<string, typeof attendances[number]>();
  const attendancePriority = (row: typeof attendances[number]) => row.status === 'checkout_pending' ? 0 : ['working','late'].includes(row.status) && !row.check_out_at ? 1 : 2;
  for (const row of [...attendances].sort((a,b) => attendancePriority(a)-attendancePriority(b) || b.work_date.localeCompare(a.work_date))) {
    if ((row.work_date === today || attendancePriority(row) < 2) && !todayAttendance.has(row.staff_id)) todayAttendance.set(row.staff_id, row);
  }
  const inviteSet = new Set((inviteResult.data ?? []).map((row) => row.staff_id as string));
  const bankSet = new Set((bankResult.data ?? []).map((row) => row.staff_id as string));
  const payouts = (payoutResult.data ?? []) as Array<PayoutCoverage & { staff_id: string }>;
  const scheduledPayout = new Set<string>();
  for (const row of payouts) {
    if (row.status === 'scheduled') scheduledPayout.add(row.staff_id);
  }
  // 지급 화면과 같은 근태 ID 기준. 같은 날 추가 근무와 취소된 과거 지급도 포함한다.
  const { data: completedRows, error: completedError } = await readAllRows(() => sb.from('staff_attendances').select('id,staff_id,work_date,check_out_at')
    .eq('facility_id', facilityId).eq('status', 'completed').not('check_in_at', 'is', null).not('check_out_at', 'is', null).gte('work_date', '2020-01-01').lte('work_date', today));
  if (completedError) throw new Error('아직 지급하지 않은 단기 근무를 모두 불러오지 못했어요.');
  const unpaidDays = new Map<string,Set<string>>();
  for (const row of (completedRows ?? []) as Array<{ id: string; staff_id: string; work_date: string; check_out_at: string | null }>) {
    if (isAttendanceCovered(row, payouts.filter((p) => p.staff_id === row.staff_id))) continue;
    (unpaidDays.get(row.staff_id) ?? unpaidDays.set(row.staff_id,new Set()).get(row.staff_id)!).add(row.work_date);
  }
  const readAt = new Map(((readResult.data ?? []) as Array<{staff_id:string;last_read_at:string}>).map((row) => [row.staff_id,row.last_read_at]));
  const unread = new Map<string,number>();
  for (const row of (messageResult.data ?? []) as Array<{staff_id:string|null;created_at:string;sender_user_id:string|null}>) {
    if (!row.staff_id || row.sender_user_id === adminUserId || row.created_at <= (readAt.get(row.staff_id) ?? '1900-01-01')) continue;
    unread.set(row.staff_id,(unread.get(row.staff_id) ?? 0)+1);
  }

  const nowKst = new Date(Date.now()+9*60*60*1000).toISOString().slice(11,16);
  // 시설 설정이 없으면 DB 기본값(20분)과 같게 — lib/actions/clinic-workforce.ts DEFAULT_LATE_GRACE_MINUTES 와 동일
  const lateGraceMinutes = Math.max(0, Number(graceResult.data?.late_grace_minutes ?? 20));
  const toMinutes = (hhmm: string) => Number(hhmm.slice(0,2)) * 60 + Number(hhmm.slice(3,5));
  const workers: GigOperationWorker[] = (staffRows ?? []).map((staff) => {
    const rows = assignmentsByStaff.get(staff.id) ?? [];
    const attendance = todayAttendance.get(staff.id);
    const assignment = (attendance?.gig_assignment_id ? rows.find(row => row.id === attendance.gig_assignment_id) : null)
      ?? assignmentOn(rows, attendance?.work_date ?? today);
    const next = rows.flatMap((row) => Array.from({length:7},(_,index)=>addDays(today,index)).filter((date)=>assignmentOn([row],date)).map((date)=>({date,row}))).sort((a,b)=>a.date.localeCompare(b.date))[0] ?? null;
    const linked = Boolean(staff.worker_id);
    const bankShared = bankSet.has(staff.id);
    const due = unpaidDays.get(staff.id)?.size ?? 0;
    let status: GigOperationStatus = 'off'; let isLate = false; let statusLabel = next ? `${next.date.slice(5).replace('-','/')} 예정` : '일정 없음';
    if (!linked) { status='invite';statusLabel=inviteSet.has(staff.id)?'초대 대기':'초대 링크 필요'; }
    else if (attendance?.status === 'checkout_pending' || attendance?.status === 'absent') { status='review';statusLabel=attendance.status==='absent'?'결근 확인 필요':'조기 퇴근 승인'; }
    // 퇴근 가능 시간이 지나 시스템이 미퇴근으로 표시한 기록 — '근무 중'이 아니라 사장님이 퇴근시간을 넣어야 하는 일이다(D2)
    else if (attendance && attendance.missing_checkout_at && !attendance.check_out_at) { status='review';statusLabel='퇴근 누락'; }
    else if (attendance?.status === 'working' || attendance?.status === 'late') { status='working';isLate=attendance.status==='late';statusLabel=isLate?'지각 · 근무 중':'근무 중'; }
    else if (attendance?.status === 'completed') {
      if (scheduledPayout.has(staff.id)) { status='paid';statusLabel='지급 예정'; }
      else if (!bankShared) { status='bank';statusLabel='계좌 전달 대기'; }
      else if (due > 0) { status='pay';statusLabel='지급 확인 필요'; }
      else { status='completed';statusLabel='오늘 근무 완료'; }
    } else if (scheduledPayout.has(staff.id)) { status='paid';statusLabel='지급 예정'; }
    else if (assignment) {
      const late = toMinutes(nowKst) > toMinutes(assignment.start_time.slice(0,5)) + lateGraceMinutes && !attendance?.check_in_at;
      status=late?'late':'scheduled';statusLabel=late?'미출근 확인':'출근 예정';
    }
    else if (due > 0) { status=bankShared?'pay':'bank';statusLabel=bankShared?'지급 확인 필요':'계좌 전달 대기'; }
    return {
      staffId: staff.id,assignmentId: attendance?.gig_assignment_id ?? assignment?.id ?? next?.row.id ?? null,name: staff.name,
      title: attendance?.work_title_snapshot ?? assignment?.title ?? next?.row.title ?? staff.department ?? '단기 근무',workerLinked:linked,invitePending:inviteSet.has(staff.id),
      startTime:(attendance?.scheduled_start ?? assignment?.start_time ?? next?.row.start_time ?? staff.default_start_time).slice(0,5),
      endTime:(attendance?.scheduled_end ?? assignment?.end_time ?? next?.row.end_time ?? staff.default_end_time).slice(0,5),
      status,statusLabel,isLate,checkInAt:attendance?.check_in_at ?? null,checkOutAt:attendance?.check_out_at ?? null,
      bankShared,unpaidDays:due,unreadMessages:unread.get(staff.id) ?? 0,nextDate:next?.date ?? null,
    };
  }).sort((a,b) => {
    // 확인이 필요한 사람 → 근무 중 → 출근 예정 → 지급 관련 → 초대 대기. '초대 대기'가 일하는 사람보다 위에 나와 근무 중인 사람이 화면 두 장째로 밀렸다(2026-11-17 단기 근로 QA A2)
    const priority:Record<GigOperationStatus,number>={review:0,late:1,working:2,scheduled:3,pay:4,bank:5,completed:6,paid:7,invite:8,off:9};
    return priority[a.status]-priority[b.status] || a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name);
  });

  const dayLabels=['일','월','화','수','목','금','토'];
  const days: GigScheduleDay[] = Array.from({length:7},(_,index)=>{
    const date=addDays(today,index);
    const rows=(staffRows ?? []).flatMap((staff)=>{
      const assignment=assignmentOn(assignmentsByStaff.get(staff.id) ?? [],date);
      return assignment?[{staffId:staff.id,name:staff.name,title:assignment.title,startTime:assignment.start_time.slice(0,5),endTime:assignment.end_time.slice(0,5)}]:[];
    }).sort((a,b)=>a.startTime.localeCompare(b.startTime));
    return {date,dayLabel:dayLabels[new Date(`${date}T00:00:00Z`).getUTCDay()],dateLabel:`${Number(date.slice(5,7))}/${Number(date.slice(8,10))}`,workers:rows};
  });
  return {today,workers,days,summary:{
    invite:workers.filter((row)=>row.status==='invite').length,
    // 오늘 일정이 있거나 오늘 출근한 사람 — 퇴근 뒤 지급 단계(pay·bank·paid)로 넘어가도 '오늘 근무'에서 빠지지 않게(퇴근하면 0명이 됐다)
    working:workers.filter((row)=>['scheduled','working','completed'].includes(row.status)||Boolean(row.checkInAt)).length,
    issue:workers.filter((row)=>row.status==='review'||row.status==='late').length,
    pay:workers.filter((row)=>row.unpaidDays>0).length,
  }};
}
