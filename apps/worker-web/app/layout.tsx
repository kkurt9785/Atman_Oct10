import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ClientLayout } from '@/components/ClientLayout';

export const metadata: Metadata = {
  title: '잇닿 근무자 앱 — 일한 시간, 받을 금액까지 내 폰에서 바로',
  description: '일한 시간, 받을 금액까지 내 폰에서 바로. 출근하기·퇴근하기만 누르면 시간과 금액이 계산돼요. 근무자는 무료예요.',
  manifest: '/manifest.json',
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '잇닿 근무자',
  },
  // 링크 미리보기 기본값 — 첫 화면(/)·약관처럼 따로 정하지 않은 화면이 비어 보이지 않게(2026-12-08 QA3). /intro·/app 은 자기 것을 쓴다
  openGraph: {
    title: '잇닿 근무자 앱 — 일한 시간, 받을 금액까지 내 폰에서 바로',
    description: '출근하기·퇴근하기만 누르면 시간과 금액이 계산돼요. 근무자는 무료예요.',
    type: 'website',
    images: [{ url: 'https://itdot.co.kr/og/intro-worker.png', width: 1200, height: 630, alt: '일한 시간, 받을 금액까지 내 폰에서 바로' }],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#1C1250', // 기본색 A: 상단 띠·스플래시 = deep(TWA·manifest 와 같은 값)
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="bg-bg min-h-screen flex justify-center">
        {/* 가로 넘침은 막되 overflow-x: hidden 은 스크롤 상자를 만들어 안쪽 sticky(초대 수락 버튼·상점 머리글·대화 입력칸)가 화면에 붙지 않았다.
            clip 은 스크롤 상자를 만들지 않는다 — 지원하는 브라우저만 clip, 아니면 전처럼 hidden(2026-12-08 QA 후속) */}
        <div className="w-full max-w-app min-h-screen bg-white relative overflow-x-hidden supports-[overflow:clip]:overflow-x-clip">
          <ClientLayout>{children}</ClientLayout>
        </div>
      </body>
    </html>
  );
}
