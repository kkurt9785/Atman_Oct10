'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { AuthGuard } from './AuthGuard';
import { TextSizeToggle } from './TextSizeToggle';
import { BottomNav } from './BottomNav';
import { FacilitySwitcher, type SwitcherFacility } from './FacilitySwitcher';
import { FacilityModeGuard } from './FacilityModeGuard';
import { Wordmark } from './BrandMark';
import { AdminDemoBar } from './AdminDemoBar';
import { supabase } from '@/lib/supabase-browser';
import { forgetThisDevicePush } from '@/lib/push-subscribe';
import type { FacilityMode } from '@/lib/facility-mode';

const PUBLIC_PREFIX = ['/login', '/auth/', '/setup/'];
const FULLSCREEN_PREFIX = ['/checkin', '/chats/'];

// facilityMode: 현재 사업장이 병원·약국(medical)인지 긱워커 근무지(gig)인지. 서버 레이아웃이 계산한다.
// 사업장 전환기가 router.refresh() 를 부르면 레이아웃이 다시 렌더되어 탭·가드가 함께 바뀐다.
export function Shell({ children, facilityMode, gigBetaLocked = false, initialFacility, canPay = true }: { children: React.ReactNode; facilityMode: FacilityMode | null; gigBetaLocked?: boolean; initialFacility?:SwitcherFacility|null; canPay?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const isPublic = pathname === '/privacy' || pathname === '/terms' || pathname === '/demo' || pathname === '/demo/dental' || PUBLIC_PREFIX.some((p) => pathname.startsWith(p));
  const isFullscreen = FULLSCREEN_PREFIX.some((p) => pathname.startsWith(p));

  // PWA: 설치 가능 조건 충족을 위해 앱 로드 시 SW 등록
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  async function handleLogout() {
    await forgetThisDevicePush();
    await fetch('/api/admin-session', { method: 'DELETE' }).catch(() => undefined);
    const {data}=await supabase.auth.getSession();
    await supabase.auth.signOut(data.session?.user.email?.endsWith('@demo.atman.co.kr')?{scope:'local'}:undefined);
    router.replace('/login');
  }
  if (isPublic) {
    return (
      <div className="mx-auto max-w-app min-h-screen bg-bg">
        {children}
      </div>
    );
  }

  if (isFullscreen) {
    // /checkin 은 카메라 화면이라 전폭, 채팅 상세는 다른 화면과 같은 앱 폭으로(PC에서 1440px로 퍼지던 문제)
    const keepAppWidth = pathname.startsWith('/chats/');
    return <AuthGuard><FacilityModeGuard mode={facilityMode} gigBetaLocked={gigBetaLocked} />{keepAppWidth ? <div className="mx-auto min-h-screen max-w-app bg-bg">{children}</div> : children}</AuthGuard>;
  }

  return (
    <AuthGuard>
      <FacilityModeGuard mode={facilityMode} gigBetaLocked={gigBetaLocked} />
      <div className={`mx-auto min-h-screen bg-bg pb-[calc(var(--bottom-nav-height)+2rem+env(safe-area-inset-bottom))] ${facilityMode==='gig'?'max-w-5xl':'max-w-app'}`}>
        <header className="sticky top-0 z-10 flex h-16 items-center gap-2 bg-bg/90 px-4 backdrop-blur">
          <span className="shrink-0 whitespace-nowrap"><Wordmark size={17} suffix={null} /></span>
          <FacilitySwitcher initialFacility={initialFacility}/>
          <span className="hidden sm:block"><TextSizeToggle /></span>
          <Link href="/notifications" aria-label="알림" title="알림" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-sub active:bg-surface"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></Link>
          <button
            onClick={handleLogout}
            aria-label="로그아웃"
            title="로그아웃"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-sub active:bg-surface"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4" />
              <path d="m15 8 4 4-4 4M9 12h10" />
            </svg>
          </button>
        </header>
        {children}
        <AdminDemoBar isGig={facilityMode === 'gig'} />
        <BottomNav mode={facilityMode} canPay={canPay} />
      </div>
    </AuthGuard>
  );
}
