'use client';

import Link from 'next/link';
import { BackButton } from '@/components/BackButton';
import { LinkedNotice } from '@/components/invite/LinkedNotice';
import { BetaGuide } from '@/components/guide/BetaGuide';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { watchWorkerQuery, workerQuery, type WorkerRead } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';
import { TouchToCheckButton, type AttendanceMode, type AttendanceResult } from '@/components/attendance/AttendanceActionButton';
import { MyAttendanceCalendar } from '@/components/attendance/MyAttendanceCalendar';
import { isGigLink } from '@/lib/worker-mode';
import { selectWorkplaceShift, selectWorkplaceStaff, currentStaffAttendance, staffAttendanceFact, attendancePolicyNote } from '@/lib/workplace-selection';
import { isMissingColumnError, staffHoursOn, staffWorkDate, type WeekdayHours } from '@/lib/staff-hours';
import { attendanceWindow, attendanceWindowLine, type AttendanceWindowSettings } from '@/lib/attendance-window';
import { formatLeaveAmount, leaveRequestLine, splitLeaveChoice } from '@/lib/leave-display';
import { canRequestLeaveCancel, leaveCancelNote, leaveCancelWindowStart, leaveStatusText, mergeLeaveLists, LEAVE_CANCEL_NOTE_MAX } from '@/lib/leave-cancel-request';
import { nudgeAdminDispatch } from '@/lib/shifts';

// 병원·약국 직원·단기 근무의 출퇴근·휴가. 긱 근무 연결(facility_staff.worker_kind='gig')은 /gig 가 맡는다.
// 긱워커만 쓰는 사람이 여기(QR 스캔 /workplace?attendanceToken= 포함)로 오면 ClientLayout 의 WorkerShellGuard 가 쿼리째 /gig 로 보낸다.
// 병원 직원이면서 긱 근무도 하는 사람은 여기서 병원 근태만, /gig 에서 긱 근태만 본다 — 마지막에 쓴 셸 때문에 튕기지 않는다.

type FacilityRef={id:string;name:string};
type Staff = { id:string; name:string; default_start_time:string; default_end_time:string; weekday_hours?:WeekdayHours|null; facilities:FacilityRef|FacilityRef[] };
const STAFF_FIELDS='id,name,worker_kind,default_start_time,default_end_time,facilities!facility_id(id,name)';
type Leave = { id:string; leave_type:string; start_date:string; end_date:string; requested_minutes:number; status:string; half_day_period?:string|null;
  cancel_request_status?:string|null; cancel_reason_code?:string|null; cancel_reason?:string|null };
type AttendanceState={scheduled_start?:string|null;scheduled_end?:string|null;staff_id:string;check_in_at:string|null;check_out_at:string|null;work_date:string;status?:string;break_minutes?:number;missing_checkout_at?:string|null};
type ShiftAttendanceRef={checkout_requested_at:string|null};
type ShiftTarget={id:string;checked_in_at:string|null;checked_out_at:string|null;shift_attendances?:ShiftAttendanceRef|ShiftAttendanceRef[];shifts:{shift_date:string;start_time:string;end_time:string;facilities:FacilityRef|FacilityRef[]}|Array<{shift_date:string;start_time:string;end_time:string;facilities:FacilityRef|FacilityRef[]}>};
// 근무 시작·종료까지 남은 분(지났으면 음수). 종료가 시작보다 이르면 익일(야간) 근무라 종료를 다음 날로 본다.
function minutesUntilShift(shift:{shift_date:string;start_time:string;end_time:string}){
  const at=(date:string,time:string)=>Date.parse(`${date}T${time.slice(0,5)}:00+09:00`);
  const start=at(shift.shift_date,shift.start_time);
  let end=at(shift.shift_date,shift.end_time);
  if(end<=start)end+=24*60*60*1000;
  return {toStart:Math.round((start-Date.now())/60000),toEnd:Math.round((end-Date.now())/60000)};
}
const shiftCheckoutRequested=(target:ShiftTarget)=>Array.isArray(target.shift_attendances)?target.shift_attendances[0]?.checkout_requested_at:target.shift_attendances?.checkout_requested_at;
const facilityOf=(staff:Staff)=>(Array.isArray(staff.facilities)?staff.facilities[0]:staff.facilities)??null;
const TYPES = [
  ['annual','연차 · 종일'],['half_day:am','오전 반차 · 그날 근무의 절반'],['half_day:pm','오후 반차 · 그날 근무의 절반'],['quarter_day','반반차 · 그날 근무의 1/4'],
  ['hourly','시간차'],['sick','병가'],['other','기타'],
];

