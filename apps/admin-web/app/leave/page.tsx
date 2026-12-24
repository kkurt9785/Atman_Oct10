import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getShop } from '@/lib/db/shop';
import { getClinicLeaveRequests, getClinicStaff, getLeaveCancelRequests } from '@/lib/db/clinic-workforce';
import { WorkforceActionForm } from '@/components/WorkforceActionForm';
import { ManageBackLink } from '@/components/ManageBackLink';
import { AttendanceTabs } from '@/components/AttendanceTabs';
import { formatDate } from '@/lib/format';
import { todayKST } from '@/lib/date';
import { LeaveGrantFields } from './LeaveGrantFields';
import { leaveTypeLabel } from '@/lib/leave-label';
import { leaveBalanceText, leaveHoursText } from '@/lib/leave-hours';
import { holidayLeaveWarning, holidaysInLeave } from '@/lib/kr-holidays';
import { leaveCancelReasonLabel } from '@/lib/leave-cancel';
import { LeaveCancelForm, LeaveDeclineButton } from './LeaveCancelForm';
import { LeaveCancelNoticeProvider } from './LeaveCancelNotice';

const STATUS:Record<string,{label:string;style:string}>={pending:{label:'승인 대기',style:'text-warning bg-warning-light'},approved:{label:'승인',style:'text-success bg-success-light'},rejected:{label:'반려',style:'text-red-600 bg-red-50'},cancelled:{label:'취소',style:'text-sub bg-bg'}};
// 휴가는 시간으로 읽는다(2026-12-23 결정 1B) — 하루 근무시간이 직원마다 달라 '일'로 묶으면 단시간 직원이 틀리게 보인다. 8시간 기준 일수는 괄호로만

