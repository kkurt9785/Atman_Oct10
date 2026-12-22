import Link from 'next/link';

type Stage='recruit'|'applications'|'attendance'|'payroll'|'staff'|'leave';
const STEPS:[Stage,string,string][]=[
  ['recruit','모집','/shifts'],['applications','지원 확정','/applications'],
  ['attendance','근무 확인','/timesheet'],['payroll','지급','/payroll'],
];
// 우리 직원을 관리하는 사업장(의원·약국)의 흐름 — 모집이 아니라 등록에서 시작한다
const STAFF_STEPS:[Stage,string,string][]=[
  ['staff','직원 등록','/staff'],['attendance','출퇴근','/timesheet'],
  ['leave','연차','/leave'],['payroll','급여','/payroll'],
];

export function OperationsFlow({active,compact=false,variant='recruit'}:{active?:Stage;compact?:boolean;variant?:'recruit'|'staff'}){
  const steps=variant==='staff'?STAFF_STEPS:STEPS;
  return <nav aria-label={variant==='staff'?'직원 등록부터 급여까지 운영 흐름':'모집부터 지급까지 운영 흐름'} className={`rounded-2xl border border-line bg-white ${compact?'px-3 py-0.5':'px-3 py-1'} shadow-sm`}>
    <div className="flex items-center justify-between gap-1">
      {/* v2.2: 현재 단계 = 아래 2px 남보라 밑줄 + 진한 글자(선택 칩의 연보라 바탕·테두리와 다른 모양, '지금 여기' 표시). 연한 바탕만 있던 v2 는 흰 바탕과 1.09 라 안 보였다 */}
      {steps.map(([key,label,href],index)=><span key={key} className="contents"><Link href={href} aria-current={active===key?'step':undefined} className={`inline-flex min-h-11 min-w-11 items-center justify-center text-center leading-tight border-b-2 px-1 text-[0.75rem] font-extrabold ${active===key?'border-primary text-primary-dark':'border-transparent text-sub'}`}>{index+1}. {label}</Link>{index<steps.length-1&&<span className="text-line" aria-hidden>→</span>}</span>)}
    </div>
  </nav>;
}
