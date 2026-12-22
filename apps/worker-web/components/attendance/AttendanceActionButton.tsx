'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { recordAttendance, supabase } from '@/lib/supabase';
import { AttendanceQr } from './AttendanceQr';
import { attendanceLocationPlan } from '@/lib/attendance-qr';
import { getMyConsents } from '@/lib/consents';
import { BrandMark } from '@/components/brand/BrandMark';
import Link from 'next/link';
import { attendanceFailureText, attendanceLocationHelp, attendanceStartEntry, attendanceStartNotice, canOfferAttendanceQr, homeInlineQrRow, type AttendanceStartEntry } from '@/lib/attendance-feedback';
import { attendanceHelpDraft } from '@/lib/attendance-window';
import { useDemoSession } from '@/lib/demo-session';

export type AttendanceResult={payRate?:number|null;payBasis?:string|null;scheduledStart?:string|null;scheduledEnd?:string|null;workTitle?:string|null;gigAssignmentId?:string|null;workDate?:string;ok:boolean;message?:string;reason?:string;method?:string;distanceM?:number;accuracyM?:number;action?:string;checkInAt?:string;checkOutAt?:string;status?:'approved'|'pending';lateMinutes?:number;earlyLeaveMinutes?:number};
export type AttendanceMode='gps'|'gps_qr'|'qr'|'network'|'admin'|'gps_or_qr';
const METHOD:Record<string,string>={GPS:'위치 인증',GPS_QR:'위치 + 동적 QR',QR:'동적 QR',QR_FALLBACK:'QR 보완 인증',WORKPLACE_NET:'사업장 네트워크',ADMIN:'관리자 처리'};
const MODE_LABEL:Record<AttendanceMode,string>={gps:'위치 우선',gps_qr:'강화 인증 · 위치 + QR',qr:'동적 QR',network:'등록 네트워크',admin:'관리자 처리',gps_or_qr:'간편 인증'};

function position(timeoutMs=12_000){
  return new Promise<GeolocationPosition>((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{
    enableHighAccuracy:true,timeout:timeoutMs,maximumAge:10_000,
  }));
}

async function nudgeAdminNotifications(){
  const {data:{session}}=await supabase.auth.getSession();
  if(!session)return;
  const adminBase=process.env.NEXT_PUBLIC_ADMIN_WEB_URL??(window.location.hostname==='localhost'?'http://localhost:3002':'https://admin.itdot.co.kr');
  fetch(`${adminBase}/api/attendance/nudge`,{
    method:'POST',headers:{Authorization:`Bearer ${session.access_token}`},keepalive:true,
  }).catch(()=>undefined);
}

export type AttendanceActionProps={
  targetType:'staff'|'shift';targetId:string;action:'check_in'|'check_out';qrToken?:string|null;mode?:AttendanceMode;helpHref?:string;onSuccess?:(result:AttendanceResult)=>void;
  // 초대 근무(/gig) 전용: 실패 시 '사장님께 확인 요청' 대화 입력칸에 첫 문장을 미리 채운다 · 버튼 아래 인증 안내 줄은 화면이 따로 보여 준다
  prefillHelpDraft?:boolean;hideModeHint?:boolean;
  // 홈 '오늘 출퇴근' 카드 전용: 처음부터 QR이 필요하고 위치 동의가 꺼진 경우(noConsent)에만 안내 문단 없이 [QR로 ○○하기][○○하기]를 한 줄에 같은 너비로 둔다
  inlineQr?:boolean;
  assignmentId?:string|null;workDate?:string;expectedPayRate?:number|null;expectedPayBasis?:string|null;
};

// 초대 근무(/gig)는 상대가 '사장님', 병원·약국 근무는 '사업장'이다
const isGigButton=({prefillHelpDraft,helpHref}:Pick<AttendanceActionProps,'prefillHelpDraft'|'helpHref'>)=>Boolean(prefillHelpDraft||helpHref?.startsWith('/gig'));

