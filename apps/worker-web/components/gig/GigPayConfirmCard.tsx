'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { workerQuery, type WorkerRead } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';

// 사장님이 지급 완료로 바꾼 단기 근무 지급을 초대 근무 첫 화면(/gig)에서 바로 확인한다(2026-12-09, 단기 지급 확인 2 → 1).
// 전에는 하단 '근태·지급'으로 가야 했다. 명세·문의·지난 지급은 그대로 근태·지급(/gig/settlement)에 있다.
// 확인 결과는 사장님 지급 화면에 ✓/⚠ 로 보인다(confirm_my_gig_payout — 근태·지급 화면과 같은 RPC).
type Payout = { id: string; staff_id: string; net_amount: number | null; amount: number | null; period_start: string; period_end: string; paid_at: string | null };

function won(value: number) { return `₩${Math.round(value).toLocaleString('ko-KR')}`; }
function md(value: string) { return `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`; }

export function GigPayConfirmCard({ read, staffIds, facilityNameOf }: { read: WorkerRead; staffIds: string[]; facilityNameOf: (staffId: string) => string }) {
  const [rows, setRows] = useState<Payout[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const key = staffIds.join(',');

  useEffect(() => {
    if (!staffIds.length) return;
    let alive = true;
    setRows([]); setDone(''); setError('');
    void workerQuery(read, supabase.from('gig_payouts').select('id,staff_id,net_amount,amount,period_start,period_end,paid_at')
      .in('staff_id', staffIds).eq('status', 'paid').is('worker_confirm_status', null).order('paid_at', { ascending: false }).limit(20))
      .then(({ data, error: loadError }) => { if (alive && read.current() && !loadError) setRows((data ?? []) as Payout[]); })
      .catch(() => { /* 조회하지 못한 건은 표시하지 않는다. */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read]);

  async function confirm(item: Payout, received: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    const { error: rpcError } = await supabase.rpc('confirm_my_gig_payout', { p_payout_id: item.id, p_received: received });
    setBusy(false);
    if (rpcError) { setError(rpcError.message.replace(/^.*?: /, '') || '지금은 확인을 남기지 못했어요.'); return; }
    setRows((current) => current.filter((row) => row.id !== item.id));
    setDone(received ? '입금 확인을 남겼어요. 사장님 화면에 ✓ 로 보여요.' : '아직 안 들어왔다고 남겼어요. 사장님 화면에 ⚠ 로 보여요.');
  }

  const first = rows[0];
  if (!first && !done && !error) return null;
  const amount = first ? (first.net_amount ?? first.amount ?? 0) : 0;
  return <section aria-label="입금 확인" className="mt-3 rounded-3xl bg-white p-5 shadow-sm">
    {first && <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="text-[12px] font-extrabold text-primary">입금 확인</p><p className="mt-1 break-words text-[15px] font-extrabold text-ink">{facilityNameOf(first.staff_id) || '근무지'} · {md(first.period_start)}{first.period_end !== first.period_start ? `–${md(first.period_end)}` : ''} 근무</p></div>
        <p className="shrink-0 text-[18px] font-extrabold text-ink">{won(amount)}</p>
      </div>
      <p className="mt-1 text-[12px] leading-5 text-sub">사장님이 보냈다고 알려 왔어요. 계좌를 확인하고 눌러 주세요.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={() => void confirm(first, false)} className="h-11 rounded-xl border border-line text-[13px] font-bold text-sub disabled:opacity-50">아직 안 들어왔어요</button>
        <button type="button" disabled={busy} onClick={() => void confirm(first, true)} className="h-11 rounded-xl bg-primary text-[13px] font-extrabold text-white disabled:opacity-50">입금 확인했어요</button>
      </div>
      <Link href="/gig/settlement" className="mt-2 flex min-h-11 items-center text-[12px] font-bold text-primary">{rows.length > 1 ? `확인할 지급 ${rows.length - 1}건 더 · 명세 보기 →` : '명세 보기 →'}</Link>
    </>}
    {done && <p role="status" className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-[13px] font-bold text-emerald-700">{done}</p>}
    {error && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[12px] font-bold text-red-600">{error}</p>}
  </section>;
}
