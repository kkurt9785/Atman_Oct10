import Link from 'next/link';
import { minimumHourlyWage } from '@/lib/pay';
import { Card } from '@/components/ui';
import { won } from '@/lib/format';
import { todayKST } from '@/lib/date';
import { getOperationsAlerts, getOperationsSummary, getShiftTemplates, getWorkforceCoverage, getWorkforceRecommendations, getStaffingRequirements } from '@/lib/db/operations';
import { approveWorkforceRecommendationAction, createShiftTemplateAction, createStaffingRequirementAction, deactivateShiftTemplateAction, deactivateStaffingRequirementAction, fillSevenDayScheduleGapsAction, generateRecurringShiftsAction, resetFacilityLiveDemoAction } from './actions';
import { getAdminContext } from '@/lib/admin-auth';
import { getShop } from '@/lib/db/shop';
import { hasPlanFeature } from '@/lib/billing-gates';
import { adminClient } from '@/lib/supabase';
import { ManageBackLink } from '@/components/ManageBackLink';
import { getActiveCoverRequests } from '@/lib/db/cover';
import { getPendingCount } from '@/lib/db/applications';
import { OpenOnHash } from '@/components/OpenOnHash';
import { ROLE_FULL_LABEL } from '@/lib/constants';
import { getClinicStaff, getTodayAttendanceFailures } from '@/lib/db/clinic-workforce';
import { attendanceReviewCount } from '@/lib/today-headcount';
import { getMissingCheckouts } from '@/lib/db/missing-checkouts';
import { isPublicDemoAccount, PUBLIC_DEMO_DAILY_REFRESH } from '@/lib/public-demo';

