import { holidayLeaveWarning, holidayMessages } from '../kr-holidays';
import { requireAdminContext } from '../admin-auth';
import { adminClient, userClient } from '../supabase';
import { getCurrentFacilityId } from '../facility';
import { wageTodayKST } from '../shared/gig-pay/minimum-wage';
import { readAllRows } from './read-all-rows';
import { loadWorkerBanks, resolveStaffBank, type StaffBankSource, type WorkerBankRow } from '../staff-bank';
import { staffInPayrollMonth } from '../staff-start';

export type WagePaymentRow = {
  id: string; workerName: string; shiftDate: string; grossAmount: number; netAmount: number;
  deductionStatus: string; dueDate: string | null; status: string; approvedAt: string | null;
  paidAt: string | null; workerConfirmedAt: string | null; disputeReason: string | null;
  bankName:string|null;accountLast4:string|null;
};

export type WagePaymentResult = { rows: WagePaymentRow[]; error: string | null };

type PaySegment = {
  pay_basis:'hourly'|'daily'|'monthly'; pay_rate:number;
  first_work_date:string|null; last_work_date:string|null; minutes:number; days:number; amount:number|null;
};
type Blocker = {
  code:'not_staff'|'no_contract'|'config_required'|'initial_unconfirmed'|'open_attendance'|'below_minimum'|'needs_final_gross';
  detail:{count?:number;reason?:string};
};
type StoredPay = {
  status:'approved'|'exported'|'paid'; gross_amount:number; net_amount:number; deduction_status:string;
  paid_at:string|null; legacy:boolean; manual?:boolean; manual_reason:string|null;
  worked_minutes?:number; worked_days?:number;
  /** 근태 0일 월급 달을 결근 공제로 확정했을 때 공제액(자동 전액 − 확정액). 아니면 null·없음. */
  deduction_amount?:number|null;
};
type MonthPay = {
  state:'draft'|'frozen'; approvable:boolean; blockers:Blocker[]; calc_token:string;
  gross:number|null; minutes:number; days:number; segments:PaySegment[]; lines:{kind:string;work_date?:string;break_exceeds?:boolean|null}[];
  below_minimum:{work_date:string;pay_rate:number;minimum_reference:number;minutes:number;shortfall:number}[];
  shortfall_total:number; unknown_year:boolean; excluded_count:number; outside_contract:{work_date:string}[];
  stored:StoredPay|null; after_freeze_diff:{amount:number}|null;
  /** v2(연차수당, 2026-12-23): 옛 DB·v1 확정 행에는 없을 수 있다 — readLeave 가 0/[] 로 채운다 */
  work_gross?:number|null; leave_minutes?:number; leave_amount?:number|null; unpaid_leave_minutes?:number;
  leave_not_in_frozen?:number|null; leave_lines?:LeaveLine[];
  legacy_leave_minutes?:number; leave_warnings?:LeaveWarning[];
  /** v3(공휴일 유급, 2026-12-24): 옛 DB·v2 이하 확정 행에는 없거나 0 — readHoliday 가 0/[] 로 채운다 */
  holiday_minutes?:number; holiday_amount?:number|null; holiday_lines?:HolidayLine[]; holiday_warnings?:LeaveWarning[];
  holiday_work?:HolidayWork[]; holiday_not_in_frozen?:number|null;
};
export type HolidayLine = { work_date:string; name:string; minutes:number; amount:number|null };
/** 일한 공휴일: 총액에 넣지 않고 알리기만 한다. 월급 직원은 금액 null. premium_applies=false 는 5인 미만(가산 없음) */
export type HolidayWork = { work_date:string; name:string; worked_minutes:number; day_minutes?:number; pay_basis?:string|null; premium_applies?:boolean; holiday_amount:number|null; premium_amount:number|null };
export type StaffHolidayPay = { minutes:number; amount:number|null; notInFrozen:number|null; lines:HolidayLine[]; work:HolidayWork[]; warnings:LeaveWarning[] };
export type LeaveLine = {
  request_id?:string; work_date:string; leave_type:'annual'|'half_day'|'quarter_day'|'hourly'|'sick'|'other';
  half_day_period?:'am'|'pm'|null; paid:boolean; minutes:number; day_minutes?:number;
  pay_basis?:'hourly'|'daily'|'monthly'|null; pay_rate?:number|null; amount:number|null;
  /** monthly_included·daily_attendance_same_day·unpaid_type·legacy_row(옛 기록, 금액 소급 안 함)·outside_contract·config_required */
  note?:string|null;
};
/** 같은 날 근무·다른 휴가와 겹쳐 금액에서 뺀 휴가(leave_overlap), 계약 기간 밖 휴가(outside_contract), 휴가일 시급 최저임금 미달(below_minimum) */
export type LeaveWarning = { code:string; work_date:string; minutes?:number; paid_minutes?:number; worked_minutes?:number; pay_rate?:number; minimum_reference?:number; name?:string };
/** 유급휴가(연차·반차·반반차·시간차)와 무급 휴가(병가·기타) 요약. 금액은 DB 값 그대로(화면에서 다시 계산하지 않는다) */
export type StaffLeavePay = { paidMinutes:number; amount:number|null; unpaidMinutes:number; notInFrozen:number|null; lines:LeaveLine[];
  /** 연차수당 전(2026-12-23 전)에 승인된 옛 휴가 분 — 금액에 넣지 않는다 */
  legacyMinutes:number; warnings:LeaveWarning[] };

