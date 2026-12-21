'use client';
import { useEffect, useState } from 'react';
import { WORKER_ROLE_LABEL } from '@/lib/roles';
import { supabase } from '@/lib/supabase';
import { rememberWorkerShell, setGigworkerModePreference } from '@/lib/worker-mode';
import { startKakaoLogin } from '@/lib/kakao-login';
import { getExistingSubscription, unsubscribeFromPush } from '@/lib/push-subscribe';

// 시연 계정으로 갈아타기 — 시작 화면 카드, /demo, /gig/demo 가 같이 쓴다.
// 노출은 NEXT_PUBLIC_ENABLE_DEMO_LOGIN 하나로 막는다(출시 때 0이면 카드는 설명만 남는다).
export const DEMO_LOGIN_ENABLED = process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === '1';

export const MEDICAL_DEMOS = [
  { email: 'worker-demo-1@demo.atman.co.kr', role: WORKER_ROLE_LABEL.rn, detail: '10명 내외 병원 · 요양병원 근무 찾기' },
  { email: 'worker-demo-5@demo.atman.co.kr', role: WORKER_ROLE_LABEL.na, detail: '요양병원 근무 찾기' },
  { email: 'worker-demo-6@demo.atman.co.kr', role: WORKER_ROLE_LABEL.pharmacist, detail: '대체약사 · 주말 약국' },
  { email: 'worker-demo-2@demo.atman.co.kr', role: WORKER_ROLE_LABEL.pharmacy_staff, detail: '약국 접수·전산' },
];

export const isDemoEmail = (email: string | null | undefined) => (email ?? '').toLowerCase().endsWith('@demo.atman.co.kr');

// 시연 종류 — 초대 근무 시연은 계정 하나(긱 데모), 나머지는 근무 찾기 시연. 시연이 아니면 false
const GIG_DEMO_EMAIL = 'worker-gig-demo@demo.atman.co.kr';
export type DemoKind = 'gig' | 'medical';
export function demoKindOf(email: string | null | undefined): DemoKind | false {
  if (!isDemoEmail(email)) return false;
  return (email ?? '').toLowerCase() === GIG_DEMO_EMAIL ? 'gig' : 'medical';
}

// 지금 로그인한 계정이 어떤 시연 계정인지 — 로그인·로그아웃에 맞춰 바뀐다(네트워크 없이 저장된 세션만 본다).
// 확인 전에는 null: 일반 계정 화면(로그아웃·탈퇴)이 시연 화면에 잠깐 비치지 않게 한다.
export function useDemoSession() {
  const [demo, setDemo] = useState<DemoKind | false | null>(null);
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) setDemo(demoKindOf(data.session?.user.email)); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => setDemo(demoKindOf(session?.user.email)));
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, []);
  return demo;
}

// 근무 찾기 시연은 고른 직군 계정으로, 초대 근무 시연은 초대 수락부터 시작한다. 이동할 주소를 돌려준다.
let openingDemo:Promise<string>|null=null;
export function openDemoSession(target: { email: string } | 'gig'): Promise<string> {
  if(openingDemo)return openingDemo;
  openingDemo=prepareDemoSession(target).finally(()=>{openingDemo=null;});
  return openingDemo;
}
async function prepareDemoSession(target: { email: string } | 'gig'): Promise<string> {
  const gig = target === 'gig';
  const {data:{session},error:sessionError}=await supabase.auth.getSession();
  if(sessionError)throw new Error('현재 로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  if(session&&!isDemoEmail(session.user.email)&&!window.confirm('현재 내 계정에서 시연 계정으로 전환할까요? 시연을 끝낸 뒤 내 계정으로 다시 로그인해야 해요.')) {
    throw new Error('시연 전환을 취소했어요. 현재 계정은 그대로 유지돼요.');
  }
  // 준비 실패로 실제 사용자를 로그아웃시키지 않는다. 준비된 세션만 setSession으로 교체한다.
  // 망이 끊기면 브라우저가 영어('Failed to fetch')를 던져 그대로 보였다(2026-12-08 QA2) — 우리 말로 바꾼다
  const response = await fetch('/api/demo-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(gig ? { code: 'GIG2026' } : { email: target.email }),
  }).catch(() => { throw new Error('연결이 끊겼어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.accessToken || !payload.refreshToken || (gig && !payload.gigInviteToken)) {
    throw new Error(payload.error ?? '시연 계정을 열지 못했어요.');
  }
  const { error } = await supabase.auth.setSession({ access_token: payload.accessToken, refresh_token: payload.refreshToken });
  if (error) throw error;
  try {
    window.localStorage.setItem('atman_demo_panel', '1');
    if (!gig) window.localStorage.removeItem('atman_auth_next');
  } catch { /* 저장소 없어도 진행 */ }
  rememberWorkerShell(gig ? 'gig' : 'medical');
  return gig ? (payload.gigResume ? '/gig' : `/gig/join?token=${encodeURIComponent(payload.gigInviteToken)}`) : '/home';
}

// 시연 계정에서 내리기(이동 없음) — 실제 초대 링크를 열기 전처럼, 다음 화면을 내 계정으로 보게 할 때
export async function leaveDemo() {
  // 시연 중 켠 푸시 구독은 끊는다 — 안 끊으면 이 폰이 이후에도 공용 시연 계정의 알림을 받는다
  try {
    const sub = await getExistingSubscription();
    if (sub) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await unsubscribeFromPush();
    }
  } catch { /* 구독 정리에 실패해도 나간다 */ }
  await supabase.auth.signOut().catch(() => undefined);
  setGigworkerModePreference(false);
  try { window.localStorage.removeItem('atman_demo_panel'); } catch { /* 저장소 없어도 진행 */ }
}

// 다른 시연을 보러 시작 화면으로 — 가입으로 가지 않을 때만 쓴다
export async function leaveDemoToStart() {
  await leaveDemo();
  window.location.replace('/');
}

// 시연을 끝내면 바로 카카오 로그인 — 써 보고 마음에 들면 한 번에 내 계정으로 시작한다.
// 카카오톡 안 브라우저는 카카오 로그인을 바깥 브라우저에서 해야 한다 — 시작 화면(?start=1)을 바깥에서 열면 거기서 바로 로그인이 이어진다.
export async function endDemoSession() {
  await leaveDemo();
  // 로그인 뒤 어느 화면으로 갈지는 시작 화면과 같이 데이터가 정한다
  rememberWorkerShell('medical');
  if (navigator.userAgent.includes('KAKAO')) {
    window.location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(`${window.location.origin}/?start=1`);
    return;
  }
  startKakaoLogin();
}
