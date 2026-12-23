import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getShop } from '@/lib/db/shop';
import { getAdminContext } from '@/lib/admin-auth';
import { getGigPayoutBoard } from '@/lib/db/gig-payouts';
import { WorkforceActionForm } from '@/components/WorkforceActionForm';
import { ManageBackLink } from '@/components/ManageBackLink';
import { CreatePayoutForm, PayoutRowActions, WithholdingCalculator } from './PayoutForm';
import { minimumHourlyWage, weeklyHolidayPay, WEEKLY_HOLIDAY_MIN_MINUTES } from '@/lib/pay';
import { AttendanceTermsForm } from './AttendanceTermsForm';
import { payItemLabel, type PayItem } from '@/lib/shared/gig-pay/recorded-pay';
import { PayoutDetail } from './PayoutDetail';
import { MonthSheetPanel } from './MonthSheetPanel';
import { buildGigMonths } from '@/lib/gig-month';
import { PayPeriodPanel } from './PayPeriodPanel';
import type { PayoutStatement } from '@/lib/pay-statement';
import { payoutBlocker, resolvePayUntil, todayKST, untilLabel } from '@/lib/gig-pay-period';
import { maskedAccount } from '@/lib/gig-shared-bank';
import { loadPayoutBoard, payoutRetryHref } from '@/lib/gig-pay-load';
import { PayoutLoadError } from './PayoutLoadError';
import { workCheckNotes, workChecks } from '@/lib/gig-pay-checks';

const PAY: Record<string, string> = { hourly: '시급', daily: '일급', monthly: '월급' };
const won = (value: number) => `${value.toLocaleString('ko-KR')}원`;
const hours = (minutes: number) => `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}`;

