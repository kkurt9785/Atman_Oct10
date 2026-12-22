import { attendanceReviews } from '../attendance-review';
import { withAttendanceReview } from './with-attendance-review';
import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { todayKST } from '../date';

export type StaffRow = {
  id: string;
  shiftId:string;
  applicationId:string|null;
  name: string;
  phone: string|null;
  job: string;
  todayStatus: '근무중' | '퇴근' | '예정' | '결근' | '승인대기';
  monthMinutes: number;
  hourlyWage: number;
  isDemo: boolean;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  reviews?:string[];
  checkInMethod?:string|null;
  checkOutMethod?:string|null;
  checkInDistanceM?:number|null;
  checkOutDistanceM?:number|null;
  checkoutRequestedAt?:string|null;
  earlyLeaveMinutes?:number;
  /** 오늘 확정 근무의 예정 시간 — 카드에 없어서 공고 시작 6시간 전 출근 같은 어긋남을 사장님이 못 알아챘다(2026-12-08 QA1) */
  startTime?:string|null;
  endTime?:string|null;
};

export type SummaryInfo = {
  totalMinutes: number;
  estimatedPay: number;
  workingNow: number;
};

export type UpcomingShiftRow={id:string;shiftDate:string;startTime:string;endTime:string;name:string;job:string};

