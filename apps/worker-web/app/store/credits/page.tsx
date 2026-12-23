'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { kstDate } from '@/lib/date';
import { BackButton } from '@/components/BackButton';
import { StaffPayEstimate } from '@/components/worker/StaffPayEstimate';
import { paySplitSummary } from '@/components/worker/PaySplitSummary';
import { useStaffFirst } from '@/lib/use-staff-first';
import { watchWorkerAccount, workerAccount, workerQuery, type WorkerRead } from '@/lib/worker-account';
import { isSamePaymentListOwner, loadMyPaymentPage, loadMyPayTotals, type MyPayTotals, type PaymentListOwner } from '@/lib/my-pay';
import { moneyStepIcon, moneyStepMark, tone } from '@/brand-palette';

type PaymentRow = {
  id: string;
  shift_id?: string | null;
  wage_calculation_id?: string | null;
  gross_amount: number;
  net_amount: number;
  deduction_status: string;
  due_date: string | null;
  status: string;
  created_at: string;
  dispute_reason: string | null;
  shifts: { shift_date: string; start_time: string; end_time: string; facilities: { name: string } | null } | null;
  shift_attendances: { application_id: string | null } | { application_id: string | null }[] | null;
};

const STATUS: Record<string, { label: string; style: string }> = {
  draft: { label: '사업장 검토 전', style: tone.neutral },
  // 돈 단계 색(Q5): 승인 정보 → 내보냄 연보라 → 완료 초록 — 두 앱 공통 표
  approved: { label: '지급 승인', style: tone.info },
  exported: { label: '이체 준비', style: tone.exported },
  // 사업장이 보냈다고 알린 건과 내가 계좌에서 확인한 건은 위 합계의 두 칸과 같은 이름(구조 S3)
  paid: { label: '사업장 지급 통보', style: tone.success },
  worker_confirmed: { label: '내 입금 확인', style: tone.success },
  disputed: { label: '확인 요청 중', style: tone.danger },
  cancelled: { label: '취소', style: tone.neutral },
};

// 목록은 본인 지급을 최근순으로 한 쪽씩 — 합계는 목록과 따로 본인 전체를 서버에서 센다(2026-12-21, 2판 01)
const LIST_PAGE = 100;
const PAYMENT_FIELDS = 'id,shift_id,wage_calculation_id,gross_amount,net_amount,deduction_status,due_date,status,created_at,dispute_reason,shifts(shift_date,start_time,end_time,facilities(name)),shift_attendances(application_id)';

function won(value: number) { return `${Math.round(value).toLocaleString('ko-KR')}원`; }
function attendanceApplicationId(value: PaymentRow['shift_attendances']) {
  const attendance = Array.isArray(value) ? value[0] : value;
  return attendance?.application_id ?? null;
}

