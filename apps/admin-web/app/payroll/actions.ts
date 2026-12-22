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
    const {data:instruction}=await admin.from('wage_payment_instructions')
      .select('bank_name_snapshot,account_last4_snapshot,shifts!inner(shift_date)')
      .eq('id',id).eq('facility_id',context.facilityId).maybeSingle();
    if(!instruction)throw new Error('지급 요청을 찾지 못했어요.');
    const shift=(instruction as any).shifts;
    const shiftDate=Array.isArray(shift)?shift[0]?.shift_date:shift?.shift_date;
    if(!shiftDate)throw new Error('근무일을 확인하지 못했어요.');
    // 공고 단기 근무는 근무(퇴근)가 끝나면 그달에도 바로 승인한다 — 하루 근무는 끝나는 날 근로관계도 끝나 14일 안 지급(근로기준법 §36)과 맞춘다.
    // 상시 직원의 월 근태 마감과는 떼어 냈다(예전: 이전 달만 승인 + 그달 근태 전체 자동 마감). 금액 고정은 근무 한 건 단위로 DB 가 지킨다:
    // 지급 지시는 퇴근 뒤에만 생기고, 승인 뒤에는 recompute_shift_wage 가 금액을 바꾸지 않으며 correct_shift_attendance 가 정정을 거절한다.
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
  const token=String(formData.get('calc_token')??'').trim();
  const finalText=String(formData.get('final_gross_amount')??'').trim();
  const reason=String(formData.get('manual_reason')??'').trim();
  const finalGross=finalText ? Number(finalText) : null;
  // 근태 0일 월급 달의 결근 공제(hospital_qa_1105 ⑫): 사유는 선택. 금액 상한(월급 이하)은 DB 승인 함수가 다시 본다.
  const deduction=String(formData.get('amount_mode')??'')==='deduction';
  if(action==='approve'){
    if(!token)throw new Error('승인할 급여를 확인하려면 화면을 새로 열어 주세요.');
    if(finalGross!==null&&(!/^\d+$/.test(finalText)||finalGross<=0||finalGross>2147483647))throw new Error('최종 세전액을 올바른 원 단위 금액으로 입력해 주세요.');
    if(finalGross!==null&&!deduction&&reason.length<5)throw new Error('최종 세전액을 정한 사유를 5자 이상 입력해 주세요.');
    if(deduction&&reason.length>200)throw new Error('공제 사유는 200자 안으로 적어 주세요.');
  }
  const sb=userClient(context.accessToken);
  if(!sb)throw new Error('서버 설정을 확인해 주세요.');
  // 직원 승인은 화면에서 본 토큰을 그대로 보내며 마감·검사·저장을 DB 한 트랜잭션에서 끝낸다.
  // 이미 승인된 행의 지급 완료는 기존 이체 준비 → 지급 완료 순서를 유지한다.
  const steps=action==='mark_paid'&&String(formData.get('from')??'')==='approved'?['mark_exported','mark_paid']:[action];
  for(const [index,step] of steps.entries()){
    const {data,error}=await sb.rpc('transition_staff_wage_payment',{
      p_facility_id:context.facilityId,p_staff_id:staffId,p_month:periodMonth,p_action:step,
      p_calc_token:step==='approve'?token:null,p_auto_close:step==='approve',
      p_final_gross:step==='approve'?finalGross:null,p_manual_reason:step==='approve'?reason||null:null,
    });
    const next=step==='approve'?'approved':step==='mark_exported'?'exported':'paid';
    if(error||data?.status!==next){
      if(index>0)revalidatePath('/payroll');
      const message=error?.code==='P0001'?error.message:'직원 급여 처리 결과를 확인하지 못했어요.';
      throw new Error(/새로|다시/.test(message)?message:`${message} 새로고침 후 다시 확인해 주세요.`);
    }
  }
  revalidatePath('/payroll');
}
