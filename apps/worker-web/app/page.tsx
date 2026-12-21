'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { getSignedInUser } from '@/lib/auth-user';
import { loadWorkerShellContext, rememberWorkerShell, WORKER_SHELL_HOME } from '@/lib/worker-mode';
import { Wordmark } from '@/components/brand/BrandMark';
import { KakaoGlyph, startKakaoLogin } from '@/lib/kakao-login';
import { DEMO_LOGIN_ENABLED, MEDICAL_DEMOS, openDemoSession } from '@/lib/demo-session';
import { InviteLinkPaste } from '@/components/invite/InviteLinkPaste';
import { BusinessInfo } from '@/components/legal/BusinessInfo';

// 첫 화면은 가입 버튼 하나. 두 쓰임새(공고 근무 = 병원·약국 직군, 초대 근무 = 단기·행사 근무) 카드는 누르면 그 시연이 바로 열린다.
// 시연 로그인이 꺼진 배포에서는 카드가 설명만 남는다.

function RootInner() {
  const router = useRouter();
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    async function route() {
      const user = await getSignedInUser();
      if (!user) {
        // 카카오톡 안에서 시연을 끝내고 바깥 브라우저로 넘어오면 ?start=1 — 시작 화면을 한 번 더 누르지 않게 바로 로그인
        if (new URLSearchParams(window.location.search).get('start') === '1') {
          window.history.replaceState(null, '', '/');
          rememberWorkerShell('medical');
          startKakaoLogin();
          return;
        }
        setSignedOut(true);
        return;
      }
      const [{ data: profile }, context] = await Promise.all([
        supabase.from('profiles').select('onboarding_done').single(),
        loadWorkerShellContext(user).catch(() => null),
      ]);
      if (profile?.onboarding_done) {
        // 긱 근무지만 있으면 /gig, 의료 쪽만 있으면 /home, 둘 다면 마지막에 쓴 셸 — 규칙은 lib/worker-mode.ts 하나에 있다
        router.replace(WORKER_SHELL_HOME[context?.shell ?? 'medical']);
      } else {
        router.replace('/onboarding?step=terms');
      }
    }
    route();
  }, [router]);

  const [demoLoading, setDemoLoading] = useState<string | null>(null);
  const [demoError, setDemoError] = useState('');

  async function tryDemo(target: { email: string } | 'gig') {
    setDemoError('');
    setDemoLoading(target === 'gig' ? 'gig' : target.email);
    try {
      router.replace(await openDemoSession(target));
    } catch (caught) {
      setDemoError(caught instanceof Error ? caught.message : '시연을 열지 못했어요.');
      setDemoLoading(null);
    }
  }

  // 로그인 뒤 어느 화면으로 갈지는 데이터가 정한다(초대 근무만 있으면 초대 근무, 아니면 공고 근무)
  function startLogin() {
    rememberWorkerShell('medical');
    startKakaoLogin();
  }

  if (!signedOut) return <WorkerEntrySkeleton />;

  return <main className="min-h-screen bg-white px-5 pb-5 pt-[max(20px,env(safe-area-inset-top))] [@media(max-height:700px)]:pb-4 [@media(max-height:700px)]:pt-[max(16px,env(safe-area-inset-top))]">
    <div className="mx-auto flex min-h-[calc(100vh-64px)] max-w-md flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Wordmark size={25} />
        <p className="text-sm font-bold text-primary">근무자는 무료예요.</p>
      </div>
      {/* 2026-12-07 사용자 결정: 공개 공고가 쌓이기 전까지는 첫날부터 맞는 말로. 옛 제목 '내가 일 찾는 시대는 끝. 한 번 등록으로 원하는 일은 바로'(10/05)는 공고가 쌓이면 되돌린다. */}
      <h1 className="mt-2 text-[25px] font-extrabold leading-[1.3] tracking-[-0.8px] text-ink">일한 시간, 받을 금액까지<br />내 폰에서 바로</h1>

      {/* 두 쓰임새는 같은 앱의 기능이다 — 고르게 하지 않고, 눌러서 써 보게 한다 */}
      <ul className="mt-3 space-y-2" aria-label="잇닿 근무자 앱으로 할 수 있는 일">
        <li className="rounded-2xl bg-bg">
          <FeatureCard icon={SEARCH_ICON} title="공고 근무" tag="병원·의원·약국 직군" desc="직군과 지역에 맞는 공고를 확인해요." />
          {/* 직군을 누르면 바로 그 시연 — 펼치기 없이 한 번에 */}
          {DEMO_LOGIN_ENABLED && <div className="-mt-1 px-4 pb-4">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,3.5em),1fr))] gap-1.5">
              {MEDICAL_DEMOS.map((demo) => (
                <button key={demo.email} type="button" disabled={Boolean(demoLoading)} onClick={() => void tryDemo({ email: demo.email })}
                  className="min-h-11 min-w-0 whitespace-normal rounded-lg border border-line bg-white px-1 py-1 text-[12px] font-extrabold leading-tight text-ink active:bg-bg disabled:opacity-60">
                  {demoLoading === demo.email ? '여는 중' : demo.role}
                </button>
              ))}
            </div>
          </div>}
        </li>
        <li className="rounded-2xl bg-bg">
          <FeatureCard icon={INVITE_ICON} title="초대 근무" tag="단기·행사 근무" desc="초대 링크로 근무와 급여를 확인해요."
            action={DEMO_LOGIN_ENABLED ? { label: demoLoading === 'gig' ? '여는 중...' : '써보기', onClick: () => { if (!demoLoading) void tryDemo('gig'); } } : undefined} />
        </li>
      </ul>
      {DEMO_LOGIN_ENABLED && <p className="mt-2 text-center text-[11px] text-tertiary">직군이나 써보기를 누르면 로그인 없이 바로 열려요</p>}
      {demoError && <p role="alert" className="mt-2 text-center text-[12px] font-bold text-red-600">{demoError}</p>}

      <section aria-label="간호사 근무 예시" className="mt-3 rounded-2xl bg-[#102B56] px-4 py-3 text-white">
        <h2 className="text-xs font-bold text-blue-100">근무 예시 · 간호사 나이트</h2>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 text-xl font-extrabold tabular-nums">
          <span>23:00 <span className="text-xs">출근</span></span>
          <span aria-hidden="true" className="text-blue-200">→</span>
          <span><span className="text-xs">다음 날</span> 07:00 <span className="text-xs">퇴근</span></span>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-blue-100">출퇴근을 기록하면 급여 내역에서 근무 시간과 예상액을 볼 수 있어요.</p>
      </section>
      {/* 일을 찾지 않는 사람(병원·의원에 이미 다니는 직원)도 이 화면에 온다 — 위 두 카드에는 그 사람 얘기가 없었다(2026-11-10 치과 QA) */}
      <p className="mt-2 text-center text-[12px] leading-relaxed text-sub [word-break:keep-all]"><b className="text-ink">병원·의원·약국 직원</b>이라면 근무지에서 받은 초대 링크로 출퇴근·휴가·급여를 바로 써요</p>

      <div className="min-h-3 flex-grow" />

      <button type="button" onClick={startLogin} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-btn bg-kakao text-[16px] font-extrabold text-ink shadow-btn active:opacity-80">
        <KakaoGlyph />카카오로 시작하기
      </button>
      {/* 누르면 복사해 둔 링크로 바로 열린다 — 키보드가 올라와 화면이 밀리지 않게 */}
      <div className="mt-2 text-center">
        <InviteLinkPaste triggerClassName="min-h-11 w-full text-[13px] font-bold text-sub" trigger={<>초대 링크를 복사해 두셨나요? <span className="text-primary">붙여넣고 열기 →</span></>} />
      </div>
      <p className="mt-4 [@media(max-height:700px)]:mt-2 text-center text-[11px] text-tertiary">계속하면 <Link href="/legal/terms" className="inline-flex min-h-11 min-w-11 items-center justify-center underline">이용약관</Link>과 <Link href="/legal/privacy" className="inline-flex min-h-11 min-w-11 items-center justify-center underline">개인정보처리방침</Link>에 동의하게 돼요</p>
      {/* 주소만 치고 들어온 사람(심사자 포함)도 누가 운영하는지 이 화면에서 보게 — 누를 곳은 늘리지 않고 글자만.
          세 줄(42px)이 들어가도 390×844 에서 스크롤이 생기지 않게 아래 여백을 32 → 20 으로 줄였다. */}
      <BusinessInfo className="mt-2 text-center text-[10.5px] leading-[1.35] text-tertiary [word-break:keep-all]" />
    </div>
  </main>;
}

