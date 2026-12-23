'use client';

import { toneOf } from '@/brand-palette';
import Link from 'next/link';
import { GigReturnCards } from '@/components/gig/GigReturnCard';
import { GigDemoPreview } from '@/components/gig/GigDemoPreview';
import { GigPayConfirmCard } from '@/components/gig/GigPayConfirmCard';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { watchWorkerQuery, workerQuery, type WorkerRead } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';
import { kstTime } from '@/lib/date';
import { rememberGigStaff, selectedGigStaff } from '@/lib/gig-site-selection';
import { getSignedInUser } from '@/lib/auth-user';
import { LinkedNotice } from '@/components/invite/LinkedNotice';
import { TouchToCheckButton, type AttendanceMode, type AttendanceResult } from '@/components/attendance/AttendanceActionButton';
import { Wordmark } from '@/components/brand/BrandMark';
import { getLinkKinds, hasMedicalContext, isGigLink, loadWorkerShellContext, rememberWorkerShell } from '@/lib/worker-mode';
import { classifyNotice, noticeBelongsTo, type Notice } from '@/lib/notification-scope';
import { KakaoGlyph, startKakaoLogin } from '@/lib/kakao-login';
import { InstallAppButton } from '@/components/InstallAppButton';
import { WorkerModeBadge } from '@/components/worker/WorkerModeBadge';
import { ModeSwitch } from '@/components/worker/ModeSwitch';
import { GigInviteAction } from '@/components/invite/GigInviteAction';
import { demoKindOf } from '@/lib/demo-session';
import { currentGigAttendances, isPastPendingCheckout, type GigAttendanceRecord } from '@/lib/attendance-feedback';
import { parseInviteToken } from '@/lib/invite-link';
import { upcomingGigAssignments } from '@/lib/gig-upcoming';
import { attendanceWindow, attendanceWindowLine, type AttendanceWindowSettings } from '@/lib/attendance-window';

const DEMO_ENABLED = process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === '1';