// 출퇴근 기록 한 번: 위치(필요하면) → record_unified_attendance → 결과. 버튼 모양과 무관하게 같은 절차를 쓴다.
function useAttendanceAction({targetType,targetId,action,qrToken:linkToken,mode='gps_or_qr',onSuccess,prefillHelpDraft,helpHref,inlineQr=false,assignmentId,workDate,expectedPayRate,expectedPayBasis}:AttendanceActionProps){
  const [loading,setLoading]=useState(false);
  const [result,setResult]=useState<AttendanceResult|null>(null);
  const [locationIssue,setLocationIssue]=useState<string|null>(null);
  const [effectiveMode,setEffectiveMode]=useState(mode);
  const [qrFallback,setQrFallback]=useState(false);
  const inFlight=useRef(false);
  const [scanned,setScanned]=useState<{token:string;facility:string}|null>(null);
  const [entry,setEntry]=useState<AttendanceStartEntry>(null);
  const [noFix,setNoFix]=useState(false);
  const [discardedLink,setDiscardedLink]=useState<string|null>(null);
  const qrToken=scanned?.token??(discardedLink===linkToken?null:linkToken);
  const onScan=useCallback((qr:{token:string;facility:string})=>{
    setScanned(qr);setResult(null);setLocationIssue(null);
  },[]);
  // 처음에는 정책과 동의 상태만 읽는다. 기록할 때는 둘 다 다시 확인한다.
  useEffect(()=>{
    let active=true;
    setEntry(null);
    if(linkToken)return;
    void (async()=>{
      const {data,error}=await supabase.rpc('get_my_attendance_policy',{p_target_type:targetType,p_target_id:targetId});
      if(error||!data||!Object.hasOwn(MODE_LABEL,data.mode))return;
      if (data.mode==='admin'||data.mode==='network') return;
      const consent=data.mode==='qr'?null:await getMyConsents().catch(()=>null);
      if(!active)return;
      const next=attendanceStartEntry(data.mode,data.qrFallback,consent?.location);
      if(next)setEntry(next);
    })().catch(()=>undefined);
    return ()=>{active=false;};
  },[targetType,targetId,linkToken]);
  async function run(options?:{withoutLocation?:boolean}){
    if(inFlight.current)return;
    inFlight.current=true;
    setLoading(true);setResult(null);setLocationIssue(null);setNoFix(false);
    try {
    const {data:policy,error:policyError}=await supabase.rpc('get_my_attendance_policy',{p_target_type:targetType,p_target_id:targetId});
    if(policyError||!policy||!Object.hasOwn(MODE_LABEL,policy.mode))throw new Error('policy');
    const mode=policy.mode as AttendanceMode;
    setEffectiveMode(mode);setQrFallback(policy.qrFallback===true);
    const qrFacility=scanned?.facility??new URLSearchParams(window.location.search).get('facility');
    if(qrToken&&qrFacility&&qrFacility!==policy.facilityId){setScanned(null);setDiscardedLink(linkToken??null);setNoFix(true);setResult({ok:false,reason:'HOSPITAL_MISMATCH',message:'찍은 QR이 지금 고른 근무지의 것이 아니에요. 근무지를 바꾸거나, 이 근무지의 QR을 다시 찍어 주세요.'});return;}
    if(mode==='admin') {setResult({ok:false,reason:'ADMIN_REQUIRED',message:`관리자 처리 방식이에요. ${isGigButton({prefillHelpDraft,helpHref})?'사장님에게':'사업장에'} 실제 근무 확인과 기록을 요청해 주세요.`});return;}
    let coords:{latitude:number;longitude:number;accuracy:number}|null=null;
    const plan=await attendanceLocationPlan(mode,policy.qrFallback===true,!!qrToken,!!options?.withoutLocation,getMyConsents);
    if(plan==='unavailable'){
      setResult({ok:false,reason:'CONSENT_UNAVAILABLE',message:'위치 동의 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.'});
      return;
    }
    if(plan==='offerQr'){
      setResult({ok:false,reason:'LOCATION_CONSENT_REQUIRED',message:'위치정보 이용 동의가 꺼져 있어 위치로 확인할 수 없어요.'});
      return;
    }
    const gpsTimeout=mode==='gps_qr'?12_000:4_000;
    if(plan==='measure'){try{coords=(await position(gpsTimeout)).coords;}catch(error){
      const code=(error as GeolocationPositionError)?.code;
      setLocationIssue(attendanceLocationHelp(mode,code===1,isGigButton({prefillHelpDraft,helpHref})));
    }}
    setNoFix(coords===null);
    if(mode==='gps_qr'&&!coords&&!qrToken){
      setResult({ok:false,reason:'GPS_ERROR',message:'위치가 잡히지 않아 현장 동적 QR이 필요해요.'});
      return;
    }
    const {data,error}=await recordAttendance(assignmentId || workDate ? 'record_unified_attendance_v2' : 'record_unified_attendance',{
      p_target_type:targetType,p_target_id:targetId,p_action:action,
      p_lat:coords?.latitude??null,p_lng:coords?.longitude??null,
      p_accuracy:coords?.accuracy??null,p_qr_token:qrToken??null,
      ...(assignmentId || workDate ? {p_assignment_id:assignmentId??null,p_work_date:workDate??null,p_expected_pay_rate:expectedPayRate??null,p_expected_pay_basis:expectedPayBasis??null} : {}),
    });
    const next=(data??{ok:false,message:error?.code==='P0001'?error.message:'출퇴근 기록을 확인하지 못했어요. 잠시 후 다시 확인해 주세요.'}) as AttendanceResult;
    // 인증 실패도 DB에서 관리자 알림을 만들 수 있으므로 발송을 깨운다.
    // 통신 오류로 RPC 결과가 없는 경우에는 새 이벤트를 가정하지 않는다.
    if(data)void nudgeAdminNotifications().catch(()=>undefined);
    if(!next.ok && qrToken && ['QR_INVALID','QR_EXPIRED','HOSPITAL_MISMATCH','GPS_ERROR'].includes(next.reason??'')){
      setScanned(null);setDiscardedLink(linkToken??null);
    }
    setResult(next);
    if(next.ok)onSuccess?.(next);
    } catch {
      setResult({ok:false,reason:'NETWORK_ERROR',message:'기록됐는지 확인하지 못했어요. 인터넷 연결을 본 뒤 다시 확인을 눌러 주세요.'});
    } finally {
      inFlight.current=false;setLoading(false);
    }
  }
  const qrAvailable=result
    ? !result.ok&&canOfferAttendanceQr(result.reason,effectiveMode,qrFallback,noFix)
    : entry!==null&&!qrToken;
  const first=!result&&qrAvailable;
  // 홈 한 줄 배치는 위치 동의 꺼짐(noConsent)일 때만 — QR 우선 정책(scan)·QR 선택(optional) 사업장은 운영(6차)과 같은 파란 안내 상자를 그대로 둔다
  const row=first&&homeInlineQrRow(entry,inlineQr);
  const qrAction=loading?null:qrAvailable
    ? <AttendanceQr action={action} gig={isGigButton({prefillHelpDraft,helpHref})} onScan={onScan} inline={row}/>
    : qrToken&&!result?<p role="status" className="mt-2 text-center text-[13px] font-bold text-primary">QR을 읽었어요. 위 {action==='check_in'?'출근':'퇴근'} 버튼을 눌러 기록해 주세요.</p>:null;
  const qrStart=first&&qrAction?<AttendanceQrStart row={row} notice={attendanceStartNotice(entry)}>{qrAction}</AttendanceQrStart>:null;
  return {run,loading,result,locationIssue,mode:effectiveMode,qrAction:first?null:qrAction,qrStart,row:Boolean(row&&qrStart)};
}

