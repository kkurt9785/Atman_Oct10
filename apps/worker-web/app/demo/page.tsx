'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DEMO_LOGIN_ENABLED as ENABLED, MEDICAL_DEMOS, openDemoSession } from '@/lib/demo-session';
import { BrandMark, Wordmark } from '@/components/brand/BrandMark';
import { InstallAppButton } from '@/components/InstallAppButton';

// 병원·약국 워커 전용 시연 입구: itdot.co.kr/demo
// 긱워커 간편모드 시연은 /gig/demo 로 분리해, 첫 화면부터 두 모드가 섞여 보이지 않게 한다.
// 노출은 NEXT_PUBLIC_ENABLE_DEMO_LOGIN 으로만 막는다 (주소를 아는 사람만 온다).

export default function WorkerDemoPage() {
  const router = useRouter();
  const [loadingEmail, setLoadingEmail] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function start(email: string) {
    setError('');
    setLoadingEmail(email);
    try {
      router.replace(await openDemoSession({ email }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '시연 계정을 열지 못했어요.');
      setLoadingEmail(null);
    }
  }

  return (
    <main className="min-h-screen bg-white px-6 pb-10 pt-14">
      <div className="mx-auto max-w-md">
        <div className="flex items-center justify-between">
          <Wordmark size={20} />
          <span className="rounded-full bg-ink px-3 py-1 text-[10px] font-extrabold tracking-[0.08em] text-white">시연</span>
        </div>

        <div className="mt-10 flex flex-col items-center text-center">
          <BrandMark size={64} />
          <h1 className="mt-5 text-[26px] font-extrabold leading-tight tracking-[-0.8px] text-ink">잇닿 근무자 앱 시연</h1>
          <p className="mt-2 text-[14px] leading-6 text-sub">직군 하나를 고르면 그 시연 계정으로 바로 로그인돼요.<br />직군에 따라 홈과 하단 메뉴가 달라요.</p>
        </div>

        <div className="mt-6 rounded-2xl bg-bg px-4 py-3" aria-label="시연에서 눌러볼 것">
          <p className="text-[12px] font-extrabold text-ink">시연에서 이것만 눌러보세요</p>
          <ol className="mt-1.5 space-y-1 text-[12px] leading-5 text-sub">
            <li><b className="text-primary">①</b> 간호사·약국 전산·사무직은 홈 아래 <b className="text-ink">다른 근무도 찾아보기</b>를 펼치고, 간호조무사·약사는 하단 메뉴에서 바로 <b className="text-ink">근무 찾기</b>를 선택해요. 공고의 지원하기를 누르면 예상 지급액이 보여요.</li>
            <li><b className="text-primary">②</b> 공고 근무가 확정됐다면 내 근무의 지원 내역을 펼쳐 <b className="text-ink">확정 근무 → 사업장 채팅</b>을 열어 보세요.</li>
            <li><b className="text-primary">③</b> 근무 일정과 출퇴근 상태에 따라 출근하기·퇴근하기 버튼이 보여요. 가로 버튼은 한 번 누르고 원형 버튼은 1초 길게 눌러요. 화면의 시간·인증 안내를 확인하세요.</li>
          </ol>
          <p className="mt-2 text-[12px] leading-5 text-sub">여러 사람이 함께 쓰는 공용 시연이에요. 실제 개인정보는 입력하지 마세요.</p>
          <Link href="/worker-intro#demo" className="mt-1 inline-flex min-h-11 items-center text-[12px] font-bold text-primary">먼저 1분 영상으로 보기 →</Link>
        </div>

        <p className="mt-6 text-[12px] font-extrabold tracking-[0.08em] text-primary">근무 찾기 · 직군을 골라 시작</p>
        <div className="mt-2 flex flex-col gap-2">
          {MEDICAL_DEMOS.map((demo) => (
            <button key={demo.email} type="button" onClick={() => void start(demo.email)} disabled={!ENABLED || Boolean(loadingEmail)} className="flex items-center justify-between rounded-2xl bg-bg px-4 py-4 text-left active:opacity-80 disabled:opacity-60">
              <span className="flex flex-col gap-0.5"><b className="text-[15px] text-ink">{demo.role}</b><span className="text-[12px] text-sub">{demo.detail}</span></span>
              <span className="shrink-0 text-[13px] font-extrabold text-primary">{loadingEmail === demo.email ? '여는 중...' : '시작 →'}</span>
            </button>
          ))}
        </div>

        <p className="mt-6 text-[12px] font-extrabold tracking-[0.08em] text-primary">초대 근무</p>
        <Link href="/gig/demo" className="mt-2 flex items-center justify-between rounded-2xl bg-bg px-4 py-4 text-left active:opacity-80">
          <span className="flex flex-col gap-0.5"><b className="text-[15px] text-ink">초대받은 단기 근무자</b><span className="text-[12px] text-sub">초대 수락 → 출근하기 → 지급 확인</span></span>
          <span className="shrink-0 text-[13px] font-extrabold text-primary">시작 →</span>
        </Link>

        <section className="mt-3 rounded-2xl bg-primary/5 p-4">
          <p className="text-[13px] font-extrabold text-ink">시연 후에도 계속 사용하려면</p>
          <p className="mt-1 text-[11px] leading-4 text-sub">근무 찾기와 초대 근무 모두 잇닿 근무자 앱 하나로 써요.</p>
          <div className="mt-3"><InstallAppButton label="잇닿 근무자 앱 설치" /></div>
        </section>

        {!ENABLED && <p className="mt-4 rounded-2xl bg-bg p-4 text-center text-[13px] text-sub">지금은 시연을 열 수 없어요.</p>}
        {error && <p role="alert" className="mt-3 text-center text-[12px] font-bold text-red-600">{error}</p>}
        <Link href="/" className="mt-4 flex min-h-11 items-center justify-center text-[13px] font-bold text-tertiary">일반 로그인으로 가기</Link>
      </div>
    </main>
  );
}
