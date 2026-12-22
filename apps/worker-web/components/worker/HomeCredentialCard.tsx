'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useDemoSession } from '@/lib/demo-session';
import { dateKST } from '@/lib/date';
import { tone } from '@/brand-palette';
import { findExpiringCredentials, expiringCredentialText, type ExpiringCredential, type MyCredential } from '@/lib/credential-expiry';

// 내 서류 끝나는 날(고리 3차 ④): 사업장은 '30일 내 만료'를 보는데 근무자는 몰랐다 → 30일 안에 끝나는 서류가 있을 때만 홈에 한 줄.
// 누르면 기존 서류 올리기 화면(내 프로필 카드)으로 간다. 본인 서류만 읽는다(RLS credentials_select_own). 시연 계정은 그리지 않는다.
// 30일·7일 전 푸시 알림은 다음 판(예약 발송·DB 필요).
export function HomeCredentialCard() {
  const demo = useDemoSession();
  const [items, setItems] = useState<ExpiringCredential[]>([]);

  useEffect(() => {
    if (demo !== false) { setItems([]); return; }
    let alive = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: worker } = await supabase.from('workers').select('id').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle();
      if (!worker?.id) return;
      const { data } = await supabase.from('worker_credentials')
        .select('credential_type,expires_at,verification_status')
        .eq('worker_id', worker.id)
        .in('verification_status', ['approved', 'expired']);
      if (!alive) return;
      setItems(findExpiringCredentials((data ?? []) as MyCredential[], dateKST()));
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [demo]);

  if (!items.length) return null;
  const first = items[0];
  return <section aria-label="내 서류 끝나는 날" className="mt-4">
    <Link href="/settings/profile" data-home-credential={first.type} className={`flex min-h-11 items-center justify-between gap-3 rounded-2xl px-4 py-3 ${tone.warning}`}>
      <span className="text-[13px] font-bold leading-5">
        {expiringCredentialText(first)}
        {items.length > 1 && <span className="block font-medium">다른 서류 {items.length - 1}건도 곧 끝나요</span>}
      </span>
      <span className="shrink-0 text-[13px] font-extrabold">새로 올리기 →</span>
    </Link>
  </section>;
}