// 로그인 전 /gig = 잇닿 워커 안의 긱워커 간편모드 랜딩.
function GigLanding({ attendanceToken, facility }: { attendanceToken: string | null; facility: string | null }) {
  const router = useRouter();
  const [inviteLink, setInviteLink] = useState('');
  const [inviteError, setInviteError] = useState('');

  function login() {
    const query = new URLSearchParams();
    if (attendanceToken) query.set('attendanceToken', attendanceToken);
    if (facility) query.set('facility', facility);
    window.localStorage.setItem('atman_auth_next', `/gig${query.size ? `?${query}` : ''}`);
    rememberWorkerShell('gig');
    startKakaoLogin();
  }
  function openInvite() {
    setInviteError('');
    // 첫 화면(/)의 붙여넣기 칸과 같은 함수로 읽는다 — 글자와 링크가 섞인 카톡 글도 받는다
    const token = parseInviteToken(inviteLink);
    if (!token) { setInviteError('사장님이 보낸 초대 링크 전체를 붙여 넣어 주세요.'); return; }
    rememberWorkerShell('gig');
    router.push(`/gig/join?token=${encodeURIComponent(token)}`);
  }

  return <main className="min-h-screen bg-white px-6 pb-10 pt-16 text-ink">
    <div className="mx-auto flex min-h-[calc(100vh-104px)] max-w-md flex-col">
      <div className="flex items-center justify-between gap-3">
        <Wordmark size={20} />
        <WorkerModeBadge shell="gig" />
      </div>

      <h1 className="mt-14 text-[32px] font-extrabold leading-[1.2] tracking-[-1px]">근무부터 지급 확인까지<br />한 번에.</h1>
      <p className="mt-4 text-[15px] leading-6 text-sub">초대받은 근무를 확인하고, 사장님과 대화하고,<br /><b className="text-ink">출근하기</b> 버튼으로 출퇴근을 기록해요.</p>

      <ol className="mt-8 grid grid-cols-3 gap-2 text-center text-[13px] leading-5 text-sub">
        <li className="rounded-2xl bg-bg px-2 py-4"><b className="mb-2 block text-[18px] text-primary">1</b>초대 수락<br /><span className="text-tertiary">계좌 전달</span></li>
        <li className="rounded-2xl bg-bg px-2 py-4"><b className="mb-2 block text-[18px] text-primary">2</b>출근하기<br /><span className="text-tertiary">출퇴근 기록·대화</span></li>
        <li className="rounded-2xl bg-bg px-2 py-4"><b className="mb-2 block text-[18px] text-primary">3</b>지급 현황<br />확인</li>
      </ol>

      <div className="flex-grow" />

      <label className="block text-[13px] font-bold text-sub">초대 링크가 있다면</label>
      <div className="mt-2 flex gap-2">
        <input value={inviteLink} onChange={(event) => setInviteLink(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && openInvite()} placeholder="초대 링크 붙여넣기" aria-label="초대 링크" className="h-12 min-w-0 flex-1 rounded-xl border border-line px-3 text-[14px] text-ink outline-none focus:border-primary" />
        <button type="button" onClick={openInvite} className="h-12 shrink-0 rounded-xl bg-primary px-4 text-[14px] font-extrabold text-white">확인</button>
      </div>
      {inviteError && <p role="alert" className="mt-2 text-[13px] font-bold text-red-600">{inviteError}</p>}

      <button type="button" onClick={login} className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-btn bg-kakao text-[16px] font-extrabold text-ink active:opacity-80">
        <KakaoGlyph />{attendanceToken ? '카카오로 로그인하고 출근 기록' : '이미 등록했어요 · 카카오로 로그인'}
      </button>
      {DEMO_ENABLED && <Link href="/gig/demo" className="mt-2 flex h-11 items-center justify-center text-[13px] font-bold text-sub">로그인 없이 시연 먼저 보기 →</Link>}
      <div className="mt-2"><InstallAppButton label="잇닿 근무자 앱으로 홈 화면에 추가" /></div>
      <p className="mt-4 text-center text-[13px] text-tertiary"><Link href="/" className="font-bold text-sub">근무 찾기로 시작</Link><span className="px-2">·</span>근무지 관리자이신가요? <a href="https://admin.itdot.co.kr" className="font-bold text-sub">관리자 앱 →</a></p>
    </div>
  </main>;
}

type FacilityRef = { id: string; name: string };
type GigAssignment = {
  id: string; title: string; starts_on: string; ends_on: string; work_weekdays: number[];
  start_time: string; end_time: string; pay_basis?: string | null; pay_rate?: number | null; status: string; source?: string;
};
type Staff = {
  id: string; name: string; default_start_time: string; default_end_time: string; worker_kind?: string | null;
  pay_basis?: string | null; pay_rate?: number | null;
  contract_start?: string | null; contract_end?: string | null; work_weekdays?: number[] | null;
  facilities: FacilityRef | FacilityRef[];
  gig_assignments?: GigAssignment[] | null;
};
type AttendanceState = GigAttendanceRecord;

const facilityOf = (staff: Staff) => (Array.isArray(staff.facilities) ? staff.facilities[0] : staff.facilities) ?? null;
function kstDate() { return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10); }
// 관리자가 만든 근무 건(source='admin') 참여가 있으면 그것만 일정이다. 사람별 호환 건은 계약 범위 전체라 매일 '근무 예정'이 돼 버린다.
function scheduleAssignments(staff: Staff) {
  const all = staff.gig_assignments ?? [];
  return all.some((item) => item.source === 'admin') ? all.filter((item) => item.source === 'admin') : all;
}
function assignmentFor(staff: Staff,date=kstDate()) {
  const day=new Date(`${date}T00:00:00Z`).getUTCDay()||7;
  return scheduleAssignments(staff).find((item)=>['planned','active'].includes(item.status)&&item.starts_on<=date&&item.ends_on>=date&&(item.work_weekdays??[]).map(Number).includes(day))??null;
}
function isScheduledToday(staff: Staff) {
  const date = kstDate();
  if((staff.gig_assignments?.length??0)>0)return Boolean(assignmentFor(staff,date));
  if (staff.contract_start && date < staff.contract_start) return false;
  if (staff.contract_end && date > staff.contract_end) return false;
  const weekdays = staff.work_weekdays ?? [1, 2, 3, 4, 5];
  const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return weekdays.includes(day);
}
// 출퇴근 버튼 아래 안내 한 줄 (공용 버튼의 인증 안내 줄을 끄고 여기서 한 번만 말한다)
function tapHint(mode: AttendanceMode) {
  if (mode === 'admin') return '사장님이 직접 출퇴근을 기록하는 근무지예요.';
  if (mode === 'network') return '근무지 Wi-Fi에 연결한 뒤 1초간 누르면 기록돼요.';
  if (mode === 'qr') return '사장님 화면의 동적 QR을 찍고 1초간 누르면 기록돼요.';
  if (mode === 'gps_qr') return '사장님 화면의 동적 QR을 찍고 1초간 눌러요. 위치 동의를 철회했거나 위치가 안 잡히면 QR만 확인해요.';
  return '위치로 인증할 때는 출근이나 퇴근 버튼을 누른 순간에만 위치를 확인해요.';
}
function timeLabel(value: string | null | undefined) {
  return value ? kstTime(value, { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
}

// 긱 홈은 오늘 근무와 출퇴근만 다룬다. 대화와 근태·지급은 각각 독립 탭으로 분리한다.
function GigTodayContent() {
  const params = useSearchParams();
  const attendanceToken = params.get('attendanceToken');
  // 카메라 링크로 출근한 다음 퇴근 화면에서 같은 일회용 QR을 다시 보내지 않는다.
  const [usedToken, setUsedToken] = useState<string | null>(null);
  const availableToken = attendanceToken === usedToken ? null : attendanceToken;
  const qrFacility = params.get('facility');
  const legacyToken = params.get('token');
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [staffRead, setStaffRead] = useState<WorkerRead | null>(null);
  const userId = staffRead?.user?.id ?? '';
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  const [attendance, setAttendance] = useState<Record<string, AttendanceState>>({});
  // 지난 근무일의 조기 퇴근이 아직 승인 대기인 근무지 — 오늘 카드에 한 줄로만 알린다
  const [pastPending, setPastPending] = useState<Record<string, boolean>>({});
  const [attendanceModes, setAttendanceModes] = useState<Record<string, AttendanceMode>>({});
  const [windowSettings, setWindowSettings] = useState<Record<string, AttendanceWindowSettings>>({});
  const [hasMedicalLink, setHasMedicalLink] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // 초대 근무 시연 계정이면 빈 화면 대신 '초대 수락부터' 안내(깎기 8 ⑤) — 이미 읽는 로그인 사용자에서 판정한다
  const [gigDemo, setGigDemo] = useState(false);

  useEffect(() => watchWorkerQuery(supabase, () => {
    setStaffList([]); setSelectedStaffId(''); setSelectedAssignmentId(''); setStaffRead(null);
    setAttendance({}); setPastPending({}); setWindowSettings({}); setAttendanceModes({});
    setMessage(''); setHasMedicalLink(false); setUnreadCount(0); setSignedOut(false); setGigDemo(false);
    setLoading(true); setLoadError(false);
  }, async (read) => {
    setLoading(true);setLoadError(false);
    const user = await getSignedInUser();
    if (!await read.check()) return;
    if (!user) { setSignedOut(true); setLoading(false); return; }
    if (user.id !== read.user?.id) return;
    setGigDemo(demoKindOf(user.email) === 'gig');
    // 긱 셸 알림함은 탭에 없다 — 헤더 종 아이콘이 유일한 입구라 안 읽은 긱 알림 수를 같이 보여 준다
    void Promise.all([workerQuery(read, supabase.rpc('get_my_notifications', { p_limit: 30 })), loadWorkerShellContext(user).catch(() => null)])
      .then(async ([{ data: notices }, context]) => {
        if (!context || !await read.check()) return;
        setUnreadCount(((notices ?? []) as Notice[]).filter((row) => !row.read_at && noticeBelongsTo(classifyNotice(row, context), 'gig')).length);
      }).catch(() => undefined);
    // 근무자 본인 행을 먼저 찾고, 근무지 연결은 본인 worker_id 로만 읽는다 — 사업장 관리자를 겸해도 남의 연결이 섞이지 않게(2026-12-21 2판 01)
    const { data: workerRow, error: workerError } = await workerQuery(read, supabase.from('workers').select('id,role').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle());
    if (!read.current()) return;
    if(workerError)throw workerError;
    const { data, error: staffError } = workerRow?.id ? await workerQuery(read, supabase.from('facility_staff')
      .select('id,name,worker_kind,pay_basis,pay_rate,default_start_time,default_end_time,contract_start,contract_end,work_weekdays,facilities!facility_id(id,name),gig_assignments(id,title,starts_on,ends_on,work_weekdays,start_time,end_time,pay_basis,pay_rate,status,source)')
      .eq('worker_id', workerRow.id).neq('status', 'ended').order('created_at', { ascending: false })) : { data: [], error: null };
    if (!read.current()) return;
    if(staffError)throw staffError;
    const all = (data ?? []) as Staff[];
    const linked = all.filter(isGigLink);
    setStaffRead(read); setStaffList(linked);
    const requested = linked.find(item=>facilityOf(item)?.id===qrFacility);
    const savedId = selectedGigStaff(user.id);
    const preferred = requested ?? linked.find(item => item.id === savedId);
    setSelectedStaffId(preferred?.id ?? linked[0]?.id ?? '');
    if (requested) rememberGigStaff(user.id, requested.id);
    if(qrFacility&&!requested)setMessage('이 QR 현장에 연결된 근무가 없어요. 현장 이름과 초대 수락 여부를 확인해 주세요.');
    setHasMedicalLink(hasMedicalContext(getLinkKinds(all), workerRow?.role));
    if (linked.length) {
      const facilityIds = [...new Set(linked.map((item) => facilityOf(item)?.id).filter(Boolean))] as string[];
      const [{ data: settings, error: settingsError }, { data: records, error: recordsError }] = await Promise.all([
        // 출퇴근 가능 시간(분)도 같은 행에서 읽는다 — 서버 판정과 같은 값으로 버튼 위에 미리 보여 준다
        workerQuery(read, supabase.from('facility_attendance_settings').select('facility_id,authentication_mode,check_in_before_minutes,check_in_after_minutes,check_out_before_minutes,check_out_after_minutes').in('facility_id', facilityIds)),
        workerQuery(read, supabase.from('staff_attendances').select('staff_id,check_in_at,check_out_at,work_date,status,break_minutes,missing_checkout_at,gig_assignment_id,scheduled_start,scheduled_end,pay_basis_snapshot,pay_rate_snapshot,work_title_snapshot')
          .in('staff_id', linked.map((item) => item.id)).gte('work_date', new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10)).order('work_date', { ascending: false })),
      ]);
      if (!read.current()) return;
      if(settingsError||recordsError)throw settingsError??recordsError;
      setAttendanceModes(Object.fromEntries((settings ?? []).map((row) => [row.facility_id, row.authentication_mode as AttendanceMode])));
      setWindowSettings(Object.fromEntries((settings ?? []).map((row) => [row.facility_id, row as AttendanceWindowSettings])));
      const today = kstDate();
      const currentRecords=currentGigAttendances((records ?? []) as AttendanceState[], today);
      setAttendance(currentRecords);
      setPastPending(Object.fromEntries(((records ?? []) as AttendanceState[]).filter((row) => isPastPendingCheckout(row, today)).map((row) => [row.staff_id, true])));
      if(!qrFacility&&!preferred){const next=linked.find(item=>currentRecords[item.id]?.check_in_at&&!currentRecords[item.id]?.check_out_at)??linked.find(item=>isScheduledToday(item));if(next)setSelectedStaffId(next.id);}
    }
    if (legacyToken) setMessage('이전 정적 QR은 운영 종료됐어요. 사장님 화면의 동적 QR을 다시 스캔해 주세요.');
    setLoading(false);
  }, () => { setLoadError(true); setLoading(false); }), [attendanceToken, qrFacility, legacyToken, loadAttempt]);

  const staff = staffList.find((item) => item.id === selectedStaffId) ?? staffList[0] ?? null;
  const facility = staff ? facilityOf(staff) : null;
  const current = staff ? attendance[staff.id] : null;
  const workDate = current?.work_date ?? kstDate();
  const workWeekday = new Date(`${workDate}T00:00:00Z`).getUTCDay() || 7;
  const assignments = staff ? scheduleAssignments(staff).filter(item => ['planned', 'active'].includes(item.status) && item.starts_on <= workDate && item.ends_on >= workDate && item.work_weekdays.includes(workWeekday)) : [];
  const assignment = current?.check_in_at ? (staff?.gig_assignments?.find(item => item.id === current.gig_assignment_id) ?? null)
    : assignments.find(item => item.id === selectedAssignmentId) ?? assignments[0] ?? null;
  const clockStart = current?.scheduled_start ?? assignment?.start_time ?? staff?.default_start_time;
  const clockEnd = current?.scheduled_end ?? assignment?.end_time ?? staff?.default_end_time;
  const appliedRate = current?.check_in_at ? current.pay_rate_snapshot : assignment?.pay_rate ?? staff?.pay_rate;
  const appliedBasis = current?.check_in_at ? current.pay_basis_snapshot : assignment?.pay_rate ? assignment.pay_basis : staff?.pay_basis;
  const mode = facility?.id ? attendanceModes[facility.id] ?? 'gps_or_qr' : 'gps_or_qr';
  const scheduledToday = Boolean(staff && isScheduledToday(staff));
  const canRecord = Boolean(current?.check_in_at) || scheduledToday;
  const done = Boolean(current?.check_out_at);
  const pending = current?.status === 'checkout_pending';
  // 출근은 고른 배정, 퇴근은 출근 때 저장한 예정 시간으로 안내한다.
  const windowLine = staff && facility && clockStart && clockEnd && canRecord && !done && !pending && mode !== 'admin'
    ? attendanceWindowLine(attendanceWindow(clockStart, clockEnd, windowSettings[facility.id]), current?.check_in_at ? 'check_out' : 'check_in')
    : null;
  const upcoming = staffList.flatMap(item => upcomingGigAssignments(item.gig_assignments ?? [], kstDate()).map(shift => ({ ...shift, staffId: item.id, facilityName: facilityOf(item)?.name ?? '근무지' })))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.start_time.localeCompare(b.start_time));

  if (signedOut) return <GigLanding attendanceToken={attendanceToken} facility={qrFacility} />;

  // data-gig-pay: 측정(worker-measure gig_pay)이 첫 화면 입금 확인이 있는 판인지 알아보는 표시
  return <main className="min-h-screen bg-bg px-4 pb-[calc(2rem+var(--demo-bar,0px))] pt-5" data-gig-pay="1">
    <header className="flex items-start justify-between gap-3">
      <div className="min-w-0"><Wordmark size={20} /><div className="mt-3"><ModeSwitch current="gig" /></div></div>
      {/* 글자를 크게 하면 왼쪽이 밀어 ⚙ 버튼이 화면 끝에서 잘렸다 — 오른쪽 버튼 묶음은 줄어들지 않게(2026-12-08 QA2) */}
      <div className="flex shrink-0 items-center gap-2">
        <Link href="/gig/notifications" aria-label={unreadCount ? `근무 알림 ${unreadCount}건 안 읽음` : '근무 알림'} className="relative flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white text-sub focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
          {unreadCount > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[12px] font-extrabold text-white">{unreadCount > 9 ? '9+' : unreadCount}</span>}
        </Link>
        <Link href="/gig/settings" aria-label="앱 설정" className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white text-[16px] text-sub focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">⚙</Link>
      </div>
    </header>

    <section className="mt-5 flex items-center justify-between gap-3 px-1">
      <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.5px] text-ink">오늘 근무</h1>
      {staff && <span className="shrink-0 rounded-full bg-primary/10 px-3 py-1.5 text-[13px] font-extrabold text-primary">{staff.name}님</span>}
    </section>
    <LinkedNotice />
    {/* 지급 완료 건의 입금 확인을 첫 화면에서 바로(2026-12-09) — 받을 확인이 없으면 아무것도 그리지 않는다 */}
    {staffRead && staffList.length > 0 && <GigPayConfirmCard staffIds={staffList.map((item) => item.id)} read={staffRead} facilityNameOf={(id) => { const row = staffList.find((item) => item.id === id); return row ? facilityOf(row)?.name ?? '' : ''; }} />}
    {message && <p role="status" className="mt-3 rounded-xl border border-line bg-white p-3 text-[13px] font-bold">{message}</p>}

    {loading ? <div className="mt-3 rounded-2xl bg-white p-8 text-center text-sub">근무를 확인하고 있어요...</div>
      : loadError ? <section role="alert" className="mt-3 rounded-2xl bg-white p-6 text-center shadow-sm"><b>근무 정보를 불러오지 못했어요</b><p className="mt-2 text-[13px] text-sub">연결 상태를 확인하고 다시 시도해 주세요. 기존 출퇴근 기록은 변경되지 않았어요.</p><button type="button" onClick={()=>setLoadAttempt(n=>n+1)} className="mt-4 h-11 rounded-xl bg-primary px-5 font-bold text-white">다시 불러오기</button></section>
      : !staff && hasMedicalLink ? <section className="mt-3 rounded-2xl bg-white p-8 text-center shadow-sm" aria-busy="true">
          <b className="text-[16px] text-ink">공고 근무로 이동 중이에요</b>
          <p className="mt-2 text-[13px] leading-5 text-sub">초대를 받으면 이 화면에서 바로 연결돼요.</p>
        </section>
      : !staff ? <><section className="mt-3 rounded-2xl bg-white p-8 text-center shadow-sm">
          {/* 시연 계정은 빈 화면 대신 '무엇부터 볼지'를 먼저 — 초대 수락 한 번이면 오늘 근무·대화·지급이 채워진다(깎기 8 ⑤) */}
          {gigDemo ? <>
            <b className="text-[16px] text-ink">시연은 초대 수락부터 시작해요</b>
            <p className="mt-2 text-[13px] leading-5 text-sub">팝업스토어 초대를 수락하면 이 화면에 오늘 근무가, 아래 메뉴에 사장님 대화와 근태·지급이 생겨요.</p>
          </> : <>
          <b className="text-[16px] text-ink">아직 연결된 근무가 없어요</b>
          <p className="mt-2 text-[13px] leading-5 text-sub">사장님이 보낸 초대 링크나 QR을 열어 초대를 수락하면 근무·대화·지급이 한 번에 연결돼요.</p>
          </>}
          <GigInviteAction />
        </section><GigDemoPreview tab="today" /></>
      : <>
        {staffList.length > 1 && <label className="mt-3 block rounded-2xl bg-white p-4 text-[13px] font-bold text-sub shadow-sm">근무지 선택<select value={selectedStaffId} onChange={(event) => {rememberGigStaff(userId, event.target.value);setSelectedStaffId(event.target.value);setMessage('');}} className="mt-2 h-11 w-full rounded-xl border border-line bg-white px-3 text-ink">{staffList.map((item) => <option key={item.id} value={item.id}>{facilityOf(item)?.name ?? '근무지'} · {item.name}</option>)}</select></label>}

        <section className="mt-3 rounded-3xl bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-[13px] font-extrabold tracking-[0.1em] text-primary">{scheduledToday || current?.check_in_at ? current?.work_title_snapshot ?? assignment?.title ?? '근무 예정' : '오늘 일정 없음'}</p><h2 className="mt-1 text-[20px] font-extrabold text-ink">{facility?.name ?? '근무지'}</h2>{(scheduledToday || current?.check_in_at) && <p className="mt-1 text-[13px] text-sub">{(clockStart ?? '').slice(0, 5)} – {(clockEnd ?? '').slice(0, 5)}{assignment?.ends_on?` · ${assignment.ends_on}까지`:staff.contract_end?` · ${staff.contract_end}까지`:''}</p>}</div>
            <span className={`rounded-full px-3 py-1.5 text-[13px] font-extrabold ${toneOf(done ? 'completed' : pending ? 'checkout_pending' : current?.check_in_at ? 'working' : 'scheduled')}`}>{done ? <><span aria-hidden className="mr-1">✓</span>근무 완료</> : pending ? '승인 대기' : current?.check_in_at ? '근무 중' : '출근 전'}</span>
          </div>
          {!current?.check_in_at && assignments.length > 1 && <label className="mt-3 block text-[13px] font-bold text-sub">출근할 근무<select value={assignment?.id ?? ''} onChange={event => setSelectedAssignmentId(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink">{assignments.map(item => <option key={item.id} value={item.id}>{item.title} · {item.start_time.slice(0,5)}–{item.end_time.slice(0,5)}</option>)}</select></label>}
          {(scheduledToday || current?.check_in_at) && <p className="mt-3 text-[13px] font-bold text-ink">{appliedRate && appliedBasis ? `${appliedBasis === 'hourly' ? '시급' : appliedBasis === 'daily' ? '일급' : '월급'} ${Number(appliedRate).toLocaleString('ko-KR')}원 · 이 근무 적용` : '이 근무의 급여 기준은 사장님께 확인해 주세요.'}</p>}
          {windowLine && <p className="mt-3 rounded-xl bg-bg px-3 py-2 text-[13px] font-bold leading-5 text-primary">{windowLine}</p>}

          {(current?.check_in_at || current?.check_out_at) && <div className="mt-4 grid grid-cols-2 gap-2 rounded-2xl bg-bg p-3 text-center"><div><p className="text-[13px] text-sub">출근</p><p className="mt-0.5 text-[15px] font-extrabold text-ink">{timeLabel(current.check_in_at)}</p></div><div><p className="text-[13px] text-sub">퇴근</p><p className="mt-0.5 text-[15px] font-extrabold text-ink">{timeLabel(current.check_out_at)}</p></div></div>}

          {done ? <div className="mt-4 rounded-2xl bg-bg p-4 text-center"><p className="text-[14px] font-extrabold text-ink"><span aria-hidden className="mr-1">✓</span>오늘 근무를 완료했어요</p><Link href="/gig/settlement" className="mt-2 inline-flex text-[13px] font-extrabold text-primary">근태·지급 현황 확인 →</Link></div>
            : pending ? <p className="mt-4 rounded-xl bg-amber-50 p-3 text-center text-[13px] font-bold text-amber-700">조기 퇴근 승인 대기 중이에요. 사장님이 승인하면 근무시간이 확정돼요.</p>
            : canRecord ? <div className="mt-4">
                <TouchToCheckButton
                  key={`${staff.id}:${current?.check_in_at ? 'check_out' : 'check_in'}`} targetType="staff" targetId={staff.id}
                  assignmentId={current?.check_in_at ? current.gig_assignment_id : assignment?.id} workDate={workDate}
                  expectedPayRate={current?.check_in_at ? null : appliedRate} expectedPayBasis={current?.check_in_at ? null : appliedBasis}
                  action={current?.check_in_at ? 'check_out' : 'check_in'} qrToken={availableToken} mode={mode}
                  helpHref={`/gig/workroom${facility?.id ? `?facility=${encodeURIComponent(facility.id)}` : ''}`} prefillHelpDraft hideModeHint
                  onSuccess={(response: AttendanceResult) => {
                    setUsedToken(attendanceToken);
                    const now = new Date().toISOString();
                    const checkingOut = Boolean(current?.check_in_at);
                    setMessage(response.status==='pending'?'조기 퇴근 승인을 요청했어요. 사장님 승인 후 근무시간이 확정돼요.':`${checkingOut?'퇴근':'출근'} 기록을 저장했어요.${!checkingOut&&(response.lateMinutes??0)>0?` 지각 ${response.lateMinutes}분으로 기록됐어요.`:''}`);
                    setAttendance((state) => ({ ...state, [staff.id]: {
                      ...(state[staff.id] ?? { staff_id: staff.id, work_date: workDate, check_in_at: null, check_out_at: null, gig_assignment_id: assignment?.id ?? null, scheduled_start: clockStart, scheduled_end: clockEnd, pay_basis_snapshot: appliedBasis, pay_rate_snapshot: appliedRate, work_title_snapshot: assignment?.title ?? '근무 예정' }),
                      ...(checkingOut
                        ? (response.status === 'pending' ? { status: 'checkout_pending' } : { check_out_at: response.checkOutAt ?? now, status: 'completed' })
                        : { check_in_at: response.checkInAt ?? now, status: 'working', pay_rate_snapshot: response.payRate === undefined ? appliedRate : response.payRate, pay_basis_snapshot: response.payBasis === undefined ? appliedBasis : response.payBasis, scheduled_start: response.scheduledStart ?? clockStart, scheduled_end: response.scheduledEnd ?? clockEnd, work_title_snapshot: response.workTitle ?? assignment?.title ?? '근무 예정', gig_assignment_id: response.gigAssignmentId === undefined ? assignment?.id ?? null : response.gigAssignmentId, work_date: response.workDate ?? workDate }),
                    } }));
                  }}
                />
                <p className="mt-2 text-center text-[13px] leading-5 text-sub">{tapHint(mode)}</p>
              </div>
            : <p className="mt-4 rounded-xl bg-bg p-3 text-center text-[13px] text-sub">오늘은 초대받은 근무일이 아니에요.</p>}
          {pastPending[staff.id] && <p className="mt-3 text-center text-[13px] font-bold leading-5 text-amber-700">지난 근무의 조기 퇴근은 사장님 승인을 기다리고 있어요.</p>}
        </section>

        {staffRead && <GigReturnCards key={userId} read={staffRead} />}

        {upcoming.length > 0 && <section aria-labelledby="upcoming-gig-title" className="mt-3 rounded-3xl bg-white p-5 shadow-sm">
          <h2 id="upcoming-gig-title" className="text-[16px] font-extrabold text-ink">다음 근무</h2>
          <p className="mt-1 text-[13px] text-sub">사장님이 잡아 둔 가까운 근무 날짜예요.</p>
          <ol className="mt-3 divide-y divide-line">{upcoming.slice(0, 3).map((shift, index) => <li key={`${shift.staffId}:${shift.id}`} className="py-3">
            <p className={`text-[14px] font-extrabold ${index === 0 ? 'text-primary' : 'text-ink'}`}>{shift.nextDate} ({['일','월','화','수','목','금','토'][new Date(`${shift.nextDate}T00:00:00Z`).getUTCDay()]}) · {shift.start_time.slice(0,5)}–{shift.end_time.slice(0,5)}{shift.end_time <= shift.start_time ? ' (다음 날 종료)' : ''}</p>
            <p className="mt-1 text-[13px] font-bold text-ink">{shift.title} · {shift.facilityName}</p>
            {shift.starts_on !== shift.ends_on && <p className="mt-1 text-[13px] text-sub">{shift.starts_on} ~ {shift.ends_on} · {shift.work_weekdays.map(day => ['','월','화','수','목','금','토','일'][day]).join('·')}</p>}
          </li>)}</ol>
          {upcoming.length > 3 && <details className="mt-2"><summary className="cursor-pointer py-3 text-[13px] font-bold text-primary">다른 배정 {upcoming.length - 3}건 보기</summary><ul className="space-y-3">{upcoming.slice(3).map(shift => <li key={`${shift.staffId}:${shift.id}`} className="text-[13px] text-sub"><b className="text-ink">{shift.nextDate} · {shift.start_time.slice(0,5)}–{shift.end_time.slice(0,5)}{shift.end_time <= shift.start_time ? ' (다음 날 종료)' : ''}</b><br />{shift.title} · {shift.facilityName}<br />{shift.starts_on} ~ {shift.ends_on} · {shift.work_weekdays.map(day => ['','월','화','수','목','금','토','일'][day]).join('·')}</li>)}</ul></details>}
        </section>}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link href={`/gig/workroom${facility?.id ? `?facility=${encodeURIComponent(facility.id)}` : ''}`} className="rounded-2xl bg-white p-4 shadow-sm active:bg-bg"><span className="text-[18px]">💬</span><b className="mt-3 block text-[15px] text-ink">사장님과 대화</b><span className="mt-1 block text-[13px] leading-5 text-sub">공지·출석 확인·근무 대화</span></Link>
          <Link href="/gig/settlement" className="rounded-2xl bg-white p-4 shadow-sm active:bg-bg"><span className="text-[18px]">✓</span><b className="mt-3 block text-[15px] text-ink">근태·지급</b><span className="mt-1 block text-[13px] leading-5 text-sub">기록 확인·지급 계좌·지급 현황</span></Link>
        </div>
      </>}
  </main>;
}

export default function GigTodayPage() {
  return <Suspense fallback={<main className="min-h-screen bg-bg p-8 text-center text-sub">근무 정보를 불러오고 있어요...</main>}><GigTodayContent /></Suspense>;
}
