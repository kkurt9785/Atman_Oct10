'use client';

import { Fragment, useEffect, useSyncExternalStore } from 'react';
import { workerAccount } from '@/lib/worker-account';
import { supabase } from '@/lib/supabase';
import { usePathname } from 'next/navigation';
import { WorkerNav } from './WorkerNav';
import { InstallBanner } from './InstallBanner';
import { WorkerShellGuard } from './WorkerShellGuard';
import { isMedicalShellPath } from '@/lib/worker-mode';
import { trackPath } from '@/lib/nav-history';
import { useDemoSession } from '@/lib/demo-session';
import { DemoBar } from './DemoBar';
import { usePwaInstall } from '@/lib/pwa-install';
import { markPlayAppLaunch } from '@/lib/play-app';

// 시연 띠를 숨기는 경로 — 시연 입구 자체이거나, 화면 아래에 고정 버튼·카드가 있어 띠가 가리는 곳
const DEMO_BAR_HIDDEN = ['/demo', '/gig/demo', '/map', '/store', '/earnings', '/jobs', '/chat', '/onboarding', '/auth', '/account-deletion', '/settings/withdraw', '/safety'];
// 내 정보 화면은 맨 아래에 같은 가입 카드(DemoSignupCard)가 있어 띠를 겹쳐 띄우지 않는다
const DEMO_BAR_HIDDEN_EXACT = ['/settings', '/gig/settings'];

// 의료 워커 셸의 하단 탭이 붙는 경로. /gig 아래는 app/gig/layout.tsx 가 긱워커 셸(GigNav)을 따로 단다.
const NAV_PREFIXES = ['/home', '/shifts', '/map', '/applications', '/cover', '/workplace', '/workroom', '/earnings', '/store/credits', '/rewards', '/settings', '/notifications'];

export function ClientLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const account = workerAccount(supabase);
  const generation = useSyncExternalStore(account.subscribe, account.version, () => 0);
  // Capture install availability even before a role-specific button is mounted.
  usePwaInstall();

  // Play 앱(TWA) 안이면 이 탭에 표시를 남긴다 — 현금 리워드는 앱 안에서 숨긴다(lib/play-app.ts, 2026-12-22)
  useEffect(() => { markPlayAppLaunch(); }, []);
  // PWA: 설치 가능하려면 SW가 앱 로드 시점에 등록돼 있어야 함 (푸시 구독 시점 X)
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
  useEffect(() => { trackPath(path); }, [path]);
  const showNav = NAV_PREFIXES.some((prefix) => path.startsWith(prefix))
    && !path.startsWith('/workplace/qr') && !path.startsWith('/workplace/join') && path !== '/settings/withdraw';
  const guardMedical = isMedicalShellPath(path);
  const demo = useDemoSession();
  const gigNav = path.startsWith('/gig') && !path.startsWith('/gig/join') && !path.startsWith('/gig/demo');
  const showDemoBar = Boolean(demo) && !DEMO_BAR_HIDDEN.some((prefix) => path.startsWith(prefix)) && !DEMO_BAR_HIDDEN_EXACT.includes(path);
  return (
    // 개인 화면은 하위 카드·열린 입력창·셸 판정까지 계정과 함께 교체한다.
    <Fragment key={guardMedical || gigNav ? generation : 0}>
      {guardMedical && <WorkerShellGuard shell="medical" />}
      <div className={showNav ? 'pb-[calc(var(--bottom-nav-height)+8px+env(safe-area-inset-bottom))]' : ''}>
        {children}
        {showDemoBar && <div aria-hidden="true" className="h-[max(5rem,var(--demo-bar,0px))]" />}
      </div>
      {showNav && demo === false && <InstallBanner />}
      {showDemoBar && demo && <DemoBar kind={demo} aboveNav={showNav || gigNav} />}
      {showNav && <WorkerNav />}
    </Fragment>
  );
}
