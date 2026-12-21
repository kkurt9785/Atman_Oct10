import { adminClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { summarizeAttendancePeriod, type RecordedAttendance } from '../shared/gig-pay/calculation';
import { roundPay } from '../shared/gig-pay/shift-pay';
import { belowMinimumHourlyWage } from '../shared/gig-pay/minimum-wage';
import { readAllRows } from './read-all-rows';
import { loadWorkerBanks, resolveStaffBank, type StaffBankSource } from '../staff-bank';
import { staffInPayrollMonth } from '../staff-start';

export type WagePaymentRow = {
  id: string; workerName: string; shiftDate: string; grossAmount: number; netAmount: number;
  deductionStatus: string; dueDate: string | null; status: string; approvedAt: string | null;
  paidAt: string | null; workerConfirmedAt: string | null; disputeReason: string | null;
  bankName:string|null;accountLast4:string|null;
};

export type WagePaymentResult = { rows: WagePaymentRow[]; error: string | null };

export type StaffWagePaymentRow = {
  staffId:string; workerName:string; engagementType:string; periodMonth:string;
  payBasis:string|null; payRate:number|null; workedMinutes:number; workedDays:number;
  grossAmount:number; netAmount:number; status:string;
  bankName:string|null;accountLast4:string|null;
  /** 계좌 출처 — worker(근무자 앱) · facility(사업장 확인용 입력) · none. 계좌가 없어도 승인은 막지 않는다(11/12 계좌 검토) */
  bankSource:StaffBankSource; workerLinked:boolean;
  needsProration:boolean; prorationReason:string|null; accountReady:boolean;
  /** 저장된 지급 행(검토·승인·이체·완료)이 있는지 — 없으면 화면에서 계산한 '검토 전' 예상치 */
  saved:boolean;
  /** 이 달에 퇴근까지 찍혔지만 상태가 완료가 아닌 기록 수(지각·승인 대기 등) — 급여에서 빠지는 이유를 보여 준다 */
  excludedRecords:number;
  /** 월급 직원인데 이 달 근태가 하나도 없음 — 기록 누락인지 결근인지 사업장이 확인해야 한다(2026-11-05 결정: 전액 유지 + 확인 필요) */
  needsAttendanceCheck:boolean;
  /** 시급 직원의 시급이 이 달(근무 연도) 최저시급보다 낮으면 그 최저시급, 아니면 null — 표시 전용, 금액·저장은 그대로(2026-12-20 QA A-01) */
  minimumWageBelow:number|null;
};

function validMonth(value?:string){
  if(!value||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))return null;
  return value;
}

const FROZEN_STAFF_PAYMENT=['approved','exported','paid'];

/** 직원 월 급여 대상 — 단기(gig) 근무자는 빼되, 그 달 이미 확정된 월 급여 행이 있으면 기록·이체 처리용으로 남긴다 */
export function excludeGigFromStaffPayroll<T extends {id:string;worker_kind?:string|null}>(staff:T[],payments:Array<{staff_id:string;status:string}>):T[]{
  const frozen=new Set(payments.filter(row=>FROZEN_STAFF_PAYMENT.includes(row.status)).map(row=>row.staff_id));
  return staff.filter(row=>row.worker_kind!=='gig'||frozen.has(row.id));
}

export async function getStaffWagePayments(requestedMonth?:string):Promise<StaffWagePaymentRow[]>{
  return (await getStaffWageMonth(requestedMonth)).rows;
}

/** 그 달 직원 급여 행 + 입사일 없이 그 달 뒤에 등록해 목록에서 뺀 직원 수(화면 안내용) */
// 이 달 근태가 마감됐나 — 급여 화면의 승인 버튼 문구('근태 마감하고 지급 승인')와 안내에 쓴다. 못 읽으면 마감 전으로 본다(승인할 때 서버가 다시 확인)
export async function isAttendanceMonthClosed(month:string):Promise<boolean>{
  const facilityId=await getCurrentFacilityId();
  const sb=adminClient();
  if(!sb||!facilityId||!validMonth(month))return false;
  const {data}=await sb.from('attendance_period_closures').select('status').eq('facility_id',facilityId).eq('period_month',`${month}-01`).maybeSingle();
  return data?.status==='closed';
}

