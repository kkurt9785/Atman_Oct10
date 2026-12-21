'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDemoSession } from '@/lib/demo-session';
import { saveErrorMessage } from '@/lib/demo-save-notice';

// 면허 번호 — 내 정보에서 번호 한 칸으로 바로(2026-12-09, 면허 등록 5 → 3: 내 정보 1 · 번호 1 · 저장 1).
// 전에는 내 정보 → 프로필 카드 → 사진 칸 → 촬영/선택 → 저장(그리고 프로필의 경력·근무지까지 채워야 저장됐다).
// 사업장은 채용 전에 면허를 확인할 때 이 번호를 쓴다(보건복지부 기관조회는 번호와 본인 동의로 한다 — 동의는 조회하는 사업장이 받는다).
// 사진은 그대로 프로필 카드에서 올린다. 저장은 가입 때와 같은 RPC(set_my_license_number).
const LICENSED = ['rn', 'na', 'pharmacist'];

export function LicenseNumberRow({ role }: { role: string }) {
  const demo = useDemoSession();
  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!LICENSED.includes(role)) return;
    let alive = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from('workers').select('license_number').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle();
      if (alive) setCurrent((data?.license_number as string | null | undefined) ?? null);
    })().catch(() => { if (alive) setCurrent(null); });
    return () => { alive = false; };
  }, [role]);

  if (!LICENSED.includes(role)) return null;
  const masked = current ? `${'•'.repeat(Math.max(0, current.length - 4))}${current.slice(-4)}` : '';

  async function save() {
    if (saving || demo || value.trim().length < 4) return;
    setSaving(true); setMessage('');
    const { error } = await supabase.rpc('set_my_license_number', { p_number: value.trim() });
    setSaving(false);
    if (error) { setMessage(saveErrorMessage(error, '면허 번호를 저장하지 못했어요.', Boolean(demo))); return; }
    setCurrent(value.trim()); setValue(''); setMessage('저장했어요 ✓');
  }

  // data-license-row: 측정(worker-measure license)이 이 판인지 알아보는 표시
  return <section aria-label="면허 번호" data-license-row="1" className="mb-4 rounded-2xl bg-white p-5 shadow-sm">
    <div className="flex items-center justify-between gap-3">
      <p className="text-[15px] font-bold text-ink">면허 번호</p>
      <Link href="/settings/profile" className="inline-flex min-h-11 shrink-0 items-center text-[12px] font-bold text-primary">사진은 프로필에서 →</Link>
    </div>
    {current === undefined ? <p className="mt-1.5 text-[13px] text-tertiary">확인하고 있어요...</p>
      : current ? <p className="mt-1.5 text-[13px] text-sub">등록됨 · {masked}</p>
      : demo ? <p className="mt-1.5 text-[13px] text-sub">시연 계정에서는 면허 번호를 바꿀 수 없어요. 내 계정으로 가입하면 저장돼요.</p>
      : <>
        <p className="mt-1.5 text-[13px] leading-5 text-sub">번호를 넣어 두면 사업장이 채용 전에 면허를 확인할 때 바로 써요.</p>
        <div className="mt-3 flex gap-2">
          <label htmlFor="license-number-inline" className="sr-only">면허 번호</label>
          <input id="license-number-inline" inputMode="numeric" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value.slice(0, 30))} placeholder="면허 번호" className="h-11 min-w-0 flex-1 rounded-xl border border-line px-3 text-[15px]" />
          <button type="button" onClick={() => void save()} disabled={saving || value.trim().length < 4} className="h-11 shrink-0 rounded-xl bg-primary px-4 text-[14px] font-bold text-white disabled:opacity-40">{saving ? '저장 중' : '저장'}</button>
        </div>
      </>}
    {message && <p role={message.endsWith('✓') ? 'status' : 'alert'} className={`mt-2 text-[12px] font-bold ${message.endsWith('✓') ? 'text-emerald-700' : 'text-red-600'}`}>{message}</p>}
  </section>;
}