// 첫 화면 QR 안내. 홈(inlineQr)·위치 동의 꺼짐(row)은 안내 문단을 화면에서 빼고(화면 낭독기에는 남김) 버튼 두 개를 한 줄에 둔다 — 세 줄로 쌓이면 375×667 에서 첫 '공고 상세' 버튼이 시연 띠에 가렸다(LOCOFF). 전체 안내는 /workplace·/applications 에 그대로 있다.
// 그 밖(scan·optional 정책, 다른 화면)은 운영(6차)과 같은 파란 안내 상자.
export function AttendanceQrStart({row,notice,children}:{row:boolean;notice:string;children:React.ReactNode}){
  return row
    ?<><span className="sr-only">{notice}</span>{children}</>
    :<div className="mb-4 w-full rounded-xl bg-blue-50 p-3 text-center text-[13px] font-bold leading-5 text-ink">
    {notice}
    {children}
  </div>;
}

function AttendanceFeedback({action,result,locationIssue,qrAction,mode,onRetry,onTryWithoutLocation,dark=false,helpHref,prefillHelpDraft=false,hideModeHint=false}:{action:'check_in'|'check_out';result:AttendanceResult|null;locationIssue:string|null;qrAction:React.ReactNode;mode:AttendanceMode;onRetry:()=>void;onTryWithoutLocation:()=>void;dark?:boolean;helpHref?:string;prefillHelpDraft?:boolean;hideModeHint?:boolean}){
  const gig=isGigButton({prefillHelpDraft,helpHref});
  // 시연 계정은 위치 동의를 바꿀 수 없다(여럿이 같이 써서 DB에서 막혀 있다) — '위치 동의 켜기'로 보내면 막다른 길이라 QR로 찍는 법을 바로 알려 준다(2026-11-11 단기 근로 QA)
  const demo=Boolean(useDemoSession());
  const noConsent=result?.reason==='LOCATION_CONSENT_REQUIRED';
  // 실패하면 먼저 해 볼 것 하나만 크게 보여 주고 나머지는 '다른 방법 보기' 안에 둔다 — 버튼 네 개가 한 줄에 나와 뭘 눌러야 할지 몰랐다(2026-11-10 근태 화면 정리).
  // 시간·배정·관리자 처리처럼 다시 눌러도 안 풀리는 실패는 확인 요청이 먼저다.
  const who=gig?'사장님께':'사업장에';
  const askFirst=!noConsent&&(mode==='admin'||['TIME_NOT_ALLOWED','ADMIN_REQUIRED','NOT_ASSIGNED','INVALID_STATE'].includes(result?.reason??''));
  const wifiOther=noConsent&&mode!=='gps_qr';
  const retryOther=(askFirst||!!qrAction)&&!noConsent&&mode!=='admin';
  const mainAction='flex h-12 w-full items-center justify-center rounded-xl bg-ink text-[14px] font-extrabold text-white';
  const otherRow='flex items-center justify-between gap-3 rounded-lg bg-white px-3';
  const otherWhen='min-w-0 text-[11px] font-medium leading-4 text-sub';
  const otherAction='flex h-11 shrink-0 items-center text-[12px] font-extrabold text-primary';
  // 실패한 그 시각으로 문장을 만든다 (다시 그려져도 시각이 바뀌지 않게 결과마다 한 번)
  const helpLink=useMemo(()=>{
    const base=helpHref??'/workroom';
    if(!prefillHelpDraft||!result||result.ok)return base;
    return `${base}${base.includes('?')?'&':'?'}draft=${encodeURIComponent(attendanceHelpDraft(action,new Date()))}`;
  },[helpHref,prefillHelpDraft,result,action]);
  return <>
    {qrAction}
    {result&&<div role="status" className={`mt-3 rounded-xl p-3 text-[12px] font-bold ${result.ok?(result.status==='pending'?'bg-amber-50 text-amber-700':'bg-emerald-50 text-emerald-700'):'bg-red-50 text-red-600'}`}>
      <p>{result.ok?(action==='check_out'&&result.status==='pending'?'조기 퇴근 승인을 요청했어요.':action==='check_in'?'출근했어요.':'퇴근했어요. 오늘도 수고 많으셨어요.'):attendanceFailureText(result.message,gig)}</p>
      {/* 지각은 출근할 때만 알린다 — 서버가 퇴근 응답에도 '지금 − 예정 출근'을 실어 보내 퇴근 때 "지각 520분"이 떴다(2026-11-11 단기 근로 QA) */}
      {result.ok&&action==='check_in'&&(result.lateMinutes??0)>0&&<p className="mt-1 font-medium">지각 {result.lateMinutes}분으로 기록됐어요.</p>}
      {result.ok&&result.status!=='pending'&&(result.earlyLeaveMinutes??0)>0&&<p className="mt-1 font-medium">예정보다 {result.earlyLeaveMinutes}분 일찍 퇴근한 것으로 기록됐어요.</p>}
      {!result.ok&&result.reason==='QR_EXPIRED'&&<p className="mt-1 font-medium">{gig?'사장님':'관리자'} 화면의 새 QR을 다시 찍어 주세요. QR은 화면에서 60초마다 바뀌어요.</p>}
      {result.ok&&result.status==='pending'&&<p className="mt-1 font-medium">{gig?'사장님이':'관리자가'} 승인하면 퇴근 시간과 근무시간이 확정돼요.</p>}
      {result.ok&&<p className="mt-1 font-medium">{new Date(result.checkOutAt??result.checkInAt??Date.now()).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Seoul'})} · {METHOD[result.method??'']??result.method}{typeof result.distanceM==='number'?` · ${gig?'근무지':'사업장'}에서 ${result.distanceM}m`:''}{typeof result.accuracyM==='number'?` · 위치 오차 ±${Math.round(result.accuracyM)}m`:''}</p>}
      {!result.ok&&locationIssue&&<p className="mt-1 font-medium leading-5">{locationIssue}</p>}
      {!result.ok&&noConsent&&demo&&<p className="mt-1 leading-5">시연 계정은 위치 동의를 바꿀 수 없어요. {qrAction?'관리자 앱 시연의 출퇴근 인증 화면에서 QR을 확인해 주세요.':''}</p>}
      {!result.ok&&<>
        {!qrAction&&<div className="mt-2.5">{noConsent&&demo
          ?<Link href={helpLink} className={mainAction}>{who} 확인 요청</Link>
          :noConsent
          ?<Link href={`${gig?'/gig/settings':'/settings'}#privacy-title`} className={mainAction}>위치 동의 켜기</Link>
          :askFirst?<Link href={helpLink} className={mainAction}>{who} 확인 요청</Link>
          :<button type="button" onClick={onRetry} className={mainAction}>다시 확인</button>}</div>}
        {(wifiOther||retryOther||!askFirst)&&<details className="mt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center text-[12px] font-bold underline underline-offset-4 [&::-webkit-details-marker]:hidden">다른 방법 보기</summary>
          <div className="space-y-1.5">
            {wifiOther&&<div className={otherRow}><span className={otherWhen}>근무지 Wi-Fi에 연결돼 있다면</span><button type="button" onClick={onTryWithoutLocation} className={otherAction}>Wi-Fi로 확인</button></div>}
            {retryOther&&<div className={otherRow}><span className={otherWhen}>시간이 됐거나 상황이 바뀌었다면</span><button type="button" onClick={onRetry} className={otherAction}>다시 확인</button></div>}
            {noConsent&&!demo&&qrAction&&<div className={otherRow}><span className={otherWhen}>위치로 인증하려면</span><Link href={`${gig?'/gig/settings':'/settings'}#privacy-title`} className={otherAction}>위치 동의 켜기</Link></div>}
            {!askFirst&&<div className={otherRow}><span className={otherWhen}>그래도 안 되면</span><Link href={helpLink} className={otherAction}>{who} 확인 요청</Link></div>}
          </div>
        </details>}
      </>}
    </div>}
    {locationIssue&&!result&&<p role="alert" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-bold leading-5 text-amber-700">{locationIssue}</p>}
    {!hideModeHint&&<p className={`mt-2 text-center text-[11px] ${dark?'text-white/55':'text-sub'}`}>{mode==='gps_or_qr'?'누르면 사용 가능한 방법을 자동으로 확인해요.':`현재 인증: ${MODE_LABEL[mode]}`}{(mode==='gps'||mode==='gps_qr'||mode==='gps_or_qr')?' 위치는 누른 순간에만 확인해요.':''}</p>}
  </>;
}

// 기본 가로 버튼 (휴가·이력 등 보조 화면용)
export function AttendanceActionButton(props:AttendanceActionProps){
  const {run,loading,result,locationIssue,mode,qrAction,qrStart,row}=useAttendanceAction(props);
  const main=<button onClick={()=>void run()} disabled={loading} className={`h-12 w-full rounded-xl text-[15px] font-extrabold text-white disabled:opacity-50 ${props.action==='check_in'?'bg-primary':'bg-ink'}${row?' col-start-2 row-start-1':''}`}>
      {loading?`${MODE_LABEL[mode]} 확인 중...`:props.action==='check_in'?'출근하기':'퇴근하기'}
    </button>;
  return <div className="mt-3">
    {/* 한 줄(row): 왼쪽 QR, 오른쪽 기록 버튼, 같은 너비 · QR 안내를 열면 그 아래 두 칸 너비로 펼쳐진다 */}
    {row?<div className="grid grid-cols-2 gap-2" data-attendance-row="1">{qrStart}{main}</div>:<>{qrStart}{main}</>}
    <AttendanceFeedback action={props.action} result={result} locationIssue={locationIssue} qrAction={qrAction} mode={mode} onRetry={()=>void run()} onTryWithoutLocation={()=>void run({withoutLocation:true})} helpHref={props.helpHref} prefillHelpDraft={props.prefillHelpDraft} hideModeHint={props.hideModeHint||!!qrStart||!!qrAction}/>
  </div>;
}

const HOLD_MS=1000;

// '닿기' — 잇닿의 시그니처 출퇴근 동작. 큰 원을 1초 길게 누르면 기록된다.
// 실수로 스치는 탭은 무시되고, 누르는 동안 테두리가 차오른다. 로고(맞닿음)와 같은 도형을 가운데에 둔다.
export function TouchToCheckButton(props:AttendanceActionProps&{dark?:boolean}){
  const {run,loading,result,locationIssue,mode,qrAction,qrStart}=useAttendanceAction(props);
  const [progress,setProgress]=useState(0);
  const holdStart=useRef<number|null>(null);
  const frame=useRef<number>(0);
  const fired=useRef(false);
  // 짧게 한 번 누르고 뗀 사람에게만 보이는 안내 — 첫날 탭만 하고 '안 눌린다'고 여기는 일이 있었다(2026-11-10 치과 QA)
  const [tapHint,setTapHint]=useState(false);
  const checkingIn=props.action==='check_in';

  useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);

  function tick(){
    if(holdStart.current==null)return;
    const ratio=Math.min(1,(performance.now()-holdStart.current)/HOLD_MS);
    setProgress(ratio);
    if(ratio>=1){
      if(!fired.current){fired.current=true;holdStart.current=null;setProgress(0);setTapHint(false);if('vibrate' in navigator)navigator.vibrate?.(30);void run();}
      return;
    }
    frame.current=requestAnimationFrame(tick);
  }
  function start(event:React.PointerEvent<HTMLButtonElement>){
    if(loading||!event.isPrimary||event.button!==0)return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    fired.current=false;holdStart.current=performance.now();
    frame.current=requestAnimationFrame(tick);
  }
  function stop(){
    // 누르고 있다가 1초가 되기 전에 뗐다 = 기록되지 않았다. 아무 반응이 없으면 고장으로 보이므로 방법을 알려 준다
    if(holdStart.current!=null&&!fired.current)setTapHint(true);
    holdStart.current=null;cancelAnimationFrame(frame.current);setProgress(0);
  }
  // 키보드·보조기기: Enter/Space 로도 바로 실행되게 (길게 누르기는 촉각 확인용이지 필수 조건이 아니다)
  function onKeyDown(event:React.KeyboardEvent<HTMLButtonElement>){
    if(event.key==='Enter'||event.key===' '){event.preventDefault();if(!event.repeat){setTapHint(false);void run();}}
  }

  const ringColor=checkingIn?'#1B64DA':'#FFFFFF';
  const fill=checkingIn?'bg-primary':'bg-white';
  const text=checkingIn?'text-white':'text-ink';
  return <div className="mt-2 flex flex-col items-center">
    {qrStart}
    <button
      type="button"
      aria-label={checkingIn?'길게 눌러 출근 기록':'길게 눌러 퇴근 기록'}
      disabled={loading}
      onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onKeyDown={onKeyDown}
      onClick={(event)=>{if(event.detail===0)void run();}}
      onContextMenu={(event)=>event.preventDefault()}
      style={{background:`conic-gradient(${ringColor} ${Math.round(progress*360)}deg, ${props.dark?'rgba(255,255,255,0.16)':'rgba(49,130,246,0.18)'} 0deg)`,touchAction:'none',WebkitUserSelect:'none',userSelect:'none'}}
      className="flex aspect-square w-[max(168px,7em)] max-w-full select-none items-center justify-center rounded-full p-[7px] shadow-btn transition-transform active:scale-[0.97] disabled:opacity-70"
    >
      <span className={`flex h-full w-full flex-col items-center justify-center gap-1 rounded-full ${fill} ${text}`}>
        <BrandMark size={36} tone={checkingIn?'onPrimary':'light'}/>
        <span className="text-[19px] font-extrabold tracking-[-0.3px]">{loading?'확인 중':checkingIn?'출근하기':'퇴근하기'}</span>
        <span className={`text-[11px] ${checkingIn?'text-white':'text-sub'}`}>{loading?MODE_LABEL[mode]:'길게 눌러 주세요'}</span>
      </span>
    </button>
    {tapHint&&!loading&&<p role="status" className={`mt-3 rounded-xl px-3 py-2 text-center text-[13px] font-bold leading-5 ${props.dark?'bg-white/10 text-white':'bg-amber-50 text-amber-800'}`}>아직 기록되지 않았어요. 테두리가 다 찰 때까지 1초 동안 꾹 눌러 주세요.</p>}
    <div className="w-full">
      <AttendanceFeedback action={props.action} result={result} locationIssue={locationIssue} qrAction={qrAction} mode={mode} onRetry={()=>void run()} onTryWithoutLocation={()=>void run({withoutLocation:true})} dark={props.dark} helpHref={props.helpHref} prefillHelpDraft={props.prefillHelpDraft} hideModeHint={props.hideModeHint||!!qrStart||!!qrAction}/>
    </div>
  </div>;
}