const LEAVE_TYPES=['annual','half_day','quarter_day','hourly','sick','other'];
/** 칸이 없으면(옛 DB·v1 확정 행) 휴가 0. 칸이 있는데 모양이 틀리면 null — checkPay 가 화면을 멈춘다 */
export function readLeave(pay:Pick<MonthPay,'leave_minutes'|'leave_amount'|'unpaid_leave_minutes'|'leave_not_in_frozen'|'leave_lines'|'gross'|'legacy_leave_minutes'|'leave_warnings'>):StaffLeavePay|null{
  const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
  // 휴가 분은 소수일 수 있다(390분 날 반반차 97.5분). 금액만 정수.
  const minute=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  const paidMinutes=pay.leave_minutes??0, unpaidMinutes=pay.unpaid_leave_minutes??0, legacyMinutes=pay.legacy_leave_minutes??0;
  const warnings=pay.leave_warnings??[];
  const amount=pay.leave_amount===undefined?(pay.gross===null?null:0):pay.leave_amount;
  const notInFrozen=pay.leave_not_in_frozen??null;
  const lines=pay.leave_lines??[];
  if(!minute(paidMinutes)||!minute(unpaidMinutes)||!minute(legacyMinutes)||(amount!==null&&!whole(amount))||(notInFrozen!==null&&!whole(notInFrozen))
    ||!Array.isArray(lines)||!Array.isArray(warnings)||warnings.some(w=>!w||typeof w.code!=='string'||typeof w.work_date!=='string'))return null;
  for(const l of lines){
    if(!l||typeof l!=='object'||typeof l.work_date!=='string'||!LEAVE_TYPES.includes(l.leave_type)||typeof l.paid!=='boolean'
      ||!minute(l.minutes)||(l.amount!==null&&l.amount!==undefined&&!whole(l.amount)))return null;
  }
  return {paidMinutes,amount,unpaidMinutes,notInFrozen,lines,legacyMinutes,warnings};
}
/** 공휴일 칸이 없으면(옛 DB·v2 이하 확정 행) 0. 칸이 있는데 모양이 틀리면 null — checkPay 가 화면을 멈춘다 */
export function readHoliday(pay:Pick<MonthPay,'gross'|'holiday_minutes'|'holiday_amount'|'holiday_lines'|'holiday_warnings'|'holiday_work'|'holiday_not_in_frozen'>):StaffHolidayPay|null{
  const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
  const minute=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  const minutes=pay.holiday_minutes??0, notInFrozen=pay.holiday_not_in_frozen??null;
  const amount=pay.holiday_amount===undefined?(pay.gross===null?null:0):pay.holiday_amount;
  const lines=pay.holiday_lines??[], work=pay.holiday_work??[], warnings=pay.holiday_warnings??[];
  if(!minute(minutes)||(amount!==null&&!whole(amount))||(notInFrozen!==null&&!whole(notInFrozen))||!Array.isArray(lines)||!Array.isArray(work)||!Array.isArray(warnings))return null;
  if(lines.some(l=>!l||typeof l.work_date!=='string'||typeof l.name!=='string'||!minute(l.minutes)||(l.amount!==null&&!whole(l.amount)))
    ||work.some(w=>!w||typeof w.work_date!=='string'||typeof w.name!=='string'||!minute(w.worked_minutes)||(w.holiday_amount!==null&&!whole(w.holiday_amount))||(w.premium_amount!==null&&!whole(w.premium_amount)))
    ||warnings.some(w=>!w||typeof w.code!=='string'||typeof w.work_date!=='string'))return null;
  return {minutes,amount,notInFrozen,lines,work,warnings};
}
type MonthEntry = {
  staff_id:string; name:string; worker_kind:string; contract_start:string|null; contract_end:string|null;
  pay:MonthPay;
};

