'use client';

import { Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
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

// 첫 화면은 가입 버튼 하나. 두 쓰임새(공고 근무 = 병원·약국 직군, 초대 근무 = 단기·행사 근무) 카드는 설명만 한다.
// 2026-12-21 사용자 승인(S1): 직군별 시연 버튼 5개를 '가입 없이 써보기' 1개로 모았다. 누르면 이 화면 위에 직군 고르기 시트가 열리고,
// 시트는 지금까지 첫 화면에 있던 시연 입구 5개(직군 4 + 초대 근무 1)를 그대로 쓴다 — 같은 MEDICAL_DEMOS·같은 openDemoSession.
// /demo 로 보내지 않는 까닭: /demo 의 초대 근무는 /gig/demo 를 한 번 더 거쳐 3번 눌러야 열린다. 시트면 어느 시연이든 2번이다.
// 시연 로그인이 꺼진 배포에서는 '가입 없이 써보기'와 시트가 없고 카드는 설명만 남는다.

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
  const demoSheet = useRef<HTMLDialogElement>(null);
  function openDemoSheet() {
    setDemoError('');
    const sheet = demoSheet.current;
    // showModal 이 없는 브라우저(iOS 15.3 이하 등)에서는 눌러도 아무 일이 없었다 — 같은 시연 입구가 있는 /demo 로 보낸다(2026-12-21 S1 반려 고침)
    if (!sheet || typeof sheet.showModal !== 'function') { router.push('/demo'); return; }
    if (!sheet.open) sheet.showModal();
  }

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
      <h1 className="mt-2 text-[25px] [@media(max-height:700px)]:text-[23px] font-extrabold leading-[1.3] tracking-[-0.8px] text-ink">일한 시간, 받을 금액까지<br />내 폰에서 바로</h1>

      {/* 두 쓰임새는 같은 앱의 기능이다 — 카드는 설명만, 써 보는 입구는 아래 버튼 하나 */}
      <ul className="mt-3 space-y-2 [@media(max-height:700px)]:mt-2 [@media(max-height:700px)]:space-y-1.5" aria-label="잇닿 근무자 앱으로 할 수 있는 일">
        <li className="rounded-2xl bg-bg"><FeatureCard icon={SEARCH_ICON} title="공고 근무" tag="병원·의원·약국 직군" desc="직군과 지역에 맞는 공고를 확인해요." /></li>
        <li className="rounded-2xl bg-bg"><FeatureCard icon={INVITE_ICON} title="초대 근무" tag="단기·행사 근무" desc="초대 링크로 근무와 급여를 확인해요." /></li>
      </ul>
      {/* 직군을 누르면 바로 그 시연 — 다만 첫 화면에는 입구 하나, 직군·갈래는 그 위에 열리는 시트에서 고른다(2026-12-21 S1) */}
      {DEMO_LOGIN_ENABLED && <button type="button" onClick={openDemoSheet} aria-haspopup="dialog"
        className="mt-2 flex min-h-12 [@media(max-height:700px)]:min-h-11 w-full items-center justify-center rounded-btn border border-primary bg-white text-[15px] font-extrabold text-primary active:bg-primary/5">
        가입 없이 써보기
      </button>}

      <section aria-label="간호사 근무 예시" className="mt-3 rounded-2xl bg-deep px-4 py-3 text-white [@media(max-height:700px)]:mt-2 [@media(max-height:700px)]:py-2.5">
        <h2 className="text-[13px] font-bold text-peach">근무 예시 · 간호사 나이트</h2>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 text-xl font-extrabold tabular-nums [@media(max-height:700px)]:mt-0.5 [@media(max-height:700px)]:text-lg">
          <span>23:00 <span className="text-[13px]">출근</span></span>
          <span aria-hidden="true" className="text-peach-pink">→</span>
          <span><span className="text-[13px]">다음 날</span> 07:00 <span className="text-[13px]">퇴근</span></span>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-white/75 [@media(max-height:700px)]:mt-0.5">출퇴근을 기록하면 급여 내역에서 근무 시간과 예상액을 볼 수 있어요.</p>
      </section>
      {/* 일을 찾지 않는 사람(병원·의원에 이미 다니는 직원)도 이 화면에 온다 — 위 두 카드에는 그 사람 얘기가 없었다(2026-11-10 치과 QA) */}
      <p className="mt-2 text-center text-[13px] leading-relaxed text-sub [word-break:keep-all] [@media(max-height:700px)]:mt-1.5"><b className="text-ink">병원·의원·약국 직원</b>이라면 근무지에서 받은 초대 링크로 출퇴근·휴가·급여를 바로 써요</p>

      {/* 375×667 처럼 낮은 화면(높이 700 이하)에서는 약관 링크까지 첫 화면에 들어오게 여백·글자를 조금씩 줄인다(2026-12-21 S1).
          예전엔 '붙여넣고 열기 →'가 아래로 잘리고 약관은 스크롤해야 보였다. 390×844·1280×800 은 그대로. */}
      <div className="min-h-3 flex-grow [@media(max-height:700px)]:min-h-2" />

      <button type="button" onClick={startLogin} className="flex min-h-14 [@media(max-height:700px)]:min-h-12 w-full items-center justify-center gap-2 rounded-btn bg-kakao text-[16px] font-extrabold text-ink shadow-btn active:opacity-80">
        <KakaoGlyph />카카오로 시작하기
      </button>
      {/* 누르면 복사해 둔 링크로 바로 열린다 — 키보드가 올라와 화면이 밀리지 않게 */}
      <div className="mt-2 text-center">
        <InviteLinkPaste triggerClassName="min-h-11 w-full text-[13px] font-bold text-sub" trigger={<>초대 링크를 복사해 두셨나요? <span className="text-primary">붙여넣고 열기 →</span></>} />
      </div>
      <p className="mt-4 [@media(max-height:700px)]:mt-2 text-center text-[13px] text-tertiary">계속하면 <Link href="/legal/terms" className="inline-flex min-h-11 min-w-11 items-center justify-center underline">이용약관</Link>과 <Link href="/legal/privacy" className="inline-flex min-h-11 min-w-11 items-center justify-center underline">개인정보처리방침</Link>에 동의하게 돼요</p>
      {/* 주소만 치고 들어온 사람(심사자 포함)도 누가 운영하는지 이 화면에서 보게 — 누를 곳은 늘리지 않고 글자만.
          세 줄(42px)이 들어가도 390×844 에서 스크롤이 생기지 않게 아래 여백을 32 → 20 으로 줄였다. */}
      <BusinessInfo className="mt-2 text-center text-[13px] leading-[1.35] text-tertiary [word-break:keep-all]" />
    </div>
    {DEMO_LOGIN_ENABLED && <DemoPickerSheet sheet={demoSheet} loading={demoLoading} error={demoError} onPick={target => void tryDemo(target)} />}
  </main>;
}