export async function getStaffWageMonth(requestedMonth?:string):Promise<{rows:StaffWagePaymentRow[];hiddenBeforeStart:number}>{
  const facilityId=await getCurrentFacilityId();
  const sb=adminClient();
  if(!sb||!facilityId)throw new Error('사업장 또는 서버 연결 정보를 확인하지 못했어요.');
  const now=new Date(Date.now()+9*60*60*1000);
  const selectedMonth=validMonth(requestedMonth)??now.toISOString().slice(0,7);
  const periodMonth=`${selectedMonth}-01`;
  const nextMonth=new Date(`${periodMonth}T00:00:00Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
  const endDate=new Date(nextMonth.getTime()-86_400_000).toISOString().slice(0,10);
  // 50명 × 20일이면 한 달 근태가 1,000건을 넘는다 — 상한에서 멈추지 않고 id 커서로 끝까지 읽는다. 하나라도 실패하면 일부 금액을 보여 주지 않고 중단
  let staff:any[], attendance:any[], payments:any[], excluded:any[];
  try {
    [{data:staff},{data:attendance},{data:payments},{data:excluded}]=await Promise.all([
      // worker_kind 를 같이 읽는다 — 단기(gig) 근무자는 아래에서 직원 월 급여에서 뺀다(단기 근무 지급에서만 처리, 2026-12-20 A-04·승-01)
      readAllRows(()=>sb.from('facility_staff').select('id,name,engagement_type,status,contract_start,contract_end,created_at,pay_basis,pay_rate,default_break_minutes,bank_name,account_last4,worker_id,worker_kind').eq('facility_id',facilityId)),
      readAllRows(()=>sb.from('staff_attendances').select('id,staff_id,work_date,check_in_at,check_out_at,break_minutes,status').eq('facility_id',facilityId).gte('work_date',periodMonth).lte('work_date',endDate).eq('status','completed')),
      readAllRows(()=>sb.from('staff_wage_payments').select('id,staff_id,pay_basis,pay_rate,worked_minutes,worked_days,gross_amount,net_amount,status').eq('facility_id',facilityId).eq('period_month',periodMonth)),
      // 완료가 아닌 기록 — 퇴근까지 찍힌 것(지각·승인 대기)은 급여에 안 들어가므로 건수를 안내하고,
      // 출근만 찍힌 것(지금 근무 중·퇴근 누락)은 '근태 기록 없음' 판정에서 기록이 있는 것으로 센다(2026-12-08 QA1)
      readAllRows(()=>sb.from('staff_attendances').select('id,staff_id,check_in_at,check_out_at').eq('facility_id',facilityId).gte('work_date',periodMonth).lte('work_date',endDate).neq('status','completed')),
    ]);
  } catch {
    throw new Error('급여 자료 전체를 확인하지 못했어요. 일부 금액으로 처리하지 않도록 계산을 중단했어요.');
  }
  // 단기(gig) 근무자는 근무별 단가로 '단기 근무 지급'에서만 정산한다 — 직원 월 급여에 넣으면 같은 근태가 기본 단가로 한 번 더 잡혀
  // 두 지급 화면에 다른 금액으로 뜨고 승인 양식까지 나온다(2026-12-20 A-04). 이미 확정된(승인·이체·완료) 월 급여 행만 기록으로 남긴다
  staff=excludeGigFromStaffPayroll(staff??[],payments??[]);
  const keptStaff=new Set(staff.map((row:any)=>row.id));
  attendance=(attendance??[]).filter((row:any)=>keptStaff.has(row.staff_id));
  excluded=(excluded??[]).filter((row:any)=>keptStaff.has(row.staff_id));
  // 커서가 id 순이라 이름순은 여기서 맞춘다(기존 화면 순서 유지)
  const workerBanks=await loadWorkerBanks(sb,staff.map((row:any)=>row.worker_id));
  staff.sort((a,b)=>String(a.name??'').localeCompare(String(b.name??''),'ko'));
  const attendanceMap=new Map<string,RecordedAttendance[]>();
  for(const row of (attendance??[]) as Array<RecordedAttendance & {staff_id:string}>) {
    if(!row.check_in_at||!row.check_out_at||!Number.isFinite(Date.parse(row.check_in_at))||!Number.isFinite(Date.parse(row.check_out_at))||Date.parse(row.check_out_at)<Date.parse(row.check_in_at)) {
      throw new Error('완료 근태의 출퇴근 시간을 먼저 확인해 주세요.');
    }
    const records=attendanceMap.get(row.staff_id)??[];
    records.push(row);attendanceMap.set(row.staff_id,records);
  }
  const paymentMap=new Map((payments??[]).map((row:any)=>[row.staff_id,row]));
  // 사업장이 이 달 근태를 아예 안 쓰면 행마다 '확인 필요'를 달지 않는다(화면 상단 한 줄 안내)
  const facilityUsesAttendance=(attendance??[]).length>0;
  const excludedMap=new Map<string,number>();
  const openMap=new Map<string,number>();
  for(const row of (excluded??[]) as Array<{staff_id:string;check_in_at:string|null;check_out_at:string|null}>) {
    if(row.check_out_at) excludedMap.set(row.staff_id,(excludedMap.get(row.staff_id)??0)+1);
    else if(row.check_in_at) openMap.set(row.staff_id,(openMap.get(row.staff_id)??0)+1);
  }
  // 이번 달(집계 중)은 아직 근무일이 남아 '기록 없음 · 결근이면 공제'를 판정하지 않는다 — 지금 근무 중인 월급 직원에게 떴다(2026-12-08 QA1)
  const monthClosed=selectedMonth<now.toISOString().slice(0,7);
  // 입사일이 빈 직원은 등록일을 시작일로 본다 — 등록 전 달에 월급 전액으로 잡히지 않게(2026-12-04 #3). 그 달 근태 기록이 하나라도 있으면 넣는다
  const recordedStaff=new Set<string>([...((attendance??[]) as any[]),...((excluded??[]) as any[])].map(row=>row.staff_id));
  let hiddenBeforeStart=0;
  const rows=((staff??[]) as any[]).filter(row=>{
    if(paymentMap.has(row.id)||staffInPayrollMonth(row,periodMonth,endDate,recordedStaff.has(row.id)))return true;
    if(!row.contract_start&&(!row.contract_end||row.contract_end>=periodMonth))hiddenBeforeStart+=1;
    return false;
  }).map(row=>{
    const work=summarizeAttendancePeriod(attendanceMap.get(row.id)??[],periodMonth,endDate);
    const saved:any=paymentMap.get(row.id);
    const bank=resolveStaffBank({workerId:row.worker_id??null,bankName:row.bank_name??null,accountLast4:row.account_last4??null},row.worker_id?workerBanks.get(row.worker_id):null);
    const rate=Number(row.pay_rate)||null;
    const calculated=!rate?0:row.pay_basis==='monthly'?rate:row.pay_basis==='daily'?work.days*rate:roundPay(work.minutes,rate);
    const frozen=saved&&FROZEN_STAFF_PAYMENT.includes(saved.status);
    const startsMidMonth=Boolean(row.contract_start&&row.contract_start>periodMonth&&row.contract_start<=endDate);
    const endsMidMonth=Boolean(row.contract_end&&row.contract_end>=periodMonth&&row.contract_end<endDate);
    const needsProration=row.pay_basis==='monthly'&&(startsMidMonth||endsMidMonth);
    const needsAttendanceCheck=!frozen&&monthClosed&&row.pay_basis==='monthly'&&Boolean(rate)&&facilityUsesAttendance&&work.days===0&&(excludedMap.get(row.id)??0)===0&&(openMap.get(row.id)??0)===0;
    const shownBasis=frozen?saved.pay_basis:row.pay_basis;
    const shownRate=frozen?saved.pay_rate:rate;
    const minimumWageBelow=shownBasis==='hourly'?belowMinimumHourlyWage(shownRate==null?null:Number(shownRate),periodMonth,endDate):null;
    const prorationReason=startsMidMonth&&endsMidMonth?'입·퇴사일이 모두 급여기간 안에 있어요':startsMidMonth?'급여기간 중 계약이 시작됐어요':endsMidMonth?'급여기간 중 계약이 종료됐어요':null;
    return {staffId:row.id,workerName:row.name,engagementType:row.engagement_type,periodMonth,
      payBasis:frozen?saved.pay_basis:row.pay_basis,payRate:frozen?saved.pay_rate:rate,workedMinutes:frozen?saved.worked_minutes:work.minutes,
      workedDays:frozen?saved.worked_days:work.days,grossAmount:frozen?saved.gross_amount:calculated,
      netAmount:frozen?saved.net_amount:calculated,status:frozen?saved.status:!rate?'config_required':saved?.status??(selectedMonth===now.toISOString().slice(0,7)?'collecting':'draft'),
      bankName:bank.bankName,accountLast4:bank.accountLast4,bankSource:bank.source,workerLinked:Boolean(row.worker_id),
      needsProration,prorationReason,accountReady:bank.source!=='none',
      saved:Boolean(saved),excludedRecords:excludedMap.get(row.id)??0,needsAttendanceCheck,minimumWageBelow};
  });
  return {rows,hiddenBeforeStart};
}

export async function getUnifiedWorkforceSummary(){
  const facilityId=await getCurrentFacilityId();
  const sb=adminClient();
  if(!sb||!facilityId)return {totalMinutes:0,estimatedPay:0,workingNow:0};
  const today=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
  const monthStart=`${today.slice(0,7)}-01`;
  const [managed,{data:shiftWages},{count:managedWorking},{count:shiftWorking}]=await Promise.all([
    getStaffWagePayments(),
    sb.from('wage_calculations').select('worked_minutes,gross').eq('org_id',facilityId).gte('calculated_at',`${monthStart}T00:00:00+09:00`),
    sb.from('staff_attendances').select('id',{count:'exact',head:true}).eq('facility_id',facilityId).eq('work_date',today).in('status',['working','late','checkout_pending']),
    sb.from('shift_attendances').select('id,shifts!inner(facility_id,shift_date)',{count:'exact',head:true}).eq('shifts.facility_id',facilityId).eq('shifts.shift_date',today).not('check_in_at','is',null).is('check_out_at',null),
  ]);
  return {
    totalMinutes:managed.reduce((sum,row)=>sum+row.workedMinutes,0)+(shiftWages??[]).reduce((sum:number,row:any)=>sum+Number(row.worked_minutes??0),0),
    estimatedPay:managed.reduce((sum,row)=>sum+row.grossAmount,0)+(shiftWages??[]).reduce((sum:number,row:any)=>sum+Number(row.gross??0),0),
    workingNow:(managedWorking??0)+(shiftWorking??0),
  };
}

export async function getWagePayments(requestedMonth?:string): Promise<WagePaymentResult> {
  const facilityId = await getCurrentFacilityId();
  const sb = adminClient();
  if (!sb || !facilityId) return { rows: [], error: '사업장 또는 서버 연결 정보를 확인하지 못했어요.' };
  const month=validMonth(requestedMonth)??new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
  const next=new Date(`${month}-01T00:00:00Z`);next.setUTCMonth(next.getUTCMonth()+1);
  const end=new Date(next.getTime()-86_400_000).toISOString().slice(0,10);
  let data:any[];
  try {
    ({ data } = await readAllRows(() => sb.from('wage_payment_instructions')
      .select('id,created_at,gross_amount,net_amount,deduction_status,due_date,status,approved_at,paid_at,worker_confirmed_at,dispute_reason,bank_name_snapshot,account_last4_snapshot,workers(name),shifts!inner(shift_date)')
      .eq('facility_id', facilityId).gte('shifts.shift_date',`${month}-01`).lte('shifts.shift_date',end)));
  } catch {
    return { rows: [], error: '급여 지급 요청 전체를 확인하지 못했어요. 일부 합계로 처리할 수 없어요.' };
  }
  data.sort((a,b)=>String(b.created_at??'').localeCompare(String(a.created_at??'')));
  return { rows: (data as any[]).map((row) => ({
    id: row.id, workerName: row.workers?.name ?? '근무자', shiftDate: row.shifts?.shift_date ?? '-',
    grossAmount: row.gross_amount, netAmount: row.net_amount, deductionStatus: row.deduction_status,
    dueDate: row.due_date, status: row.status, approvedAt: row.approved_at, paidAt: row.paid_at,
    workerConfirmedAt: row.worker_confirmed_at, disputeReason: row.dispute_reason,
    bankName:row.bank_name_snapshot??null,accountLast4:row.account_last4_snapshot??null,
  })), error: null };
}

export function hahrFeature(plan: string) { return plan === 'bundle' || plan === 'hr' || plan === 'growth' || plan === 'network'; }