export async function getUpcomingMatchedShifts(days=7):Promise<UpcomingShiftRow[]>{
  const facilityId=await getCurrentFacilityId();const sb=adminClient();if(!sb||!facilityId)return [];
  const today=todayKST();const end=new Date(Date.parse(`${today}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
  const {data,error}=await sb.from('shifts').select('id,shift_date,start_time,end_time,required_role,matched_worker_id,workers!shifts_matched_worker_id_fkey(name)')
    .eq('facility_id',facilityId).gt('shift_date',today).lte('shift_date',end).not('matched_worker_id','is',null)
    .in('status',['matched','open']).order('shift_date').order('start_time').limit(8);
  if(error)throw new Error(`예정된 확정 근무를 불러오지 못했어요: ${error.message}`);
  return ((data??[]) as any[]).map(row=>({id:row.id,shiftDate:row.shift_date,startTime:row.start_time,endTime:row.end_time,name:(Array.isArray(row.workers)?row.workers[0]?.name:row.workers?.name)??'확정 근무자',job:roleLabel(row.required_role)}));
}

function roleLabel(role: string | null): string {
  switch (role) {
    case 'rn':  return '간호사 (RN)';
    case 'na':  return '간호조무사 (NA)';
    case 'pharmacist': return '약사';
    case 'dental_hygienist': return '치과위생사';
    case 'care_worker': return '요양보호사';
    case 'pharmacy_staff': return '약국 전산·사무직';
    case 'cna': return 'CNA';
    default:    return role ?? '직원';
  }
}

export async function getStaff(): Promise<StaffRow[]> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return [];

  const today      = todayKST();
  const monthStart = `${today.slice(0, 7)}-01`;

  // 오늘 이 시설의 매칭된 시프트
  const { data: todayShifts, error } = await sb
    .from('shifts')
    .select('id, matched_worker_id, start_time, end_time')
    .eq('facility_id', facilityId)
    .eq('shift_date', today)
    .not('matched_worker_id', 'is', null);

  if(error)throw new Error(`오늘 확정 근무를 불러오지 못했어요: ${error.message}`);
  if (!todayShifts || todayShifts.length === 0) return [];

  const shiftIds  = (todayShifts as any[]).map((s) => s.id);
  const workerIds = [...new Set((todayShifts as any[]).map((s) => s.matched_worker_id as string))];

  // 병렬 조회
  const [workerResult,attendanceResult,wageResult,applicationResult] = await Promise.all([
    sb.from('workers').select('id, name, phone, role, is_demo').in('id', workerIds),
    withAttendanceReview(extra => sb.from('shift_attendances')
      .select(`shift_id, worker_id, check_in_at, check_out_at,checkout_requested_at,early_leave_minutes,check_in_method,check_out_method,check_in_distance_m,check_out_distance_m${extra}` as const)
      .in('shift_id', shiftIds)),
    sb.from('wage_calculations')            // ← payroll_ledger 대신 wage_calculations
      .select('worker_id, worked_minutes')
      .eq('org_id', facilityId)
      .gte('calculated_at', `${monthStart}T00:00:00+09:00`) // 한국 시간 1일 00:00 (오프셋 없으면 DB 가 UTC 로 읽어 1일 0~9시분이 빠짐)
      .in('worker_id', workerIds),
    sb.from('shift_applications').select('id,shift_id,worker_id').in('shift_id',shiftIds).eq('status','accepted'),
  ]);
  const loadError=[workerResult.error,attendanceResult.error,wageResult.error,applicationResult.error].find(Boolean);
  if(loadError)throw new Error(`단기인력 근태를 불러오지 못했어요: ${loadError.message}`);
  const workers=workerResult.data;
  const attendances=attendanceResult.data;
  const wages=wageResult.data;
  const applications=applicationResult.data;

  // 인덱싱
  const attByShift: Record<string, any>  = {};
  for (const a of (attendances ?? []) as any[]) attByShift[a.shift_id] = a;

  const monthMap: Record<string, number> = {};
  for (const w of (wages ?? []) as any[]) {
    monthMap[w.worker_id] = (monthMap[w.worker_id] ?? 0) + w.worked_minutes;
  }

  const workerMap: Record<string, any> = {};
  for (const w of (workers ?? []) as any[]) workerMap[w.id] = w;
  const appByShift:Record<string,any>={};
  for(const app of (applications??[]) as any[])appByShift[app.shift_id]=app;

  const rows = (todayShifts as any[])
    .map((shift) => {
      const worker = workerMap[shift.matched_worker_id];
      if (!worker) return null;
      const att = attByShift[shift.id];

      let todayStatus: StaffRow['todayStatus'] = '예정';
      if (att?.check_in_at && att?.check_out_at) todayStatus = '퇴근';
      else if(att?.check_in_at&&att?.checkout_requested_at) todayStatus='승인대기';
      else if (att?.check_in_at) todayStatus = '근무중';

      return {
        id:           worker.id,
        shiftId:shift.id,
        applicationId:appByShift[shift.id]?.id??null,
        name:         worker.name,
        phone:        worker.phone ?? null,
        job:          roleLabel(worker.role),
        todayStatus,
        monthMinutes: monthMap[worker.id] ?? 0,
        hourlyWage:   10320,
        isDemo:        worker.is_demo === true,
        checkInAt:    att?.check_in_at  ?? null,
        checkOutAt:   att?.check_out_at ?? null,
        reviews:attendanceReviews(att?.review_reasons),
        checkInMethod:att?.check_in_method??null,checkOutMethod:att?.check_out_method??null,
        checkInDistanceM:att?.check_in_distance_m??null,checkOutDistanceM:att?.check_out_distance_m??null,
        checkoutRequestedAt:att?.checkout_requested_at??null,earlyLeaveMinutes:Number(att?.early_leave_minutes??0),
        startTime:shift.start_time??null,endTime:shift.end_time??null,
      } satisfies StaffRow;
    })
    .filter(Boolean) as StaffRow[];

  return rows;
}

export async function getSummary(staff: StaffRow[]): Promise<SummaryInfo> {
  return {
    totalMinutes: staff.reduce((s, x) => s + x.monthMinutes, 0),
    estimatedPay: staff.reduce(
      (s, x) => s + Math.round((x.monthMinutes / 60) * x.hourlyWage),
      0
    ),
    workingNow: staff.filter((x) => x.todayStatus === '근무중').length,
  };
}
