'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { supabase } from '@/lib/supabase-browser';
import { DemoShareCard } from './DemoShareCard';
import { Wordmark } from '@/components/BrandMark';
import { AdminInstallButton } from '@/components/AdminInstallButton';
import { GIG_BETA_INTRO, PLAN_INTRO, TRIAL_DAYS } from '@/lib/plan-intro';
import { BusinessInfo } from '@/components/BusinessInfo';

// 카카오톡 인앱 브라우저는 OAuth 리다이렉트와 홈 화면 설치를 둘 다 막는다.
// worker-web의 startKakaoLogin과 같은 방식으로 외부 브라우저로 먼저 내보낸다.
function isKakaoInApp() {
  return typeof navigator !== 'undefined' && /KAKAOTALK/i.test(navigator.userAgent);
}
function openInExternalBrowser() {
  window.location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(window.location.href);
}

// 시연용 계정. 노출 여부는 NEXT_PUBLIC_ENABLE_DEMO_LOGIN으로 빌드 시 결정된다.
const DEMO_ACCOUNTS = [
  { key: 'hospital', email: 'sales-demo-1@demo.atman.co.kr', label: '병원', detail: '잇닿 여성병원' },
  { key: 'pharmacy', email: 'sales-demo-2@demo.atman.co.kr', label: '약국', detail: '잇닿 약국' },
  { key: 'care', email: 'sales-demo-3@demo.atman.co.kr', label: '요양병원', detail: '잇닿 요양병원' },
  { key: 'gigworker', email: 'sales-demo-1@demo.atman.co.kr', label: '단기·행사 근태', detail: '팝업스토어', demoKind: 'gigworker' },
];

