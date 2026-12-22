import { AttendanceReview } from '@/components/AttendanceReview';
import { needsAttendanceReview } from '@/lib/attendance-review';
import Link from 'next/link';
import { suggestedCheckOut } from '@/lib/missing-checkouts';
import { ReasonField } from '@/components/ReasonField';
// 수정 폼 기본값과 서버의 '손대지 않은 칸' 판정이 같은 변환을 쓴다
import { localInput } from '@/lib/attendance-correction';
import { Card } from '@/components/ui';
import { getAttendanceHistory } from '@/lib/db/attendance-history';
import { HistoryActionForm } from './HistoryActionForm';
import { ManageBackLink } from '@/components/ManageBackLink';
import { AttendanceTabs } from '@/components/AttendanceTabs';
import { formatDate } from '@/lib/format';
import { getShop } from '@/lib/db/shop';
import { toneOf } from '@/brand-palette';

const STATUS:Record<string,string>={scheduled:'예정',working:'근무 중',checkout_pending:'승인 대기',completed:'완료',late:'지각',absent:'결근',leave:'휴가'};
const ENGAGEMENT:Record<string,string>={regular:'상시',fixed_term:'기간제',temporary:'임시',daily:'단기',shift:'공고 근무'};
const AUTH:Record<string,string>={GPS:'위치',GPS_QR:'위치+QR',QR:'QR',QR_FALLBACK:'QR 보완',WORKPLACE_NET:'사업장 네트워크',ADMIN:'관리자',qr:'기존 QR',button:'원터치'};
function moveMonth(month:string,delta:number){const d=new Date(`${month}-01T00:00:00Z`);d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,7);}
// 서버 컴포넌트에서 렌더되므로 timeZone 필수 — Vercel(UTC)에서 9시간 어긋남 방지
function dt(iso:string|null){if(!iso)return '—';return new Date(iso).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'});}


export default async function AttendanceHistoryPage({searchParams}:{searchParams:Promise<{month?:string;type?:string;status?:string}>}){
  const p=await searchParams;const current=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
  // 목록은 최근 3개월까지만 — 그 이전 이력은 직원별 근태 페이지에서 조회
  const minMonth=moveMonth(current,-2);
  const requested=/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month??'')?p.month!:current;
  const month=requested<minMonth?minMonth:requested>current?current:requested;
  const clampedOld=requested<minMonth;
  const type=['all','staff','shift'].includes(p.type??'')?p.type!:'all';const status=['all','completed','issue','working'].includes(p.status??'')?p.status!:'all';
  const [{rows,closed},shop]=await Promise.all([getAttendanceHistory(month),getShop()]);
  const todayKst=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const visible=rows.filter(r=>(type==='all'||r.kind===type)&&(status==='all'||(status==='issue'?needsAttendanceReview(r):r.status===status)));
  const total=rows.reduce((s,r)=>s+r.workedMinutes,0),issues=rows.filter(needsAttendanceReview).length;
  const unsettled=rows.filter(row=>row.recognitionPending).length;
  return <main className="px-4 pb-28">
    {/* 단기 근무지에서 '인력 운영'(병원용 메뉴)으로 돌아가면 휴가 관리까지 열렸다 */}
    <ManageBackLink href={shop?.mode==='gig'?'/more':'/more/operations'} label={shop?.mode==='gig'?'관리':'인력 운영'} />
    <AttendanceTabs active="month"/>
    <div className="mt-3 px-1"><p className="text-label font-bold text-primary">수정·감사 기록</p><h1 className="text-display font-extrabold">근태 내역</h1><p className="mt-1 text-label text-sub">확인이 필요한 날짜를 찾고 출퇴근 기록을 수정해요.</p></div>
    <div className="mt-4 flex gap-2"><Link href={`/attendance-summary?month=${month}`} className="flex h-10 flex-1 items-center justify-center rounded-xl border border-line bg-white text-[0.75rem] font-bold">← 월 요약</Link><a href={`/api/attendance/export?month=${month}`} className="flex h-10 flex-1 items-center justify-center rounded-xl bg-ink text-[0.75rem] font-bold text-white">CSV 내려받기</a></div>
    <div className="mt-4 flex items-center justify-between rounded-2xl bg-white p-2 shadow-sm">{month>minMonth?<Link href={`/attendance-history?month=${moveMonth(month,-1)}&type=${type}&status=${status}`} aria-label="이전 달" className="flex h-11 w-11 items-center justify-center rounded-xl text-xl">‹</Link>:<span className="flex h-11 w-11 items-center justify-center text-xl text-line" aria-hidden="true">‹</span>}<b className="text-[0.875rem]">{month.slice(0,4)}년 {Number(month.slice(5,7))}월</b>{month<current?<Link href={`/attendance-history?month=${moveMonth(month,1)}&type=${type}&status=${status}`} aria-label="다음 달" className="flex h-11 w-11 items-center justify-center rounded-xl text-xl">›</Link>:<span className="flex h-11 w-11 items-center justify-center text-xl text-line" aria-hidden="true">›</span>}</div>
    {clampedOld&&<p role="status" className="mt-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[0.75rem] font-bold text-amber-700">요청한 달은 목록 범위(최근 3개월) 밖이라 {minMonth.slice(0,4)}년 {Number(minMonth.slice(5,7))}월로 이동했어요.</p>}
    {month<=minMonth&&<p className="mt-2 px-1 text-[0.6875rem] text-sub">더 오래된 기록은 아래 이름을 눌러 한 사람씩 보는 근태에서 확인해 주세요.</p>}
    <div className="mt-3 grid grid-cols-3 gap-2"><Card className="p-3"><p className="text-[0.6875rem] text-sub">근태 기록</p><b className="mt-1 block text-title">{rows.length}건</b></Card><Card className="p-3"><p className="text-[0.6875rem] text-sub">총 인정 근무</p><b className="mt-1 block text-title">{Math.floor(total/60)}시간{total%60?` ${total%60}분`:''}</b></Card><Card className="p-3"><p className="text-[0.6875rem] text-sub">확인 필요</p><b className={`mt-1 block text-title ${issues>0?'text-red-600':'text-ink'}`}>{issues}건</b></Card></div>
    {unsettled>0&&<p role="status" className="mt-2 text-[0.75rem] text-amber-700">공고 근무 {unsettled}건은 정산 전이라 인정 근무 합계에서 제외했어요.</p>}
    <div className="mt-4 flex gap-2 overflow-x-auto pb-1" aria-label="근태 빠른 필터">
      {/* '등록 직원'은 직접 등록한 사람, '단기 근무자'는 공고로 온 사람을 뜻한다. 단기 근무지는 전원이 직접 등록이라 '단기 근무자'를 누르면 기록이 사라진 것처럼 보였다 */}
      {[['all','all','전체'],...(shop?.mode==='gig'?[]:[['staff','all','등록 직원'],['shift','all','단기 근무자']]),['all','issue',`확인 필요 ${issues}`],['all','completed','완료']].map(([nextType,nextStatus,label])=><Link key={`${nextType}-${nextStatus}`} href={`/attendance-history?month=${month}&type=${nextType}&status=${nextStatus}`} className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3.5 text-[0.75rem] font-bold ${(type===nextType&&status===nextStatus)?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'border border-line bg-white text-sub'}`}>{label}</Link>)}
    </div>
    <Card className={`mt-4 border ${closed?'border-emerald-200 bg-emerald-50':'border-amber-200 bg-amber-50'}`}>
      <div className="flex items-start justify-between gap-3"><div><p className="text-[0.8125rem] font-extrabold">{closed?'이 달 근태를 마감했어요':month===current?'이번 달 근태를 집계하고 있어요':'아직 마감하지 않은 근태예요'}</p><p className="mt-1 text-[0.75rem] text-sub">{closed?'고치려면 사유를 적고 마감을 풀어 주세요.':month===current?'월이 끝난 다음 달부터 마감할 수 있어요.':(shop?.mode==='gig'?'기록 확인 후 마감하면 지급 기준이 고정돼요.':'기록 확인 후 마감하면 급여 검토 기준이 고정돼요.')}</p></div><span className="shrink-0 rounded-full bg-white px-2 py-1 text-[0.6875rem] font-bold">{closed?'마감':'진행 중'}</span></div>
      {(closed||month<current)&&<HistoryActionForm kind="period" className="mt-3"><input type="hidden" name="month" value={month}/><input type="hidden" name="action" value={closed?'reopen':'close'}/><input name="reason" required minLength={5} placeholder={closed?'마감을 푸는 사유 (5자 이상)':'마감 메모 (5자 이상) 예: 근태 확인 완료'} className="h-10 w-full rounded-xl border border-line bg-white px-3 text-[0.75rem]"/><button className={`mt-2 h-10 w-full rounded-xl text-[0.75rem] font-bold text-white ${closed?'bg-amber-600':'bg-success'}`}>{closed?'마감 풀기':'이 달 근태 마감하기'}</button></HistoryActionForm>}
    </Card>
    <div className="mt-5 space-y-3">{visible.length===0?<Card className="py-9 text-center font-bold">조건에 맞는 근태 기록이 없어요.</Card>:visible.map(row=><Card key={`${row.kind}-${row.id}`} id={`att-${row.kind}-${row.id}`} className="scroll-mt-24 p-4">
      <div className="flex justify-between gap-3"><div><div className="flex items-center gap-2">{row.staffId?<Link href={`/attendance-history/staff/${row.staffId}?month=${month}`} className="font-bold text-primary underline-offset-2 hover:underline">{row.name}</Link>:<b>{row.name}</b>}<span className="rounded bg-bg px-1.5 py-0.5 text-[0.6875rem] font-bold text-sub">{ENGAGEMENT[row.employment]??row.employment}</span></div><p className="mt-1 text-[0.75rem] text-sub">{formatDate(row.workDate)} · 예정 {row.scheduledStart?.slice(0,5)??'—'}~{row.scheduledEnd?.slice(0,5)??'—'}</p></div><span className={`h-fit rounded-full px-2.5 py-1 text-[0.6875rem] font-bold ${toneOf(row.status)}`}>{STATUS[row.status]??row.status}</span></div>
      <div className="mt-3 rounded-xl bg-bg p-3 text-[0.75rem]"><div className="flex justify-between"><span className="text-sub">실제 출퇴근</span><b>{dt(row.checkInAt)} → {dt(row.checkOutAt)}</b></div><div className="mt-2 flex justify-between"><span className="text-sub">인정 근무</span><b>{row.recognitionPending?'정산 전 · 미확정':`${Math.floor(row.workedMinutes/60)}시간 ${row.workedMinutes%60}분`}</b></div>{row.kind==='shift'&&!row.recognitionPending&&<p className="mt-1 text-right text-sub">저장된 급여 정산 기준 · 휴게 {row.breakMinutes}분</p>}<div className="mt-2 flex justify-between"><span className="text-sub">인증</span><b>{AUTH[row.method??'']??row.method??'—'}</b></div>{(row.lateMinutes>0||row.earlyLeaveMinutes>0)&&<p className="mt-2 text-right font-bold text-warning">{[row.lateMinutes>0?`지각 ${row.lateMinutes}분`:'',row.earlyLeaveMinutes>0?`조퇴 ${row.earlyLeaveMinutes}분`:''].filter(Boolean).join(' · ')}</p>}</div>
      <AttendanceReview reasons={row.reviews}/>
      {row.kind==='staff'&&!closed&&row.checkInAt&&<details className="mt-3" open={!row.checkOutAt&&(row.workDate<todayKst||row.missingCheckout)}><summary className="flex min-h-11 cursor-pointer list-none items-center justify-end text-[0.75rem] font-bold text-primary">{row.checkOutAt?'기록 수정':'퇴근시간 입력·확정'}</summary>{!row.checkOutAt&&(row.workDate<todayKst||row.missingCheckout)&&<p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[0.6875rem] font-bold text-amber-700">퇴근 기록이 없어요. 퇴근시간을 입력해야 근무시간이 급여에 반영돼요.</p>}<HistoryActionForm kind="correct" className="mt-3 rounded-xl border border-line p-3"><input type="hidden" name="attendance_id" value={row.id}/><input type="hidden" name="month" value={month}/><div className="grid grid-cols-2 gap-2"><label className="col-span-2 text-[0.6875rem] text-sub">출근<input type="datetime-local" name="check_in" required defaultValue={localInput(row.checkInAt)} className="mt-1 h-10 w-full rounded-lg border border-line px-2"/></label><label className="col-span-2 text-[0.6875rem] text-sub">퇴근<input type="datetime-local" name="check_out" required defaultValue={row.checkOutAt?localInput(row.checkOutAt):suggestedCheckOut(row)} className="mt-1 h-10 w-full rounded-lg border border-line px-2"/></label><label className="col-span-2 text-[0.6875rem] text-sub">휴게시간(분)<input type="number" name="break_minutes" min="0" max="480" required defaultValue={row.breakMinutes} className="mt-1 h-10 w-full rounded-lg border border-line px-3"/></label><ReasonField className="col-span-2" defaultValue={row.checkOutAt?'':'퇴근 기록 누락 보완'}/></div><button className="mt-3 h-10 w-full rounded-xl bg-primary text-[0.75rem] font-bold text-white">사유와 함께 수정</button></HistoryActionForm></details>}
      {row.kind==='shift'&&!closed&&row.checkInAt&&<details className="mt-3" open={!row.checkOutAt&&(row.workDate<todayKst||row.missingCheckout)}><summary className="flex min-h-11 cursor-pointer list-none items-center justify-end text-[0.75rem] font-bold text-primary">{row.checkOutAt?'기록 수정':'퇴근시간 입력·확정'}</summary>{!row.checkOutAt&&(row.workDate<todayKst||row.missingCheckout)&&<p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[0.6875rem] font-bold text-amber-700">퇴근 기록이 없어요. 퇴근시간을 넣으면 임금이 다시 계산돼 지급 대기에 올라가요.</p>}<HistoryActionForm kind="correct-shift" className="mt-3 rounded-xl border border-line p-3"><input type="hidden" name="attendance_id" value={row.id}/><div className="grid grid-cols-2 gap-2"><label className="col-span-2 text-[0.6875rem] text-sub">출근<input type="datetime-local" name="check_in" required defaultValue={localInput(row.checkInAt)} className="mt-1 h-10 w-full rounded-lg border border-line px-2"/></label><label className="col-span-2 text-[0.6875rem] text-sub">퇴근<input type="datetime-local" name="check_out" required defaultValue={row.checkOutAt?localInput(row.checkOutAt):suggestedCheckOut(row)} className="mt-1 h-10 w-full rounded-lg border border-line px-2"/></label><ReasonField className="col-span-2" defaultValue={row.checkOutAt?'':'퇴근 기록 누락 보완'}/></div><p className="mt-2 text-[0.6875rem] leading-5 text-sub">휴게시간은 법정 기준(4시간 30분·8시간 60분)으로 자동 계산돼요. 승인·지급된 근무는 고칠 수 없어요.</p><button className="mt-3 h-10 w-full rounded-xl bg-primary text-[0.75rem] font-bold text-white">사유와 함께 수정</button></HistoryActionForm></details>}
    </Card>)}</div>
    <Link href={shop?.mode==='gig'?'/gig-pay':`/payroll?month=${month}`} className="mt-5 flex h-12 items-center justify-center rounded-xl bg-primary font-bold text-white">{shop?.mode==='gig'?'단기근로 지급 확인하기':'이 월 급여 검토하기'} →</Link>
  </main>;
}