export type StaffWagePaymentRow = {
  staffId:string; workerName:string; engagementType:string; periodMonth:string;
  workedMinutes:number; workedDays:number; grossAmount:number|null; netAmount:number|null; status:string;
  bankName:string|null; accountLast4:string|null; bankSource:StaffBankSource; workerLinked:boolean;
  accountReady:boolean; saved:boolean; excludedRecords:number; needsAttendanceCheck:boolean;
  /** 근태 0일 월급 달(hospital_qa_1105 ⑫ 결정 4b): 승인 때 넣을 수 있는 결근 공제 최종액의 상한(=자동 전액). 아니면 null. */
  deductionMax:number|null;
  needsProration:boolean; canApprove:boolean; calcToken:string; segments:PaySegment[];
  /** 기존 조회용 첫 미달 기준. 화면과 CSV에는 모든 날짜의 기준과 부족액을 표시한다. */
  minimumWageBelow:number|null;
  warnings:string[]; stored:StoredPay|null; afterFreezeDiff:number|null; editRate:boolean;
  /** 유급휴가·무급 휴가(2026-12-23 연차수당). 휴가가 없으면 0·[] */
  leave:StaffLeavePay;
  /** 쉰 공휴일 유급분·일한 공휴일 알림(2026-12-24). 없으면 0·[] */
  holiday:StaffHolidayPay;
};

function validMonth(value?:string){
  if(!value||!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))return null;
  return value;
}

export async function getStaffWagePayments(requestedMonth?:string):Promise<StaffWagePaymentRow[]>{
  return (await getStaffWageMonth(requestedMonth)).rows;
}

// 이 달 근태가 마감됐나 — 급여 화면의 승인 버튼 문구('근태 마감하고 지급 승인')와 안내에 쓴다. 못 읽으면 마감 전으로 본다(승인할 때 서버가 다시 확인)
export async function isAttendanceMonthClosed(month:string):Promise<boolean>{
  const facilityId=await getCurrentFacilityId();
  const sb=adminClient();
  if(!sb||!facilityId||!validMonth(month))return false;
  const {data}=await sb.from('attendance_period_closures').select('status').eq('facility_id',facilityId).eq('period_month',`${month}-01`).maybeSingle();
  return data?.status==='closed';
}