// 긱워커 지급. 근무자별로 마지막 지급 이후 완료된 근무를 한 건으로 묶어 '지금 지급' 또는 '나중에(날짜) 지급'으로 기록한다.
// 병원·약국의 월 급여(/payroll)와 달리 하루·일주일 단위로 자유롭게 끊는다. 실제 송금은 관리자가 하고 앱은 기록·알림만 맡는다.
export default async function GigPayPage({ searchParams }: { searchParams: Promise<{ staff?: string; q?: string; page?: string; until?: string }> }) {
  const currentMinimum = minimumHourlyWage();
  const shop = await getShop();
  if (!shop) redirect('/setup/claim-facility');
  // 긱 사업장이든 병원이든, 긱 근무자가 있으면 쓴다 (getGigPayoutBoard 가 worker_kind='gig' 만 모은다)
  const context = await getAdminContext();
  const canManage = context?.accessRole === 'owner' || context?.accessRole === 'super' || context?.accessRole === 'operator';
  if (!context || !canManage || !context.canViewPayroll) redirect('/');
  const params = await searchParams;
  // 정산 기간 끝(?until=). 기본 오늘 — 그날까지 퇴근·승인이 끝난 근무만 금액에 넣는다.
  const today = todayKST();
  const until = resolvePayUntil(typeof params.until === 'string' ? params.until : undefined, today);
  const pageHead = <>
    <ManageBackLink href={shop.mode === 'gig' ? '/' : '/staff?view=contract'} label={shop.mode === 'gig' ? '오늘' : '직원 관리'} />
    <div className="mt-3 mb-4 px-1"><p className="text-label font-bold text-primary">근무 끝나면 바로, 또는 날짜를 정해서</p><h1 className="text-display font-extrabold text-ink">지급 관리</h1><p className="mt-1 text-label leading-5 text-sub">완료된 출퇴근 기록으로 금액을 계산해요. 송금은 사장님이 직접 하고, 여기서 기록하면 근무자 앱에서 지급 내역을 확인할 수 있어요.</p></div>
  </>;
  // 조회가 실패하면 전역 오류 화면 대신 이 화면 안에서 안내한다 — 금액·지급 기록 버튼은 그리지 않는다(깎기2 7번)
  const loaded = await loadPayoutBoard(() => getGigPayoutBoard(context.accessToken, until));
  if (!loaded.ok) return <main className="px-4 pb-28">
    {pageHead}
    <PayoutLoadError retryHref={payoutRetryHref(params)} homeLabel={shop.mode === 'gig' ? '오늘로 가기' : '처음 화면으로'} />
  </main>;
  const allWorkers = loaded.rows;
  const query = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 100);
  const board = allWorkers.filter(row => (!params.staff || row.staffId === params.staff) && (!query || row.name.includes(query)));
  const untilParam: Record<string, string> = until === today ? {} : { until };
  const keep: Record<string, string> = { ...(params.staff ? { staff: params.staff } : {}), ...(query ? { q: query } : {}) };
  // 일괄 지급 대상은 근무자별 '이체 완료 기록' 버튼과 같은 규칙. 검색으로 좁혔을 땐 일괄 지급을 숨긴다(전원 = 전원).
  const blockers = board.map(row => ({ row, reason: payoutBlocker(row) }));
  const bulkItems = blockers.filter(b => !b.reason).map(b => ({ staffId: b.row.staffId, name: b.row.name, amount: b.row.unpaidAmount }));
  const bulkExcluded = blockers.filter(b => b.reason && b.row.unpaidDays > 0).map(b => ({ name: b.row.name, reason: b.reason! }));
  const openNames = board.filter(row => row.openToday).map(row => row.name);
  const requestedPage = /^\d{1,6}$/.test(params.page ?? '') ? Number(params.page) : 1;
  const unpaidTotal = board.reduce((sum, row) => sum + (row.rateReviewCount ? 0 : row.unpaidAmount), 0);
  const rateReviewCount = board.reduce((sum, row) => sum + row.rateReviewCount, 0);
  const checkNotes = workCheckNotes(board);
  // 지급 한 건을 '왜 이 금액인지'까지 보여 주고 공유하는 명세 — 근무자 앱과 같은 문장
  const toStatement = (p: { calculationItems?: PayItem[]; name: string; periodStart: string; periodEnd: string; workedDays: number; workedMinutes: number; payBasis: string; payRate: number; amount: number; withholdingAmount: number; netAmount: number; status: 'scheduled' | 'paid' | 'cancelled'; payAt: string | null; paidAt: string | null }): PayoutStatement => ({
    facilityName: shop.name, workerName: p.name, periodStart: p.periodStart, periodEnd: p.periodEnd, workedDays: p.workedDays, workedMinutes: p.workedMinutes,
    calculationItems: p.calculationItems, payBasis: p.payBasis, payRate: p.payRate, amount: p.amount, withholdingAmount: p.withholdingAmount, netAmount: p.netAmount, status: p.status, payAt: p.payAt, paidAt: p.paidAt,
  });
  const scheduled = board.flatMap((row) => row.payouts.filter((p) => p.status === 'scheduled').map((p) => ({ ...p, name: row.name })));
  const allPaid = board.flatMap((row) => row.payouts.filter((p) => p.status === 'paid').map((p) => ({ ...p, name: row.name }))).sort((a, b) => (b.paidAt ?? '').localeCompare(a.paidAt ?? ''));
  const pageCount = Math.max(1, Math.ceil(allPaid.length / 10));
  const page = Math.max(1, Math.min(requestedPage, pageCount));
  const paid = allPaid.slice((page - 1) * 10, page * 10);
  const pageHref = (next: number) => '/gig-pay?' + new URLSearchParams({ ...keep, ...untilParam, page: String(next) }).toString();
  const resetHref = until === today ? '/gig-pay' : `/gig-pay?${new URLSearchParams(untilParam).toString()}`;

  return <main className="px-4 pb-28">
    {pageHead}

    {!query && !params.staff && <MonthSheetPanel facility={shop.name} initialMonth={today.slice(0, 7)}
      {...buildGigMonths(allPaid, today.slice(0, 7))} />}
    <form action="/gig-pay" className="mb-4 flex flex-wrap gap-2">
      {until !== today && <input type="hidden" name="until" value={until} />}
      <label className="w-full text-sm font-bold text-sub">{shop.name} · 근무자 검색
        <input key={query} name="q" defaultValue={query} placeholder="이름 검색" maxLength={100} className="mt-1 h-11 w-full rounded-xl border border-line px-3 text-base" />
      </label>
      <button className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white">검색</button>
      {(query || params.staff) && <Link href={resetHref} className="inline-flex h-11 items-center px-4 text-sm font-bold text-primary">전체 근무자 보기</Link>}
      {params.staff && <p role="status" className="w-full text-sm text-sub">선택한 근무자: {board[0]?.name ?? '현재 현장에서 찾을 수 없어요'}</p>}
    </form>
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded-2xl bg-ink p-4 text-white"><p className="text-[0.8125rem] text-white/60">지급할 금액{rateReviewCount ? ' · 확인된 근무만' : ''}</p><p className="mt-1 text-[1.375rem] font-extrabold">{won(unpaidTotal)}</p></div>
      <div className="rounded-2xl bg-white p-4 shadow-card"><p className="text-[0.8125rem] text-sub">지급 예정</p><p className="mt-1 text-[1.375rem] font-extrabold text-ink">{scheduled.length}건</p></div>
    </div>
    {allWorkers.length > 0 && <PayPeriodPanel today={today} until={until} keep={keep} showBulk={!query && !params.staff} items={bulkItems} excluded={bulkExcluded} openNames={openNames} />}

    <p className="mt-3 rounded-xl bg-amber-50 p-3 text-[0.8125rem] leading-5 text-amber-800">지급액에서는 근태 내역에 적힌 휴게시간만 빼요. 근무를 만들 때 정한 휴게시간은 자동으로 빠지지 않아요. 지급 전에 실제로 쉰 시간을 확인하고, 다르면 <Link href="/attendance-history" className="font-bold underline">근태 내역에서 수정</Link>해 주세요.</p>
    {checkNotes.length > 0 && <div className="mt-3 rounded-xl bg-amber-50 p-3 text-[0.8125rem] leading-5 text-amber-800"><p className="font-extrabold">지급 전에 확인할 근무 · 해당 근무자 카드에 건수를 달았어요</p><ul className="mt-1 list-disc space-y-1 pl-4">{checkNotes.map(note => <li key={note}>{note}</li>)}</ul><Link href="/attendance-history" className="inline-flex min-h-11 items-center font-bold underline">근태 내역에서 확인</Link></div>}
    <h2 className="mt-6 px-1 text-[0.9375rem] font-extrabold text-ink">근무자별 지급</h2>
    {board.length === 0 && <div className="mt-3 rounded-2xl bg-white p-8 text-center text-label text-sub">{allWorkers.length ? '검색 조건에 맞는 근무자가 없어요. ' : '등록된 근무자가 없어요. '}<Link href="/staff?view=contract&entry=gigworker#staff-register" className="font-bold text-primary">근무자 등록 →</Link></div>}
    <div className="mt-3 space-y-3">
      {board.map((row) => (
        <section key={row.staffId} className="rounded-2xl bg-white p-4 shadow-card">
          <div className="flex items-start justify-between gap-3">
            <div><div className="flex items-center gap-2"><p className="text-[1rem] font-extrabold text-ink">{row.name}</p>{row.status==='ended'&&<span className="rounded-full bg-bg px-2 py-0.5 text-[0.8125rem] font-bold text-sub">근무 종료</span>}</div><p className="mt-0.5 text-[0.8125rem] text-sub">{row.payBasis && row.payRate ? `기본 계약 · ${PAY[row.payBasis]} ${won(row.payRate)}` : '급여 기준 미설정'} · {!row.workerLinked ? '앱 미연결' : row.bankNeedsCheck ? '계좌 확인 필요' : row.accountNumber ? '지급 계좌 전달 완료' : '근무자 계좌 전달 대기'}</p></div>
            <span className="shrink-0 text-[1.125rem] font-extrabold text-primary">{row.rateReviewCount ? '급여 기준 확인 필요' : won(row.unpaidAmount)}</span>
          </div>
          <p className="mt-2 rounded-xl bg-bg px-3 py-2 text-[0.8125rem] text-sub">{row.unpaidDays > 0 ? `${row.unpaidSince} ~ ${row.unpaidUntil} · ${row.unpaidDays}일 · ${hours(row.unpaidMinutes)}${row.unpaidBreakMinutes > 0 ? ` · 휴게 ${row.unpaidBreakMinutes}분 차감` : ''}${row.payBasis === 'hourly' && row.unpaidScheduledMinutes ? ` · 원래 예정 ${hours(row.unpaidScheduledMinutes)}` : ''}` : until < today ? `${untilLabel(until, today)}까지 지급할 근무가 없어요` : '마지막 지급 이후 완료된 근무가 없어요'}</p>
          {row.unpaidItems.length > 0 && !row.rateReviewCount && <div className="mt-2 space-y-1 text-[0.8125rem] text-sub">{row.unpaidItems.map((item, index) => <p key={index}>{payItemLabel(item)} = {won(item.amount)}</p>)}</div>}
          {row.unresolvedWork.length > 0 && <details className="mt-3 rounded-xl bg-amber-50 p-3" open><summary className="min-h-11 cursor-pointer text-sm font-bold text-amber-800">급여 기준 확인이 필요한 근무 {row.unresolvedWork.length}건</summary>{row.unresolvedWork.map(work => work.confirmable ? <AttendanceTermsForm key={work.id} attendanceId={work.id} workDate={work.workDate} assignmentId={work.assignmentId} assignments={row.assignments} /> : <p key={work.id} className="mt-2 text-[0.8125rem] text-sub">{work.workDate} 월급 기준의 근무는 별도 급여 검토가 필요해요.</p>)}</details>}
          {/* 근태 확인 꼬리표(깎기2 9번) — 설명은 위 '지급 전에 확인할 근무'에 한 번만. 조건·건수는 lib/gig-pay-checks.ts(예전 카드 문구와 같은 조건). 반려 1회: 짧은 이름 + 꼬리표 전체가 근태 내역 링크라 여러 종류여도 한 줄 */}
          {workChecks(row).length > 0 && <Link href="/attendance-history" className="mt-2 flex min-h-11 items-center gap-1 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold leading-5 text-amber-700"><span className="sr-only">근태 내역에서 확인할 근무: </span><span className="min-w-0">{workChecks(row).map(check => check.label).join(' · ')}</span><span aria-hidden="true" className="ml-auto shrink-0">›</span></Link>}
          {/* 돈 P0 조각 2(U-W20): 휴게가 출근~퇴근보다 길게 적힌 근무는 DB 가 0분·0원으로 센다(gig_pay_preview breakExceedsCount).
              다른 근무와 섞여 합계가 0원보다 커도 지급 전에 보이게 한다 — 금액·지급 버튼은 그대로 */}
          {row.unpaidBreakExceedsRows > 0 && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold leading-5 text-amber-700">휴게가 출근~퇴근 시간보다 길게 적힌 근무가 {row.unpaidBreakExceedsRows}건 있어요. 이 근무는 0분·0원으로 계산했어요. 휴게를 잘못 넣었다면 지급 전에 <Link href="/attendance-history" className="inline-flex min-h-11 items-center underline">근태 내역에서 휴게를 고쳐</Link> 주세요.</p>}
          {/* 돈 P0 조각 2(승-05 · 2026-12-20 QA A-01): 출근 때 저장한 시급이 근무한 해의 최저시급보다 낮은 근무 — 지급액은 기록 시급 그대로라 차액을 알린다.
              건수·차액·기준은 DB(gig_pay_preview)가 센다. 근태가 있는 긱 계약 단가는 DB 가 바꾸지 못하게 막으니(20261019090000) 정산 뒤 새 계약으로 안내하고,
              링크는 병원·약국에서도 단기 근무자(worker_kind=gig) 등록 양식이 열리는 입구(L2 · 반려 #19) */}
          {row.unpaidBelowMinimumRows > 0 && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[0.8125rem] font-bold leading-5 text-red-700">근무한 해의 최저시급{row.unpaidBelowMinimumWage ? `(${won(row.unpaidBelowMinimumWage)})` : ''}보다 낮은 시급으로 기록된 근무가 {row.unpaidBelowMinimumRows}건 있어요. 위 지급액은 기록된 시급 그대로예요. 최저시급 차액 약 {won(row.unpaidBelowMinimumShortfall)}을 함께 지급해 주세요. 근태가 기록된 계약의 단가는 바꿀 수 없어요 — 이번 근무를 정산한 뒤, 다음 근무는 <Link href="/staff?view=contract&entry=gigworker#staff-register" className="inline-flex min-h-11 items-center underline">최저시급 이상 단가로 새 계약을 등록</Link>해 주세요.</p>}
          {row.unpaidUnknownYearRows > 0 && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold leading-5 text-amber-700">최저시급 기준이 아직 등록되지 않은 해의 시급 근무가 {row.unpaidUnknownYearRows}건 있어요. 이 근무는 최저시급 미달 여부를 판정하지 않았어요. 지급액은 기록된 시급 그대로예요.</p>}
          {row.openToday && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold text-amber-700">아직 완료되지 않은 근무가 있어요. 퇴근·승인 완료 뒤 지급하면 해당 근무도 포함돼요.</p>}
          {row.weekHourlyRate != null && row.weekMinutes >= WEEKLY_HOLIDAY_MIN_MINUTES && <p className="mt-2 rounded-xl bg-bg px-3 py-2 text-[0.8125rem] leading-5 text-sub">이번 주 기록 {hours(row.weekMinutes)} 기준 주휴 참고액 <b className="text-ink">약 {won(weeklyHolidayPay(row.weekMinutes, row.weekHourlyRate))}</b>. 계약한 시간·개근 여부에 따라 실제 대상과 금액이 달라요. 위 지급액에는 들어 있지 않아요. 확인한 뒤 따로 이체해 주세요.</p>}
          {row.accountNumber && <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2"><p className="text-[0.8125rem] font-extrabold tracking-[0.08em] text-emerald-700">근무자가 전달한 지급 계좌</p><p className="mt-1 select-all text-[0.875rem] font-extrabold text-ink">{row.bankName} {row.accountNumber}</p><p className="mt-0.5 text-[0.8125rem] text-sub">예금주 {row.accountHolderName}</p></div>}
          {row.bankNeedsCheck && <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"><p className="text-[0.8125rem] font-extrabold tracking-[0.08em] text-amber-800">계좌 확인 필요</p>{maskedAccount(row) && <p className="mt-1 text-[0.875rem] font-extrabold text-ink">{maskedAccount(row)}</p>}<p className="mt-0.5 text-[0.8125rem] leading-5 text-amber-800">전달받은 계좌번호를 읽지 못했어요. 근무자에게 근무자 앱 [근태·지급]에서 계좌를 다시 전달해 달라고 해 주세요. 그 전에는 이 근무자 지급을 기록할 수 없어요.</p></div>}
          {row.workerLinked && row.unpaidDays > 0 && !row.accountNumber && !row.bankNeedsCheck && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[0.8125rem] font-bold text-amber-700">아직 지급 계좌를 받지 못했어요. 근무자에게 근무자 앱 [근태·지급]에서 계좌를 전달해 달라고 해 주세요.</p>}
          {!row.unpaidItems.length && (!row.payBasis || !row.payRate) ? (
            <WorkforceActionForm kind="set_staff_pay" values={{ staff_id: row.staffId }} className="mt-3 grid grid-cols-3 gap-2" successMessage="급여 기준을 저장했어요.">
              <select name="pay_basis" defaultValue="hourly" className="h-11 rounded-xl border border-line bg-white px-2 text-[0.8125rem]"><option value="hourly">시급</option><option value="daily">일급</option></select>
              <input name="pay_rate" type="number" min={currentMinimum ?? 1} step="1" required placeholder={currentMinimum ? `시급 ${currentMinimum.toLocaleString('ko-KR')}원 이상` : '최저시급 기준 확인 필요'} className="h-11 rounded-xl border border-line bg-white px-2 text-[0.8125rem]" />
              <button className="h-11 rounded-xl bg-ink text-[0.8125rem] font-extrabold text-white">저장</button>
            </WorkforceActionForm>
          ) : canManage && row.unpaidDays > 0 && !row.rateReviewCount ? (
            // 지급할 근무가 없으면 0원짜리 폼을 보여 주지 않는다 — 위 '완료된 근무가 없어요' 한 줄이면 충분하다
            <CreatePayoutForm staffId={row.staffId} amount={row.unpaidAmount} until={until} disabled={Boolean(payoutBlocker(row))} disabledReason={payoutBlocker(row) ?? undefined} />
          ) : null}
        </section>
      ))}
    </div>

    {scheduled.length > 0 && <>
      <h2 className="mt-6 px-1 text-[0.9375rem] font-extrabold text-ink">지급 예정</h2>
      <div className="mt-3 divide-y divide-line rounded-2xl bg-white shadow-card">
        {scheduled.map((p) => <div key={p.id} className="px-4"><p className="pt-3 text-[0.8125rem] font-bold text-ink">{p.name}{p.note ? <span className="font-medium text-sub"> · {p.note}</span> : null}</p><PayoutDetail statement={toStatement(p)} right={canManage ? <PayoutRowActions payoutId={p.id} needsRateReview={!p.calculationItems?.length} /> : undefined} /></div>)}
      </div>
    </>}

    {paid.length > 0 && <>
      <h2 className="mt-6 px-1 text-[0.9375rem] font-extrabold text-ink">지급 완료 · {allPaid.length}건</h2>
      <div className="mt-3 divide-y divide-line rounded-2xl bg-white shadow-card">
        {paid.map((p) => <div key={p.id} className="px-4"><p className="pt-3 text-[0.8125rem] font-bold text-ink">{p.name}</p><PayoutDetail statement={toStatement(p)} right={p.workerConfirmStatus === 'received'
          ? <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[0.8125rem] font-extrabold text-emerald-700">입금 확인 ✓</span>
          : p.workerConfirmStatus === 'missing'
            ? <span className="shrink-0 rounded-full bg-red-50 px-2 py-1 text-[0.8125rem] font-extrabold text-red-600">⚠ 아직 못 받았대요</span>
            : <span className="shrink-0 text-[0.8125rem] font-bold text-emerald-600">{p.payAt} 지급 · 확인 대기</span>} /></div>)}
      </div>
    </>}
    {pageCount > 1 && <nav aria-label="지급 완료 내역 페이지" className="mt-3 flex items-center justify-between gap-3 text-sm">
      {page > 1 ? <Link className="inline-flex min-h-11 items-center px-3 font-bold text-primary" href={pageHref(page - 1)}>이전</Link> : <span />}
      <span>{page} / {pageCount}</span>
      {page < pageCount ? <Link className="inline-flex min-h-11 items-center px-3 font-bold text-primary" href={pageHref(page + 1)}>다음</Link> : <span />}
    </nav>}
    <WithholdingCalculator />
    <p className="mt-4 px-1 text-[0.8125rem] leading-5 text-sub">근무자별 금액은 완료된 출퇴근 기록과 급여 기준(휴게 차감)으로 계산한 세전 금액이에요. 근무시간은 출퇴근 시각을 초까지 계산해서, 화면의 시·분으로 뺀 값과 1분 다를 수 있어요. 출퇴근을 정해 주고 시급을 주는 단기·행사 근무자는 보통 근로자(일용근로소득)라 하루 15만 원까지는 떼는 소득세가 없어요(고용보험 등은 따로 확인해 주세요). 3.3%(사업소득)는 프리랜서 계약일 때만 켜 주세요. 신고·보험은 세무사와 확인해 주세요.</p>
  </main>;
}