export default async function LeavePage(){
  // 단기 근무지에는 휴가 관리가 없다 — 화면 쪽 이동만으로는 링크로 넘어올 때 열렸다(2026-11-11 단기 근로 QA)
  const shop=await getShop();
  if(shop?.mode==='gig')redirect('/');
  const [staff,requests,cancelRequests]=await Promise.all([getClinicStaff(),getClinicLeaveRequests(),getLeaveCancelRequests()]);
  const total=staff.reduce((sum,s)=>sum+s.leaveMinutes,0);
  const today=todayKST();
  // 직원별 남은 연차 — "누가 며칠 남았나"를 직원 선택 칸을 열지 않고 바로 본다(2026-11-10 치과원장 QA). 8명까지는 펼쳐 두고 나머지는 접는다
  const balanceRow=(s:(typeof staff)[number])=><div key={s.id} className="flex items-center justify-between gap-3 px-5 py-3">
    <div className="min-w-0"><p className="truncate font-bold text-ink">{s.name}</p><p className="mt-0.5 text-[0.75rem] text-sub">{s.leaveGrantedMinutes===null?'올해 부여 전':`부여 ${leaveBalanceText(s.leaveGrantedMinutes)} · 사용 ${leaveHoursText(s.leaveUsedMinutes)}`}</p></div>
    {s.leaveGrantedMinutes===null?<span className="shrink-0 rounded-full bg-bg px-2.5 py-1 text-[0.75rem] font-bold text-sub">부여 전</span>:<p className="shrink-0 text-[0.8125rem] text-sub">남은 <b className="text-[1.125rem] text-ink">{leaveHoursText(s.leaveMinutes)}</b></p>}
  </div>;
  return <main className="px-4 pb-28">
    <ManageBackLink href="/more/operations" label="인력 운영" />
    <AttendanceTabs active="leave"/>
    <div className="mt-2 px-1"><p className="text-label font-bold text-primary">직원 신청 → 관리자 승인</p><h1 className="text-display font-extrabold">연차 관리</h1><p className="text-label text-sub mt-1">직원이 신청하면 확인하고 승인해요. 승인한 연차·반차만 남은 연차에서 빠지고, 병가·기타는 빠지지 않아요. 승인한 휴가를 취소하면 뺀 만큼 돌려놔요. 연차 하루는 그 직원의 그날 계약 근무시간(휴게 빼고, 최대 8시간)만큼이에요.</p></div>
    <Card className="mt-4 bg-primary text-white"><p className="text-label text-white/70">전체 직원 남은 연차</p><p className="text-money font-extrabold mt-1">{leaveHoursText(total)}</p><p className="text-[0.8125rem] text-white/70 mt-2">사업장이 정한 연차 시간 기준</p></Card>
    {staff.length>0&&<section aria-labelledby="leave-balance-title" className="mt-3">
      <h2 id="leave-balance-title" className="px-1 text-[0.9375rem] font-extrabold text-ink">직원별 남은 연차</h2>
      <Card className="mt-2 divide-y divide-line p-0">
        {staff.slice(0,8).map(balanceRow)}
        {staff.length>8&&<details><summary className="flex h-12 cursor-pointer list-none items-center justify-between px-5 text-label font-bold text-primary">나머지 {staff.length-8}명 보기<span aria-hidden>⌄</span></summary><div className="divide-y divide-line border-t border-line">{staff.slice(8).map(balanceRow)}</div></details>}
      </Card>
    </section>}
    <details className="mt-3 bg-white border border-line rounded-2xl group">
      <summary className="list-none px-5 py-4 flex justify-between cursor-pointer"><b className="text-primary">연차 부여하기</b><span className="text-sub">⌄</span></summary>
      <WorkforceActionForm kind="set_balance" className="px-5 pb-5 grid grid-cols-2 gap-3" successMessage="연차를 저장했어요. 쓴 만큼 빼고 남은 연차를 보여 드려요.">
        <LeaveGrantFields today={today} staff={staff.map((s)=>({id:s.id,name:s.name,leaveText:leaveHoursText(s.leaveMinutes),hireDate:s.hireDate,regular:s.workerKind==='staff'&&s.engagementType==='regular',weeklyMinutes:s.weeklyContractMinutes}))}/>
      </WorkforceActionForm>
    </details>
    <details className="mt-4 bg-white rounded-2xl shadow-card group">
      <summary className="list-none px-5 py-4 flex justify-between cursor-pointer"><b>＋ 휴가 바로 등록</b><span className="text-sub">⌄</span></summary>
      <WorkforceActionForm kind="add_leave" className="px-5 pb-5 grid grid-cols-2 gap-3" resetOnSuccess successMessage="승인 휴가로 등록했어요.">
        <label className="col-span-2 text-label text-sub">직원<select name="staff_id" required className="mt-1 w-full h-12 rounded-xl border border-line px-3 bg-white"><option value="">선택해 주세요</option>{staff.map((s)=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-label text-sub">휴가 종류<select name="leave_type" className="mt-1 w-full h-12 rounded-xl border border-line px-3 bg-white"><option value="annual">연차 · 종일</option><option value="half_day:am">오전 반차 · 그날 근무의 절반</option><option value="half_day:pm">오후 반차 · 그날 근무의 절반</option><option value="quarter_day">반반차 · 그날 근무의 1/4</option><option value="hourly">시간차</option><option value="sick">병가</option><option value="other">기타</option></select></label>
        <label className="text-label text-sub">시간차 사용시간<select name="hourly_minutes" className="mt-1 w-full h-12 rounded-xl border border-line px-3 bg-white"><option value="60">1시간</option><option value="120">2시간</option><option value="180">3시간</option><option value="240">4시간</option><option value="300">5시간</option><option value="360">6시간</option><option value="420">7시간</option></select><span className="block text-[0.8125rem] mt-1">시간차 선택 시에만 적용 · 그날 계약 근무시간까지</span></label>
        <label className="text-label text-sub">시작일<input name="start_date" type="date" required className="mt-1 w-full h-12 rounded-xl border border-line px-2"/></label>
        <label className="text-label text-sub">종료일<input name="end_date" type="date" className="mt-1 w-full h-12 rounded-xl border border-line px-2"/></label>
        <label className="col-span-2 text-label text-sub">메모<input name="reason" className="mt-1 w-full h-12 rounded-xl border border-line px-3" placeholder="선택"/></label>
        <button disabled={staff.length===0} className="col-span-2 h-12 rounded-xl bg-ink text-white font-bold disabled:opacity-30">승인 휴가로 등록</button>
      </WorkforceActionForm>
    </details>
    <LeaveCancelNoticeProvider>
    {cancelRequests.length>0&&<section aria-labelledby="leave-cancel-requests-title" className="mt-7">
      <h2 id="leave-cancel-requests-title" className="text-title font-bold mb-3 px-1">취소 요청 <span className="text-warning">{cancelRequests.length}건</span></h2>
      <Card className="divide-y divide-line p-0">{cancelRequests.map((r:any)=>{const person=Array.isArray(r.facility_staff)?r.facility_staff[0]:r.facility_staff; return <div key={r.id} className="px-5 py-4">
        <p className="font-bold">{person?.name??'직원'}</p>
        <p className="text-label text-sub mt-1">{formatDate(r.start_date)}{r.end_date!==r.start_date?` ~ ${formatDate(r.end_date)}`:''} · {leaveTypeLabel(r.leave_type,r.half_day_period)} · {leaveHoursText(r.requested_minutes)} · 승인된 휴가</p>
        {r.cancel_request_note&&<p className="mt-2 rounded-xl bg-bg px-3 py-2 text-[0.8125rem] text-ink">{r.cancel_request_note}</p>}
        <p className="mt-2 text-[0.8125rem] text-sub">받아들이려면 [승인 취소]에서 '근무자 요청·동의'를 골라 주세요.</p>
        <LeaveDeclineButton requestId={r.id} requestedAt={r.cancel_requested_at}/>
        <LeaveCancelForm requestId={r.id} startDate={r.start_date} today={today} cancelRequested/>
      </div>;})}</Card>
    </section>}
    <h2 className="text-title font-bold mt-7 mb-3 px-1">최근 휴가</h2>
    {requests.length===0?<Card className="py-9 text-center text-label text-sub">등록된 휴가가 없어요.</Card>:<Card className="divide-y divide-line p-0">{requests.map((r:any)=>{const person=Array.isArray(r.facility_staff)?r.facility_staff[0]:r.facility_staff; const state=STATUS[r.status]??STATUS.pending; return <div key={r.id} className="px-5 py-4">
      <div className="flex justify-between gap-3"><div><p className="font-bold">{person?.name??'직원'}</p><p className="text-label text-sub mt-1">{formatDate(r.start_date)}{r.end_date!==r.start_date?` ~ ${formatDate(r.end_date)}`:''} · {leaveTypeLabel(r.leave_type,r.half_day_period)} · {leaveHoursText(r.requested_minutes)}</p>{r.reason&&<p className="text-[0.75rem] text-sub mt-1">{r.reason}</p>}{r.status==='cancelled'&&leaveCancelReasonLabel(r.cancel_reason_code)&&<p className="text-[0.8125rem] text-sub mt-1">승인 뒤 취소 · {leaveCancelReasonLabel(r.cancel_reason_code)}{r.cancel_reason?` — ${r.cancel_reason}`:''}</p>}</div><span className={`text-[0.8125rem] font-bold rounded-full h-fit px-2 py-1 ${state.style}`}>{state.label}</span></div>
      {(r.status==='pending'||r.status==='approved')&&['annual','half_day','quarter_day','hourly'].includes(r.leave_type)&&holidayLeaveWarning(holidaysInLeave(r,person?.work_weekdays),shop?.is5Plus,r.status==='approved'?'approved':r.start_date===r.end_date?'pending-single':'pending')&&<p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold leading-5 text-amber-800">{holidayLeaveWarning(holidaysInLeave(r,person?.work_weekdays),shop?.is5Plus,r.status==='approved'?'approved':r.start_date===r.end_date?'pending-single':'pending')}</p>}
      {r.status==='approved'&&r.cancel_request_status==='pending'?<p className="mt-3 rounded-xl bg-warning-light px-3 py-2.5 text-label font-bold text-warning">근무자가 취소를 요청했어요 · 위 '취소 요청'에서 처리해요</p>
      :r.status==='approved'&&<LeaveCancelForm requestId={r.id} startDate={r.start_date} today={today} cancelRequested={false}/>}
      {r.status==='pending'&&<div className="grid grid-cols-2 gap-2 mt-3">
        <WorkforceActionForm kind="decide_leave" values={{request_id:r.id,decision:'rejected'}}><button className="w-full h-11 rounded-xl border border-line text-label font-bold">반려</button></WorkforceActionForm>
        <WorkforceActionForm kind="decide_leave" values={{request_id:r.id,decision:'approved'}}><button className="w-full h-11 rounded-xl bg-primary text-white text-label font-bold">승인</button></WorkforceActionForm>
      </div>}
    </div>})}</Card>}
    </LeaveCancelNoticeProvider>
  </main>;
}
