'use server';
import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { requireAdminContext } from '@/lib/admin-auth';
import { userClient } from '@/lib/supabase';
import { correctedInstant } from '../../lib/attendance-correction';

const text=(f:FormData,k:string)=>String(f.get(k)??'').trim();
const validMonth=(v:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
function refreshAttendance(){
  revalidatePath('/attendance-history');revalidatePath('/attendance-history/staff/[staffId]','page');
  revalidatePath('/payroll');revalidatePath('/timesheet');revalidatePath('/gig-pay');revalidatePath('/');
}

export async function setAttendancePeriodAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const month=text(form,'month'),action=text(form,'action'),reason=text(form,'reason');
  if(!validMonth(month)||!['close','reopen'].includes(action)||reason.length<5)throw new Error('마감 월과 사유를 확인해 주세요.');
  const {error}=await sb.rpc('set_attendance_period_state',{p_facility_id:context.facilityId,p_month:`${month}-01`,p_action:action,p_reason:reason});
  if(error)throw new Error(error.code==='P0001'?error.message:'근태 마감 상태를 저장하지 못했어요.');
  refreshAttendance();
}

export async function correctStaffAttendanceAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const id=text(form,'attendance_id'),month=text(form,'month'),reason=text(form,'reason');
  const checkIn=text(form,'check_in'),checkOut=text(form,'check_out'),breakText=text(form,'break_minutes');const breakMinutes=Number(breakText);
  // 사유는 선택(2026-12-09) — 비우면 DB 가 '사유 없이 수정'으로 남긴다(20261209120000). 누가·언제·무엇을 바꿨는지는 수정 이력에 그대로
  if(!id||!validMonth(month)||reason.length>500||!checkIn||!checkOut||!breakText||!Number.isInteger(breakMinutes)||breakMinutes<0||breakMinutes>480)throw new Error('수정 시간·휴게시간을 확인해 주세요.');
  // 폼은 분까지만 보낸다 — 손대지 않은 칸은 저장된 시각을 초까지 그대로 쓴다(lib/attendance-correction.ts). 저장된 값을 못 읽으면 저장하지 않는다
  const {data:current,error:readError}=await sb.from('staff_attendances').select('check_in_at,check_out_at').eq('id',id).eq('facility_id',context.facilityId).maybeSingle();
  if(readError)throw new Error('근태 수정과 이력을 저장하지 못했어요. 다시 확인해 주세요.');
  const checkInAt=correctedInstant(checkIn,current?.check_in_at??null),checkOutAt=correctedInstant(checkOut,current?.check_out_at??null);
  if(!checkInAt||!checkOutAt||new Date(checkOutAt)<=new Date(checkInAt))throw new Error('퇴근시간은 출근시간보다 늦어야 해요.');
  const {error}=await sb.rpc('correct_staff_attendance',{
    p_facility_id:context.facilityId,p_attendance_id:id,p_month:`${month}-01`,
    p_check_in:checkInAt,p_check_out:checkOutAt,p_break_minutes:breakMinutes,p_reason:reason,
  });
  if(error)throw new Error(error.code==='P0001'?error.message:'근태 수정과 이력을 저장하지 못했어요. 다시 확인해 주세요.');
  refreshAttendance();
}

// 공고 근무 근태 정정 — 퇴근 누락·잘못 찍힌 시각을 사유와 함께 고치고 임금·지급 지시를 다시 계산한다(D7).
// 관리자 간편 퇴근 처리는 '지금' 시각을 찍으므로 지난 근무에는 이 경로만 쓴다.
export async function correctShiftAttendanceAction(form:FormData){
  const context=await requireAdminContext(['owner','operator','super']);const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  const id=text(form,'attendance_id'),reason=text(form,'reason'),checkIn=text(form,'check_in'),checkOut=text(form,'check_out');
  if(!id||reason.length>500||!checkIn||!checkOut)throw new Error('출퇴근 시간을 확인해 주세요.');
  const inAt=new Date(`${checkIn}:00+09:00`),outAt=new Date(`${checkOut}:00+09:00`);
  if(!Number.isFinite(inAt.getTime())||!Number.isFinite(outAt.getTime())||outAt<=inAt)throw new Error('퇴근시간은 출근시간보다 늦어야 해요.');
  const {error}=await sb.rpc('correct_shift_attendance',{p_attendance_id:id,p_check_in:inAt.toISOString(),p_check_out:outAt.toISOString(),p_reason:reason});
  if(error)throw new Error(error.code==='P0001'?error.message:'근무 시간을 저장하지 못했어요. 다시 확인해 주세요.');
  refreshAttendance();
}

// 서버 액션이 던진 문구는 운영 빌드에서 'An error occurred in the Server Components render…'로 가려진다.
// 폼(HistoryActionForm)이 거절 사유를 그대로 보이도록 결과로 돌려준다(lib/actions/facility.ts asResult·runWorkforceAction 과 같은 방식).
export type AttendanceHistoryActionKind='correct'|'correct-shift'|'period';
export async function runAttendanceHistoryAction(kind:AttendanceHistoryActionKind,form:FormData):Promise<{ok:boolean;error?:string}>{
  try{
    const actions:Record<AttendanceHistoryActionKind,(data:FormData)=>Promise<void>>={
      correct:correctStaffAttendanceAction,'correct-shift':correctShiftAttendanceAction,period:setAttendancePeriodAction,
    };
    await actions[kind](form);
    return {ok:true};
  }catch(error){
    unstable_rethrow(error);
    return {ok:false,error:error instanceof Error&&error.message?error.message:'저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.'};
  }
}