const ROLE_LABEL: Record<string, string> = { rn: '간호사', na: '간호조무사', dental_hygienist: '치과위생사', pharmacist: '약사', pharmacy_staff: '약국 전산·사무직', any: '자격 무관' };
const DAY_LABEL: Record<number, string> = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };
const ALERT_LIMIT = 8;
// 첫 화면엔 '지금 확인할 일'만 펼친다. 나머지는 제목·숫자만 보이게 접고, 링크(#id)나 방금 한 작업(notice)이 가리키는 구역은 펼친다.
function Fold({ id, eyebrow, title, badge, warn = false, open, children }: { id: string; eyebrow: string; title: string; badge?: string; warn?: boolean; open: boolean; children: React.ReactNode }) {
  return (
    <details id={id} open={open} className="group mb-3 scroll-mt-20">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-sm [&::-webkit-details-marker]:hidden">
        <span className="min-w-0"><span className="block text-[0.8125rem] font-bold text-primary">{eyebrow}</span><span className="mt-0.5 block text-body font-extrabold text-ink">{title}</span></span>
        <span className="flex shrink-0 items-center gap-2">
          {badge && <span className={`rounded-full px-2.5 py-1 text-[0.8125rem] font-extrabold ${warn ? 'bg-amber-100 text-warn' : 'bg-bg text-sub'}`}>{badge}</span>}
          <span aria-hidden className="text-sub transition group-open:rotate-90">›</span>
        </span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
const NOTICE_OPENS: Record<string, string> = {
  recommendation_applied: 'staffing-recommendations', recommendation_changed: 'staffing-recommendations',
  requirement_saved: 'staffing-settings', requirement_off: 'staffing-settings',
  gaps_filled: 'coverage', no_schedule_gap: 'coverage',
  template_saved: 'templates', template_off: 'templates', generated: 'templates',
};

const dayLabel = (date: string) => new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' }).format(new Date(`${date}T00:00:00+09:00`));

const NOTICE: Record<string, string> = {
  template_saved: '반복 일정을 저장했어요.',
  generated: '반복 근무를 생성했어요. 공고 목록에서 확인할 수 있어요.',
  urgent_sent: '긴급 알림을 보냈어요.',
  replacement_filled: '대체 근무자가 이미 확정됐어요.',
  template_off: '반복 일정 사용을 중지했어요.',
  gaps_filled: '앞으로 7일의 근무표 공백을 공고로 만들고 근무자에게 알렸어요.',
  no_schedule_gap: '앞으로 7일 근무표에는 새로 만들 공백이 없어요.',
  recommendation_applied: '인력 공백을 공고로 올리고 대상 근무자에게 알렸어요.',
  recommendation_changed: '근무표가 바뀌어 인력 공백 내용이 달라졌어요. 최신 내용을 다시 확인해 주세요.',
  requirement_saved: '부서·직군별 필요 인원 기준을 저장했어요.',
  requirement_off: '필요 인원 기준 사용을 중지했어요.',
  live_demo_reset: '시연을 처음 상태로 돌렸어요. 근무자 앱에서 새 공고에 직접 지원해 보세요.',
};

export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const params = await searchParams;
  const noticeKey = params.notice ?? '';
  const notice = NOTICE[noticeKey];
  const actionError = (params.error ?? '').slice(0, 200);
  const opened = NOTICE_OPENS[noticeKey];
  const context = await getAdminContext();
  if (!context || context.accessRole === 'sales') {
    return <main className="px-4"><Card className="mt-8 py-10 text-center"><p className="text-body font-bold">운영 관리 권한이 필요해요</p><p className="text-label text-sub mt-2">사업장 소유자 또는 운영 담당자에게 요청해 주세요.</p></Card></main>;
  }
  // 운영 자동화는 Pro·Pharmacy Plus 기능 — 미충족 플랜에는 실행 시점 에러 대신 먼저 안내한다.
  // 플랜 조회도 같은 Promise.all 에 넣어 순차 왕복을 없앤다.
  const gateSb = adminClient();
  const [summary, templates, requirements, operationAlerts, coverage, recommendations, shop, hasOperations, covers, pendingApplicants, clinicStaff, attendanceFailures, missingCheckouts] = await Promise.all([
    getOperationsSummary(), getShiftTemplates(), getStaffingRequirements(), getOperationsAlerts(),
    getWorkforceCoverage(), getWorkforceRecommendations(), getShop(),
    gateSb ? hasPlanFeature(gateSb, context.facilityId, 'operations') : Promise.resolve(false),
    getActiveCoverRequests(),
    // 홈 '확인이 필요한 업무'와 숫자가 어긋나지 않게 새 지원자도 같이 센다(읽기만)
    getPendingCount().catch(() => 0),
    // 홈 '출퇴근 확인'과 같은 소스 — 조기 퇴근 승인 대기·인증 실패(읽기만, 실패하면 0으로 두고 화면은 띄운다)
    getClinicStaff().catch(() => []),
    getTodayAttendanceFailures().catch(() => []),
    getMissingCheckouts(),
  ]);
  // 대타 승인은 요금제와 무관한 기본 흐름이다 — 노쇼 직전의 출구라 막지 않는다
  const coverToApprove = covers.filter((cover) => cover.status === 'claimed').length;
  const isPharmacy = shop?.facilityType === 'pharmacy';
  const roleOptions: [string, string][] = isPharmacy
    ? [['pharmacist', '약사'], ['pharmacy_staff', '약국 전산·사무직']]
    : [['rn', ROLE_FULL_LABEL.rn], ['na', ROLE_FULL_LABEL.na], ['dental_hygienist', '치과위생사'], ['pharmacist', '약사'], ['any', '자격 무관']];
  // '지금 확인할 일'의 단일 기준은 개별 알림 목록이다. 요약 숫자도 여기서 파생해야 위·아래 숫자가 어긋나지 않는다.
  // (summary.urgentUnfilledCount 는 이미 시작한 시프트까지 세서 아래 카드 수와 달라졌다)
  const noShowAlerts = operationAlerts.filter((alert) => alert.kind === 'no_show');
  const unfilledAlerts = operationAlerts.filter((alert) => alert.kind === 'unfilled');
  // 지금 벌어지고 있는 미출근을 먼저, 그다음 곧 시작하는데 지원자가 없는 근무
  const todoAlerts = [...noShowAlerts, ...unfilledAlerts];
  const hiddenAlerts = todoAlerts.slice(ALERT_LIMIT);
  // 출퇴근 확인 = 홈과 같은 함수. 미출근은 위 todoAlerts 에 이미 있어 0으로 넘기고 승인 대기·인증 실패만 더한다(홈 5 vs 운영 4, 2026-11-05 QA)
  const attendanceToReview = attendanceReviewCount(clinicStaff, 0, attendanceFailures.length, missingCheckouts.total);
  const todoCount = todoAlerts.length + coverToApprove + pendingApplicants + attendanceToReview + summary.expiringCredentialCount + summary.pendingWageCount;
  const scheduleGapCount = coverage.reduce((sum, day) => sum + day.scheduleGap, 0);
  const recruitingCount = coverage.reduce((sum, day) => sum + day.recruiting, 0);
  return (
    <main className="px-4 pb-28">
      <OpenOnHash />
      <ManageBackLink href="/more/operations" label="인력 운영" />
      {notice && <p role="status" className="mt-3 rounded-xl border border-success/30 bg-success-light px-4 py-3 text-[0.8125rem] font-bold text-success">{notice}</p>}
      {actionError && <p role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[0.8125rem] font-bold text-amber-800">{actionError}</p>}
      {!hasOperations && (
        <Card className="mt-3 mb-4 border border-amber-200 bg-amber-50">
          <p className="text-body font-extrabold text-ink">{scheduleGapCount > 0 ? `앞으로 7일에 채울 자리가 ${scheduleGapCount}명 있어요` : '반복되는 근무표를 자동으로 만들어 드려요'}</p>
          <p className="text-label text-sub mt-1 leading-5">{scheduleGapCount > 0 ? '운영 자동화를 켜면 이 공백을 공고로 한 번에 만들고, 조건이 맞는 근무자에게 바로 알림이 가요. 지금은 아래에서 공백만 확인할 수 있어요.' : '부서·시간별 필요 인원을 한 번 저장해두면 근무표·휴가·근태를 비교해 부족한 시간만 알려드려요.'}</p>
          <p className="text-label text-sub mt-2 leading-5">Pro · Pharmacy Plus 요금제 기능이에요.</p>
          <Link href="/membership" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-label font-extrabold text-white">요금제 살펴보기</Link>
        </Card>
      )}
      <div className="mt-3 mb-5 px-1">
        <p className="text-label font-bold text-primary">인력 운영</p>
        <h1 className="text-display font-extrabold text-ink mt-1">이번 달 인력 운영</h1>
        <p className="text-label text-sub mt-2">반복 일정과 놓치기 쉬운 업무를 한곳에서 확인할 수 있어요.</p>
      </div>


      {/* 사장님이 매일 처음 보는 숫자는 '나갈 돈'이 아니라 '지금 챙길 일'이다. 인건비는 맨 아래 보조 정보로 */}
      <Card className="shadow-sm mb-4">
        <p className="text-label text-sub">오늘 운영</p>
        <p className={`text-money font-extrabold mt-1 ${todoCount > 0 ? 'text-ink' : 'text-success'}`}>{todoCount > 0 ? `확인할 일 ${todoCount}건` : '확인할 일 없음'}</p>
        <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-line text-center">
          <div><p className={`text-title font-extrabold ${noShowAlerts.length > 0 ? 'text-warn' : 'text-tertiary'}`}>{noShowAlerts.length}</p><p className="text-[0.8125rem] text-sub">미출근</p></div>
          <div><p className={`text-title font-extrabold ${unfilledAlerts.length > 0 ? 'text-warn' : 'text-tertiary'}`}>{unfilledAlerts.length}</p><p className="text-[0.8125rem] text-sub">곧 시작·미충원</p></div>
          <div><p className="text-title font-extrabold text-primary">{summary.openShiftCount}</p><p className="text-[0.8125rem] text-sub">이번 달 모집 중</p></div>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl bg-bg px-3 py-2.5">
          <span className="text-label text-sub">이번 달 예정 인건비</span>
          <b className="text-label font-extrabold text-ink">{won(summary.monthEstimatedCost)}</b>
        </div>
      </Card>

      {todoCount > 0 && (
        <section className="mb-6" aria-labelledby="todo-now">
          <div className="flex items-end justify-between px-1 mb-3">
            <h2 id="todo-now" className="text-title font-extrabold text-ink">지금 확인할 일</h2>
            <span className="text-label font-bold text-sub">{todoCount}건</span>
          </div>
          {todoAlerts.length > 0 && (
            <div className="space-y-2">
              {todoAlerts.slice(0, ALERT_LIMIT).map((alert) => (
                <Card key={`${alert.kind}:${alert.shiftId ?? alert.staffId}`} className={alert.kind === 'no_show' ? 'border border-red-200' : 'border border-amber-200'}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`text-label font-extrabold ${alert.kind === 'no_show' ? 'text-red-600' : 'text-warn'}`}>{alert.kind === 'no_show' ? (alert.replacementEligible ? '30분 미출근 · 긴급 대체 가능' : '시작 시간 지남 · 출근 확인 필요') : '곧 시작 · 아직 미충원'}</p>
                      <p className="text-body font-bold mt-1">{alert.personName} · {dayLabel(alert.shiftDate)} {alert.startTime.slice(0,5)}</p>
                      <p className="mt-0.5 text-[0.8125rem] text-sub">{alert.employment === 'staff' ? '기존 직원' : '단기 근무'} · {alert.department ?? (isPharmacy?'조제실':'부서 미지정')}</p>
                    </div>
                    {alert.kind === 'no_show' && alert.employment === 'shift' && !alert.replacementEligible
                      ? <Link href="/timesheet#approvals" className="flex h-11 shrink-0 items-center rounded-xl bg-ink px-3 text-[0.8125rem] font-bold whitespace-nowrap text-white">출근 확인</Link>
                      : <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <Link href={alert.employment === 'staff' && alert.staffId ? `/vacancy?staff=${alert.staffId}&date=${alert.shiftDate}` : alert.kind === 'no_show' ? `/vacancy?replace=${alert.shiftId}` : `/vacancy?shift=${alert.shiftId}`} className="flex h-11 items-center rounded-xl bg-primary px-3 text-[0.8125rem] font-extrabold whitespace-nowrap text-white">결원 채우기</Link>
                          {alert.kind === 'no_show' && <Link href="/timesheet#approvals" className="-mb-3 -mt-1.5 flex min-h-11 items-center text-[0.8125rem] font-bold text-sub underline">출근 확인</Link>}
                        </div>}
                  </div>
                </Card>
              ))}
              {/* 예전엔 9번째부터 안내 없이 버려졌다 — 남은 건수와 갈 곳을 알려준다 */}
              {hiddenAlerts.length > 0 && (
                <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 py-1 text-label font-bold text-primary">
                  {hiddenAlerts.some((alert) => alert.kind === 'no_show') && <Link href="/timesheet#approvals">미출근 {hiddenAlerts.filter((alert) => alert.kind === 'no_show').length}건 더 →</Link>}
                  {hiddenAlerts.some((alert) => alert.kind === 'unfilled') && <Link href="/shifts">지원자 없는 근무 {hiddenAlerts.filter((alert) => alert.kind === 'unfilled').length}건 더 →</Link>}
                </div>
              )}
            </div>
          )}
          {(coverToApprove > 0 || pendingApplicants > 0 || attendanceToReview > 0 || summary.expiringCredentialCount > 0 || summary.pendingWageCount > 0) && (
            <Card className={`${todoAlerts.length > 0 ? 'mt-2' : ''} divide-y divide-line py-1`}>
              {coverToApprove > 0 && <Link href="/applications#cover" className="flex items-center justify-between py-3 text-label"><span className="text-ink font-bold">대타 승인 대기</span><b className="text-primary">{coverToApprove}건 →</b></Link>}
              {pendingApplicants > 0 && <Link href="/applications" className="flex items-center justify-between py-3 text-label"><span className="text-ink font-bold">새 지원자 확인</span><b className="text-primary">{pendingApplicants}건 →</b></Link>}
              {attendanceToReview > 0 && <Link href={missingCheckouts.total>0?"/timesheet#missing-checkout":"/timesheet#approvals"} className="flex items-center justify-between py-3 text-label"><span className="text-ink font-bold">조기 퇴근 승인·퇴근 누락·인증 실패 확인</span><b className="text-primary">{attendanceToReview}건 →</b></Link>}
              {summary.expiringCredentialCount > 0 && <Link href="/workforce" className="flex items-center justify-between py-3 text-label"><span className="text-ink">30일 안에 만료되는 자격</span><b className="text-warn">{summary.expiringCredentialCount}건 →</b></Link>}
              {summary.pendingWageCount > 0 && <Link href={summary.pendingWageMonth ? `/payroll?month=${summary.pendingWageMonth}${summary.pendingWageTab ? `&tab=${summary.pendingWageTab}` : ''}` : '/payroll'} className="flex items-center justify-between py-3 text-label"><span className="text-ink">급여 승인·지급 대기</span><b className="text-right text-warn">전체 {summary.pendingWageCount}건{summary.pendingWageMonth ? ` · ${Number(summary.pendingWageMonth.slice(5, 7))}월부터` : ''} →</b></Link>}
            </Card>
          )}
        </section>
      )}

      {hasOperations && (<>
      <Fold id="staffing-recommendations" eyebrow="근무표·휴가·근태 자동 분석 · 앞으로 7일" title="인력 공백 알림" open={opened === 'staffing-recommendations'}
        badge={requirements.length === 0 ? '기준 필요' : recommendations.length > 0 ? `${recommendations.length}건` : '추가 공고 없음'} warn={requirements.length === 0 || recommendations.length > 0}>
        {requirements.length === 0 ? (
          <Card className="border border-line"><p className="text-body font-extrabold text-ink">먼저 부서별 필요 인원을 정해 주세요</p><p className="text-label text-sub mt-1">기준을 한 번 저장하면 근무표·휴가·근태를 비교해 부족한 시간만 알려드려요.</p><a href="#staffing-settings" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-label font-extrabold text-white">필요 인원 설정</a></Card>
        ) : recommendations.length === 0 ? (
          <Card><p className="text-body font-extrabold text-ink">추가로 올릴 공고가 없어요</p><p className="text-label text-sub mt-1">고정 직원·확정 인력·모집 중 공고를 합쳐 필요 인원을 반영했어요. 모집 중 공고는 아직 충원된 인원이 아니니 지원 현황을 확인해 주세요.</p></Card>
        ) : (
          <div className="space-y-3">
            {recommendations.slice(0, 5).map((item) => {
              const dateLabel = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' }).format(new Date(`${item.date}T00:00:00+09:00`));
              return <Card key={item.key} className="border border-amber-200 bg-amber-50/70">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="text-[0.8125rem] font-extrabold text-warn">{dateLabel} · {item.startTime.slice(0,5)}~{item.endTime.slice(0,5)}</p><p className="text-body font-extrabold text-ink mt-1">{item.department ?? (isPharmacy ? '약국 전체' : '전체 부서')} {ROLE_LABEL[item.role]} {item.shortage}명이 부족해요</p><p className="text-label text-sub mt-1 leading-5">{item.reason} · 기준 {item.required}명 / 현재 반영 {item.scheduled}명</p></div>
                  <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[0.8125rem] font-extrabold text-primary">가능 인력풀 {item.candidateCount}명</span>
                </div>
                {item.candidateCount > 0 && <p className="mt-3 rounded-xl bg-white/80 px-3 py-2 text-[0.8125rem] text-sub">함께 일했던 근무자 중 이 시간대에 가능한 분이 <b className="text-ink">{item.candidateCount}명</b> 있어요. 직원과 함께 일한 근무자에게 먼저 요청해 보세요.</p>}
                <Link href={`/vacancy?rec=${encodeURIComponent(item.key)}`} className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-label font-extrabold text-white">직원·함께한 근무자에게 요청</Link>
                <form action={approveWorkforceRecommendationAction} className="mt-2">
                  <input type="hidden" name="recommendation_key" value={item.key}/>
                  <button className="w-full min-h-11 rounded-xl border border-primary/30 bg-white px-4 text-label font-bold text-primary">공개 공고로 올리고 근처 근무자에게 알림</button>
                </form>
              </Card>;
            })}
          </div>
        )}
      </Fold>

      <Fold id="staffing-settings" eyebrow="최초 한 번 설정" title={isPharmacy ? '시간별 필요 인원' : '부서·시간별 필요 인원'} open={opened === 'staffing-settings'}
        badge={requirements.length > 0 ? `${requirements.length}개` : '설정 전'} warn={requirements.length === 0}>
        <p className="mb-3 px-1 text-label text-sub">공고 수가 아니라 실제 운영에 꼭 필요한 최소 인원이에요.</p>
        {requirements.length > 0 && <div className="space-y-2 mb-3">{requirements.map((item) => <Card key={item.id} className="py-3.5">
          <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-body font-extrabold text-ink">{item.name} · {item.requiredHeadcount}명</p><p className="text-[0.8125rem] text-sub mt-1">{item.department ?? (isPharmacy ? '약국 전체' : '전체 부서')} · {ROLE_LABEL[item.requiredRole]} · {item.weekdays.map((day) => DAY_LABEL[day]).join('·')} · {item.startTime.slice(0,5)}~{item.endTime.slice(0,5)}</p></div><form action={deactivateStaffingRequirementAction}><input type="hidden" name="requirement_id" value={item.id}/><button className="text-[0.8125rem] text-sub underline whitespace-nowrap">사용 중지</button></form></div>
        </Card>)}</div>}
        <details className="bg-white rounded-2xl p-5" open={requirements.length === 0}>
          <summary className="cursor-pointer text-body font-extrabold text-ink">+ 필요 인원 기준 추가</summary>
          <form action={createStaffingRequirementAction} className="space-y-4 mt-5">
            <input name="name" required maxLength={80} placeholder={isPharmacy ? '예: 평일 조제 인력' : '예: 진료실 평일 인력, 3병동 주간 인력'} className="w-full h-12 rounded-xl bg-bg px-4 text-body"/>
            <div className="grid grid-cols-2 gap-2"><input name="department" placeholder={isPharmacy ? '조제실 (비우면 약국 전체)' : '예: 진료실, 3병동'} className="h-12 rounded-xl bg-bg px-3"/><select name="required_role" className="h-12 rounded-xl bg-bg px-3">{roleOptions.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            <div className="grid grid-cols-3 gap-2"><input type="time" name="start_time" defaultValue="09:00" required aria-label="시작 시간" className="h-12 rounded-xl bg-bg px-2"/><input type="time" name="end_time" defaultValue="18:00" required aria-label="종료 시간" className="h-12 rounded-xl bg-bg px-2"/><input type="number" name="required_headcount" min="1" max="100" defaultValue="2" required aria-label="필요 인원" className="h-12 rounded-xl bg-bg px-3"/></div>
            <div className="flex justify-between gap-1">{Object.entries(DAY_LABEL).map(([day,label]) => <label key={day} className="flex-1"><input type="checkbox" name="weekdays" value={day} defaultChecked={Number(day) <= 5} className="sr-only peer"/><span className="h-10 rounded-xl bg-bg text-sub peer-checked:bg-primary peer-checked:text-white flex items-center justify-center text-label font-bold">{label}</span></label>)}</div>
            <div><p className="text-[0.8125rem] font-bold text-ink mb-2">부족할 때 생성할 대체 공고 조건</p><input type="number" name="replacement_hourly_wage" min={minimumHourlyWage() ?? 1} step="1" defaultValue={isPharmacy ? 35000 : 15000} required aria-label="대체 근무 시급" className="w-full h-12 rounded-xl bg-bg px-4"/></div>
            <textarea name="replacement_description" required rows={3} placeholder={isPharmacy ? '조제 보조 및 고객 응대 업무' : '해당 부서의 단기 대체 근무'} className="w-full rounded-xl bg-bg px-4 py-3 resize-none"/>
            <button className="w-full h-12 rounded-xl bg-ink text-white text-body font-extrabold">필요 인원 기준 저장</button>
          </form>
        </details>
      </Fold>
      </>)}

      <Fold id="coverage" eyebrow="근무 공백부터 확인" title="앞으로 7일 충원 현황" open={opened === 'coverage'}
        badge={scheduleGapCount > 0 ? `공백 ${scheduleGapCount}명` : recruitingCount > 0 ? `모집 중 ${recruitingCount}명` : '충원 완료'} warn={scheduleGapCount > 0}>
        <div className="mb-2 flex justify-end px-1"><Link href="/shifts" className="text-label font-bold text-primary">전체 공고 →</Link></div>
        {(scheduleGapCount > 0 || recruitingCount > 0) && (
          <Card className="mb-3 border border-line">
            <div className="flex items-center justify-between gap-3">
              <div><p className="text-body font-extrabold text-ink">공백 {scheduleGapCount}명 · 모집 중 {recruitingCount}명</p><p className="text-label text-sub mt-1 leading-5">한 번 생성하면 공고 등록과 근무자 알림은 뒤에서 처리돼요.</p></div>
              {hasOperations && scheduleGapCount > 0 && <form action={fillSevenDayScheduleGapsAction}><button className="min-h-11 shrink-0 rounded-xl bg-primary px-4 text-[0.8125rem] font-extrabold text-white">공백 한 번에 모집</button></form>}
            </div>
          </Card>
        )}
        <Card className="p-0 overflow-hidden divide-y divide-line">
          {coverage.map((day) => {
            const isGap = day.scheduleGap > 0;
            const isRecruiting = day.recruiting > 0;
            const label = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' }).format(new Date(`${day.date}T00:00:00+09:00`));
            return <div key={day.date} className="flex items-center gap-3 px-4 py-3.5">
              <div className="w-[72px] shrink-0"><p className="text-body font-extrabold text-ink">{label}</p><p className="text-[0.8125rem] text-sub mt-0.5">예정 {day.planned}명</p></div>
              <div className="min-w-0 flex-1">
                {isGap ? <><p className="text-label font-extrabold text-red-600">근무표 공백 {day.scheduleGap}명</p><p className="text-[0.8125rem] text-sub mt-0.5">반복 일정이 아직 공고로 생성되지 않았어요</p></>
                  : isRecruiting ? <><p className="text-label font-extrabold text-warn">{day.recruiting}명 모집 중</p><p className="text-[0.8125rem] text-sub mt-0.5">확정 {day.filled}명 · 지원 현황을 확인해 주세요</p></>
                  : day.planned > 0 ? <><p className="text-label font-extrabold text-success">필요 인원 충원 완료</p><p className="text-[0.8125rem] text-sub mt-0.5">확정 {day.filled}명</p></>
                  : <p className="text-label text-sub">등록된 근무 없음</p>}
              </div>
              {isRecruiting && !isGap ? <Link href="/applications" className="h-11 shrink-0 rounded-xl bg-primary px-3 flex items-center text-[0.8125rem] font-extrabold text-white">지원 확인</Link>
                : null}
            </div>;
          })}
        </Card>
      </Fold>

      {hasOperations && (<>
      <Fold id="templates" eyebrow="최대 8주 한 번에 생성" title="반복 근무 일정" open={opened === 'templates'} badge={templates.length > 0 ? `${templates.length}개` : '없음'}>
      {templates.length === 0 ? (
        <Card className="py-8 text-center mb-4"><p className="text-body font-bold">저장된 반복 일정이 없어요</p><p className="text-label text-sub mt-1">매주 반복되는 일정을 먼저 저장해 주세요. 요일·시간·직군을 정해두면 몇 주치 공고를 한 번에 만들 수 있어요.</p></Card>
      ) : (
        <div className="space-y-3 mb-5">
          {templates.map((template) => (
            <Card key={template.id} className="shadow-sm">
              <div className="flex justify-between gap-3"><div><p className="text-body font-extrabold">{template.name}</p><p className="text-label text-sub mt-1">{template.weekdays.map((day) => DAY_LABEL[day]).join('·')} · {template.startTime.slice(0,5)}~{template.endTime.slice(0,5)} · {ROLE_LABEL[template.requiredRole]} · {template.requiredHeadcount}명</p></div><p className="text-label font-bold text-primary">{template.hourlyWage.toLocaleString('ko-KR')}원</p></div>
              <form action={generateRecurringShiftsAction} className="grid grid-cols-[1fr_72px] gap-2 mt-4">
                <input type="hidden" name="template_id" value={template.id}/>
                <input type="date" name="start_date" defaultValue={todayKST()} required className="h-11 rounded-xl bg-bg px-3 text-label"/>
                <select name="weeks" defaultValue="4" className="h-11 rounded-xl bg-bg px-2 text-label"><option value="2">2주</option><option value="4">4주</option><option value="8">8주</option></select>
                <button className="col-span-2 h-11 rounded-xl bg-primary text-white text-label font-extrabold">선택 기간 근무 한 번에 만들기</button>
              </form>
              <form action={deactivateShiftTemplateAction} className="mt-2 text-right"><input type="hidden" name="template_id" value={template.id}/><button className="text-[0.8125rem] text-sub underline">이 일정 사용 중지</button></form>
            </Card>
          ))}
        </div>
      )}

      <details className="bg-white rounded-2xl p-5">
        <summary className="cursor-pointer text-body font-extrabold text-ink">+ 새 반복 일정 만들기</summary>
        <form action={createShiftTemplateAction} className="space-y-4 mt-5">
          <input name="name" required maxLength={80} placeholder={isPharmacy?'예: 토요일 대체약사':'예: 토요일 오전 진료, 월·수·금 야간'} className="w-full h-12 rounded-xl bg-bg px-4 text-body"/>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3"><select name="required_role" className="h-12 rounded-xl bg-bg px-3">{roleOptions.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select><input type="number" name="required_headcount" min="1" max="20" defaultValue="1" required aria-label="필요 인원" className="h-12 rounded-xl bg-bg px-3"/><input type="number" name="hourly_wage" min={minimumHourlyWage() ?? 1} step="1" defaultValue={isPharmacy?35000:15000} required aria-label="시급" className="h-12 rounded-xl bg-bg px-3"/></div>
          <div className="grid grid-cols-2 gap-2"><input type="time" name="start_time" defaultValue={isPharmacy?'09:00':'22:00'} required className="h-12 rounded-xl bg-bg px-3"/><input type="time" name="end_time" defaultValue={isPharmacy?'13:00':'06:00'} required className="h-12 rounded-xl bg-bg px-3"/></div>
          <div className="flex justify-between gap-1">{Object.entries(DAY_LABEL).map(([day,label]) => <label key={day} className="flex-1"><input type="checkbox" name="weekdays" value={day} className="sr-only peer"/><span className="h-10 rounded-xl bg-bg text-sub peer-checked:bg-primary peer-checked:text-white flex items-center justify-center text-label font-bold">{label}</span></label>)}</div>
          <input name="department" placeholder="부서 (선택)" className="w-full h-12 rounded-xl bg-bg px-4"/>
          <textarea name="description" required rows={3} placeholder="업무 설명" className="w-full rounded-xl bg-bg px-4 py-3 resize-none"/>
          <button className="w-full h-12 rounded-xl bg-ink text-white text-body font-extrabold">반복 일정 저장</button>
        </form>
      </details>
      </Fold>
      </>)}
      {/* 영업 진행자용 — 처음 보는 사장님이 '확인할 일'보다 먼저 보지 않게 맨 아래 */}
      {shop?.isDemo && (
        <Card className="mt-6 border border-violet-200 bg-violet-50">
          {/* 공개 시연 계정은 여러 사람이 같이 써서 초기화를 숨긴다(서버 액션도 막음) */}
          {isPublicDemoAccount(context.user.email)
            ? <div><p className="text-body font-extrabold text-ink">두 기기 실시간 시연</p><p className="text-[0.8125rem] leading-5 text-sub mt-1">{PUBLIC_DEMO_DAILY_REFRESH}</p></div>
            : <div className="flex items-center justify-between gap-3"><div><p className="text-body font-extrabold text-ink">두 기기 실시간 시연</p><p className="text-[0.8125rem] leading-5 text-sub mt-1">초기화 후 근무자가 지원하면 관리자 알림 → 수락 → 근무자 알림 → 채팅을 직접 확인할 수 있어요.</p></div><form action={resetFacilityLiveDemoAction}><button className="min-h-11 shrink-0 whitespace-nowrap rounded-xl bg-violet-600 px-4 text-[0.8125rem] font-extrabold text-white">시연 초기화</button></form></div>}
        </Card>
      )}
    </main>
  );
}
