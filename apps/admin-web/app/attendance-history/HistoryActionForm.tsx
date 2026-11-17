'use client';
import { useRef, useState } from 'react';
import { runAttendanceHistoryAction, type AttendanceHistoryActionKind } from './actions';

export function HistoryActionForm({kind,children,className=''}:{kind:AttendanceHistoryActionKind;children:React.ReactNode;className?:string}){
  const [pending,setPending]=useState(false);const [message,setMessage]=useState('');const busy=useRef(false);
  async function submit(form:FormData){
    if(busy.current)return;
    busy.current=true;setPending(true);setMessage('');
    // 거절 사유는 던지지 않고 결과로 받는다 — 던진 문구는 운영 빌드에서 영어 문장으로 가려진다
    try{const result=await runAttendanceHistoryAction(kind,form);setMessage(result.ok?'저장했어요.':result.error??'저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.');}
    catch{setMessage('저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.');}
    finally{busy.current=false;setPending(false);}
  }
  return <form className={className} action={submit} aria-busy={pending}>
    <fieldset disabled={pending} className="min-w-0 disabled:opacity-60">{children}</fieldset>
    {message&&<p role={message==='저장했어요.'?'status':'alert'} className={`mt-2 text-[0.6875rem] font-bold ${message==='저장했어요.'?'text-success':'text-red-600'}`}>{message}</p>}
    {pending&&<p role="status" className="mt-2 text-[0.75rem] font-bold text-primary">저장 중이에요. 잠시만 기다려 주세요.</p>}
  </form>;
}
