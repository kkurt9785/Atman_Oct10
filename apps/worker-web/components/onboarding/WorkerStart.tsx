'use client';

import Link from 'next/link';
import { useState } from 'react';
import { KakaoGlyph, startKakaoLogin } from '@/lib/kakao-login';

export function WorkerStart({ dark = false }: { dark?: boolean }) {
  const [loading, setLoading] = useState(false);
  function start() {
    setLoading(true);
    startKakaoLogin();
  }

  return (
    <div className={dark ? 'mt-4' : 'mt-7'}>
      <p className={`mb-3 text-center text-[13px] leading-relaxed [word-break:keep-all] ${dark ? 'text-white' : 'text-sub'}`}>
        계속 진행하면 <Link href="/legal/terms" className="underline">이용약관</Link> 및 <Link href="/legal/privacy" className="underline">개인정보처리방침</Link>에 동의하게 돼요.
        <br />근무 초대를 받았다면 가입 후 초대 링크를 다시 열어 주세요.
      </p>
      <div className={dark ? 'grid gap-2' : 'grid grid-cols-2 gap-2'}>
        <button type="button" onClick={start} disabled={loading}
          className="flex min-h-12 items-center justify-center gap-1 rounded-btn bg-kakao px-1 py-2 text-center text-[15px] font-extrabold text-ink [word-break:keep-all] disabled:opacity-60">
          <KakaoGlyph />{loading ? '연결 중…' : '카카오로 시작하기'}
        </button>
        <Link href="/demo" className={`flex min-h-12 items-center justify-center rounded-btn py-2 text-center text-[15px] font-extrabold ${dark ? 'bg-white/10 text-white' : 'border border-primary/30 bg-white text-primary'}`}>
          {dark ? '가입 없이 시연으로 둘러보기' : '시연 먼저 보기'}
        </Link>
      </div>
    </div>
  );
}
