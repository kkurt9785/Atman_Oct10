'use client';

import { useState } from 'react';
import { WorkforceActionForm } from '@/components/WorkforceActionForm';
import {
  BUSINESS_CANCEL_WARNING, BUSINESS_REASON_MIN, CANCEL_REASON_MAX, LEAVE_CANCEL_REASONS,
  leaveCancelReasonAllowed, leaveCancelResultMessage, type LeaveCancelReasonCode,
} from '@/lib/leave-cancel';
import { useLeaveCancelNotice } from './LeaveCancelNotice';

// 승인한 휴가 취소 — 사유 3개 중 하나를 고른다. 고를 수 없는 사유는 흐리게 두고 이유를 적는다.
// ③ 사업장 사정은 경고와 사유 글(5자 이상)을 받는다. 같은 규칙을 서버·DB 가 한 번 더 확인한다.
export function LeaveCancelForm({ requestId, startDate, today, cancelRequested }:{
  requestId:string; startDate:string; today:string; cancelRequested:boolean;
}){
  const [open,setOpen]=useState(false);
  const [code,setCode]=useState<LeaveCancelReasonCode|''>(cancelRequested?'worker_request':'');
  const notify=useLeaveCancelNotice();
  if(!open)return <button type="button" onClick={()=>setOpen(true)} className="mt-3 h-11 w-full rounded-xl border border-line text-label font-bold text-sub">승인 취소</button>;
  return <WorkforceActionForm kind="cancel_leave" values={{request_id:requestId,start_date:startDate}} className="mt-3 grid gap-2 rounded-xl bg-bg p-3" successMessage="" onSuccess={(data)=>notify(leaveCancelResultMessage(data))}>
    <p className="text-label font-bold text-ink">취소 사유를 골라 주세요</p>
    {LEAVE_CANCEL_REASONS.map((reason)=>{const allowed=leaveCancelReasonAllowed(reason.code,startDate,today);return <label key={reason.code} className={`flex items-start gap-2 rounded-lg bg-white px-3 py-2.5 ${allowed?'cursor-pointer':'opacity-40'}`}>
      <input type="radio" name="reason_code" value={reason.code} required disabled={!allowed} checked={code===reason.code} onChange={()=>setCode(reason.code)} className="mt-1"/>
      <span><b className="text-label text-ink">{reason.label}</b><span className="block text-[0.8125rem] text-sub">{reason.hint}</span></span>
    </label>;})}
    {code==='business'&&<p role="alert" className="rounded-lg bg-warning-light px-3 py-2 text-[0.8125rem] font-bold text-warning">{BUSINESS_CANCEL_WARNING}</p>}
    <label className="text-[0.8125rem] text-sub">사유 글{code==='business'?` (필수, ${BUSINESS_REASON_MIN}자 이상)`:' (선택)'}
      <input name="cancel_reason" required={code==='business'} minLength={code==='business'?BUSINESS_REASON_MIN:undefined} maxLength={CANCEL_REASON_MAX}
        placeholder={code==='business'?'예: 같은 날 2명 결근, 대체 인력 없음':'선택'} className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3"/></label>
    <p className="text-[0.8125rem] text-sub">근태 마감·급여 승인된 달의 휴가는 취소할 수 없어요. 취소하면 근무자에게 알림이 가요.</p>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" onClick={()=>setOpen(false)} className="h-11 rounded-xl border border-line bg-white text-label font-bold text-sub">그대로 두기</button>
      <button disabled={!code} className="h-11 rounded-xl bg-ink text-label font-bold text-white disabled:opacity-30">휴가 취소</button>
    </div>
  </WorkforceActionForm>;
}

// 근무자의 취소 요청 반려 — 화면이 본 요청 시각을 함께 보내 그사이 새로 온 요청은 반려하지 않는다
export function LeaveDeclineButton({ requestId, requestedAt }:{ requestId:string; requestedAt:string }){
  const notify=useLeaveCancelNotice();
  return <WorkforceActionForm kind="decline_leave_cancel" values={{request_id:requestId,requested_at:requestedAt}} className="mt-2" successMessage="" onSuccess={()=>notify('취소 요청을 반려했어요. 휴가는 그대로예요.')}>
    <button className="h-11 w-full rounded-xl border border-line bg-white text-label font-bold text-sub">요청 반려(휴가 유지)</button>
  </WorkforceActionForm>;
}
