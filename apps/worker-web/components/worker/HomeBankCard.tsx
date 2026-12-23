'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDemoSession } from '@/lib/demo-session';
import { BankAccount, type BankAccountValue } from '@/components/onboarding/BankAccount';

// 급여 받을 계좌 — 근무가 확정됐는데 계좌가 없을 때만 홈에서 바로 받는다(2026-12-09, 계좌 등록 6 → 3: 은행 1 · 계좌번호 1 · 저장 1).
// 가입 때는 묻지 않는다 — 돈이 나가기 직전에 묻는 것이 맞다(사업장이 직접 지급, 국내외 조사 docs/review/2026-12-09-2/benchmark.md).
// 계좌를 바꾸는 길은 그대로 내 정보 › 지급 계좌(/settings/bank). 시연 계정은 계좌를 바꿀 수 없어 그리지 않는다.
export function HomeBankCard({ staffLinked = false }: { staffLinked?: boolean }) {
  const demo = useDemoSession();
  const [name, setName] = useState('');
  const [needed, setNeeded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  // 깎기 11(12/23): 확정된 공고 근무 없이 직원 연결만 있는 사람은 첫날 홈 맨 위가 큰 계좌 양식이었다 → 한 줄로 접고 문구를 직원에 맞춘다(저장·조건은 그대로)
  const [hasConfirmedShift, setHasConfirmedShift] = useState(false);

  useEffect(() => {
    if (demo !== false) return;
    let alive = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: worker } = await supabase.from('workers').select('id,name').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle();
      if (!worker?.id) return;
      // 개수(count) 대신 한 건을 읽는다 — 브라우저가 개수 헤더(Content-Range)를 못 읽는 환경에서도 같게 동작하도록
      const [{ data: bank }, { data: confirmed, error: confirmedError }] = await Promise.all([
        supabase.from('worker_bank_accounts').select('id').eq('is_primary', true).is('deleted_at', null).maybeSingle(),
        supabase.from('shift_applications').select('id').eq('worker_id', worker.id).in('status', ['accepted', 'completed']).limit(1),
      ]);
      if (!alive) return;
      setName(worker.name ?? '');
      // 확정 근무를 못 읽었으면(오류) 지금처럼 펼친 칸을 보인다 — 0건을 확인했을 때만 접는다
      setHasConfirmedShift(Boolean(confirmedError) || (confirmed?.length ?? 0) > 0);
      // 확정된 공고 근무가 있거나, 사업장 직원으로 연결돼 있는데(월급도 이 계좌로) 계좌가 없을 때
      setNeeded(!bank && ((confirmed?.length ?? 0) > 0 || staffLinked));
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [demo, staffLinked]);

  async function save(value: BankAccountValue) {
    setSaving(true); setError('');
    const { error: saveError } = await supabase.rpc('upsert_my_bank_account', {
      p_bank_code: value.bankCode, p_bank_name: value.bankName,
      p_account_number: value.accountNumber, p_account_holder_name: name,
    });
    setSaving(false);
    if (saveError) { setError(saveError.message.replace(/^.*?: /, '') || '계좌를 저장하지 못했어요.'); return; }
    setSaved(true);
  }

  if (saved) return <p role="status" className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-[13px] font-extrabold text-emerald-700">급여 받을 계좌를 등록했어요 ✓ <span className="font-medium text-emerald-800">내 정보 › 지급 계좌에서 바꿀 수 있어요.</span></p>;
  if (!needed) return null;
  const form = <div className="mt-3"><BankAccount compact onNext={(value) => void save(value)} submitting={saving} submitError={error} /></div>;
  if (staffLinked && !hasConfirmedShift) return <details data-home-bank-staff aria-label="급여 받을 계좌" className="group mt-4 rounded-2xl border border-line bg-white">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
      <span className="min-w-0"><b className="block text-[14px] font-extrabold text-ink">급여 받을 계좌 등록</b><span className="mt-0.5 block text-[13px] leading-5 text-sub">눌러서 은행과 계좌번호를 넣어요.</span></span>
      <span className="shrink-0 text-[13px] font-bold text-primary group-open:hidden">등록 ›</span><span className="hidden shrink-0 text-[13px] font-bold text-sub group-open:inline">접기</span>
    </summary>
    <div className="border-t border-line px-4 pb-4"><p className="mt-3 text-[13px] leading-5 text-sub">예금주는 가입한 이름({name || '본인'})이어야 해요.</p>{form}</div>
  </details>;
  return <section aria-label="급여 받을 계좌" className="mt-4 rounded-2xl border border-amber-200 bg-white p-4">
    <h2 className="text-base font-extrabold">급여 받을 계좌를 등록해 주세요</h2>
    <p className="mt-1 text-[13px] leading-5 text-sub">확정된 근무가 있어요. 근무를 마치면 사업장이 이 계좌로 급여를 보내요. 예금주는 가입한 이름({name || '본인'})이어야 해요.</p>
    {form}
  </section>;
}