function LoginInner() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const demoStarting=useRef(false);
  const [demoLoadingKey, setDemoLoadingKey] = useState<string | null>(null);
  const [demoError, setDemoError] = useState('');
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const withdrawn = searchParams.get('withdrawn') === '1';
  const installRequested = searchParams.get('install') === '1';
  // 설치 링크(?install=1)를 카카오톡에서 열면 바로 바깥 브라우저로 넘긴다 — 카카오톡 안에서는 설치도 카카오 로그인도 안 된다.
  // 일반 로그인 링크는 그대로 두고 설치 링크만(2026-11-06 사용자 결정: 카톡으로 받은 설치는 가장 적게 눌러서).
  useEffect(() => {
    if (installRequested && isKakaoInApp()) openInExternalBrowser();
  }, [installRequested]);

  // 공개 시연 여부는 환경변수로만 제어한다.
  const showDemoLogin = process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === '1';

  // 시연 사이트(itdot.co.kr/intro)에서 ?demo=hospital|gigworker|pharmacy|care 로 오면 버튼을 누르지 않아도 그 시연으로 바로 들어간다.
  const demoParam = searchParams.get('demo');
  // 영업 링크(/login?mode=recruit|gigworker) — 카카오 로그인 왕복 뒤 가입 화면에서 시작 방식을 건너뛰도록 탭에 기억한다
  const entryMode = searchParams.get('mode');
  useEffect(() => {
    if (entryMode !== 'recruit' && entryMode !== 'gigworker') return;
    try { window.sessionStorage.setItem('itdot_admin_entry_mode', entryMode); } catch {}
  }, [entryMode]);
  useEffect(() => {
    if (!showDemoLogin || !demoParam) return;
    // 영업용 비공개 치과 시연: /login?demo=dental&key=… — 키는 서버가 확인하고, 주소창에서는 바로 지운다
    if (demoParam === 'dental') {
      const linkKey = searchParams.get('key') ?? '';
      try { window.history.replaceState(null, '', '/login'); } catch {}
      void handleDemoLogin('', 'dental', linkKey);
      return;
    }
    const target = DEMO_ACCOUNTS.find((account) => account.key === demoParam) ?? null;
    if (target) void handleDemoLogin(target.email, target.demoKind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoParam, showDemoLogin]);

  // 시연 띠의 '가입하고 시작'(?start=1)으로 오면 카카오 로그인을 한 번 더 누르지 않게 바로 잇는다
  const startRequested = searchParams.get('start') === '1';
  useEffect(() => {
    if (!startRequested) return;
    window.history.replaceState(null, '', '/login');
    handleKakaoLogin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startRequested]);

  function handleKakaoLogin() {
    if(demoStarting.current||loading)return;
    if (isKakaoInApp()) { openInExternalBrowser(); return; }
    setLoading(true);
    const key = process.env.NEXT_PUBLIC_KAKAO_REST_API_KEY;
    const state = crypto.randomUUID();
    window.sessionStorage.setItem('itdot_admin_kakao_oauth_state', state);
    const params = new URLSearchParams({
      client_id: key ?? '', redirect_uri: `${window.location.origin}/auth/callback`,
      response_type: 'code', scope: 'openid profile_nickname profile_image', state,
    });
    window.location.href = `https://kauth.kakao.com/oauth/authorize?${params.toString()}`;
  }

  // 데모 로그인 — 클라이언트 로그인 후 HttpOnly 서버 세션·시설 컨텍스트를 순서대로 수립
  async function handleDemoLogin(email: string, demoKind?: string, linkKey?: string) {
    if(demoStarting.current||loading)return;
    demoStarting.current=true;
    let switched=false;
    setDemoLoadingKey(`${email}:${demoKind ?? 'default'}`);
    setDemoError('');
    try {
      const {data:existing}=await supabase.auth.getSession();
      if(existing.session&&!existing.session.user.email?.toLowerCase().endsWith('@demo.atman.co.kr')&&!window.confirm(`현재 로그인된 계정 대신 ${demoKind==='dental'?'':'공개 '}시연 계정으로 전환할까요? 실제 계정으로 돌아오려면 다시 로그인해야 해요.`)) {setDemoLoadingKey(null);return;}
      const loginRes = await fetch('/api/demo-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(demoKind === 'dental' ? { demoKind, key: linkKey } : { email }),
      });
      const loginData = await loginRes.json().catch(() => ({}));
      if (!loginRes.ok || !loginData.accessToken || !loginData.refreshToken) {
        throw new Error(loginData.error ?? '시연 계정에 들어가지 못했어요. 잠시 후 다시 눌러 주세요.');
      }
      const { data, error: sessionError } = await supabase.auth.setSession({
        access_token: loginData.accessToken,
        refresh_token: loginData.refreshToken,
      });
      if (sessionError || !data.session) throw new Error('시연 화면을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.');

      switched=true;
      try {sessionStorage.removeItem('itdot:pending-admin-notification');} catch {}
      // 공개 시연 계정에 기존 실사용 기기의 푸시 구독을 자동 연결하지 않는다.

      const sessionRes = await fetch('/api/admin-session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}` },
      });
      if (!sessionRes.ok) throw new Error('시연 화면을 열지 못했어요. 잠시 후 다시 눌러 주세요.');

      const facilityRes = await fetch('/api/set-facility', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ demoKind }),
      });
      const facilityData = await facilityRes.json().catch(() => ({}));
      if(!facilityRes.ok||!facilityData?.facilityId)throw new Error('선택한 시연 현장을 준비하지 못했어요. 같은 유형을 다시 눌러 주세요.');
      window.location.replace('/');
    } catch (err) {
      if(switched){await fetch('/api/admin-session',{method:'DELETE'}).catch(()=>undefined);await supabase.auth.signOut({scope:'local'}).catch(()=>undefined);}
      setDemoError(err instanceof Error ? err.message : '시연 계정에 들어가지 못했어요. 잠시 후 다시 눌러 주세요.');
      setDemoLoadingKey(null);
    } finally {demoStarting.current=false;}
  }


  return (
    <div className="flex min-h-screen flex-col px-5 pb-[max(32px,env(safe-area-inset-bottom))] pt-[max(32px,env(safe-area-inset-top))]">
      <div className="flex min-h-[260px] [@media(max-height:700px)]:min-h-[196px] flex-1 flex-col items-center justify-center text-center">
        <div className="flex items-center gap-2">
          <Wordmark size={34} suffix={null} />
          <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[0.8125rem] font-extrabold text-primary">관리자</span>
        </div>
        <h1 className="mt-7 [@media(max-height:700px)]:mt-4 text-[1.5rem] font-extrabold tracking-[-0.7px] text-ink">인력 관리, 전화·엑셀 없이</h1>
        <p className="mt-2 text-[0.875rem] leading-6 text-sub">결원·출퇴근·급여를 버튼 몇 번으로 끝내요.</p>
        <span className="mt-3 rounded-full bg-primary/10 px-3 py-1.5 text-[0.8125rem] font-extrabold text-primary">직접 채용 · 채용 수수료 0원</span>
      </div>

      {error === 'unauthorized' && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-red-50 border border-red-200">
          <p role="alert" className="text-[0.8125rem] text-red-600 text-center">이 카카오 계정은 근무자용으로 가입돼 있어요.<br />사업장 계정은 다른 카카오 계정으로 로그인해 주세요.</p>
        </div>
      )}
      {withdrawn && <p role="status" className="mb-3 rounded-xl bg-emerald-50 px-4 py-3 text-[0.8125rem] font-bold text-emerald-700">탈퇴가 완료됐어요. 그동안 이용해 주셔서 고마워요.</p>}
      {error === 'oauth_state' && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p role="alert" className="text-center text-[0.8125rem] text-amber-700">로그인 요청이 만료됐어요. 카카오 로그인을 다시 눌러 주세요.</p>
        </div>
      )}

      {/* 시연 링크(?demo=)로 열면 자동으로 들어가는 동안 아래 시연 칸이 폰 첫 화면 밖이라, 기다림·실패를 맨 위에 보인다(2026-12-08 QA3).
          안 보이면 흐린 카카오 버튼만 보여 가입해야 하는 줄 안다. */}
      {showDemoLogin && demoParam && (demoLoadingKey || demoError) && (
        <div className={`mx-auto mb-3 w-full max-w-md rounded-xl border px-4 py-3 ${demoError ? 'border-red-200 bg-red-50' : 'border-primary/20 bg-primary/5'}`}>
          {demoError
            ? <p role="alert" className="text-center text-[0.8125rem] font-bold text-red-600">{demoError}<br /><span className="font-semibold">아래 ‘가입 없이 시연하기’에서 유형을 다시 눌러 주세요.</span></p>
            : <p role="status" className="text-center text-[0.8125rem] font-bold text-primary">시연 계정과 현장을 연결하고 있어요…<br /><span className="font-semibold text-sub">가입하지 않아도 돼요. 잠시만 기다려 주세요.</span></p>}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-md flex-col gap-3">
        {installRequested && (
          <section className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
            <div className="flex items-center gap-3">
              <img src="/icon-192.png" alt="" className="h-12 w-12 rounded-xl" />
              <div className="min-w-0">
                <p className="text-[0.9375rem] font-extrabold text-ink">잇닿 관리자 앱으로 계속하기</p>
                <p className="mt-0.5 text-[0.8125rem] leading-5 text-sub">홈 화면에 설치한 뒤 카카오로 시작하면 돼요.</p>
              </div>
            </div>
            <AdminInstallButton />
          </section>
        )}
        <button
          onClick={handleKakaoLogin}
          disabled={loading||!!demoLoadingKey}
          className="w-full h-12 rounded-xl bg-[#FEE500] text-[#191F28] font-bold text-[0.9375rem] flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path fillRule="evenodd" clipRule="evenodd" d="M10 2C5.582 2 2 4.895 2 8.455c0 2.27 1.512 4.263 3.786 5.39l-.964 3.5a.25.25 0 00.38.273L9.58 15.1A9.18 9.18 0 0010 15.11c4.418 0 8-2.895 8-6.455S14.418 2 10 2z" fill="#191F28"/>
          </svg>
          {loading ? '시작하는 중...' : '카카오로 시작하기'}
        </button>
        <p className="-mt-1 text-center text-[0.8125rem] leading-5 text-sub">처음이면 관리자 계정이 만들어져요. 단기·행사 근태는 사업자 서류 없이 바로 시작할 수 있어요.</p>
        {/* 관리자 이용약관 동의 고지 — 누를 곳(체크칸)을 늘리지 않고 시작 버튼 바로 아래에 글로 알린다(2026-12-22 초안, 체크칸 방식은 사용자 결정 대기) */}
        <p className="-mt-1.5 text-center text-[0.8125rem] leading-5 text-sub">시작하면 <a href="/terms" className="font-bold underline">관리자 이용약관</a>에 동의하고 <a href="/privacy" className="font-bold underline">개인정보 처리방침</a>을 확인한 것으로 봐요.</p>

        {/* 시연 유형 버튼은 카카오 바로 아래 — 375×667 첫 화면 안에 네 유형이 다 보이게(깎기 8 ③, 2026-12-22).
            주의 문구는 버튼 아래 한 줄로 줄이고, 요금 안내는 시연 다음으로 내렸다. */}
        {showDemoLogin && (
          <section className="rounded-2xl border border-line bg-white p-3" aria-labelledby="demo-title">
            <p id="demo-title" className="px-1 text-[0.8125rem] font-extrabold text-ink"><span className="text-primary">가입 없이 시연하기</span> · 유형을 선택하세요</p>
            {demoLoadingKey&&<p role={demoParam?undefined:'status'} className="mt-1 px-1 text-sm text-primary">시연 계정과 현장을 연결하고 있어요…</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((account) => {
                const key = `${account.email}:${account.demoKind ?? 'default'}`;
                return (
                  <button key={account.key} onClick={() => handleDemoLogin(account.email, account.demoKind)} disabled={loading || !!demoLoadingKey}
                    className="flex h-14 flex-col items-start justify-center rounded-xl border border-line bg-white px-3 text-left active:bg-surface disabled:opacity-60">
                    <span className="text-[0.875rem] font-extrabold text-ink">{demoLoadingKey === key ? '여는 중...' : account.label}</span>
                    <span className="text-[0.8125rem] font-semibold text-sub">{account.detail}</span>
                  </button>
                );
              })}
            </div>
            {demoError && (
              <p role={demoParam?undefined:'alert'} className="mt-2 text-center text-[0.8125rem] font-bold text-red-500">{demoError}</p>
            )}
            <p className="mt-2 px-1 text-[0.8125rem] leading-5 text-sub"><b className="font-bold text-ink">치과·의원은 ‘병원’ 시연과 같은 화면이에요.</b> 공개 시연 계정이라 다른 방문자와 데이터를 함께 쓰고, 이전 시연 내용이 남아 있을 수 있어요. 실제 개인정보는 입력하지 마세요.</p>
            <details className="mt-1">
              <summary className="flex h-11 cursor-pointer list-none items-center justify-center text-[0.8125rem] font-bold text-sub">시연 링크 보내기 · 앱 설치 ›</summary>
              {!installRequested && <AdminInstallButton />}
              <DemoShareCard />
            </details>
          </section>
        )}

        {/* 가입 전에 "우리 업종도 되나·월 얼마인가"가 보이게 한다 — 요금은 가입 뒤 설정 → 요금제에만 있었다(2026-11-10 치과원장 QA) */}
        <section aria-labelledby="plan-intro-title" className="rounded-2xl border border-line bg-white p-3">
          <p id="plan-intro-title" className="px-1 text-[0.8125rem] font-extrabold text-ink">{TRIAL_DAYS}일 무료 체험 · <span className="text-primary">치과·의원도 쓸 수 있어요</span></p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {PLAN_INTRO.map((plan) => (
              <div key={plan.key} className="rounded-xl bg-bg px-1.5 py-2 text-center">
                <p className="text-[0.8125rem] font-extrabold text-ink">{plan.label}</p>
                <p className="mt-0.5 text-[0.8125rem] font-semibold leading-5 text-sub">{plan.price}</p>
              </div>
            ))}
          </div>
          <p className="mt-2 px-1 text-[0.8125rem] leading-5 text-sub">체험 뒤 월 요금이에요(부가세 별도). 치과의원은 병원·의원 요금이에요.</p>
          <p className="mt-1.5 rounded-xl bg-bg px-2.5 py-2 text-[0.8125rem] font-semibold leading-5 text-ink">{GIG_BETA_INTRO}</p>
        </section>

        <a
          href="https://itdot.co.kr"
          className="mt-4 block rounded-xl border border-line bg-white py-3 text-center text-[0.8125rem] font-semibold text-sub active:opacity-70"
        >
          근무하러 오셨나요? <span className="font-bold text-primary">잇닿 근무자 앱으로 →</span>
        </a>
        <div className="flex items-center justify-center gap-4">
          <a href="/terms" className="flex min-h-11 items-center text-sm text-sub underline">관리자 이용약관</a>
          <a href="/privacy" className="flex min-h-11 items-center text-sm text-sub underline">개인정보 처리방침</a>
        </div>
        <BusinessInfo className="pb-2 text-center text-[0.75rem] leading-5 text-tertiary [word-break:keep-all]" />
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <LoginInner />
    </Suspense>
  );
}