function checkPay(pay:MonthPay) {
  const amount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
  const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
  const frozen=pay?.state==='frozen';
  if(!pay || (!frozen&&pay.state!=='draft') || typeof pay.approvable!=='boolean'
    || !Array.isArray(pay.blockers) || !Array.isArray(pay.lines) || !Array.isArray(pay.segments)
    || !Array.isArray(pay.below_minimum) || !Array.isArray(pay.outside_contract)
    || !amount(pay.minutes) || !amount(pay.days) || !amount(pay.excluded_count) || !amount(pay.shortfall_total)
    || typeof pay.unknown_year!=='boolean' || (pay.gross!==null&&!amount(pay.gross))
    || typeof pay.calc_token!=='string' || !pay.calc_token
    || (frozen ? !pay.stored || !['approved','exported','paid'].includes(pay.stored.status)
      || !amount(pay.stored.net_amount) || !amount(pay.stored.gross_amount) || pay.gross!==pay.stored.gross_amount
      || (pay.stored.worked_minutes!==undefined&&(!amount(pay.stored.worked_minutes)||pay.minutes!==pay.stored.worked_minutes))
      || (pay.stored.worked_days!==undefined&&(!amount(pay.stored.worked_days)||pay.days!==pay.stored.worked_days))
      : pay.stored!==null || pay.approvable!==(pay.blockers.length===0) || (pay.approvable&&pay.gross===null))
    || (pay.blockers.some(b=>b.code==='needs_final_gross')&&pay.gross!==null)
    || (pay.after_freeze_diff!==null&&!Number.isSafeInteger(pay.after_freeze_diff?.amount))
    || pay.blockers.some(b=>b.code==='below_minimum')!==(pay.below_minimum.length>0)
    || pay.lines.some(l=>!l||typeof l!=='object'||typeof l.kind!=='string'||(l.break_exceeds!==undefined&&l.break_exceeds!==null&&typeof l.break_exceeds!=='boolean'))
    || pay.segments.some(s=>!s||!['hourly','daily','monthly'].includes(s.pay_basis)||!positive(s.pay_rate)
      || !amount(s.minutes)||!amount(s.days)||(s.amount!==null&&!amount(s.amount)))
    || pay.below_minimum.some(b=>!b.work_date||!positive(b.minimum_reference)||!amount(b.minutes)||!amount(b.shortfall)||!positive(b.pay_rate))) {
    throw new Error('급여 계산 결과를 확인하지 못했어요. 다시 불러와 주세요.');
  }
  const leave=readLeave(pay);
  const holiday=readHoliday(pay);
  if(!leave||!holiday)throw new Error('급여 계산 결과를 확인하지 못했어요. 다시 불러와 주세요.');
  // 총액 = 근태 구간 합 + 유급휴가(v2) + 공휴일 유급(v3). 옛 응답은 둘 다 0 이라 예전 검사와 같다.
  const leaveAmount=(leave.amount??0)+(holiday.amount??0);
  const segMinutes=pay.segments.reduce((sum,s)=>sum+s.minutes,0);
  const segDays=pay.segments.reduce((sum,s)=>sum+s.days,0);
  if(!frozen){
    if(segMinutes!==pay.minutes||segDays!==pay.days){
      throw new Error('급여 구간과 근무 시간·일수가 일치하지 않아요. 다시 불러와 주세요.');
    }
    if(pay.gross!==null){
      if(pay.segments.some(s=>s.amount===null)||pay.segments.reduce((sum,s)=>sum+(s.amount??0),0)+leaveAmount!==pay.gross){
        throw new Error('급여 구간 합계와 총액이 일치하지 않아요. 다시 불러와 주세요.');
      }
    }else if(!pay.blockers.length||pay.segments.some(s=>s.amount!==null)){
      throw new Error('급여 계산 결과를 확인하지 못했어요. 다시 불러와 주세요.');
    }
  }else if(pay.stored?.legacy){
    if(pay.segments.length>0)throw new Error('기존 확정 기록 형식을 확인하지 못했어요. 다시 불러와 주세요.');
  }else{
    const manual=pay.stored?.manual===true||Boolean(pay.stored?.manual_reason);
    if(manual){
      if(pay.segments.some(s=>s.amount!==null)||segMinutes!==pay.minutes||segDays!==pay.days){
        throw new Error('수동 확정 급여 상세를 확인하지 못했어요. 다시 불러와 주세요.');
      }
    }else if(pay.segments.some(s=>s.amount===null)
      ||pay.segments.reduce((sum,s)=>sum+(s.amount??0),0)+leaveAmount!==pay.gross
      ||segMinutes!==pay.minutes||segDays!==pay.days){
      throw new Error('확정 급여 구간 합계와 총액이 일치하지 않아요. 다시 불러와 주세요.');
    }
  }
}

