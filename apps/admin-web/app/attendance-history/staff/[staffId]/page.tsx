import Link from 'next/link';
import { Card } from '@/components/ui';
import { formatShortDate, hours } from '@/lib/format';
import { getStaffAttendanceDetail } from '@/lib/db/attendance-history';
import { AttendanceCalendar } from './AttendanceCalendar';

const ENGAGEMENT:Record<string,string>={regular:'상시',fixed_term:'기간제',temporary:'임시',daily:'단기'};
const ROLE:Record<string,string>={rn:'간호사',na:'간호조무사',dental_hygienist:'치과위생사',pharmacist:'약사',pharmacy_staff:'약국 전산·사무직',care_worker:'요양보호사',coordinator:'코디네이터',admin:'관리·행정',other:'기타'};
function moveMonth(month:string,delta:number){const d=new Date(`${month}-01T00:00:00Z`);d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,7);}

export default async function StaffAttendancePage({params,searchParams}:{params:Promise<{staffId:string}>;searchParams:Promise<{month?:string}>}){
  const {staffId}=await params;const p=await searchParams;
  const todayKst=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const current=todayKst.slice(0,7);
  const requested=/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month??'')?p.month!:current;
  const month=requested>current?current:requested;
  const {staff,rows,firstWorkDate,summary}=await getStaffAttendanceDetail(staffId,month);
  if(!staff)return <main className="px-4"><Card className="mt-8 py-10 text-center"><p className="text-body font-bold">직원을 찾을 수 없어요</p><Link href="/attendance-history" className="mt-3 inline-block text-label font-bold text-primary">근태 내역으로 →</Link></Card></main>;
  const firstMonth=firstWorkDate?.slice(0,7)??current;
  const hasPrev=month>firstMonth,hasNext=month<current;
  return <main className="px-4 pb-28">
    <div className="mt-3 px-1">
      <Link href="/attendance-history" className="text-label font-bold text-primary">← 근태 내역</Link>
      <div className="mt-2 flex items-center gap-2">
        <h1 className="text-display font-extrabold">{staff.name}</h1>
        <span className="rounded-full bg-bg px-2 py-0.5 text-[0.8125rem] font-bold text-sub">{ROLE[staff.role]??staff.role} · {ENGAGEMENT[staff.engagementType]??staff.engagementType}</span>
      </div>
      <p className="mt-1 text-label text-sub">{staff.department??'부서 미지정'}{staff.defaultStart?` · 근무 ${staff.defaultStart.slice(0,5)}~${staff.defaultEnd?.slice(0,5)??''}`:''}{firstWorkDate?` · 첫 기록 ${formatShortDate(firstWorkDate)}`:''}</p>
    </div>
    <div className="mt-4 flex items-center justify-between rounded-2xl bg-white p-2 shadow-sm">
      {hasPrev?<Link href={`/attendance-history/staff/${staffId}?month=${moveMonth(month,-1)}`} className="flex h-11 w-11 items-center justify-center text-xl">‹</Link>:<span className="flex h-11 w-11 items-center justify-center text-xl text-line">‹</span>}
      <b className="text-[0.875rem]">{month.slice(0,4)}년 {Number(month.slice(5,7))}월</b>
      {hasNext?<Link href={`/attendance-history/staff/${staffId}?month=${moveMonth(month,1)}`} className="flex h-11 w-11 items-center justify-center text-xl">›</Link>:<span className="flex h-11 w-11 items-center justify-center text-xl text-line">›</span>}
    </div>
    <div className="mt-3 grid grid-cols-3 gap-2">
      <Card className="p-3"><p className="text-[0.8125rem] text-sub">근무일</p><b className="mt-1 block text-title">{summary.workDays}일</b></Card>
      <Card className="p-3"><p className="text-[0.8125rem] text-sub">인정 근무</p><b className="mt-1 block text-title">{hours(summary.workedMinutes)}</b></Card>
      {/* 횟수·분 모두 지각과 조퇴를 더한다 — 횟수는 지각만, 분은 조퇴만 세어 "0회 · 28분"이 됐다 */}
      <Card className="p-3"><p className="text-[0.8125rem] text-sub">지각·조퇴</p><b className={`mt-1 block text-title ${summary.lateCount>0||summary.earlyLeaveMinutes>0?'text-warning':''}`}>{summary.lateCount+summary.earlyLeaveCount}회{summary.lateMinutes+summary.earlyLeaveMinutes>0?` · ${summary.lateMinutes+summary.earlyLeaveMinutes}분`:''}</b></Card>
    </div>
    {summary.absentCount>0&&<Card className="mt-2 border border-red-200 bg-red-50 p-3 text-[0.75rem] font-bold text-red-600">이 달 결근 {summary.absentCount}건</Card>}
    <AttendanceCalendar month={month} rows={rows} today={todayKst}/>
    <p className="mt-4 text-center text-[0.8125rem] text-sub">기록 수정·월 마감은 근태 내역(최근 3개월)에서 할 수 있어요.</p>
  </main>;
}
