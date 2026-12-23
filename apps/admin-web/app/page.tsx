import Link from 'next/link';
import { toneOf } from '@/brand-palette';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getShop } from '@/lib/db/shop';
import { isPlatformAdminUser } from '@/lib/platform-admin';
import { getStaff } from '@/lib/db/staff';
import { getCredentialCheckCount, getPendingCount } from '@/lib/db/applications';
import { getOperationsSummary, getOperationsAlerts } from '@/lib/db/operations';
import { getClinicStaff, getPendingLeaveCount, getTodayAttendanceFailures } from '@/lib/db/clinic-workforce';
import { getAdminContext } from '@/lib/admin-auth';
import { OperationsFlow } from '@/components/OperationsFlow';
import { QrCanvas } from '@/components/QrCanvas';
import { GigOperationsBoard } from '@/components/GigOperationsBoard';
import { getGigOperationsBoard } from '@/lib/db/gig-operations';
import { listGigProjects } from '@/lib/db/gig-projects';
import { getActiveCoverRequests } from '@/lib/db/cover';
import { adminClient } from '@/lib/supabase';
import { getGigBetaStatus } from '@/lib/billing-gates';
import { BetaGuide } from '@/components/BetaGuide';
import { needsHomeGuide } from '@/lib/db/guide';
import { attendanceReviewCount as countAttendanceReview, todayHeadcount } from '@/lib/today-headcount';
import { getMissingCheckouts } from '@/lib/db/missing-checkouts';
import { getTrialNotice } from '@/lib/trial-notice';
import { getCurrentFacilityId } from '@/lib/facility';
import { todayKST } from '@/lib/date';
import { lastMonthLeftovers, staffBelowNextMinimum, wageCheckHref, wageNoticePhase } from '@/lib/home-month-cards';