function WorkplaceContent() {
  const params = useSearchParams();
  const legacyToken = params.get('token');
  const attendanceToken=params.get('attendanceToken');
  // 카메라 링크로 출근한 다음 퇴근 화면에서 같은 일회용 QR을 다시 보내지 않는다.
  const [usedToken, setUsedToken] = useState<string | null>(null);
  const availableToken = attendanceToken === usedToken ? null : attendanceToken;
  const requestedFacility=params.get('facility'), requestedStaff=params.get('staffId'), requestedApplication=params.get('applicationId');
  const [loadError,setLoadError]=useState(''), [retry,setRetry]=useState(0);
  const [staffList,setStaffList]=useState<Staff[]>([]);
  // 직원 ID를 쓰는 하위 조회도 연결을 읽은 계정에 귀속한다.
  const [staffRead,setStaffRead]=useState<WorkerRead|null>(null);
  const [selectedStaffId,setSelectedStaffId]=useState('');
  const [loading,setLoading]=useState(true);
  const [message,setMessage]=useState('');
  const [leaveType,setLeaveType]=useState('annual');
  const [leaves,setLeaves]=useState<Leave[]>([]);
  const [leaveMinutes,setLeaveMinutes]=useState(0);
  const [leaveStaffId,setLeaveStaffId]=useState('');
  const [leaveLoadError,setLeaveLoadError]=useState('');
  const [leaveRetry,setLeaveRetry]=useState(0);
  const [attendance,setAttendance]=useState<Record<string,AttendanceState>>({});
  const [shiftTarget,setShiftTarget]=useState<ShiftTarget|null>(null);
  const [attendanceModes,setAttendanceModes]=useState<Record<string,AttendanceMode>>({});
  // 사업장별 '시작 후 몇 분까지 앱 출근이 되는지'(기본 60분) — 창이 지나면 서버가 거부하므로 버튼 대신 알리기를 보여 준다
  const [lateLimits,setLateLimits]=useState<Record<string,number>>({});
  // 직원 출퇴근 가능 시간 안내용 — 서버와 같은 앞뒤 허용 분(행이 없으면 lib/attendance-window.ts 가 서버 기본값을 쓴다)
  const [windowSettings,setWindowSettings]=useState<Record<string,AttendanceWindowSettings>>({});
  // 홈의 '휴가' 바로가기(/workplace?tab=leave)로 오면 휴가 탭부터 연다
  const [tab,setTab]=useState<'history'|'leave'>(params.get('tab')==='leave'?'leave':'history');
  const leaveSection=useRef<HTMLElement>(null);
  const pendingLeaveScroll=useRef(tab==='leave');
  // 휴가 취소는 한 번 더 묻는다 — 작은 버튼을 잘못 눌러 승인 대기 중인 신청이 사라지지 않게
  const [cancelTarget,setCancelTarget]=useState('');
  // 승인된 휴가는 바로 취소하지 않고 관리자에게 '취소 요청'만 보낸다(관리자가 사유를 골라 취소)
  const [cancelNote,setCancelNote]=useState('');
  // 최근 5건 밖의 승인 휴가(앞으로 있을 휴가·끝난 지 30일 안) — [취소 요청]을 받을 수 있게 따로 읽는다. 읽기 실패면 비워 둔다
  const [cancelableLeaves,setCancelableLeaves]=useState<{staffId:string;rows:Leave[]}>({staffId:'',rows:[]});
  const [refreshKey,setRefreshKey]=useState(0);

  useEffect(()=>watchWorkerQuery(supabase, ()=>{
    setStaffRead(null);setStaffList([]);setSelectedStaffId('');setShiftTarget(null);setAttendance({});setMessage('');
    setLateLimits({});setWindowSettings({});setAttendanceModes({});setLoading(true);setLoadError('');
    setLeaveStaffId('');setLeaves([]);setLeaveMinutes(0);setCancelTarget('');setLeaveLoadError('');
  }, async read=>{
    setLoading(true);setLoadError('');setShiftTarget(null);setAttendance({});
    const {data:{user},error:authError}=await supabase.auth.getUser();
    if(!await read.check())return;
    if(authError&&authError.name!=='AuthSessionMissingError')throw authError;
    if(!user){
      const query=new URLSearchParams();
      if(attendanceToken)query.set('attendanceToken',attendanceToken);
      if(params.get('facility'))query.set('facility',params.get('facility')!);
      if(requestedStaff)query.set('staffId',requestedStaff);
      if(requestedApplication)query.set('applicationId',requestedApplication);
      // 로그인 후 복귀는 atman_auth_next(localStorage) 패턴 — ?next= 파라미터는 읽는 곳이 없다
      window.localStorage.setItem('atman_auth_next',`/workplace${query.size?`?${query}`:''}`);
      window.location.href='/';
      return;
    }
    if(user.id!==read.user?.id)return;
    // 근무자 본인 행을 먼저 찾는다 — 직장 연결은 본인 worker_id 로만 읽는다(사업장 관리자를 겸해도 남의 직원 연결이 섞이지 않게, 2026-12-21 2판 01)
    const {data:worker,error:workerError}=await workerQuery(read, supabase.from('workers').select('id').eq('auth_user_id',user.id).is('deleted_at',null).maybeSingle());
    if(!read.current())return;
    if(workerError)throw workerError;
    const readStaff=(fields:string)=>workerQuery(read, supabase.from('facility_staff').select(fields).eq('worker_id',worker?.id??'00000000-0000-0000-0000-000000000000').neq('status','ended').order('created_at',{ascending:false}));
    // 요일별 근무시간(weekday_hours, 20261110100000) 컬럼이 아직 없는 DB에서도 출퇴근 화면은 열려야 한다
    let {data,error:staffError}=await readStaff(`${STAFF_FIELDS},weekday_hours`);
    if(!read.current())return;
    if(isMissingColumnError(staffError))({data,error:staffError}=await readStaff(STAFF_FIELDS));
    if(!read.current())return;
    if(staffError)throw staffError;
    const linked=((data??[]) as unknown as Array<Staff&{worker_kind?:string|null}>).filter(item=>!isGigLink(item));
    const selectedStaff=selectWorkplaceStaff(linked,requestedFacility,requestedStaff);
    if(requestedStaff&&!selectedStaff)throw new Error('staff unavailable');
    setStaffRead(read);setStaffList(linked);
    setSelectedStaffId(selectedStaff?.id??'');
    if(linked.length){
      const facilityIds=[...new Set(linked.map(item=>facilityOf(item)?.id).filter(Boolean))] as string[];
      const {data:settings,error:settingsError}=await workerQuery(read, supabase.from('facility_attendance_settings').select('facility_id,authentication_mode,check_in_before_minutes,check_in_after_minutes,check_out_before_minutes,check_out_after_minutes').in('facility_id',facilityIds));
      if(!read.current())return;
      if(settingsError)throw settingsError;
      setAttendanceModes(Object.fromEntries((settings??[]).map(row=>[row.facility_id,row.authentication_mode as AttendanceMode])));
      setLateLimits(current=>({...current,...Object.fromEntries((settings??[]).filter(row=>typeof row.check_in_after_minutes==='number').map(row=>[row.facility_id,row.check_in_after_minutes as number]))}));
      setWindowSettings(Object.fromEntries((settings??[]).map(row=>[row.facility_id,row as AttendanceWindowSettings])));
      const kstNow=new Date(Date.now()+9*60*60*1000);
      const since=new Date(Date.UTC(kstNow.getUTCFullYear(),kstNow.getUTCMonth(),1)).toISOString().slice(0,10);
      const todayStr=kstNow.toISOString().slice(0,10);
      const fields='staff_id,check_in_at,check_out_at,work_date,status,break_minutes,missing_checkout_at,scheduled_start,scheduled_end';
      const [monthly,open]=await Promise.all([
        workerQuery(read, supabase.from('staff_attendances').select(fields).in('staff_id',linked.map(item=>item.id)).gte('work_date',since).order('work_date',{ascending:false})),
        workerQuery(read, supabase.from('staff_attendances').select(fields).in('staff_id',linked.map(item=>item.id)).not('check_in_at','is',null).is('check_out_at',null).order('work_date',{ascending:false})),
      ]);
      if(!read.current())return;
      if(monthly.error||open.error)throw monthly.error??open.error;
      setAttendance(currentStaffAttendance((monthly.data??[]) as AttendanceState[],(open.data??[]) as AttendanceState[],todayStr));
    }
    // 단기 근무도 QR 진입 여부와 관계없이 오늘 배정을 불러온다.
    // 그래야 워커가 앱을 직접 열어 GPS/Wi-Fi로 출퇴근할 수 있다.
    const today=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
    if(worker){
      // 오늘 확정 근무 + 어제 시작한 야간 근무(아직 퇴근 전) + 오늘 완료한 근무(완료 문구용)
      const yesterday=new Date(Date.now()+9*60*60*1000-24*60*60*1000).toISOString().slice(0,10);
      const {data:applications,error:applicationsError}=await workerQuery(read, supabase.from('shift_applications')
        .select('id,checked_in_at,checked_out_at,status,shift_attendances(checkout_requested_at),shifts!inner(shift_date,start_time,end_time,facilities!facility_id(id,name))')
        .eq('worker_id',worker.id).in('status',['accepted','completed']).in('shifts.shift_date',[yesterday,today]));
      if(!read.current())return;
      if(applicationsError)throw applicationsError;
      const {data:ongoing,error:ongoingError}=await workerQuery(read, supabase.from('shift_applications')
        .select('id,checked_in_at,checked_out_at,status,shift_attendances(checkout_requested_at),shifts!inner(shift_date,start_time,end_time,facilities!facility_id(id,name))')
        .eq('worker_id',worker.id).eq('status','accepted').not('checked_in_at','is',null).is('checked_out_at',null));
      if(!read.current())return;
      if(ongoingError)throw ongoingError;
      const list=Array.from(new Map([...(applications??[]),...(ongoing??[])].map(row=>[row.id,row])).values()) as unknown as Array<ShiftTarget&{status:string}>;
      const application=selectWorkplaceShift(list,today,requestedFacility,requestedApplication);
      if(requestedApplication&&!application)throw new Error('선택한 근무를 확인하지 못했어요. 근무 목록에서 상태를 확인해 주세요.');
      if(application){
        const target=application as unknown as ShiftTarget;
        setShiftTarget(target);
        const shift=Array.isArray(target.shifts)?target.shifts[0]:target.shifts;
        const facility=Array.isArray(shift.facilities)?shift.facilities[0]:shift.facilities;
        if(facility?.id){
          const {data:setting,error:settingError}=await workerQuery(read, supabase.from('facility_attendance_settings').select('authentication_mode,check_in_after_minutes').eq('facility_id',facility.id).maybeSingle());
          if(!read.current())return;
          if(settingError)throw settingError;
          if(setting)setAttendanceModes(current=>({...current,[facility.id]:setting.authentication_mode as AttendanceMode}));
          if(typeof setting?.check_in_after_minutes==='number')setLateLimits(current=>({...current,[facility.id]:setting.check_in_after_minutes as number}));
        }
      }
    }
    if(legacyToken) setMessage('이전 정적 QR은 운영 종료됐어요. 사업장 관리자 화면의 동적 QR을 다시 스캔해 주세요.');
    if(requestedFacility&&!linked.some(item=>facilityOf(item)?.id===requestedFacility)) {
      // QR 정책 검증도 버튼에서 수행한다. 다른 현장을 기본 선택한 채 진행하지 않는다.
      setSelectedStaffId('');
    }
    setLoading(false);
  }, ()=>{
    setLoadError('근태 정보를 확인하지 못했어요. 연결 상태를 확인하고 다시 불러와 주세요.');
    setLoading(false);
  }),[legacyToken,attendanceToken,requestedFacility,requestedStaff,requestedApplication,retry]);

  async function requestLeave(formData:FormData){
    setMessage('');
    // 반차는 '오전 반차'·'오후 반차'를 한 칸에서 고른다(half_day:am|pm)
    const {type,period}=splitLeaveChoice(String(formData.get('leave_type')));
    const args={
      p_staff_id:selectedStaffId,
      p_leave_type:type,p_start_date:String(formData.get('start_date')),
      p_end_date:String(formData.get('end_date')||formData.get('start_date')),
      p_hourly_minutes:type==='hourly'?Number(formData.get('hourly_minutes')):null,
      p_reason:String(formData.get('reason')||''),
    };
    let {error}=await supabase.rpc('submit_staff_leave_request_v3',{...args,p_half_day_period:period});
    // 새 함수가 아직 DB 에 없으면(PGRST202) 예전 함수로 신청한다 — 오전·오후 표시만 빠진다
    if(error?.code==='PGRST202')({error}=await supabase.rpc('submit_staff_leave_request_v2',args));
    setMessage(error?error.message.replace(/^.*?: /,''):'연차 신청을 보냈어요. 관리자가 승인하면 반영돼요.');
    if(error)return;
    // 신청이 들어가면 DB 트리거가 관리자 알림을 쌓는다. 발송 cron 은 하루 한 번이라 바로 나가도록 깨운다 — 실패해도 신청은 이미 끝났다
    void nudgeAdminDispatch().catch(()=>undefined);
    // 새로 읽은 뒤에도 방금 낸 신청이 보이게 휴가 탭으로 돌아온다
    window.setTimeout(()=>{const url=new URL(window.location.href);url.searchParams.set('tab','leave');window.location.replace(url.toString());},700);
  }

  async function cancelLeave(id:string){
    setMessage('');setCancelTarget('');
    const {error}=await supabase.rpc('cancel_staff_leave_request',{p_request_id:id});
    if(error){setMessage(error.message.replace(/^.*?: /,''));return;}
    setLeaves(current=>current.map(item=>item.id===id?{...item,status:'cancelled'}:item));
    setMessage('연차 신청을 취소했어요. 기록은 내역에 남아 있어요.');
  }

  async function requestLeaveCancel(id:string){
    setMessage('');setCancelTarget('');
    const note=cancelNote.trim();
    const {error}=await supabase.rpc('request_staff_leave_cancel',{p_request_id:id,p_note:note||null});
    if(error){setMessage(error.code==='PGRST202'?'아직 앱에서 취소를 요청할 수 없어요. 관리자에게 직접 말해 주세요.':error.message.replace(/^.*?: /,''));return;}
    setCancelNote('');
    setLeaves(current=>current.map(item=>item.id===id?{...item,cancel_request_status:'pending'}:item));
    setCancelableLeaves(current=>({...current,rows:current.rows.map(item=>item.id===id?{...item,cancel_request_status:'pending'}:item)}));
    setMessage('취소 요청을 보냈어요. 관리자가 확인하면 알려 드려요. 그전까지 휴가는 그대로예요.');
    void nudgeAdminDispatch().catch(()=>undefined);
  }

  useEffect(()=>{
    let active=true;
    setLeaveStaffId('');setLeaveLoadError('');setLeaveMinutes(0);setLeaves([]);setCancelTarget('');
    if(!selectedStaffId||!staffRead?.current())return;
    void (async()=>{
      try {
        const year=Number(new Date(Date.now()+9*60*60*1000).toISOString().slice(0,4));
        const [{data:balance,error:balanceError},{data:requests,error:requestsError}]=await Promise.all([
          workerQuery(staffRead, supabase.from('staff_leave_balances').select('granted_minutes,used_minutes').eq('staff_id',selectedStaffId).eq('leave_year',year).maybeSingle()),
          workerQuery(staffRead, supabase.from('staff_leave_requests').select('*').eq('staff_id',selectedStaffId).order('created_at',{ascending:false}).limit(5)),
        ]);
        if(!active||!staffRead.current())return;
        if(balanceError||requestsError)throw balanceError??requestsError;
        setLeaveMinutes(Math.max(0,Number(balance?.granted_minutes??0)-Number(balance?.used_minutes??0)));
        setLeaves((requests??[]) as Leave[]);
      } catch {
        if(active&&staffRead.current())setLeaveLoadError('연차 정보를 불러오지 못했어요. 연결 상태를 확인하고 다시 불러와 주세요.');
      } finally {
        if(active&&staffRead.current())setLeaveStaffId(selectedStaffId);
      }
    })();
    return()=>{active=false;};
  },[selectedStaffId,staffRead,leaveRetry]);

  useEffect(()=>{
    let active=true;
    setCancelableLeaves({staffId:'',rows:[]});
    if(!selectedStaffId||!staffRead?.current())return;
    const todayKst=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
    void (async()=>{
      try {
        const {data,error}=await workerQuery(staffRead, supabase.from('staff_leave_requests').select('*').eq('staff_id',selectedStaffId)
          .eq('status','approved').gte('end_date',leaveCancelWindowStart(todayKst)).order('start_date',{ascending:true}).limit(30));
        if(active&&staffRead.current()&&!error)setCancelableLeaves({staffId:selectedStaffId,rows:(data??[]) as Leave[]});
      } catch { /* 최근 5건만 보인다 */ }
    })();
    return()=>{active=false;};
  },[selectedStaffId,staffRead,leaveRetry]);

  const staff=staffList.find(item=>item.id===selectedStaffId)??null;
  const staffFacility=staff ? facilityOf(staff) : null;
  const facility=staffFacility?.name??'';
  const staffAttendanceMode=staffFacility?.id?attendanceModes[staffFacility.id]??'gps_or_qr':'gps_or_qr';
  const workroomHref=staffFacility?.id?`/workroom?facility=${encodeURIComponent(staffFacility.id)}`:'/workroom';
  const leaveCurrent=leaveStaffId===selectedStaffId;
  const leaveRows=mergeLeaveLists(leaves,cancelableLeaves.staffId===selectedStaffId?cancelableLeaves.rows:[]);
  // 바로가기에서만 연차 내용이 준비된 뒤 한 번 이동한다.
  useEffect(()=>{
    if(!pendingLeaveScroll.current||loading||!leaveCurrent||!leaveSection.current)return;
    leaveSection.current.scrollIntoView({block:'start'});
    pendingLeaveScroll.current=false;
  },[loading,leaveCurrent]);
  const currentAttendance=staff?attendance[staff.id]:null;
  // 오늘(열린 기록이 있으면 그 근무일) 예정 시간. 요일별 시간이 있으면 그 값 — 서버 판정과 같은 순서(근무일은 기본 시간으로, 시간은 그 요일 값으로)
  const todayHours=staff?staffHoursOn(staff,currentAttendance?.work_date??staffWorkDate(staff)):null;
  const staffWindowLine=staff&&todayHours&&staffFacility?.id&&!currentAttendance?.check_out_at&&currentAttendance?.status!=='checkout_pending'&&staffAttendanceMode!=='admin'
    ?attendanceWindowLine(attendanceWindow(currentAttendance?.scheduled_start??todayHours.start,currentAttendance?.scheduled_end??todayHours.end,windowSettings[staffFacility.id]),currentAttendance?.check_in_at?'check_out':'check_in'):null;
  // 워크룸·급여 바로가기는 출퇴근 버튼 아래에 둔다 — 들어오자마자 버튼이 보여야 한다(2026-11-10 근태 화면 정리).
  // 부제는 '계약 조건·근태 기준' — 월급제는 근태와 상관없이 계약 월급이라 '확정 근태 기준'이 틀린 말이었다(2026-12-08 QA2)
  // 직원에게 급여는 여기서 한 번에 닿아야 한다 — 예전엔 내 정보 > 급여로만 갔고 그마저 단기 근무 지급만 보였다(11/10 치과 QA P1-11)
  const quickLinks=staffList.length>0?<div className="mt-3 grid grid-cols-2 gap-3">
    <Link href={workroomHref} className="flex min-h-[64px] flex-col justify-center rounded-2xl bg-white px-4 py-3 shadow-sm active:bg-bg"><b className="text-[14px] text-ink">사업장 대화방 <span className="text-primary">→</span></b><span className="mt-0.5 text-[13px] text-sub">공지·근무 대화</span></Link>
    <Link href="/earnings" className="flex min-h-[64px] flex-col justify-center rounded-2xl bg-white px-4 py-3 shadow-sm active:bg-bg"><b className="text-[14px] text-ink">이번 달 예상 급여 <span className="text-primary">→</span></b><span className="mt-0.5 text-[13px] text-sub">계약 조건·근태 기준 · 세전</span></Link>
  </div>:null;
  return <main className="min-h-screen bg-bg px-4 pt-4 pb-28">
    <BackButton href="/home" label="홈" anyPrevious />
    {/* 사업장 직원이면 출퇴근·휴가, 단기 근무만 있으면 휴가가 없으니 출퇴근만 */}
    <p className="mt-2 text-[13px] font-bold text-primary">{staffList.length?'내 직장':'공고 근무'}</p><h1 className="text-[26px] font-extrabold text-ink mt-1">{staffList.length?'출퇴근·휴가':'출퇴근'}</h1>
    <LinkedNotice />
    {loadError?<div role="alert" className="mt-6 rounded-2xl bg-amber-50 p-5"><p>{loadError}</p><button type="button" onClick={()=>setRetry(value=>value+1)} className="mt-3 min-h-11 font-bold text-primary">다시 불러오기</button><Link href="/applications" className="ml-4 font-bold text-primary">근무 목록 확인</Link></div>:loading?<div className="mt-6 bg-white rounded-2xl p-8 text-center text-sub">근태를 확인하고 있어요...</div>:
      <>{shiftTarget&&(()=>{const shift=Array.isArray(shiftTarget.shifts)?shiftTarget.shifts[0]:shiftTarget.shifts;const facility=Array.isArray(shift.facilities)?shift.facilities[0]:shift.facilities;const mode=attendanceModes[facility?.id]??'gps_or_qr';const action=shiftTarget.checked_in_at?'check_out':'check_in';const checkoutPending=Boolean(shiftCheckoutRequested(shiftTarget)&&!shiftTarget.checked_out_at);const {toStart,toEnd}=minutesUntilShift(shift);const missed=!shiftTarget.checked_in_at&&!shiftTarget.checked_out_at&&toEnd<=0;const lateLimit=lateLimits[facility?.id??'']??60;const windowClosed=!shiftTarget.checked_in_at&&!missed&&toStart<-lateLimit;return <><section className="mt-6 rounded-2xl bg-white p-5 shadow-sm"><p className="text-[13px] font-bold text-primary">오늘 확정된 공고 근무</p><h2 className="mt-1 text-[18px] font-extrabold">{facility?.name}</h2><p className="mt-1 text-[13px] text-sub">{shift.shift_date} · {shift.start_time.slice(0,5)}~{shift.end_time.slice(0,5)}</p>{!shiftTarget.checked_in_at&&!missed&&!windowClosed&&toStart<0&&<p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-center text-[13px] font-bold text-amber-700">시작 {-toStart}분 지났어요 · 지금 출근하기를 눌러 주세요</p>}{missed?<div className="mt-4 rounded-xl bg-amber-50 p-4 text-center"><p className="text-[14px] font-extrabold text-amber-800">출근 기록 없이 근무 시간이 지났어요</p><p className="mt-1 text-[13px] leading-5 text-amber-700">실제로 일했다면 사업장에 알려 근무 기록을 고쳐 달라고 해 주세요.</p><Link href={`/chat/${shiftTarget.id}`} className="mt-3 inline-flex h-11 items-center rounded-xl bg-primary px-4 text-[13px] font-extrabold text-white">사업장 채팅으로 알리기</Link></div>:windowClosed?<div className="mt-4 rounded-xl bg-amber-50 p-4 text-center"><p className="text-[14px] font-extrabold text-amber-800">출근 가능 시간이 지났어요</p><p className="mt-1 text-[13px] leading-5 text-amber-700">앱 출근은 시작 후 {lateLimit}분까지만 돼요. 이미 출근했다면 채팅으로 알려 직접 기록해 달라고 해 주세요.</p><Link href={`/chat/${shiftTarget.id}`} className="mt-3 inline-flex h-11 items-center rounded-xl bg-primary px-4 text-[13px] font-extrabold text-white">사업장 채팅으로 알리기</Link></div>:checkoutPending?<p className="mt-4 rounded-xl bg-amber-50 p-3 text-[13px] font-bold text-amber-700">조기 퇴근 승인 대기 중이에요. 관리자가 승인하면 근무시간과 지급 금액이 확정돼요.</p>:!shiftTarget.checked_out_at?<TouchToCheckButton key={shiftTarget.id+':'+action} helpHref={`/chat/${shiftTarget.id}`} targetType="shift" targetId={shiftTarget.id} action={action} qrToken={availableToken} mode={mode} onSuccess={(response)=>{setUsedToken(attendanceToken);setShiftTarget(current=>current?response.status==='pending'?{...current,shift_attendances:{checkout_requested_at:new Date().toISOString()}}:{...current,[action==='check_in'?'checked_in_at':'checked_out_at']:new Date().toISOString()}:current);setRefreshKey(k=>k+1);}}/>:<p className="mt-4 rounded-xl bg-emerald-50 p-3 text-[13px] font-bold text-emerald-700">근무가 완료됐어요.</p>}</section>{!staff&&<section className="mt-5 rounded-2xl bg-white p-5 shadow-sm"><h2 className="text-[18px] font-extrabold">내 근태 내역</h2><div className="mt-3"><MyAttendanceCalendar staffId={null} refreshKey={refreshKey}/></div></section>}</>})()}
      {      !staff?(!shiftTarget&&<div className="mt-6 bg-white rounded-2xl p-8 text-center"><b>{staffList.length>0?'이 사업장에는 연결된 직원 기록이 없어요':'오늘 배정된 근무가 없어요'}</b><p className="text-[13px] text-sub mt-2">{staffList.length>0?'다른 사업장 QR이나 링크로 들어온 것 같아요. 아래에서 내 직장을 고르면 출퇴근 화면이 열려요.':'공고 근무는 지원이 확정되면 여기에 출근 버튼이 생겨요. 병원·약국 직원이라면 관리자에게 초대 링크를 보내 달라고 해 주세요.'}</p>
        {/* 미연결 사업장(다른 QR·링크)으로 들어와도 내 직장 목록은 항상 고를 수 있어야 한다(10/20 P1 #8) */}
        {staffList.length>0&&<label className="block mt-4 text-left text-[13px] text-sub">출퇴근할 직장<select value={staffList.some(item=>item.id===selectedStaffId)?selectedStaffId:''} onChange={e=>setSelectedStaffId(e.target.value)} className="mt-1 w-full h-11 rounded-xl border border-line bg-white px-3"><option value="" disabled>내 직장 선택</option>{staffList.map(item=>{const name=facilityOf(item)?.name;return <option key={item.id} value={item.id}>{name??'사업장'} · {item.name}</option>;})}</select></label>}</div>):
      <>
        <section className="mt-5 bg-white rounded-2xl p-5 shadow-sm"><p className="font-extrabold text-[18px]">{facility}</p><p className="text-[13px] text-sub mt-1">{staff.name} · {todayHours?.custom?'오늘 근무':'기본 근무'} {(todayHours?.start??staff.default_start_time).slice(0,5)}~{(todayHours?.end??staff.default_end_time).slice(0,5)}</p>
          {staffList.length>1&&<label className="block mt-4 text-[13px] text-sub">출퇴근할 직장<select value={selectedStaffId} onChange={e=>setSelectedStaffId(e.target.value)} className="mt-1 w-full h-11 rounded-xl border border-line bg-white px-3">{staffList.map(item=>{const name=facilityOf(item)?.name;return <option key={item.id} value={item.id}>{name??'사업장'} · {item.name}</option>;})}</select></label>}
          <div className="mt-4 rounded-xl bg-bg p-3"><p className="text-[17px] font-extrabold text-ink">{staffAttendanceFact(currentAttendance)}</p>{staffWindowLine&&<p className="mt-1 text-[13px] font-bold text-primary">{staffWindowLine}</p>}{attendancePolicyNote(staffAttendanceMode)&&<p className="mt-1 text-[13px] leading-5 text-sub">{attendancePolicyNote(staffAttendanceMode)}</p>}</div>
          {!currentAttendance?.check_out_at&&currentAttendance?.status!=='checkout_pending'&&<TouchToCheckButton key={staff.id+':'+(currentAttendance?.check_in_at?'check_out':'check_in')} targetType="staff" targetId={staff.id} action={currentAttendance?.check_in_at?'check_out':'check_in'} qrToken={availableToken} mode={staffAttendanceMode} helpHref={workroomHref} onSuccess={(response:AttendanceResult)=>{setUsedToken(attendanceToken);const now=new Date().toISOString();const checkingOut=Boolean(currentAttendance?.check_in_at);setAttendance(current=>({...current,[staff.id]:{...(current[staff.id]??{staff_id:staff.id,work_date:new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10),check_in_at:null,check_out_at:null}),...(checkingOut?(response.status==='pending'?{status:'checkout_pending'}:{check_out_at:response.checkOutAt??now,status:'completed'}):{check_in_at:response.checkInAt??now,status:'working'})}}));setRefreshKey(k=>k+1);}}/>}
          {currentAttendance?.status==='checkout_pending'&&<p className="mt-4 rounded-xl bg-amber-50 p-3 text-[13px] font-bold text-amber-700">조기 퇴근 승인 대기 중이에요. 관리자가 승인하면 근무시간이 확정돼요.</p>}
          {currentAttendance?.check_out_at&&<p className="mt-4 rounded-xl bg-emerald-50 p-3 text-[13px] font-bold text-emerald-700">오늘 출퇴근이 완료됐어요.</p>}
        </section>
        {/* 깎기 11(12/23): 첫 출근 안내가 버튼 위에 있어 375×667 첫 화면에서 [출근하기]가 아래로 잘렸다 → 버튼 아래로 옮김(문구 '아래'→'위', 보이는 조건 그대로) */}
        {!currentAttendance?.check_in_at&&['gps','gps_or_qr'].includes(staffAttendanceMode)&&<BetaGuide id="worker-attendance" className="mt-3" title="출근은 이렇게 찍어요" steps={[
          { text: '위 [출근하기]를 테두리가 다 찰 때까지 1초 꾹 눌러요.' },
          { text: '위치 인증은 출근과 퇴근을 누른 순간에만 해요. 위치가 잡히지 않으면 현장 동적 QR을 찍어 주세요.' },
          { text: '위치 동의가 꺼져 있다면 [QR로 출근하기]를 눌러요. QR을 읽은 뒤 [출근하기]를 길게 눌러 주세요.' },
        ]} />}
        {quickLinks}
        <nav aria-label="직장 업무" className="mt-5 grid grid-cols-2 rounded-2xl bg-white p-1.5 shadow-sm">
          <button type="button" onClick={()=>setTab('history')} aria-pressed={tab==='history'} className={`h-11 rounded-xl text-[13px] font-extrabold ${tab==='history'?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'text-sub'}`}>근태 내역</button>
          <button type="button" onClick={()=>setTab('leave')} aria-pressed={tab==='leave'} className={`h-11 rounded-xl text-[13px] font-extrabold ${tab==='leave'?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'text-sub'}`}>연차 신청</button>
        </nav>
        {tab==='history'&&<section className="mt-3 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-[18px] font-extrabold">내 근태 내역</h2>
          <div className="mt-3"><MyAttendanceCalendar staffId={staff.id} refreshKey={refreshKey} scope={staffRead}/></div>
          <p className="mt-3 text-[13px] leading-5 text-sub">수정이 필요한 기록은 사업장 관리자에게 요청해 주세요. 월 마감 후에는 급여 자료에 반영돼요.</p>
        </section>}
        {tab==='leave'&&<section ref={leaveSection} className="mt-3 scroll-mt-4 bg-white rounded-2xl p-5 shadow-sm"><div className="flex justify-between items-start"><div><h2 className="font-extrabold text-[18px]">연차 신청</h2><p className="text-[13px] text-sub mt-1">연차·반차·반반차·시간차는 승인되면 잔여 연차에서 빠져요. 연차 하루는 내 그날 계약 근무시간만큼이에요. 승인된 휴가는 취소 요청을 보낼 수 있어요.</p></div><div className="text-right"><p className="text-[13px] text-sub">잔여</p><b className="text-primary">{!leaveCurrent?'확인 중':leaveLoadError?'확인 필요':formatLeaveAmount(leaveMinutes)}</b></div></div>
          {!leaveCurrent?<p role="status" className="mt-4 text-[13px] text-sub">연차 정보를 확인하고 있어요...</p>:leaveLoadError?<div className="mt-4"><p role="alert" className="text-[13px] text-red-600">{leaveLoadError}</p><button type="button" onClick={()=>setLeaveRetry(value=>value+1)} className="mt-2 min-h-11 rounded-xl bg-bg px-3 text-[13px] font-bold text-primary">다시 불러오기</button></div>:<>
          <form action={requestLeave} className="grid grid-cols-2 gap-3 mt-4">
            <label className="col-span-2 text-[13px] text-sub">유형<select name="leave_type" value={leaveType} onChange={e=>setLeaveType(e.target.value)} className="mt-1 w-full h-12 border border-line rounded-xl px-3 bg-white">{TYPES.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
            {leaveType==='hourly'&&<label className="col-span-2 text-[13px] text-sub">사용 시간(그날 계약 근무시간까지)<select name="hourly_minutes" className="mt-1 w-full h-12 border border-line rounded-xl px-3 bg-white">{[1,2,3,4,5,6,7].map(h=><option key={h} value={h*60}>{h}시간</option>)}</select></label>}
            <label className="text-[13px] text-sub">시작일<input name="start_date" type="date" required className="mt-1 w-full h-12 border border-line rounded-xl px-2"/></label>
            <label className="text-[13px] text-sub">종료일<input name="end_date" type="date" className="mt-1 w-full h-12 border border-line rounded-xl px-2"/></label>
            <label className="col-span-2 text-[13px] text-sub">사유<input name="reason" className="mt-1 w-full h-12 border border-line rounded-xl px-3" placeholder="선택 입력"/></label>
            <button className="col-span-2 h-12 rounded-xl bg-primary text-white font-bold">관리자에게 신청</button>
          </form>
          {leaveRows.length>0&&<div className="mt-5 border-t border-line pt-4"><p className="text-[13px] font-bold">최근 신청·남은 승인 휴가</p><div className="mt-2 divide-y divide-line">{leaveRows.map(l=><div key={l.id} className="py-2.5 text-[13px]"><div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words">{leaveRequestLine(l)}</span><span className="flex shrink-0 items-center gap-2">{(()=>{const state=leaveStatusText(l);return <b className={state.tone==='success'?'text-success':state.tone==='danger'?'text-red-600':state.tone==='muted'?'text-sub':'text-amber-600'}>{state.label}</b>;})()}{l.status==='pending'&&cancelTarget!==l.id&&<button type="button" onClick={()=>setCancelTarget(l.id)} className="min-h-11 min-w-11 rounded-xl border border-line px-3 text-[13px] font-bold text-sub">취소</button>}{canRequestLeaveCancel(l)&&cancelTarget!==l.id&&<button type="button" onClick={()=>{setCancelNote('');setCancelTarget(l.id);}} className="min-h-11 rounded-xl border border-line px-3 text-[13px] font-bold text-sub">취소 요청</button>}</span></div>
            {leaveCancelNote(l)&&<p className="mt-1 text-sub">{leaveCancelNote(l)}</p>}
            {canRequestLeaveCancel(l)&&cancelTarget===l.id&&<div role="group" aria-label="승인된 휴가 취소 요청" className="mt-2 rounded-xl bg-bg p-3"><p className="font-bold text-ink">관리자에게 취소를 요청할까요?</p><p className="mt-1 text-sub">승인된 휴가는 관리자가 확인한 뒤 취소돼요. 그전까지 휴가는 그대로예요. 연차는 취소되면 돌려받아요.</p><label className="mt-2 block text-sub">요청 메모(선택)<input value={cancelNote} onChange={e=>setCancelNote(e.target.value)} maxLength={LEAVE_CANCEL_NOTE_MAX} placeholder="예: 그날 출근할 수 있어요" className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3"/></label><div className="mt-3 grid grid-cols-2 gap-2"><button type="button" onClick={()=>setCancelTarget('')} className="min-h-11 rounded-xl border border-line bg-white text-[13px] font-bold text-sub">그대로 두기</button><button type="button" onClick={()=>void requestLeaveCancel(l.id)} className="min-h-11 rounded-xl bg-ink text-[13px] font-bold text-white">취소 요청 보내기</button></div></div>}
            {l.status==='pending'&&cancelTarget===l.id&&<div role="group" aria-label="연차 신청 취소 확인" className="mt-2 rounded-xl bg-bg p-3"><p className="font-bold text-ink">이 휴가 신청을 취소할까요?</p><p className="mt-1 text-sub">취소하면 관리자 승인 대기에서 빠져요. 필요하면 다시 신청할 수 있어요.</p><div className="mt-3 grid grid-cols-2 gap-2"><button type="button" onClick={()=>setCancelTarget('')} className="min-h-11 rounded-xl border border-line bg-white text-[13px] font-bold text-sub">그대로 두기</button><button type="button" onClick={()=>void cancelLeave(l.id)} className="min-h-11 rounded-xl bg-ink text-[13px] font-bold text-white">신청 취소</button></div></div>}</div>)}</div></div>}
          </>}
        </section>}
      </>}
      {!staff&&quickLinks}
      </>}
    {message&&<p role="status" className="mt-4 rounded-xl bg-white border border-line p-3 text-[13px] font-bold">{message}</p>}
  </main>;
}

export default function WorkplacePage(){
  return <Suspense fallback={<main className="min-h-screen bg-bg p-8 text-center text-sub">직장 정보를 불러오고 있어요...</main>}><WorkplaceContent/></Suspense>;
}