function payWarnings(pay:MonthPay) {
  const messages=pay.blockers.map(({code,detail})=>{
    switch(code){
      case 'config_required': return '급여 기준을 먼저 설정해 주세요.';
      case 'initial_unconfirmed': return '첫 단가를 지난 근무에도 적용할지 확인해 주세요.';
      case 'open_attendance': return `퇴근 누락·승인 대기 등 근태 ${detail.count}건을 먼저 확인해 주세요.`;
      case 'not_staff': return '단기 근무 지급에서 정산해 주세요.';
      case 'no_contract': return '이 달은 계약 기간 밖이에요.';
      case 'needs_final_gross': {
        const why=detail.reason==='mixed_basis'?'계산 방식이 바뀌었어요.':detail.reason==='rate_changed'?'월급이 바뀌었어요.':'한 달 중 일부만 계약 기간이에요.';
        return `${why} 최종 세전액과 사유를 입력해 주세요.`;
      }
      case 'below_minimum': return `최저시급 미달 ${pay.below_minimum.length}건 · 총 ${pay.shortfall_total.toLocaleString('ko-KR')}원 부족. 해당 기간의 시급을 정정한 뒤 승인해 주세요.`;
      default: return '승인 조건을 확인할 수 없어요. 다시 불러와 주세요.';
    }
  });
  for(const b of pay.below_minimum){
    messages.push(`${b.work_date} · 시급 ${b.pay_rate.toLocaleString('ko-KR')}원 / 기준 ${b.minimum_reference.toLocaleString('ko-KR')}원 · ${b.minutes}분 · 부족 ${b.shortfall.toLocaleString('ko-KR')}원`);
  }
  const exceedLines=pay.lines.filter(line=>line.break_exceeds===true);
  if(exceedLines.length){
    const dates=exceedLines.map(line=>line.work_date).filter((d):d is string=>Boolean(d));
    messages.push(`휴게 시간이 근무 시간보다 긴 기록 ${exceedLines.length}건${dates.length?`(${dates.join(', ')})`:''}을 확인해 주세요.`);
  }
  if(pay.unknown_year)messages.push('최저시급이 등록되지 않은 해의 근무는 판정을 보류했어요.');
  if(pay.outside_contract.length)messages.push(`계약 기간 밖 근무 · ${pay.outside_contract.map(item=>item.work_date).join(', ')}`);
  // 휴가(2026-12-23): 같은 날 근무·휴가가 그날 근무시간을 넘으면 넘는 휴가는 금액에서 뺐다 — 그날 실제로 일했다면 휴가를 취소해 잔여를 되돌려 주세요.
  const overlap=(pay.leave_warnings??[]).filter(w=>w.code==='leave_overlap');
  if(overlap.length)messages.push(`휴가일에 근무 기록도 있어요(${overlap.map(w=>w.work_date).join(', ')}). 겹친 시간은 유급휴가 금액에서 뺐어요. 그날 실제로 일했다면 휴가를 취소해 남은 연차를 되돌려 주세요.`);
  const belowLeave=(pay.leave_warnings??[]).filter(w=>w.code==='below_minimum');
  if(belowLeave.length)messages.push(`휴가일 시급이 그해 최저시급보다 낮아요(${belowLeave.map(w=>`${w.work_date} · 시급 ${(w.pay_rate??0).toLocaleString('ko-KR')}원 / 기준 ${(w.minimum_reference??0).toLocaleString('ko-KR')}원`).join(', ')}). 단가를 고친 뒤 승인해 주세요.`);
  // 공휴일(5인 이상·모름 사업장만 DB 가 냄): 12/24 부터 새 휴가는 공휴일을 빼고 차감 → 이 경고는 그 전에 승인된 휴가에만 남는다
  const holidayMap=new Map((pay.leave_warnings??[]).filter(w=>w.code==='public_holiday').map(w=>[w.work_date,w.name??'공휴일']));
  const holidayText=holidayLeaveWarning([...holidayMap].map(([date,name])=>({date,name})));
  if(holidayText)messages.push(holidayText);
  const outside=(pay.leave_warnings??[]).filter(w=>w.code==='outside_contract');
  if(outside.length)messages.push(`계약 기간 밖 휴가 · ${outside.map(w=>w.work_date).join(', ')} · 금액에 넣지 않았어요.`);
  messages.push(...holidayMessages(pay));
  return messages;
}