export default async function Home({ searchParams }: { searchParams: Promise<{ brn?: string }> }) {
  const brnFailed = (await searchParams).brn === 'failed';
  const [shop, staff, clinicStaff, attendanceFailures, pendingCount, ops, alerts, context, covers, pendingLeaveCount, missingCheckouts, credentialCheckCount, trialNoticeRow] = await Promise.all([
    getShop(),
    getStaff(),
    getClinicStaff(),
    getTodayAttendanceFailures(),
    getPendingCount(),
    getOperationsSummary(),
    getOperationsAlerts(),
    getAdminContext(),
    // 홈은 대타 조회가 실패해도 떠야 한다 — 실패하면 이 줄만 0건으로 둔다
    getActiveCoverRequests().catch(() => []),
    getPendingLeaveCount().catch(() => 0),
    // 퇴근 누락(오래된 것 포함) — 조회 실패 시 0건
    getMissingCheckouts(),
    getCredentialCheckCount().catch(() => 0),
    // 고리 1차: 체험 끝 안내 — 다른 조회와 함께 읽는다(직렬 대기 없음). 사업장 id 는 getAdminContext 와 같은 캐시. 실패하면 안내만 뺀다
    getCurrentFacilityId().then((facilityId) => getTrialNotice(adminClient(), facilityId)).catch(() => null),
  ]);
  if (!context) redirect('/login');
  const canViewPayroll = context?.canViewPayroll ?? false;

  // 잇닿 운영 계정은 사업장이 없어도 승인 화면으로 바로 간다. 일반 관리자는 사업장 연결부터.
  if (!shop) redirect(isPlatformAdminUser(context?.user) ? '/ops/facilities' : '/setup/claim-facility');

  const isGigworker = shop.mode === 'gig';
  const noShowCount = alerts.filter((a) => a.kind === 'no_show').length;
  const coverToApprove = covers.filter((cover) => cover.status === 'claimed').length;
  const attendanceReviewCount = countAttendanceReview(clinicStaff, noShowCount, attendanceFailures.length, missingCheckouts.total);
  const shiftStaff=staff.filter(shift=>!clinicStaff.some(managed=>managed.workerId===shift.id));
  // 근태 '오늘 근무자' 탭과 같은 함수로 센다 — 휴가 제외·확인 필요 포함·같은 사람은 1명
  const todayCount=todayHeadcount(clinicStaff,staff).working;
  const activeStaffCount = clinicStaff.filter((row) => row.status !== 'ended').length;
  const endedStaffCount = clinicStaff.length - activeStaffCount;
  // 우리 직원을 등록해 쓰는 사업장(의원·약국)은 모집보다 출퇴근·휴가가 먼저다
  const staffFirst = activeStaffCount > 0;
  const targetStaffCount = shop.employeeCount ?? 0;
  const registeredShortage = targetStaffCount > 0 ? Math.max(0, targetStaffCount - activeStaffCount) : 0;
  const workingCount=clinicStaff.filter(s=>['working','late','checkout_pending'].includes(s.attendanceStatus??'')).length
    +shiftStaff.filter(s=>s.todayStatus==='근무중').length;

  if (isGigworker) {
    const [gigBoard,gigProjects]=await Promise.all([getGigOperationsBoard(context.user.id),listGigProjects()]);
    // 무료 베타: 10명까지 기간 제한 없이 무료(2026-12-04 결정). 날짜 줄은 기간이 다시 생길 때만 쓰인다.
    const betaSb=shop.isDemo?null:adminClient();
    const beta=betaSb?await getGigBetaStatus(betaSb,context.facilityId).catch(()=>null):null;
    const betaLine=beta?.inBeta&&beta.lastDay?`무료 베타 · 10명까지 · ${Number(beta.lastDay.slice(5,7))}/${Number(beta.lastDay.slice(8,10))}까지 (${beta.daysLeft}일 남음)`:'무료 베타 · 10명까지 기간 제한 없이 무료 (초대 대기 포함)';
    return <main className="px-4 pb-32">
      <GigOperationsBoard board={canViewPayroll?gigBoard:{...gigBoard,summary:{...gigBoard.summary,pay:0},workers:gigBoard.workers.map(row=>({...row,unpaidDays:0,bankShared:false,...(['pay','bank','paid'].includes(row.status)?{status:'off' as const,statusLabel:'근무 기록 확인'}:{})}))}} projects={canViewPayroll?gigProjects:gigProjects.map(project=>({...project,payRate:null}))} facilityId={context.facilityId} facilityName={shop.name} canViewPayroll={canViewPayroll}/>
      <section className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[{href:'/timesheet',label:'오늘 근태',detail:'출퇴근·조퇴 확인'},{href:'/gig-pay',label:'지급 관리',detail:'금액·계좌·지급일'},{href:'/attendance-qr',label:'현장 인증',detail:'위치·QR 설정'}].filter(item=>canViewPayroll||item.href!=='/gig-pay').map((item)=><Link key={item.href} href={item.href} className="rounded-2xl bg-white p-4 shadow-sm active:bg-bg"><b className="text-[0.875rem] text-ink">{item.label}</b><span className="mt-1 block text-[0.8125rem] text-sub">{item.detail}</span><span className="mt-3 block text-right text-[0.875rem] font-bold text-primary">→</span></Link>)}
      </section>
      <Link href="/membership" className="mt-5 flex items-center justify-between rounded-xl bg-bg px-4 py-3 text-[0.8125rem] text-sub"><span>{betaLine}</span><b className="text-primary">이용 현황 →</b></Link>
      {shop.isDemo && (()=>{const workerOrigin=process.env.NEXT_PUBLIC_WORKER_WEB_URL??(process.env.NODE_ENV==='production'?'https://itdot.co.kr':'http://localhost:3003');const demoUrl=`${workerOrigin}/gig/demo`;return <section className="mt-4 rounded-2xl border border-primary/20 bg-white p-4 shadow-card"><div className="flex items-center gap-4"><QrCanvas value={demoUrl} size={112} label="근무자 시연 QR"/><div className="min-w-0"><p className="text-[0.8125rem] font-extrabold tracking-[0.12em] text-primary">근무자 폰</p><p className="mt-1 text-[0.9375rem] font-extrabold text-ink">QR을 찍고 ‘시연 계정으로 시작’을 눌러요.</p><p className="mt-1 break-all text-[0.8125rem] text-sub">{demoUrl}</p><p className="mt-1 text-[0.8125rem] text-sub">초대 수락 → 출근하기 → 이 화면에 반영. 이미 초대를 수락했다면 근무 화면으로 이어져요.</p></div></div></section>;})()}
    </main>;
  }

  // 고리 3차 ② 2027 최저임금 미리 점검(12/23~1/31, KST) · ⑤ 월초 정리할 일(1~7일만). 이미 읽은 값만 쓴다 — 조회 추가 없음
  const homeToday = todayKST();
  const wagePhase = canViewPayroll ? wageNoticePhase(homeToday) : null;
  const wageCheck = wagePhase ? staffBelowNextMinimum(clinicStaff) : [];
  const leftovers = lastMonthLeftovers({ today: homeToday, missingCheckouts: missingCheckouts.items, pendingLeaveCount, pendingWageCount: ops.pendingWageCount, pendingWageMonth: ops.pendingWageMonth, pendingWageTab: ops.pendingWageTab, canViewPayroll });
  // 깎기 10: 월초 정리할 일은 처리할 일 줄에 표시만 붙인다(같은 목록이라 따로 카드를 두지 않음)
  const MONTH_START_ROW: Record<(typeof leftovers)[number]['key'], string> = { missing: '출퇴근 확인', leave: '연차 신청', pay: '지급 대기' };
  const monthStartRows = new Map(leftovers.map((line) => [MONTH_START_ROW[line.key], line.countLabel]));

  // 깎기 11(12/23) 첫날: 직원 0명이고 처리할 일이 모두 0건이면 '확인이 필요한 업무'(0건 줄 넷 + '모두 마쳤어요')를 그리지 않는다 —
  // 아무것도 안 한 첫날에 '다 마쳤어요'가 먼저 보이고 시작 안내가 화면 아래로 밀렸다. 하나라도 생기면 지금처럼 보인다(표시만)
  const todoTotal = coverToApprove+pendingCount+pendingLeaveCount+attendanceReviewCount+credentialCheckCount+(canViewPayroll?ops.pendingWageCount:0);
  const firstDayEmpty = clinicStaff.length === 0 && todoTotal === 0 && missingCheckouts.total === 0 && leftovers.length === 0;
  // 셀프 등록 뒤 확인 전: 공고·함께한 근무자는 아직 못 쓴다(위 노란 띠와 같은 조건) — 입구를 크게 두지 않는다(표시만)
  const awaitingApproval = shop.approvedAt === null && shop.registrationSource.startsWith('self_');
  // 체험 끝 7일 전부터만 보인다. 시연 사업장은 뺀다
  const trial = shop.isDemo ? null : trialNoticeRow;

  return (
    <main className="px-4">
      {shop.approvedAt === null && shop.registrationSource.startsWith('self_') && (
        <section role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-[0.875rem] font-bold text-amber-800">사업장 확인 중이에요</p>
          <p className="mt-1 text-[0.8125rem] leading-5 text-amber-700">
            직원 등록·출퇴근·연차 관리는 지금 바로 쓸 수 있어요. 단기 인력 공고 등록만 잇닿이 사업장 정보를 확인한 뒤 열려요. 보통 1영업일 안에 끝나요.
          </p>
          {brnFailed && <p role="alert" className="mt-2 text-[0.8125rem] font-bold text-red-600">방금 올린 사업자 서류 전송이 실패했어요. 설정에서 다시 올려 주세요.</p>}
          {!shop.brnSubmitted && !shop.brnDocumentPath && (
            <Link href="/settings?section=brn" className="mt-2 inline-block rounded-lg bg-amber-600 px-3 py-1.5 text-[0.8125rem] font-bold text-white">사업자등록번호·등록증 올리기 →</Link>
          )}
        </section>
      )}
      <div className="px-1 mt-1 mb-2.5 [@media(max-height:700px)]:mt-0 [@media(max-height:700px)]:mb-2">
        <p className="text-[0.8125rem] text-sub">{shop.name}</p>
        <h1 className="text-[1.375rem] font-extrabold leading-tight text-ink mt-0.5">안녕하세요 👋</h1>
      </div>
      {/* 가장 자주 하는 일 — 작은 폰(375×667) 첫 화면에서도 보이게 인사말 바로 아래 */}
      <div className="mb-2 grid grid-cols-2 gap-2">
        {staffFirst
          ? <Link href="/timesheet" className="flex min-h-11 items-center justify-center rounded-2xl bg-primary text-body font-extrabold text-white shadow-btn active:opacity-85">오늘 출퇴근</Link>
          : <Link href="/staff#staff-register" className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl bg-primary text-body font-extrabold text-white shadow-btn active:opacity-85"><span className="text-[1.25rem] leading-none">＋</span>직원 등록</Link>}
        {awaitingApproval
          ? <Link href="/shifts/new" data-recruit-after-approval className="flex min-h-11 flex-col items-center justify-center rounded-2xl border border-line bg-bg text-body font-extrabold text-sub active:bg-white"><span><span className="text-[1.25rem] leading-none">＋</span> 근무자 모집</span><span className="text-[0.8125rem] font-bold">확인 끝나면 열려요</span></Link>
          : <Link href="/shifts/new" className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-line bg-white text-body font-extrabold text-ink active:bg-bg"><span className="text-[1.25rem] leading-none">＋</span>근무자 모집</Link>}
      </div>

      {/* data-credential-check: 측정(admin-measure T3)이 새 홈인지 알아보는 표시 — Card 는 id·className 밖의 속성을 넘기지 않아 여기(section)에 단다(2026-12-09 운영 측정에서 찾음) */}
      {/* 첫날 빈 묶음을 숨겨도 측정 표시(data-credential-check)는 남긴다 */}
      {firstDayEmpty && <div hidden data-credential-check={credentialCheckCount} />}
      {!firstDayEmpty && <section className="mt-4" data-credential-check={credentialCheckCount}>
        {/* 깎기 10(12/23): 월초(1~7일) '정리할 일'은 따로 카드를 두지 않는다 — 줄 세 개가 바로 아래 처리할 일 줄(출퇴근 확인·연차 신청·지급 대기)과 같은 목록으로 가는 중복이었다.
            대신 머리글을 '월초에 정리할 일이 있어요'로 바꾸고 해당 줄에 '월초 정리' 표시를 붙인다(링크·숫자·조회는 그대로) */}
        <div className="mb-2 flex items-end justify-between px-1"><div><p data-last-month-leftovers={leftovers.length || undefined} className="text-[0.8125rem] font-bold text-primary">{leftovers.length > 0 ? '오늘 처리할 일 · 월초에 정리할 일이 있어요' : '오늘 처리할 일'}</p><h2 className="mt-0.5 text-title font-extrabold leading-tight text-ink">확인이 필요한 업무</h2></div><Link href="/more" className="-my-3 inline-flex min-h-11 items-center text-[0.8125rem] font-bold text-sub">전체 관리 →</Link></div>
        <Card className="divide-y divide-line p-0 overflow-hidden">
          {[
            // 대타 승인은 근무 직전에 생기는 일이라 가장 급하다 — 있을 때만 맨 위에
            ...(coverToApprove>0?[{label:'대타 승인',description:'못 나오게 된 근무를 동료가 맡겠다고 했어요',count:coverToApprove,href:'/applications#cover'}]:[]),
            {label:'출퇴근 확인',description:missingCheckouts.total>0?`퇴근 기록 없는 근무 ${missingCheckouts.total}건 · 조기 퇴근·미출근·인증 실패`:'조기 퇴근·미출근·퇴근 누락·인증 실패를 확인해요',count:attendanceReviewCount,href:missingCheckouts.total>0?'/timesheet#missing-checkout':'/timesheet'},
            {label:'연차 신청',description:'직원이 신청한 연차·휴가와 취소 요청을 처리해요',count:pendingLeaveCount,href:'/leave'},
            // 면허 확인이 필요한 지원자는 따로 세운다 — 필터를 찾아 누르지 않게 그 목록으로 바로(2026-12-09)
            ...(credentialCheckCount>0?[{label:'자격 확인 필요',description:'면허·자격을 확인하고 채용을 확정해요',count:credentialCheckCount,href:'/applications?filter=needs_check'}]:[]),
            {label:'새 지원자',description:'지원자를 확인하고 근무를 확정해요',count:pendingCount,href:'/applications#applicants'},
            {label:'지급 대기',description:canViewPayroll?'근무시간을 확인하고 지급을 완료해요':'급여 담당자에게 확인을 요청해요',countLabel:canViewPayroll&&ops.pendingWageMonth?`전체 ${ops.pendingWageCount}건 · ${Number(ops.pendingWageMonth.slice(5,7))}월부터`:undefined,count:canViewPayroll?ops.pendingWageCount:0,href:canViewPayroll?(ops.pendingWageMonth?`/payroll?month=${ops.pendingWageMonth}${ops.pendingWageTab?`&tab=${ops.pendingWageTab}`:''}`:'/payroll'):'/timesheet'},
          ].map((item)=><Link key={item.label} href={item.href} className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2 active:bg-bg [@media(max-height:700px)]:min-h-[52px] [@media(max-height:700px)]:py-1.5">
            <div><p className="text-body font-extrabold leading-snug text-ink">{item.label}{monthStartRows.has(item.label)&&<span data-month-start-row className={`ml-1.5 inline-block rounded-full px-2 py-0.5 align-middle text-[0.8125rem] font-bold ${toneOf('pending')}`}>월초 정리 {monthStartRows.get(item.label)}</span>}</p><p className="mt-0.5 text-[0.8125rem] leading-snug text-sub">{item.description}</p></div>
            <span className={`flex min-w-[58px] items-center justify-end gap-1 text-[1.0625rem] font-extrabold ${item.count>0?'text-primary':'text-sub'}`}><span className="text-right">{item.countLabel ?? `${item.count}건`}</span> <span className="text-sub">›</span></span>
          </Link>)}
        </Card>
        {coverToApprove+pendingCount+pendingLeaveCount+attendanceReviewCount+(canViewPayroll?ops.pendingWageCount:0)===0&&<p className="mt-2 px-1 text-[0.8125rem] font-medium text-success">오늘 바로 처리할 업무를 모두 마쳤어요.</p>}
      </section>}

      {/* 고리 3차 ②: 2027 최저임금 미리 점검 — 확인할 직원이 있을 때만. 시급은 여기서 고치지 않고 기존 직원 급여 화면으로 보낸다 */}
      {/* 깎기 10: 확인할 직원이 3명 이하면 펼친 채로 — 이름을 누르면 바로 그 직원 급여 화면(보기 1클릭 줄임) */}
      {wageCheck.length > 0 && <details data-wage-check={wageCheck.length} open={wageCheck.length <= 3} className="group mt-3 overflow-hidden rounded-2xl border border-line bg-white">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 active:bg-bg">
          <span className="min-w-0"><b className="block text-[0.875rem] font-extrabold text-ink">{wagePhase === 'before' ? '1월 1일부터 최저임금이 올라요' : '1월 1일부터 최저임금이 올랐어요'} · 확인할 직원 {wageCheck.length}명</b><span className="mt-0.5 block text-[0.8125rem] leading-5 text-sub">2027년 기준은 시간당 {wageCheck[0].minimum.toLocaleString('ko-KR')}원이에요. 저장된 시급이 이보다 낮은 직원이에요.</span></span>
          <span className="shrink-0 text-label font-bold text-primary group-open:hidden">보기 ›</span><span className="hidden shrink-0 text-label font-bold text-sub group-open:inline">접기</span>
        </summary>
        <ul className="divide-y divide-line border-t border-line">
          {wageCheck.map((row) => <li key={row.id}><Link href={wageCheckHref(row)} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 active:bg-bg">
            <span className="text-[0.875rem] font-bold text-ink">{row.name}</span>
            <span className="flex items-center gap-1 text-[0.8125rem]"><span className="text-sub">지금 {row.rate.toLocaleString('ko-KR')}원 →</span><span className={`rounded-full px-2 py-0.5 font-bold ${toneOf('bank')}`}>2027 기준 {row.minimum.toLocaleString('ko-KR')}원</span><span className="text-sub">›</span></span>
          </Link></li>)}
        </ul>
        <p className="border-t border-line px-4 py-2 text-[0.8125rem] leading-5 text-sub">시급제 직원만 봐요. 월급·일급 환산과 수습 감액은 앱이 판단하지 않으니 계약서로 확인해 주세요. 1월부터 올린 시급을 미리 저장했다면 그대로 두셔도 돼요.</p>
      </details>}

      {/* 고리 1차: 체험 끝 7일 전부터 날짜와 '기록은 보관'만 알린다(압박 문구 없음). 처리할 일 바로 아래 — 첫 화면은 그대로 */}
      {trial && <Link href="/membership" data-trial-notice={trial.daysLeft} className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3 active:bg-bg">
        <span className="min-w-0"><b className="block text-[0.875rem] font-extrabold text-ink">{trial.headline}</b><span className="mt-0.5 block text-[0.8125rem] leading-5 text-sub">{trial.daysLeft > 1 ? `${trial.endLabel}까지 · ` : ''}끝나도 직원·출퇴근·급여 기록은 그대로 보관돼요.</span></span>
        <span className="shrink-0 text-label font-bold text-primary">요금제 보기 →</span>
      </Link>}

      {/* 처리할 일을 먼저 보여 주고, 시작 단계가 남은 사업장에만 안내한다 */}
      {await needsHomeGuide(shop.isDemo, clinicStaff) && <BetaGuide className="mt-4" id="admin-home" title="세 단계면 출퇴근 관리가 시작돼요" steps={[
        { text: '직원을 등록해요. 이름과 근무 형태만 넣으면 돼요.', href: '/staff#staff-register', cta: '직원 등록', done: clinicStaff.length > 0 },
        { text: '직원 카드의 [초대 보내기]로 링크를 보내요. 직원이 링크를 열어 수락하면 이어져요.', href: '/staff', cta: '직원 관리', done: clinicStaff.some((s) => Boolean(s.workerId)) },
        { text: '직원이 근무자 앱에서 [출근하기]를 길게 누르면 오늘 출퇴근에 바로 보여요.', href: '/timesheet', cta: '오늘 출퇴근' },
      ]} note="이 안내는 체험 기간에만 보여요. 닫아도 설정에서 다시 볼 수 있어요." />}

      <Card className={registeredShortage > 0 ? 'my-4 border border-amber-200 bg-amber-50' : 'my-4 shadow-sm'}>
        <p className="text-label font-bold text-primary">인력 운영 기준</p>
        {targetStaffCount > 0 ? (
          <div className="mt-2">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[1.75rem] leading-tight font-extrabold text-ink">
                  {registeredShortage > 0 ? `${registeredShortage}명 부족` : '상시 근로자 충족'}
                </p>
                <p className="mt-1 text-body text-sub">기준 {targetStaffCount}명 중 등록 {activeStaffCount}명{endedStaffCount>0?` · 계약 종료 ${endedStaffCount}명 제외`:''}</p>
              </div>
              <Link href={registeredShortage > 0 ? '/staff#staff-register' : '/operations#staffing-settings'} className="inline-flex min-h-[44px] items-center text-label font-bold text-primary whitespace-nowrap">
                {registeredShortage > 0 ? '직원 등록 →' : '운영 기준 →'}
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex items-center justify-between gap-4">
            <div>
              <p className="text-body font-extrabold text-ink">상시 근로자 수를 먼저 입력해 주세요</p>
              <p className="mt-1 text-[0.8125rem] leading-5 text-sub">상시 근로자 수가 있어야 등록 직원과 비교해 부족 인원을 계산할 수 있어요.</p>
            </div>
            <Link href="/settings?section=profile" className="-my-3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-label font-bold text-primary">입력 →</Link>
          </div>
        )}
      </Card>

      <Card className="shadow-sm">
        <p className="text-label font-bold text-primary">오늘 근무</p>
        <div className="mt-1 flex items-end justify-between gap-4">
          <div><p className="text-[1.75rem] leading-tight font-extrabold text-ink">{todayCount}명 예정</p><p className="mt-1 text-body text-sub">지금 {workingCount}명이 근무 중이에요</p></div>
          <Link href="/timesheet" className="-my-3 inline-flex min-h-11 items-center text-label font-bold text-primary whitespace-nowrap">현황 보기 →</Link>
        </div>
      </Card>

      {/* 긱워커 전용 근무지(/setup/claim-facility?mode=gigworker)는 사업장이 없는 관리자만 만들 수 있다(admin_user_id UNIQUE).
          기존 사업장은 직원 관리의 단기근무 등록으로 외부 단기근로자를 초대한다. */}
      <Link href="/staff?view=contract&entry=gigworker" className="mt-4 flex items-center justify-between rounded-xl bg-white px-4 py-3 active:bg-bg"><span><b className="text-[0.875rem] text-ink">외부 단기 근무자 초대</b><span className="ml-2 text-[0.8125rem] text-sub">당근 등에서 구한 인력의 날짜·시간을 정하고 링크를 보내요</span></span><span className="font-bold text-primary">→</span></Link>
      <div className="mt-3"><OperationsFlow compact variant={staffFirst||awaitingApproval?'staff':'recruit'}/></div>
      {!awaitingApproval && <Link href="/workforce" className="mt-3 flex min-h-11 items-center justify-between rounded-xl bg-primary/5 px-4 py-3 text-label font-bold text-primary"><span>함께한 근무자 다시 요청</span><span>→</span></Link>}

      {/* ⑥ SaaS 안내 — 최하단 한 줄 링크로 축소 */}
      <Link
        href="/membership"
        className="mt-6 mb-2 flex items-center justify-between px-4 py-3 rounded-xl bg-bg active:opacity-80"
      >
        <span className="text-label text-sub">
          채용 수수료 <b className="text-ink">0원</b> — 잇닿은 월 이용료만 받아요
        </span>
        <span className="text-label font-bold text-primary flex-shrink-0 ml-2">요금·청구 →</span>
      </Link>
    </main>
  );
}
