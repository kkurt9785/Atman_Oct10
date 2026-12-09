'use server';
import { revalidatePath } from 'next/cache';
import { requireAdminContext } from '@/lib/admin-auth';
import { adminClient, userClient } from '@/lib/supabase';

export async function updatePaymentStatus(formData: FormData) {
  const context = await requireAdminContext(['owner','super']);
  if (!context.canViewPayroll) throw new Error('급여 처리 권한이 없어요.');
  const id = String(formData.get('id') ?? '');
  const action = String(formData.get('action') ?? '');
  if (!id || !['approve','mark_exported','mark_paid'].includes(action)) throw new Error('올바르지 않은 지급 요청이에요.');
  if(action==='approve'){
    const admin=adminClient();
    if(!admin)throw new Error('서버 설정을 확인해 주세요.');
    const {data:facility}=await admin.from('facilities').select('is_demo')
      .eq('id',context.facilityId).maybeSingle();
    const {data:instruction}=await admin.from('wage_payment_instructions')
      .select('bank_name_snapshot,account_last4_snapshot,shifts!inner(shift_date)')
      .eq('id',id).eq('facility_id',context.facilityId).maybeSingle();
    if(!instruction)throw new Error('지급 요청을 찾지 못했어요.');
    const shift=(instruction as any).shifts;
    const shiftDate=Array.isArray(shift)?shift[0]?.shift_date:shift?.shift_date;
    const currentMonth=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
    if(!shiftDate)throw new Error('근무일을 확인하지 못했어요.');
    if(!facility?.is_demo){
      if(shiftDate.slice(0,7)>=currentMonth)throw new Error('급여 승인은 마감된 이전 달 근무부터 가능해요.');
      await closeMonthForApproval(context.facilityId,context.accessToken,`${shiftDate.slice(0,7)}-01`);
    }
    if(!instruction.bank_name_snapshot||!/^\d{4}$/.test(instruction.account_last4_snapshot??''))throw new Error('근무자의 지급 은행과 계좌 끝 4자리를 먼저 확인해 주세요.');
  }
  const sb = userClient(context.accessToken);
  if (!sb) throw new Error('서버 설정을 확인해 주세요.');
  // '이체 준비' 단계는 화면에서 뺐다 — 승인된 건의 지급 완료는 이체 준비 → 지급 완료를 이어서 기록한다(DB 상태 순서는 그대로)
  const steps = action === 'mark_paid' && String(formData.get('from') ?? '') === 'approved' ? ['mark_exported', 'mark_paid'] : [action];
  for (const [index, step] of steps.entries()) {
    const { error } = await sb.rpc('update_wage_payment_status', {
      p_instruction_id: id, p_action: step, p_payment_reference: null, p_dispute_reason: null,
    });
    // 앞 단계(이체 준비)가 이미 기록됐으면 화면을 새로 읽어 바뀐 상태를 보여 준다
    if (error) { if (index > 0) revalidatePath('/payroll'); throw new Error(error.message); }
  }
  revalidatePath('/payroll');
}

export async function runPayrollAction(kind:'marketplace'|'staff',formData:FormData){
  try{
    if(kind==='marketplace')await updatePaymentStatus(formData);
    else await updateStaffPaymentStatus(formData);
    return {ok:true,error:''};
  }catch(error){
    return {ok:false,error:error instanceof Error?error.message:'처리하지 못했어요. 다시 시도해 주세요.'};
  }
}

export async function updateStaffPaymentStatus(formData:FormData){
  const context=await requireAdminContext(['owner','super']);
  if(!context.canViewPayroll)throw new Error('급여 처리 권한이 없어요.');
  const staffId=String(formData.get('staff_id')??'');
  const periodMonth=String(formData.get('period_month')??'');
  const action=String(formData.get('action')??'');
  if(!staffId||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(periodMonth)||!['approve','mark_exported','mark_paid'].includes(action)) throw new Error('올바르지 않은 직원 급여 요청이에요.');
  const finalText=String(formData.get('final_gross_amount')??'').trim();
  const finalGross=finalText ? Number(finalText) : null;
  if(finalGross!==null&&(!Number.isSafeInteger(finalGross)||finalGross<=0||finalGross>2147483647))throw new Error('최종 세전액을 올바른 원 단위 금액으로 입력해 주세요.');
  const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  if(action==='approve')await closeMonthForApproval(context.facilityId,context.accessToken,periodMonth);
  // 승인된 급여의 지급 완료는 이체 준비 → 지급 완료를 이어서 기록한다(화면에서 '이체 준비 완료 표시' 단계를 뺌, DB 상태 순서는 그대로)
  const steps=action==='mark_paid'&&String(formData.get('from')??'')==='approved'?['mark_exported','mark_paid']:[action];
  for(const [index,step] of steps.entries()){
    // Authorization, fresh totals, state transition and audit are one DB transaction.
    const {error}=await sb.rpc('transition_staff_wage_payment',{
      p_facility_id:context.facilityId,p_staff_id:staffId,p_month:periodMonth,
      p_action:step,p_final_gross:step==='approve'?finalGross:null,
    });
    if(error){if(index>0)revalidatePath('/payroll');throw new Error(error.message || '직원 급여 상태를 저장하지 못했어요.');}
  }
  revalidatePath('/payroll');
}

// 마감 전 달이면 지급 승인이 근태 마감을 겸한다(2026-12-09, 정산 13 → 4). 전에는 근태 → 전체 근태 내역 → 지난달 → 마감 메모 5자 → 마감하기를
// 먼저 거쳐야 승인이 됐다. 마감 조건(퇴근 누락·승인 대기 기록이 없을 것)은 DB 함수가 그대로 검사하고, 걸리면 그 안내가 승인 버튼 아래에 뜬다.
// 마감은 근태 내역의 '마감 풀기'로 되돌릴 수 있다. 메모는 자동으로 남긴다.
const AUTO_CLOSE_REASON='급여 지급 승인과 함께 마감';
async function closeMonthForApproval(facilityId:string,accessToken:string,periodMonth:string){
  const admin=adminClient();
  const sb=userClient(accessToken);
  if(!admin||!sb)throw new Error('서버 설정을 확인해 주세요.');
  const {data:closure}=await admin.from('attendance_period_closures').select('status').eq('facility_id',facilityId).eq('period_month',periodMonth).maybeSingle();
  if(closure?.status==='closed')return;
  const {error}=await sb.rpc('set_attendance_period_state',{p_facility_id:facilityId,p_month:periodMonth,p_action:'close',p_reason:AUTO_CLOSE_REASON});
  if(error)throw new Error(error.message||'근태를 마감하지 못했어요.');
}