export async function getStaffWageMonth(requestedMonth?:string):Promise<{rows:StaffWagePaymentRow[];hiddenBeforeStart:number}>{
  const context=await requireAdminContext(['owner','operator','super']);
  if(!context.canViewPayroll)throw new Error('급여 열람 권한이 없어요.');
  const {facilityId,accessToken}=context;
  const user=userClient(accessToken);
  const sb=adminClient();
  if(!user||!sb||!facilityId)throw new Error('사업장 또는 서버 연결 정보를 확인하지 못했어요.');
  const currentMonth=wageTodayKST().slice(0,7);
  const selectedMonth=validMonth(requestedMonth)??currentMonth;
  const periodMonth=`${selectedMonth}-01`;
  // 직원별 금액·승인 조건은 한 스냅숏이다. 응답 일부가 없으면 화면과 CSV 모두 중단한다.
  const {data,error}=await user.rpc('staff_month_pay_list',{p_facility_id:facilityId,p_month:periodMonth});
  const invalid='직원 급여 자료 전체를 확인하지 못했어요. 다시 불러와 주세요.';
  if(error||data?.facility_id!==facilityId||data.month!==periodMonth||!Array.isArray(data.rows)||data.count!==data.rows.length)throw new Error(invalid);
  const entries:MonthEntry[]=data.rows;
  const ids=new Set<string>();
  for(const entry of entries){
    if(!entry.staff_id||ids.has(entry.staff_id)||(entry.worker_kind!=='staff'&&entry.pay.state!=='frozen'))throw new Error(invalid);
    ids.add(entry.staff_id);
    checkPay(entry.pay);
  }
  if(!entries.length)return {rows:[],hiddenBeforeStart:0};

  // 보조 조회는 계좌·고용 형태와 등록 전 달 안내, '완료 전 기록' 건수 표시에만 쓴다. 단가·지급액은 읽지 않는다.
  const {data:staff}=await readAllRows(()=>sb.from('facility_staff')
    .select('id,engagement_type,created_at,worker_id,bank_name,account_last4').eq('facility_id',facilityId));
  const profiles=new Map(staff.filter(s=>ids.has(s.id)).map(s=>[s.id,s]));
  if(profiles.size!==ids.size)throw new Error(invalid);
  const workerIds=[...new Set<string>([...profiles.values()].map(s=>s.worker_id).filter(Boolean))];
  const banks=new Map<string,WorkerBankRow>();
  for(let offset=0;offset<workerIds.length;offset+=100){
    for(const [id,bank] of await loadWorkerBanks(sb,workerIds.slice(offset,offset+100)))banks.set(id,bank);
  }
  const last=new Date(periodMonth+'T00:00:00Z');
  last.setUTCMonth(last.getUTCMonth()+1,0);
  const endDate=last.toISOString().slice(0,10);
  const usesAttendance=entries.some(e=>e.worker_kind==='staff'&&e.pay.days>0);
  // '완료 전 기록'은 6차처럼 퇴근 시각까지 찍혔지만 완료가 아닌 근태(지각+퇴근, 시각 넣은 결근 등)만 센다(7차 v3.1).
  // 출퇴근 시각이 없는 결근·휴가·예정은 세지 않는다. 퇴근 전 근태는 DB 가 open_attendance 로 막고 따로 안내한다.
  // 표시와 '근태 기록 없음·공제 칸' 판정에만 쓴다 — 금액·승인 조건은 위 RPC 스냅숏 그대로.
  const {data:notCompleted}=await readAllRows(()=>sb.from('staff_attendances')
    .select('id,staff_id,check_out_at').eq('facility_id',facilityId).gte('work_date',periodMonth).lte('work_date',endDate)
    .neq('status','completed'));
  const excludedMap=new Map<string,number>();
  for(const row of notCompleted as Array<{staff_id:string;check_out_at:string|null}>){
    if(row.check_out_at)excludedMap.set(row.staff_id,(excludedMap.get(row.staff_id)??0)+1);
  }
  let hiddenBeforeStart=0;
  const rows:StaffWagePaymentRow[]=[];
  for(const entry of entries){
    const {staff_id:id,pay}=entry;
    const profile=profiles.get(id)!;
    const {stored}=pay;
    if(!stored&&!entry.contract_start&&!staffInPayrollMonth({...entry,created_at:profile.created_at},periodMonth,endDate,pay.lines.length>0)){
      hiddenBeforeStart++;
      continue;
    }
    const bank=resolveStaffBank({workerId:profile.worker_id,bankName:profile.bank_name,accountLast4:profile.account_last4},banks.get(profile.worker_id));
    const config=pay.blockers.some(b=>b.code==='config_required');
    const manual=pay.blockers.some(b=>b.code==='needs_final_gross');
    const canApprove=!stored&&((pay.approvable&&(pay.gross??0)>0)||(manual&&pay.blockers.length===1));
    // 완료 근무 0일 월급 달. 출퇴근 시각이 없는 결근·휴가(lines kind 'excluded')는 근무일이 아니라 막지 않는다(6차와 같음, 7차 v3).
    // 퇴근 누락·승인 대기(open_attendance)는 DB 승인이 막으므로 여기서도 뺀다.
    // 퇴근 시각까지 찍힌 완료 전 근태가 있으면 '근태 기록 없음'이 아니다 — 6차처럼 '완료 전 기록'(근태 확인 필요) 안내만 두고
    // 공제 칸은 열지 않는다(7차 v3.1). DB 승인 함수는 이 경우 공제를 받지만 화면이 더 보수적이다.
    const timedExcludedCount=excludedMap.get(id)??0;
    const needsAttendanceCheck=!stored&&usesAttendance&&selectedMonth<currentMonth&&pay.days===0&&timedExcludedCount===0
      &&!pay.blockers.some(b=>b.code==='open_attendance')&&pay.segments.some(s=>s.pay_basis==='monthly');
    // DB 승인 함수와 같은 조건: 자동 전액 달 · 근무 0일 · 구간이 모두 월급
    const zeroDayMonthly=!manual&&pay.gross!==null&&pay.gross>0&&pay.days===0&&pay.segments.length>0&&pay.segments.every(s=>s.pay_basis==='monthly');
    rows.push({
      staffId:id,workerName:entry.name,engagementType:profile.engagement_type,periodMonth,
      workedMinutes:pay.minutes,workedDays:pay.days,grossAmount:pay.gross,netAmount:stored?.net_amount??null,
      status:stored?.status??(config?'config_required':selectedMonth===currentMonth?'collecting':'draft'),
      bankName:bank.bankName,accountLast4:bank.accountLast4,bankSource:bank.source,workerLinked:Boolean(profile.worker_id),
      accountReady:bank.source!=='none',saved:Boolean(stored),excludedRecords:timedExcludedCount,
      needsAttendanceCheck,deductionMax:needsAttendanceCheck&&canApprove&&zeroDayMonthly?pay.gross:null,
      needsProration:manual,canApprove,calcToken:pay.calc_token,segments:pay.segments,warnings:payWarnings(pay),
      minimumWageBelow:pay.below_minimum[0]?.minimum_reference??null,
      stored,afterFreezeDiff:pay.after_freeze_diff?.amount??null,editRate:entry.worker_kind==='staff'&&!stored,
      leave:readLeave(pay)!,holiday:readHoliday(pay)!,
    });
  }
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
    estimatedPay:managed.some(row=>row.grossAmount===null)?null:managed.reduce((sum,row)=>sum+row.grossAmount!,0)+(shiftWages??[]).reduce((sum:number,row:any)=>sum+Number(row.gross??0),0),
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
