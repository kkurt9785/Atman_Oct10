import './globals.css';
import type { ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import { Shell } from '@/components/Shell';
import { getShop } from '@/lib/db/shop';
import { getAdminContext } from '@/lib/admin-auth';
import { adminClient } from '@/lib/supabase';
import { getGigBetaStatus } from '@/lib/billing-gates';

// Admin pages depend on authenticated, facility-scoped data and must never be prerendered.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '잇닿 관리자 — 사업장 운영',
  description: '결원 대응부터 출퇴근·급여까지, 전화·엑셀 없이 버튼 몇 번으로 끝내요.',
  // 관리자 링크(로그인·시연)를 카톡으로 보내면 미리보기가 비어 있었다(2026-12-08 QA3) — /intro 사장님용과 같은 그림
  openGraph: {
    title: '잇닿 관리자 — 월말 근태·급여 정리, 엑셀 없이',
    description: '직원이 출근하기·퇴근하기만 누르면 월 근태와 지급 금액이 계산돼 있어요. 30일 무료, 채용 수수료는 0원이에요.',
    url: 'https://admin.itdot.co.kr/login',
    type: 'website',
    images: [{ url: 'https://itdot.co.kr/og/intro-owner.png', width: 1200, height: 630, alt: '월말 근태·급여 정리, 엑셀 없이' }],
  },
  manifest: '/manifest.json',
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '잇닿 관리자',
  },
};

export const viewport: Viewport = {
  themeColor: '#1C1250', // 기본색 A: 상단 띠 = deep(근무자 앱과 같은 규칙)
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

const noFlash = `try{if(localStorage.getItem('bigText')==='1')document.documentElement.classList.add('big-text')}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  // 현재 사업장의 모드(병원·약국 / 긱워커 근무지)를 한 번만 계산해 탭·가드에 내려준다. 로그인 전이면 null.
  const shop = await getShop().catch(() => null);
  const context = await getAdminContext().catch(()=>null);
  // 단기·행사 무료 베타 한 달이 지난 현장은 이용 현황·설정·지급 정리만 열어 둔다(FacilityModeGuard).
  const sb = shop?.mode === 'gig' && !shop.isDemo && context ? adminClient() : null;
  const gigBetaLocked = sb && context ? await getGigBetaStatus(sb, context.facilityId).then((s) => s.locked).catch(() => false) : false;
  return (
    <html lang="ko">
      <head><script dangerouslySetInnerHTML={{ __html: noFlash }} /></head>
      <body>
        <Shell facilityMode={shop?.mode ?? null} gigBetaLocked={gigBetaLocked} canPay={Boolean(context?.canViewPayroll && ['owner','operator','super'].includes(context.accessRole))} initialFacility={shop&&context?{id:context.facilityId,name:shop.name,facility_type:shop.facilityType,registration_source:shop.registrationSource,address_text:'',access_role:context.accessRole}:null}>{children}</Shell>
      </body>
    </html>
  );
}
