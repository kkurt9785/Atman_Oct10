'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { workerAccount, watchWorkerAccount, workerQuery } from '@/lib/worker-account';
import { getMyWorkerId, loadMyPayTotals, type MyPayTotals } from '@/lib/my-pay';
import { supabase } from '@/lib/supabase';

// 받을 돈을 홈 맨 위 가까이에 — 접힌 '지원·근무 상세 내역'과 '급여 지급 현황 →'을 지나지 않는다(2026-12-09, 지급 확인 3 → 1).
// 사업장이 지급 완료로 바꾼 건은 여기서 바로 '입금 확인했어요'(한 번). 금액 문의·확인 요청·계산 근거는 지급 현황(/earnings)에 그대로 있다.
// 받을 돈이 없으면 아무것도 그리지 않는다.
// 합계·건수·지급일은 본인 지급 전체의 서버 집계(2026-12-21, 2판 01) — 예전엔 본인 조건 없이 최근 50건만 받아 더해
// 관리자 겸직자에게 남의 지급이 섞이고 51건째부터 예정액이 빠졌다. 아래 목록은 본인의 입금 확인할 건(paid) 최근 2건만 읽는다.
type Row = {
  id: string;
  net_amount: number;
  status: string;
  shifts: { shift_date: string; facilities: { name: string } | null } | null;
};
const SHOWN = 2;

function won(value: number) { return `${Math.round(value).toLocaleString('ko-KR')}원`; }
function shortDate(value: string) { return `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`; }

export function HomePayCard() {
  const [totals, setTotals] = useState<MyPayTotals | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');

  const sequence = useRef(0);
  const accountEpoch = useRef(0);
  const busyRef = useRef<string | null>(null);
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const read = await workerAccount(supabase).begin();
      if (!read?.current() || seq !== sequence.current) return;
      const workerId = read.user ? await getMyWorkerId(supabase, read.user.id, read) : null;
      if (!read.current() || seq !== sequence.current) return;
      if (!workerId) { setTotals(null); setRows([]); return; }
      const [sum, list] = await Promise.all([
        loadMyPayTotals(supabase, workerId, undefined, read),
        workerQuery(read, supabase.from('wage_payment_instructions')
          .select('id,net_amount,status,shifts(shift_date,facilities(name))')
          .eq('worker_id', workerId).eq('status', 'paid')
          .order('created_at', { ascending: false })
          .limit(SHOWN)),
      ]);
      if (!read.current() || seq !== sequence.current) return;
      setTotals(sum);
      // 목록만 못 읽으면 합계·건수와 지급 현황 링크는 그대로 둔다
      setRows(list.error ? [] : (list.data ?? []) as unknown as Row[]);
    } catch {
      if (seq !== sequence.current) return;
      // 못 읽으면 홈에서는 조용히 감춘다 — 지급 현황 화면이 오류와 다시 시도를 보여 준다
      setTotals(null); setRows([]);
    }
  }, []);
  useEffect(() => {
    const stop = watchWorkerAccount(supabase, () => {
      sequence.current++;
      accountEpoch.current++;
      busyRef.current = null;
      setTotals(null); setRows([]); setConfirmed(false); setBusyId(null); setError('');
    }, load);
    void load();
    return () => { stop(); sequence.current++; accountEpoch.current++; };
  }, [load]);

  async function confirm(id: string) {
    if (busyRef.current) return;
    const epoch = accountEpoch.current;
    busyRef.current = id;
    setBusyId(id); setError(''); setConfirmed(false);
    try {
      const { error: actionError } = await supabase.rpc('update_wage_payment_status', { p_instruction_id: id, p_action: 'confirm', p_payment_reference: null, p_dispute_reason: null });
      if (epoch !== accountEpoch.current) return;
      if (actionError) setError(actionError.message.replace(/^.*: /, ''));
      else { setConfirmed(true); setRows((current) => current.filter((row) => row.id !== id)); await load(); }
    } finally {
      if (busyRef.current === id) busyRef.current = null;
      if (epoch === accountEpoch.current) setBusyId((current) => (current === id ? null : current));
    }
  }

  const upcomingCount = totals?.upcomingCount ?? 0;
  const awaitingCount = totals?.awaitingConfirmCount ?? 0;
  if (!awaitingCount && !upcomingCount && !confirmed && !error) return null;

  return <section aria-label="받을 돈" className="mt-4 rounded-2xl border border-line bg-white p-4">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-base font-extrabold">받을 돈</h2>
      <Link href="/earnings" className="-mr-1 flex min-h-11 items-center px-1 text-sm font-bold text-primary">지급 현황 →</Link>
    </div>
    {totals && upcomingCount > 0 && <p className="text-sm text-sub">
      지급 예정 <b className="text-ink">{won(totals.upcomingAmount)}</b> · {upcomingCount}건
      {totals.overdue && <span className="whitespace-nowrap"> · 예정일 지남 {shortDate(totals.overdue)}</span>}
      {totals.nextDue && <span className="whitespace-nowrap"> · 다음 지급일 {shortDate(totals.nextDue)}</span>}
    </p>}
    {rows.slice(0, SHOWN).map((row) => <div key={row.id} className="mt-3 rounded-xl bg-bg p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-bold leading-normal">{row.shifts?.facilities?.name ?? '근무한 사업장'}{row.shifts?.shift_date ? ` · ${shortDate(row.shifts.shift_date)} 근무` : ''}</p>
        <p className="shrink-0 text-base font-extrabold leading-normal">{won(row.net_amount)}</p>
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-sub">사업장이 보냈다고 알려 왔어요. 계좌에 들어왔으면 눌러 주세요.</p>
      <button type="button" disabled={busyId !== null} onClick={() => void confirm(row.id)} className="mt-2 min-h-11 w-full rounded-xl bg-primary text-[14px] font-extrabold text-white disabled:opacity-50">{busyId === row.id ? '확인 중…' : '입금 확인했어요'}</button>
    </div>)}
    {awaitingCount > rows.length && <Link href="/earnings" className="mt-2 flex min-h-11 items-center text-sm font-bold text-primary">입금 확인할 건 {awaitingCount - rows.length}건 더 →</Link>}
    {awaitingCount > 0 && <p className="mt-2 text-[13px] leading-relaxed text-sub">금액이 다르거나 아직 안 들어왔으면 지급 현황에서 확인 요청을 남겨 주세요.</p>}
    {confirmed && <p role="status" className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-[13px] font-extrabold text-green-700">입금 확인을 마쳤어요.</p>}
    {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-bold text-red-600">{error}</p>}
  </section>;
}