const SEARCH_ICON = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>;
const INVITE_ICON = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/></svg>;

// 시연이 켜져 있으면 카드 전체가 버튼(제목 줄 오른쪽 '써보기'), 꺼져 있으면 설명만.
// 버튼을 제목 줄에 둬야 설명이 카드 폭을 다 써서 한 줄에 들어간다.
function FeatureCard({ icon, title, tag, desc, action }: {
  icon: ReactNode; title: string; tag: string; desc: string;
  action?: { label: string; onClick: () => void; expanded?: boolean };
}) {
  const body = <>
    <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <b className="text-[15px] text-ink">{title}</b>
        {/* 글자 150% 에서 꼬리표가 세로로 접혔다 — 한 줄로 두고 모자라면 다음 줄로(2026-12-08 QA2) */}
        <span className="whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-sub">{tag}</span>
        {action && <span className="ml-auto shrink-0 rounded-full bg-primary px-2.5 py-1 text-[12px] font-extrabold text-white">
          {action.label}{action.expanded === undefined ? ' →' : action.expanded ? ' ▴' : ' ▾'}
        </span>}
      </span>
      <span className="mt-1 block text-[13px] leading-relaxed text-sub [word-break:keep-all]">{desc}</span>
    </span>
  </>;
  if (!action) return <div className="flex items-start gap-3 p-4">{body}</div>;
  return (
    <button type="button" onClick={action.onClick} aria-expanded={action.expanded} className="flex w-full items-start gap-3 p-4 text-left active:opacity-80">
      {body}
    </button>
  );
}

function WorkerEntrySkeleton() {
  return (
    <main className="min-h-screen bg-white px-6 pt-16" aria-busy="true" aria-label="잇닿을 여는 중">
      <div className="flex flex-col items-center gap-3 pt-10">
        <Wordmark size={34} />
      </div>
      <span className="sr-only">로그인 상태를 확인하고 있어요.</span>
    </main>
  );
}

export default function Root() {
  return (
    <Suspense fallback={<WorkerEntrySkeleton />}>
      <RootInner />
    </Suspense>
  );
}