export default function EarningsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [totals, setTotals] = useState<MyPayTotals | null>(null);
  // 목록의 주인(이 목록을 읽은 계정·근무자 id)과 읽기 순번 — 계정이 바뀌거나 다시 읽으면 순번이 올라가 늦게 온 이전 응답을 버린다(2판 01c)
  const [owner, setOwner] = useState<(PaymentListOwner & { read: WorkerRead }) | null>(null);
  const loadSeq = useRef(0);
  const actionEpoch = useRef(0);
  const busyRef = useRef<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // 카드마다 '인정 시간 × 시급 (+가산)' — 금액만 있어 근무자가 검산할 수 없었다(2026-12-08 QA2). 못 읽어도 화면은 그대로
  const [breakdown, setBreakdown] = useState<Record<string, { minutes: number; rate: number | null; extra: number }>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  // 직원으로 연결된 사람은 이번 달 예상 급여가 먼저고, 공고 근무 지급은 그 아래 — 받은 적 없으면 0원 칸을 내세우지 않는다
  const staffFirst = useStaffFirst() === true;

  // 목록·합계·계산 근거를 모두 비운다 — 계정이 바뀌면 이전 사람의 내역과 금액이 한 순간도 남지 않게
  const clearList = useCallback(() => {
    loadSeq.current += 1;
    actionEpoch.current += 1;
    busyRef.current = null;
    setOwner(null);
    setRows([]); setTotals(null); setBreakdown({}); setHasMore(false); setLoadingMore(false);
    setDisputeTarget(null); setDisputeReason(''); setConfirmedId(null); setActionError(''); setBusyId(null);
    setLoading(true); setLoadError('');
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true); setLoadError('');
    // 본인 지급만 — 사업장 관리자를 겸하는 계정에도 그 사업장 직원의 지급이 섞이지 않는다(RLS 는 그대로, 조건을 한 번 더).
    // 지금 로그인한 사람을 이 자리에서 다시 확인해 그 사람의 worker_id 로 읽는다
    try {
      const read = await workerAccount(supabase).begin();
      if (!read?.current() || seq !== loadSeq.current) return;
      if (!read.user) { router.replace('/'); return; }
      const page = await loadMyPaymentPage<PaymentRow>(supabase, PAYMENT_FIELDS, 0, LIST_PAGE, read);
      if (!read.current() || seq !== loadSeq.current) return;
      if (page.error) throw page.error;
      if (!page.userId) { router.replace('/'); return; }
      if (!page.workerId) {
        clearList();
        setLoading(false);
        return;
      }
      const sum = await loadMyPayTotals(supabase, page.workerId, undefined, read);
      if (!read.current() || seq !== loadSeq.current) return;
      setOwner({ userId: page.userId, workerId: page.workerId, read });
      setRows(page.rows);
      setTotals(sum);
      setBreakdown({});
      setHasMore(page.rows.length === LIST_PAGE);
      setLoading(false);
      void loadBreakdown(page.rows, page.workerId, seq, read);
    } catch {
      if (seq !== loadSeq.current) return;
      // 집계에 실패하면 일부만 더하거나 이전 금액을 보여 주지 않는다.
      clearList();
      setLoadError('지급 현황을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      setLoading(false);
    }
  }, [clearList, router]);

  async function loadMore() {
    // 버튼이 그려졌을 때의 목록·계정을 함께 사용한다. 이전 버튼의 콜백이 새 목록을 덮지 못하게 한다.
    if (!owner?.read.current() || loadingMore) return;
    const seq = loadSeq.current;
    const { read } = owner;
    setLoadingMore(true);
    try {
      if (!await read.check() || seq !== loadSeq.current) return;
      const page = await loadMyPaymentPage<PaymentRow>(supabase, PAYMENT_FIELDS, rows.length, LIST_PAGE, read);
      if (!read.current() || seq !== loadSeq.current) return;
      if (!isSamePaymentListOwner(owner, page)) {
        clearList();
        if (page.userId) void load(); else router.replace('/');
        return;
      }
      if (page.error) throw page.error;
      const seen = new Set(rows.map((row) => row.id));
      const merged = [...rows, ...page.rows.filter((row) => !seen.has(row.id))];
      setRows(merged);
      setHasMore(page.rows.length === LIST_PAGE);
      void loadBreakdown(merged, owner.workerId, seq, read);
    } catch {
      if (seq === loadSeq.current) setActionError('이전 지급 내역을 더 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (seq === loadSeq.current) setLoadingMore(false);
    }
  }

  useEffect(() => {
    const stop = watchWorkerAccount(supabase, clearList, load);
    void load();
    return () => { stop(); loadSeq.current++; actionEpoch.current++; };
  }, [clearList, load]);

  async function loadBreakdown(loaded: PaymentRow[], me: string, seq: number, read: WorkerRead) {
    const calcIds = [...new Set(loaded.map((row) => row.wage_calculation_id).filter((id): id is string => Boolean(id)))];
    const shiftIds = [...new Set(loaded.map((row) => row.shift_id).filter((id): id is string => Boolean(id)))];
    if (!calcIds.length) return;
    try {
      const [calcs, rates] = await Promise.all([
        workerQuery(read, supabase.from('wage_calculations').select('id,worked_minutes,overtime_premium,night_premium,holiday_premium').eq('worker_id', me).in('id', calcIds)),
        shiftIds.length ? workerQuery(read, supabase.from('shifts').select('id,hourly_wage').in('id', shiftIds)) : Promise.resolve({ data: [] as Array<{ id: string; hourly_wage: number | null }> }),
      ]);
      const calcMap = new Map(((calcs.data ?? []) as Array<{ id: string; worked_minutes: number; overtime_premium: number | null; night_premium: number | null; holiday_premium: number | null }>).map((row) => [row.id, row]));
      const rateMap = new Map(((rates.data ?? []) as Array<{ id: string; hourly_wage: number | null }>).map((row) => [row.id, row.hourly_wage]));
      const next: Record<string, { minutes: number; rate: number | null; extra: number }> = {};
      for (const row of loaded) {
        const calc = row.wage_calculation_id ? calcMap.get(row.wage_calculation_id) : undefined;
        if (!calc) continue;
        next[row.id] = {
          minutes: Number(calc.worked_minutes) || 0,
          rate: row.shift_id ? Number(rateMap.get(row.shift_id)) || null : null,
          extra: (Number(calc.overtime_premium) || 0) + (Number(calc.night_premium) || 0) + (Number(calc.holiday_premium) || 0),
        };
      }
      if (read.current() && seq === loadSeq.current) setBreakdown(next);
    } catch { /* 계산 근거를 못 읽어도 금액 카드는 그대로 보인다 */ }
  }

  async function act(id: string, action: 'confirm' | 'dispute', reason: string | null = null) {
    if (busyRef.current) return;
    if (action === 'dispute' && (!reason || reason.trim().length < 5)) return;
    const epoch = actionEpoch.current;
    busyRef.current = id;
    setBusyId(id); setActionError('');
    try {
      const { error: actionError } = await supabase.rpc('update_wage_payment_status', {
        p_instruction_id: id, p_action: action, p_payment_reference: null, p_dispute_reason: reason,
      });
      if (epoch !== actionEpoch.current) return;
      if (actionError) setActionError(actionError.message.replace(/^.*: /, ''));
      else {
        if(action==='confirm')setConfirmedId(id);
        await load();
      }
    } finally {
      if (busyRef.current === id) busyRef.current = null;
      if (epoch === actionEpoch.current) setBusyId((current) => (current === id ? null : current));
    }
  }

  // 지급 예정 = 검토 전·승인·이체 준비. 지급 완료는 '사업장 지급 통보'(paid)와 '내 입금 확인'(worker_confirmed) 두 칸으로 나눈다(구조 S3).
  // 목록 쪽수와 상관없이 본인 전체 — 서버 상태별 합계 그대로(paySplitSummary)

  // 지급 합계 칸(예정·통보·확인)은 글자가 커지면 한 줄에 하나씩 놓고 금액은 나누지 않는다.
  return <main className="min-h-screen bg-bg pb-20 [&>section.grid]:grid-cols-[repeat(auto-fit,minmax(min(100%,10em),1fr))] [&>section.grid_p]:overflow-x-auto [&>section.grid_p]:whitespace-nowrap">
    <header className="bg-white px-5 pt-12 pb-5">
      {/* 설치 앱엔 브라우저 뒤로가기가 없고, 알림으로 바로 열리면 앞 화면도 없다 — 상위 화면(내 근무)으로 */}
      <div className="mb-2">{staffFirst ? <BackButton href="/workplace" label="출퇴근" /> : <BackButton href="/applications" label="내 근무" />}</div>
      <p className="text-[13px] font-bold text-primary mb-1">사업장 직접 지급</p>
      <h1 className="text-[26px] font-extrabold text-ink">{staffFirst ? '급여' : '급여 지급 현황'}</h1>
      <p className="text-[13px] text-sub mt-2 leading-5">임금은 근무한 사업장이 내가 등록한 본인 명의 계좌로 직접 보내요.</p>
    </header>

    {/* 직원 연결이 없으면 아무것도 그리지 않는다 */}
    <StaffPayEstimate />
    {staffFirst && <h2 className="px-5 pt-6 text-[14px] font-extrabold text-ink">공고 근무 지급</h2>}

    {!loading && !loadError && (!staffFirst || rows.length > 0) && paySplitSummary(totals)}

    {/* 문의 안내는 지급 내역이 있을 때만 — '아래에서 확인 요청'이 가리킬 카드가 있어야 한다 */}
    {rows.length > 0 && <section className="mx-5 mb-5 rounded-2xl border border-line bg-white px-4 py-3" aria-label="지급 문의 안내">
      <p className="text-[13px] font-extrabold text-ink">지급 일정·금액 문의는 근무한 사업장에 해 주세요</p>
      <p className="mt-1 text-[13px] leading-5 text-sub">금액이나 입금에 문제가 있으면 아래 내역에서 확인 요청을 남길 수 있어요.</p>
    </section>}

    {actionError && <p role="alert" className="mx-5 mb-3 rounded-xl bg-red-50 px-4 py-3 text-[13px] font-bold text-red-600">{actionError}</p>}
    <section className={`px-5 ${staffFirst && rows.length === 0 ? 'pt-3' : ''}`}>
      {loading ? <div className="bg-white rounded-2xl p-8 text-center text-[13px] text-sub">지급 내역을 불러오는 중...</div>
      : loadError ? <div role="alert" className="bg-white rounded-2xl border border-red-200 p-8 text-center"><p className="font-bold text-red-600">지급 현황을 불러오지 못했어요</p><p className="text-[13px] text-sub mt-2">{loadError}</p><button type="button" onClick={() => void load()} className="mt-4 h-11 px-4 rounded-xl bg-ink text-white text-[13px] font-bold">다시 불러오기</button></div>
      : rows.length === 0 ? staffFirst ? <p className="rounded-2xl bg-white p-5 text-[13px] leading-5 text-sub">공고 근무로 받을 지급 내역은 없어요. 다른 사업장의 공고 근무를 마치면 그 지급 내역이 여기에 따로 보여요.</p> : <div className="bg-white rounded-2xl p-8 text-center"><p className="font-bold text-ink">아직 지급 내역이 없어요</p><p className="text-[13px] text-sub mt-2 leading-5">근무를 마치고 퇴근하기를 누르면, 사업장이 지급 내역을 만들어 여기에 보여 줘요.</p><Link href="/applications" className="mt-4 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-[13px] font-extrabold text-white">내 근무 보기</Link></div>
      : <div className="space-y-3">{rows.map((row) => {
        const shift = row.shifts; const stepKey = Object.prototype.hasOwnProperty.call(STATUS, row.status) ? row.status : 'draft'; const state = STATUS[stepKey]; const stepIcon = moneyStepIcon[stepKey]; // v2.2: 기호도 라벨과 같은 대체 키(모르는 상태 → 검토 전 '–')
        const applicationId = attendanceApplicationId(row.shift_attendances);
        return <article key={row.id} className="bg-white rounded-2xl p-4 shadow-card">
          <div className="flex items-start justify-between gap-3"><div><p className="text-[15px] font-extrabold text-ink">{shift?.facilities?.name ?? '채용 사업장'}</p><p className="text-[13px] text-sub mt-1">{kstDate(shift?.shift_date ? `${shift.shift_date}T12:00:00+09:00` : row.created_at)} · {shift?.start_time?.slice(0,5)}–{shift?.end_time?.slice(0,5)}</p></div><span className={`shrink-0 rounded-full px-2.5 py-1 text-[13px] font-bold ${state.style}`}>{stepIcon && <span aria-hidden className={moneyStepMark(stepIcon)}>{stepIcon}</span>}{state.label}</span></div>
          <div className="mt-4 rounded-xl bg-bg p-3 space-y-2 text-[14px] tabular-nums">{breakdown[row.id] && <div className="flex justify-between gap-3"><span className="text-sub">계산</span><span className="text-right text-ink">인정 {Math.floor(breakdown[row.id].minutes / 60)}시간{breakdown[row.id].minutes % 60 ? ` ${breakdown[row.id].minutes % 60}분` : ''}{breakdown[row.id].rate ? ` × 시급 ${breakdown[row.id].rate!.toLocaleString('ko-KR')}원` : ''}{breakdown[row.id].extra > 0 ? ` + 가산 ${won(breakdown[row.id].extra)}` : ''}</span></div>}<div className="flex justify-between"><span className="text-sub">세전 금액</span><b>{won(row.gross_amount)}</b></div><div className="flex justify-between"><span className="text-sub">공제</span><b>{row.deduction_status === 'unconfirmed' ? '사업장 확인 예정' : '사업장 확인'}</b></div><div className="flex justify-between border-t border-line pt-2"><span className="font-bold">{row.status === 'paid' || row.status === 'worker_confirmed' ? '지급액' : '지급 예정액'}</span><b className="text-ink">{won(row.net_amount)}</b></div>{row.due_date && <div className="flex justify-between"><span className="text-sub">지급 예정일</span><b>{row.due_date}</b></div>}</div>
          {row.status === 'paid' && <button disabled={busyId !== null} onClick={() => void act(row.id,'confirm')} className="mt-3 w-full h-11 rounded-xl bg-primary text-white text-[13px] font-extrabold disabled:opacity-50">입금 확인했어요</button>}
          {row.status==='worker_confirmed'&&confirmedId===row.id&&<p role="status" className="mt-3 rounded-xl bg-success-light px-3 py-3 text-center text-[13px] font-extrabold text-success">입금 확인을 마쳤어요.</p>}
          {['approved','exported','paid'].includes(row.status) && <button disabled={busyId !== null} onClick={() => { setDisputeTarget(row.id); setDisputeReason(''); }} className="mt-2 min-h-11 w-full py-2 text-[13px] font-bold text-sub disabled:opacity-50">금액·입금 문제 확인 요청</button>}
          {applicationId && <button type="button" onClick={() => router.push(`/chat/${applicationId}`)} className="mt-2 min-h-11 w-full py-2 text-[13px] font-bold text-primary">사업장 채팅 열기</button>}
          {row.dispute_reason && <p className="mt-2 rounded-lg bg-red-50 p-2 text-[13px] text-red-600">요청 내용: {row.dispute_reason}</p>}
        </article>;
      })}
      {hasMore && <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="min-h-11 w-full rounded-xl border border-line bg-white text-[13px] font-bold text-sub disabled:opacity-50">{loadingMore ? '불러오는 중...' : '이전 지급 내역 더 보기'}</button>}
      </div>}
    </section>
    <p className="px-5 mt-5 text-[13px] leading-relaxed text-sub">표시 금액은 사업장의 최종 공제 판단 전 예상액일 수 있어요. 잇닿은 임금을 받거나 대신 지급하지 않아요.</p>
  
    {/* 이의제기 바텀시트 — window.prompt 대체 */}
    {disputeTarget && (
      <>
        <div className="fixed inset-0 bg-black/40 z-40" onClick={() => busyId === null && setDisputeTarget(null)} />
        <div className="fixed bottom-0 inset-x-0 mx-auto max-w-app bg-white rounded-t-[24px] z-50 px-6 pt-5 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          <div className="w-10 h-1 bg-line rounded-full mx-auto mb-5" />
          <p className="text-[17px] font-bold text-ink">금액·입금 문제 확인 요청</p>
          <p className="text-[13px] text-sub mt-1 leading-5">급여 담당자가 확인할 내용을 5자 이상 적어 주세요.</p>
          <textarea
            value={disputeReason}
            onChange={(e) => setDisputeReason(e.target.value)}
            rows={3}
            placeholder="예: 7/18 야간 근무 시간이 실제와 달라요"
            className="mt-4 w-full rounded-xl border border-line px-4 py-3 text-[16px] outline-none focus:border-primary resize-none"
          />
          <div className="grid grid-cols-2 gap-2 mt-4">
            <button
              onClick={() => setDisputeTarget(null)}
              disabled={busyId !== null}
              className="h-12 rounded-xl border border-line text-[14px] font-bold text-sub"
            >
              닫기
            </button>
            <button
              onClick={async () => { await act(disputeTarget, 'dispute', disputeReason); setDisputeTarget(null); }}
              disabled={busyId !== null || disputeReason.trim().length < 5}
              className="h-12 rounded-xl bg-primary text-white text-[14px] font-extrabold disabled:opacity-50"
            >
              {busyId ? '접수 중...' : '확인 요청 보내기'}
            </button>
          </div>
        </div>
      </>
    )}
</main>;
}
