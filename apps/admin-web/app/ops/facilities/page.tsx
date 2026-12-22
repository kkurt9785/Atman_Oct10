import { toneOf } from '@/brand-palette';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getPlatformAdminSession } from '@/lib/platform-admin';
import { TrialExtendButton } from './TrialExtendButton';
import { listSelfRegisteredFacilities, listRegistrationRequests, listTrialFollowUps, listFacilityPublicFlags, runHealthCheckNowAction } from '@/lib/actions/platform';
import { getLatestHealthRun } from '@/lib/ops-health';
import { ManageBackLink } from '@/components/ManageBackLink';
import { ApprovalCard, RequestCard } from './ApprovalCard';
import { PublicFlagsCard } from './PublicFlagsCard';
import { kstDate } from '@/lib/date';
import { getPendingWorkers } from '@/lib/db/workers';
import { WorkerApprovalCard } from '@/app/staff/WorkerApprovalCard';

export const dynamic = 'force-dynamic';

// 잇닿 운영자 전용: 셀프 등록 사업장 승인/반려 + 수동 등록 요청 검토. 운영자가 아니면 존재 자체를 숨긴다(404).
export default async function PlatformFacilitiesPage() {
  const session = await getPlatformAdminSession();
  if (!session) notFound();
  const [pending, recent, requests, pendingWorkers, trials, health, publicFlags] = await Promise.all([
    listSelfRegisteredFacilities(true),
    listSelfRegisteredFacilities(false).then((rows) => rows.filter((r) => r.approved_at).slice(0, 10)),
    listRegistrationRequests(),
    getPendingWorkers(),
    listTrialFollowUps(),
    getLatestHealthRun(),
    listFacilityPublicFlags().catch(() => null),
  ]);
  const flagsStale = (publicFlags ?? []).filter((f) => !f.public_flags_checked_at || Date.now() - Date.parse(f.public_flags_checked_at) > 35 * 86_400_000).length;

  return (
    <main className="min-h-screen bg-surface px-4 pb-24">
      <div className="pt-1"><ManageBackLink href="/more" label="관리" /></div>
      <div className="mt-2 px-1">
        <p className="text-label font-bold text-primary">잇닿 운영자 전용</p>
        <h1 className="mt-1 text-display font-extrabold text-ink">등록 심사</h1>
        <p className="mt-2 text-body text-sub">셀프 등록한 사업장은 사업자등록번호를 확인한 뒤 승인해야 공고를 올릴 수 있어요. 운영자 {session.user.email ?? (session.user.user_metadata?.name as string | undefined) ?? '카카오 계정'}</p>
      </div>

      <Link href="/ops/safety" className="mt-4 flex min-h-12 items-center rounded-xl bg-white px-4 font-bold text-primary">대화 신고 검토 →</Link>
      <section id="health" className="mt-6 scroll-mt-20">
        <div className="mb-2 flex items-end justify-between px-1">
          <p className="text-label font-bold text-sub">시스템 점검 · 매일 09:00</p>
          <form action={runHealthCheckNowAction}><button className="text-[0.75rem] font-bold text-primary">지금 점검 →</button></form>
        </div>
        {!health ? (
          <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">아직 점검 기록이 없어요. ‘지금 점검’을 눌러 보세요.</p>
        ) : (() => {
          const issues = health.checks.filter((c) => c.level !== 'ok');
          const when = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' }).format(new Date(health.ranAt));
          return (
            <div className={`rounded-2xl bg-white p-4 ${health.status === 'error' ? 'border border-warn/40' : health.status === 'warn' ? 'border border-amber-200' : ''}`}>
              <div className="flex items-center justify-between gap-3">
                <p className={`text-body font-extrabold ${health.status === 'error' ? 'text-warn' : health.status === 'warn' ? 'text-amber-700' : 'text-success'}`}>
                  {health.status === 'ok' ? '모두 정상' : `${health.status === 'error' ? '문제' : '주의'} ${issues.length}건`}
                </p>
                <span className="text-[0.6875rem] text-sub">{when} · {health.trigger === 'cron' ? '자동' : '수동'} · {health.checks.length}개 항목</span>
              </div>
              {issues.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {issues.map((c) => (
                    <li key={c.key} className="text-[0.8125rem] leading-5">
                      <span className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[0.6875rem] font-extrabold ${c.level === 'error' ? 'bg-danger-light text-warn' : 'bg-amber-100 text-amber-700'}`}>{c.level === 'error' ? '문제' : '주의'}</span>
                      <b className="text-ink">{c.label}</b>{c.count != null ? <span className="text-sub"> · {c.count}</span> : null}
                      {c.detail && <span className="block pl-9 text-[0.75rem] text-sub">{c.detail}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[0.6875rem] leading-4 text-tertiary">문제가 있으면 운영자 앱으로 알림이 가요(관리자 앱 근태 화면에서 알림을 켜 두세요). 주의는 여기에만 남아요.</p>
            </div>
          );
        })()}
      </section>

      <section className="mt-6">
        <p className="mb-2 px-1 text-label font-bold text-sub">승인 대기 {pending.length}건</p>
        {pending.length === 0
          ? <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">대기 중인 사업장이 없어요.</p>
          : <div className="space-y-3">{pending.map((f) => <ApprovalCard key={f.id} facility={f} />)}</div>}
      </section>

      <section className="mt-8">
        <p className="mb-2 px-1 text-label font-bold text-sub">체험 종료 임박 {trials.length}곳</p>
        {trials.length === 0
          ? <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">7일 안에 체험이 끝나거나 최근 2주 안에 끝난 사업장이 없어요.</p>
          : (
            <ul className="divide-y divide-line rounded-2xl bg-white">
              {trials.map((t) => {
                const unused = t.staffCount === 0 && t.shiftCount === 0;
                return (
                  <li key={t.facilityId} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold ${t.expired ? 'bg-bg text-sub' : t.daysLeft <= 3 ? toneOf('over_limit') : toneOf('expiring')}`}>
                          {t.expired ? `종료 ${-t.daysLeft}일 지남` : t.daysLeft === 0 ? '오늘 종료' : `D-${t.daysLeft}`}
                        </span>
                        <p className="truncate text-[0.875rem] font-bold text-ink">{t.name}</p>
                      </div>
                      <p className="mt-0.5 truncate text-[0.75rem] text-sub">
                        {t.planName} 체험 · 직원 {t.staffCount} · 공고 {t.shiftCount} · 확정 {t.acceptedCount}
                        {unused && <span className="font-bold text-warn"> · 아직 사용 전</span>}
                      </p>
                      <p className="truncate text-[0.6875rem] text-tertiary">{t.adminEmail ?? '이메일 없음(카카오)'}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <TrialExtendButton facilityId={t.facilityId} name={t.name} />
                      {t.contactPhone
                        ? <a href={`tel:${t.contactPhone}`} className="shrink-0 rounded-xl bg-primary/10 px-3 py-2 text-[0.8125rem] font-bold text-primary">전화</a>
                        : <span className="shrink-0 text-[0.6875rem] text-tertiary">번호 없음</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        <p className="mt-2 px-1 text-[0.6875rem] leading-4 text-tertiary">고객에게 자동 알림은 보내지 않아요. 사용 신호를 보고 직접 연락해 주세요. 체험은 사업장이 처음 연결된 날부터 30일이에요.</p>
      </section>

      <section className="mt-8">
        <p className="mb-2 px-1 text-label font-bold text-sub">수동 등록 요청 {requests.length}건</p>
        {requests.length === 0
          ? <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">검토할 요청이 없어요.</p>
          : <div className="space-y-3">{requests.map((r) => <RequestCard key={r.id} request={r} />)}</div>}
        <p className="mt-2 px-1 text-[0.6875rem] leading-4 text-tertiary">요청은 사업장 계정이 없을 때 남긴 것이라, 연락해서 셀프 등록을 안내하거나 잇닿이 직접 등록한 뒤 초대 코드를 보내요.</p>
      </section>

      <section className="mt-8">
        <p className="mb-2 px-1 text-label font-bold text-sub">근무자 자격 심사 대기 {pendingWorkers.length}건</p>
        {pendingWorkers.length === 0
          ? <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">심사할 근무자가 없어요. 간호사·간호조무사·약사는 사업장이 채용 전 직접 확인하고, 약국 전산·사무직만 여기서 이력서를 확인해요.</p>
          : <div className="space-y-3">{pendingWorkers.map((w) => <WorkerApprovalCard key={w.id} worker={w} />)}</div>}
      </section>

      <section className="mt-8" id="public-flags">
        <p className="mb-1 px-1 text-label font-bold text-sub">구인자 공표 정보 대조 · 직업안정법 §25 {flagsStale > 0 && <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-[0.6875rem] text-amber-700">대조 필요 {flagsStale}곳</span>}</p>
        <p className="mb-2 px-1 text-[0.75rem] leading-5 text-sub">
          월 1회 고용노동부 <a className="underline" href="https://www.moel.go.kr/info/defaulter/defaulterList.do" target="_blank" rel="noreferrer">체불사업주 명단공개</a>와,
          연 1회 고용노동부 보도자료의 <a className="underline" href="https://www.moel.go.kr" target="_blank" rel="noreferrer">산업재해 발생건수 공표 목록</a>과 사업장명·사업자등록번호를 대조해 기록해요.
          표시하면 근무자 공고·사업장 정보에 바로 게재돼요(2026-12-10 시행 의무).
        </p>
        {publicFlags === null
          ? <p role="alert" className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">공표 대조 목록을 불러오지 못했어요. 잠시 후 새로고침해 주세요.</p>
          : publicFlags.length === 0
          ? <p className="rounded-2xl bg-white p-5 text-center text-[0.875rem] text-sub">대조할 운영 사업장이 없어요.</p>
          : <ul className="divide-y divide-line rounded-2xl bg-white">{publicFlags.map((f) => <PublicFlagsCard key={f.id} facility={f} />)}</ul>}
      </section>

      {recent.length > 0 && (
        <section className="mt-8">
          <p className="mb-2 px-1 text-label font-bold text-sub">최근 승인 {recent.length}건</p>
          <ul className="divide-y divide-line rounded-2xl bg-white">
            {recent.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0"><p className="truncate text-[0.875rem] font-bold text-ink">{f.name}</p><p className="truncate text-[0.75rem] text-sub">{f.business_registration_number} · {f.admin_email ?? '관리자 없음'}</p></div>
                <span className="shrink-0 text-[0.6875rem] text-sub">{kstDate(f.approved_at as string)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
