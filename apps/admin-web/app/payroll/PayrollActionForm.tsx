'use client';

import { useState, useTransition } from 'react';
import { runPayrollAction } from './actions';
import { useRouter } from 'next/navigation';

export function PayrollActionForm({kind,action,values,label,className,needsAmount=false,amountLabel='최종 세전액(원)',deductionMax}:{
  kind:'marketplace'|'staff'; action:'approve'|'mark_exported'|'mark_paid';
  values:Record<string,string>; label:string; className:string; needsAmount?:boolean; amountLabel?:string;
  /** 근태 0일 월급 달(hospital_qa_1105 ⑫ 결정 4b): 월급 그대로가 기본, 결근이 있었으면 공제한 금액(이 값 이하)을 넣는다. */
  deductionMax?:number;
}){
  const deduction=!needsAmount&&deductionMax!==undefined&&deductionMax>0;
  const [pending,startTransition]=useTransition();
  const [error,setError]=useState('');
  // 지급 완료는 되돌릴 수 없는 액션 — window.confirm 대신 2단계 확인(arming) 규약 적용
  const [armed,setArmed]=useState(false);
  const needsArming=action==='mark_paid';
  return <form className="mt-3" action={(data)=>{
    setError('');
    startTransition(async()=>{
      const result=await runPayrollAction(kind,data);
      if(!result.ok)setError(result.error);
      setArmed(false);
    });
  }}>
    {Object.entries(values).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
    <input type="hidden" name="action" value={action}/>
    {needsAmount&&<><label className="mb-2 block text-[0.75rem] font-bold text-ink">{amountLabel}
      <input name="final_gross_amount" type="number" min="1" step="1" required max="2147483647" placeholder="사업장이 검토한 최종 금액" className="mt-1 h-11 w-full rounded-xl border border-amber-300 bg-white px-3 text-label"/>
    </label>
    <label className="mb-2 block text-[0.75rem] font-bold text-ink">최종액을 정한 사유(5자 이상)
      <input name="manual_reason" required minLength={5} className="mt-1 h-11 w-full rounded-xl border border-amber-300 bg-white px-3 text-label"/>
    </label></>}
    {deduction&&<><input type="hidden" name="amount_mode" value="deduction"/>
    <label className="mb-2 block text-[0.75rem] font-bold text-ink">근태 확인 후 최종 세전액(원)
      <input name="final_gross_amount" type="number" min="1" step="1" required max={deductionMax} defaultValue={deductionMax} placeholder="사업장이 검토한 최종 금액" className="mt-1 h-11 w-full rounded-xl border border-amber-300 bg-white px-3 text-label"/>
    </label>
    <label className="mb-2 block text-[0.75rem] font-bold text-ink">공제 사유(공제할 때만 · 선택)
      <input name="manual_reason" maxLength={200} placeholder="예: 11/12~11/13 결근 2일" className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-label"/>
    </label></>}
    {/* 두 버튼의 key 가 달라야 한다 — 같으면 React 가 같은 DOM 버튼의 type 만 button→submit 으로 바꿔서,
        '지급 완료 표시'를 누른 그 한 번의 클릭이 곧바로 폼을 제출한다(2단계 확인이 한 번에 확정, 2026-12-04 관리자 검증 #2) */}
    {needsArming&&!armed
      ? <button key="arm" type="button" onClick={()=>setArmed(true)} className={className}>{label}</button>
      : <button key="submit" type="submit" disabled={pending} className={`${className} disabled:opacity-50`}>{pending?'처리 중...':needsArming?'이체 확인했어요 · 지급 완료 확정':label}</button>}
    {needsArming&&armed&&!pending&&<button type="button" onClick={()=>setArmed(false)} className="mt-1.5 w-full text-center text-[0.75rem] font-bold text-sub">아직이에요 (취소)</button>}
    {needsArming&&armed&&<p role="status" className="mt-1.5 text-center text-[0.6875rem] text-sub">실제 계좌이체를 확인한 뒤 확정해 주세요. 되돌릴 수 없어요.</p>}
    {error&&<p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[0.75rem] font-bold text-red-600">{error}</p>}
  </form>;
}

// 첫 단가의 과거 영향은 DB에서 미리 보여 준 뒤 같은 입력으로 한 번 더 확인한다.
// 조각 3f: version 은 이력 조회가 준 양식 번호다. STALE(또는 결과를 모르는 실패) 뒤에는 이 양식 번호로
// 다시 내지 않는다 — 화면을 새로 열어 새 양식 번호가 올 때까지 입력·저장 버튼을 잠근다.
// 하한 미달 거절은 3f 가 거절받은 그 양식의 오타 정정만 허용하므로 잠그지 않는다.
export function StaffRateForm({version,children}:{version:number;children:React.ReactNode}){
  const router=useRouter();
  const [pending,setPending]=useState(false);
  const [notice,setNotice]=useState<{version:number;message:string;confirm?:boolean;error?:boolean}>();
  const [staleVersion,setStaleVersion]=useState<number>();
  const stale=staleVersion===version;
  const confirming=!stale&&notice?.version===version&&notice.confirm;
  return <form className="mt-3 grid grid-cols-2 gap-2" onChange={()=>{if(!stale)setNotice(undefined);}} onSubmit={async event=>{
    event.preventDefault();
    if(pending||stale)return;
    const form=new FormData(event.currentTarget);
    if(confirming)form.set('confirm_initial','on');
    setPending(true);
    try{
      const {runWorkforceAction}=await import('../../lib/actions/clinic-workforce');
      const result=await runWorkforceAction('set_staff_pay',form);
      const data=result.data as {message?:string;needsConfirmInitial?:boolean;stale?:boolean}|undefined;
      if(!result.ok){
        if(data?.stale)setStaleVersion(version);
        setNotice({version,message:result.error??'다시 확인해 주세요.',confirm:data?.stale?false:data?.needsConfirmInitial,error:true});
        return;
      }
      setNotice({version,message:data?.message??'저장했어요.'});
      router.refresh();
    }catch{
      setStaleVersion(version);
      setNotice({version,message:'저장 결과를 확인하지 못했어요. 화면을 새로 열어 주세요.',error:true});
    }finally{
      setPending(false);
    }
  }}>
    <fieldset key={version} className="contents" disabled={pending||stale}>{children}</fieldset>
    {notice&&(!notice.error||notice.version===version)&&<p role={notice.error?'alert':'status'} className={`col-span-2 rounded-xl p-3 text-label ${notice.error?'bg-amber-50 text-amber-800':'bg-success/10 text-success'}`}>{notice.message}</p>}
    {stale&&<p role="status" className="col-span-2 text-[0.75rem] leading-5 text-sub">이 양식으로는 다시 저장할 수 없어요. 화면을 새로 열어 최신 단가를 확인한 뒤 입력해 주세요.</p>}
    {stale&&<button type="button" onClick={()=>router.refresh()} className="col-span-2 min-h-11 rounded-xl border border-ink text-label font-bold text-ink">화면 새로 열기</button>}
    <button type="submit" disabled={pending||stale} className="col-span-2 min-h-11 rounded-xl bg-ink text-label font-bold text-white disabled:opacity-50">
      {pending?'처리 중…':stale?'새로 연 뒤 저장할 수 있어요':confirming?'지난 근무에도 적용하고 저장':'급여 기준 저장'}
    </button>
    {confirming&&<button type="button" disabled={pending} onClick={()=>setNotice(undefined)} className="col-span-2 min-h-11 text-label">취소</button>}
  </form>;
}