const SEARCH_ICON = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>;
const INVITE_ICON = <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/></svg>;

// 쓰임새 카드는 설명만 — 써 보는 입구는 카드 아래 '가입 없이 써보기' 하나(2026-12-21 S1, 전에는 카드 오른쪽 '써보기' 버튼)
function FeatureCard({ icon, title, tag, desc }: { icon: ReactNode; title: string; tag: string; desc: string }) {
  return (
    <div className="flex items-start gap-3 p-4 [@media(max-height:700px)]:py-3">
      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <b className="text-[15px] text-ink">{title}</b>
          {/* 글자 150% 에서 꼬리표가 세로로 접혔다 — 한 줄로 두고 모자라면 다음 줄로(2026-12-08 QA2) */}
          <span className="whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[13px] font-bold text-sub">{tag}</span>
        </span>
        <span className="mt-1 block text-[13px] leading-relaxed text-sub [word-break:keep-all]">{desc}</span>
      </span>
    </div>
  );
}

// 직군 고르기 시트 — 지금까지 첫 화면에 있던 시연 입구 5개(직군 4 + 초대 근무 1)를 한 줄씩 그대로 둔다.
// 한 줄에 하나라 '약국 전산·사무직'처럼 긴 직군도 접히지 않는다. 치과 시연은 MEDICAL_DEMOS 에 없어 여기에도 없다.
// 브라우저 기본 dialog(showModal)라 Esc·뒤 화면 막기·닫은 뒤 포커스 되돌리기를 따로 만들지 않는다. 바깥(어두운 곳)을 눌러도 닫힌다.
// 여백은 안쪽 div 에 둔다 — dialog 에 두면 시트 안 여백을 눌러도 '바깥'으로 잡혀 닫혔다.
function DemoPickerSheet({ sheet, loading, error, onPick }: {
  sheet: RefObject<HTMLDialogElement>; loading: string | null; error: string;
  onPick: (target: { email: string } | 'gig') => void;
}) {
  const row = 'flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl bg-bg px-4 py-3 text-left active:opacity-80 disabled:opacity-60';
  const go = <span aria-hidden="true" className="shrink-0 text-[13px] font-extrabold text-primary">시작 →</span>;
  return (
    <dialog ref={sheet} aria-labelledby="demo-picker-title" data-demo-picker=""
      onCancel={event => { if (loading) event.preventDefault(); }}
      onClick={event => { if (event.target === event.currentTarget && !loading) event.currentTarget.close(); }}
      className="mb-0 mt-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-0 text-ink shadow-xl backdrop:bg-black/40 sm:m-auto sm:w-[calc(100%_-_32px)] sm:rounded-3xl">
      <div className="p-5 pb-[max(20px,env(safe-area-inset-bottom))] sm:pb-5">
      <h2 id="demo-picker-title" className="text-[18px] font-extrabold tracking-[-0.4px]">어떤 근무로 써 볼까요?</h2>
      <p className="mt-1 text-[13px] leading-normal text-sub">공용 시연이에요. 고르면 로그인 없이 바로 열려요.</p>

      <p className="mt-4 text-[13px] font-extrabold tracking-[0.08em] text-primary">공고 근무</p>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {MEDICAL_DEMOS.map((demo) => (
          <button key={demo.email} type="button" disabled={Boolean(loading)} onClick={() => onPick({ email: demo.email })} className={row}>
            <b className="text-[15px] leading-snug">{loading === demo.email ? '여는 중...' : demo.role}</b>{go}
          </button>
        ))}
      </div>

      <p className="mt-3.5 text-[13px] font-extrabold tracking-[0.08em] text-primary">초대 근무</p>
      <button type="button" disabled={Boolean(loading)} onClick={() => onPick('gig')} className={`mt-1.5 ${row}`}>
        <b className="text-[15px] leading-snug">{loading === 'gig' ? '여는 중...' : '초대받은 단기 근무자'}</b>{go}
      </button>

      {error && <p role="alert" className="mt-3 text-center text-[13px] font-bold text-red-600">{error}</p>}
      <button type="button" disabled={Boolean(loading)} onClick={() => sheet.current?.close()}
        className="mt-3 min-h-11 w-full rounded-xl text-[14px] font-bold text-sub disabled:opacity-50">닫기</button>
      </div>
    </dialog>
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
