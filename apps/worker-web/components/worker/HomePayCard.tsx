'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { paymentDueDates } from '@/lib/payment-due-dates';
import { supabase } from '@/lib/supabase';

// 받을 돈을 홈 맨 위 가까이에 — 접힌 '지원·근무 상세 내역'과 '급여 지급 현황 →'을 지나지 않는다(2026-12-09, 지급 확인 3 → 1).
// 사업장이 지급 완료로 바꾼 건은 여기서 바로 '내 계좌 입금 확인'(한 번). 금액 문의·확인 요청·계산 근거는 지급 현황(/earnings)에 그대로 있다.
// 받을 돈이 없으면 아무것도 그리지 않는다.
type Row = {
  id: string;
  net_amount: number;
  due_date: string | null;
  status: string;
  shifts: { shift_date: string; facilities: { name: string } | null } | null;
};
const UPCOMING = ['draft', 'approved', 'exported'];
const SHOWN = 2;

function won(value: number) { return `₩${Math.round(value).toLocaleString('ko-KR')}`; }
function shortDate(value: string) { return `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`; }

export function HomePayCard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: queryError } = await supabase
      .from('wage_payment_instructions')
      .select('id,net_amount,due_date,status,shifts(shift_date,facilities(name))')
      .in('status', [...UPCOMING, 'paid'])
      .order('created_at', { ascending: false })
      .limit(50);
    // 못 읽으면 홈에서는 조용히 감춘다 — 지급 현황 화면이 오류와 다시 시도를 보여 준다
    if (!queryError) setRows((data ?? []) as unknown as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function confirm(id: string) {
    if (busyId) return;
    setBusyId(id); setError(''); setConfirmed(false);
    const { error: actionError } = await supabase.rpc('update_wage_payment_status', { p_instruction_id: id, p_action: 'confirm', p_payment_reference: null, p_dispute_reason: null });
    if (actionError) setError(actionError.message.replace(/^.*: /, ''));
    else { setConfirmed(true); setRows((current) => current.filter((row) => row.id !== id)); }
    setBusyId(null);
  }

  const paid = rows.filter((row) => row.status === 'paid');
  const upcoming = rows.filter((row) => UPCOMING.includes(row.status));
  const upcomingSum = upcoming.reduce((sum, row) => sum + row.net_amount, 0);
  const { overdue, nextDue } = paymentDueDates(upcoming);
  if (!paid.length && !upcoming.length && !confirmed && !error) return null;

  return <section aria-label="받을 돈" className="mt-4 rounded-2xl border border-line bg-white p-4">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-base font-extrabold">받을 돈</h2>
      <Link href="/earnings" className="-mr-1 flex min-h-11 items-center px-1 text-sm font-bold text-primary">지급 현황 →</Link>
    </div>
    {upcoming.length > 0 && <p className="text-sm text-sub">
      지급 예정 <b className="text-ink">{won(upcomingSum)}</b> · {upcoming.length}건
      {overdue && <span className="whitespace-nowrap"> · 예정일 지남 {shortDate(overdue)}</span>}
      {nextDue && <span className="whitespace-nowrap"> · 다음 지급일 {shortDate(nextDue)}</span>}
    </p>}
    {paid.slice(0, SHOWN).map((row) => <div key={row.id} className="mt-3 rounded-xl bg-bg p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-bold leading-normal">{row.shifts?.facilities?.name ?? '근무한 사업장'}{row.shifts?.shift_date ? ` · ${shortDate(row.shifts.shift_date)} 근무` : ''}</p>
        <p className="shrink-0 text-base font-extrabold leading-normal">{won(row.net_amount)}</p>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-sub">사업장이 보냈다고 알려 왔어요. 계좌에 들어왔으면 눌러 주세요.</p>
      <button type="button" disabled={busyId !== null} onClick={() => void confirm(row.id)} className="mt-2 min-h-11 w-full rounded-xl bg-primary text-[14px] font-extrabold text-white disabled:opacity-50">{busyId === row.id ? '확인 중…' : '내 계좌 입금 확인'}</button>
    </div>)}
    {paid.length > SHOWN && <Link href="/earnings" className="mt-2 flex min-h-11 items-center text-sm font-bold text-primary">입금 확인할 건 {paid.length - SHOWN}건 더 →</Link>}
    {paid.length > 0 && <p className="mt-2 text-xs leading-relaxed text-sub">금액이 다르거나 아직 안 들어왔으면 지급 현황에서 확인 요청을 남겨 주세요.</p>}
    {confirmed && <p role="status" className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-[13px] font-extrabold text-green-700">입금 확인을 마쳤어요.</p>}
    {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-[12px] font-bold text-red-600">{error}</p>}
  </section>;
}
