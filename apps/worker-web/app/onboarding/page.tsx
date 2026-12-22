'use client';

import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { workerAccount } from '@/lib/worker-account';
import { takeKakaoSignup } from '@/lib/kakao-signup';
import { consentedPrefill, type KakaoPrefill } from '@/lib/kakao-prefill';
import { Splash } from '@/components/onboarding/Splash';
import { Terms, type TermsValue } from '@/components/onboarding/Terms';
import { RoleSelect } from '@/components/onboarding/RoleSelect';
import { LicenseUpload } from '@/components/onboarding/LicenseUpload';
import { BasicInfo, type BasicInfoValue } from '@/components/onboarding/BasicInfo';
import { DEFAULT_AREA } from '@/lib/default-area';
import { AREA_COORDS } from '@/lib/service-areas';
import { type WorkerRole } from '@/lib/roles';
import { isDemoEmail, useDemoSession } from '@/lib/demo-session';
import { DEMO_SAVE_NOTICE, isDemoGuardError, saveErrorMessage } from '@/lib/demo-save-notice';
import { invalidateWorkerShellContext, rememberWorkerShell, type WorkerShell } from '@/lib/worker-mode';

// 가입 화면에서 고른 지역 → 서버에 보내는 모양은 기본 지역과 같다(label·radius_km·lat·lng). 고르지 않았거나 모르는 이름이면 기본 지역.
function signupArea(label: string | null | undefined) {
  const at = label ? AREA_COORDS[label] : undefined;
  return label && at ? { label, radius_km: DEFAULT_AREA.radius_km, lat: at.lat, lng: at.lng } : DEFAULT_AREA;
}

// 가입은 약관 → 직군 → 이름·휴대폰에서 끝난다(2026-12-09, 가입 → 홈 누르는 곳 16 → 9).
// 예전에 가입에 있던 단계는 필요해지는 때로 옮겼다:
//   활동 지역 → 이름·휴대폰 화면에서 칩 한 번(고르지 않으면 기본값 lib/default-area.ts, 2026-12-22 깎기 8), 근무 찾기 > 지역 설정에서 바꾼다
//   알림 허용 → 홈의 알림 줄(PushNudge)과 첫 지원 완료 화면(ApplySheet)
//   가입 완료 안내 → 없음(바로 홈). 약국 전산·사무직의 프로필 완성 안내는 근무 찾기 화면이 한다
//   계좌(단기 초대) → 초대 수락 뒤 안내(LinkedNotice)와 근태·지급 탭
type Step = 'splash' | 'terms' | 'role' | 'license' | 'info';
const VALID_STEPS = new Set<Step>(['splash','terms','role','license','info']);
// 없앤 단계의 옛 주소(?step=area 등)로 오면 가입을 마친 사람은 홈으로, 아니면 처음으로 보낸다
const RETIRED_STEPS = new Set(['area','bank','notification','review','approval']);
const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };

function OnboardingInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const param = searchParams.get('step');
  const retiredDeepLink = param !== null && RETIRED_STEPS.has(param);
  const [step, setStep] = useState<Step>(param && VALID_STEPS.has(param as Step) ? param as Step : 'splash');
  const [checkingDeepLink, setCheckingDeepLink] = useState(retiredDeepLink);
  const [terms, setTerms] = useState<TermsValue | null>(null);
  const [role, setRole] = useState<WorkerRole | null>(null);
  const [licenseFile, setLicenseFile] = useState<File | null>(null);
  const [licenseNumber, setLicenseNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  // 시연 계정이면 면허 단계에서 '저장되지 않아요' 안내를 먼저 보인다(건너뛰기로 넘어갈 수 있다)
  const demoSession = useDemoSession();
  // 근태 초대(긱워커 /gig/join, 사업장 직원 /workplace/join)로 들어온 가입은 직군·서류 단계를 건너뛴다.
  // 두 초대는 가입 단계는 같지만 첫 화면 브랜딩·문구가 다르므로 어느 제품 초대인지 구분해 둔다.
  const [inviteVariant, setInviteVariant] = useState<WorkerShell | null>(null);
  const attendanceInvite = inviteVariant !== null;
  const [prefill, setPrefill] = useState<KakaoPrefill>({});
  const [edits, setEdits] = useState<KakaoPrefill>({});
  const fields = { ...prefill, ...edits };
  const inSignup = step !== 'splash' && !retiredDeepLink;

  useEffect(() => {
    if (!inSignup) return;
    let active = true;
    void (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!active || !session || session.user.app_metadata.provider !== 'kakao') return;
      const { user } = session;
      // 이번 로그인에서 받은 값이 우선이다. 빈 응답도 존중해 과거 동의 값을 되살리지 않는다.
      const fresh = takeKakaoSignup(user.id);
      if (fresh) setPrefill(fresh.prefill);
      const meta = user.user_metadata;
      if (fresh && (!fresh.keys.length || !meta?.kakao_account && !meta?.phone_number
          && !meta?.birthyear && meta?.name_needs_agreement !== false)) return;
      // 메타데이터가 있는 계정이나 새로고침으로 초깃값이 사라진 경우에도 서버 검사를 거친다.
      const response = await fetch('/api/onboarding/kakao', {
        headers: { Authorization: 'Bearer ' + session.access_token },
        cache: 'no-store', signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (!active || data.userId !== user.id) return;
      setPrefill(fresh ? { ...consentedPrefill(data.prefill, fresh.keys), ...fresh.prefill } : data.prefill);
    })().catch(() => { /* 조회 실패 시 빈칸에 직접 입력할 수 있다. */ });
    return () => { active = false; };
  }, [inSignup]);

  useEffect(() => {
    const next = window.localStorage.getItem('atman_auth_next') ?? '';
    setInviteVariant(next.startsWith('/gig/join?token=') ? 'gig' : next.startsWith('/workplace/join?token=') ? 'medical' : null);
  }, []);

  // 가입 중 브라우저 뒤로가기를 눌러도 입력값을 유지한 채 이전 단계로 돌아간다.
  // Next 라우팅 대신 history만 갱신해 이 페이지의 로컬 입력 상태를 보존한다.
  const go = (next: Step) => {
    setStep(next);
    window.history.pushState({ onboardingStep: next }, '', `/onboarding?step=${next}`);
  };

  const finishOnboarding=()=>{
    const next=window.localStorage.getItem('atman_auth_next');
    if(next?.startsWith('/')){
      window.localStorage.removeItem('atman_auth_next');
      router.replace(next);
    }else{
      router.replace('/home');
    }
  };

  // 이름·휴대폰 화면의 버튼이 가입을 끝낸다. 계좌는 가입 때 받지 않는다(병원·약국은 내 정보 > 지급 계좌, 단기 초대는 근태·지급 탭).
  // 활동 지역: 근무를 찾는 가입은 기본 지역으로 시작하고, 초대로 온 직원은 근무를 찾지 않으므로 비워 둔다.
  async function handleSubmit(info: BasicInfoValue, roleValue: WorkerRole | null) {
    if (submitting) return;
    if (!terms || !roleValue) {
      setSubmitError('가입 정보가 일부 누락됐어요. 처음부터 다시 확인해 주세요.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    let uploadedPath: string | null = null;
    let finished = false;

    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) throw new Error('로그인이 만료됐어요. 다시 로그인해 주세요.');
      // 시연 계정은 면허 사진·번호를 저장하지 못한다 — 막혀서 가입이 멈추지 않게 그 두 가지만 건너뛴다(이미 가진 세션의 이메일로 판단)
      const demo = isDemoEmail(user.email);

      if (licenseFile && !demo) {
        const ext = MIME_EXT[licenseFile.type];
        if (!ext) throw new Error('지원하지 않는 서류 파일 형식이에요.');
        uploadedPath = `${user.id}/${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await supabase.storage.from('license-photos').upload(uploadedPath, licenseFile, {
          cacheControl: '3600', upsert: false, contentType: licenseFile.type,
        });
        if (uploadError) throw new Error(isDemoGuardError(uploadError, demo) ? DEMO_SAVE_NOTICE : '서류 파일을 올리지 못했어요. 잠시 후 다시 시도해 주세요.');
      }

      const { error: rpcError } = await supabase.rpc('complete_worker_onboarding', {
        p_role: roleValue,
        p_name: info.name,
        p_phone: info.phone || null,
        p_birth_date: terms.birthDate,
        p_areas: attendanceInvite ? [] : [signupArea(info.area)],
        p_license_path: uploadedPath,
        p_bank_code: null,
        p_bank_name: null,
        p_account_number: null,
        p_account_holder_name: null,
        p_consents: terms.consents,
      });
      if (rpcError) throw new Error(saveErrorMessage(rpcError, '가입 정보 저장에 실패했어요.', demo));

      // 면허 번호 입력 시: 번호 전용 RPC로 저장.
      // (update_my_worker_profile은 경력·근무지·태그 필수라 온보딩 직후 호출은 항상 실패했음 — 감사에서 발견)
      // 실패해도 가입 자체는 유효 — 번호는 나의 정보에서 재등록 가능하므로 흐름을 막지 않는다.
      if (licenseNumber && !demo) {
        await supabase.rpc('set_my_license_number', { p_number: licenseNumber })
          .then(({ error: profileError }) => {
            if (profileError) console.warn('면허 번호 저장 실패(나의 정보에서 재등록 가능):', profileError.message);
          });
      }

      if (!attendanceInvite) {
        // 긱 전용 계정이 직군을 등록해 의료 워커가 된 경우: 15초 캐시된 셸 판단이 /home 을 /gig 로 되돌리지 않게 비운다
        invalidateWorkerShellContext();
        rememberWorkerShell('medical');
      }
      // 가입 완료 안내·알림 화면 없이 바로 간다 — 초대로 왔으면 초대 화면, 아니면 홈
      finished = true;
      finishOnboarding();
    } catch (error) {
      if (uploadedPath) await supabase.storage.from('license-photos').remove([uploadedPath]).catch(() => undefined);
      setSubmitError(error instanceof Error ? error.message : '가입 정보 저장에 실패했어요.');
    } finally {
      // 가입이 끝났으면 화면이 넘어갈 때까지 버튼을 잠근 채로 둔다(한 번 더 눌러 '이미 가입' 오류가 뜨지 않게)
      if (!finished) setSubmitting(false);
    }
  }

  // ?step= 딥링크로 선행 상태 없이 진입하면 백지가 되므로 스플래시로 되돌린다.
  useEffect(() => {
    const needsTerms: Step[] = ['role', 'license', 'info'];
    if (needsTerms.includes(step) && !terms) {
      setStep('splash');
      window.history.replaceState({ onboardingStep: 'splash' }, '', '/onboarding');
    }
  }, [step, terms]);

  useEffect(() => {
    const restoreStep = () => {
      const restored = new URLSearchParams(window.location.search).get('step') as Step | null;
      setStep(restored && VALID_STEPS.has(restored) ? restored : 'splash');
    };
    window.addEventListener('popstate', restoreStep);
    return () => window.removeEventListener('popstate', restoreStep);
  }, []);

  useEffect(() => {
    if (!retiredDeepLink) return;
    let active = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: profile } = user
        ? await supabase.from('profiles').select('onboarding_done').eq('id', user.id).maybeSingle()
        : { data: null };
      if (!active) return;
      if (profile?.onboarding_done) {
        const next = window.localStorage.getItem('atman_auth_next');
        if (next?.startsWith('/')) window.localStorage.removeItem('atman_auth_next');
        router.replace(next?.startsWith('/') ? next : '/home');
        return;
      }
      window.history.replaceState({ onboardingStep: 'splash' }, '', '/onboarding');
      setCheckingDeepLink(false);
    })();
    return () => { active = false; };
  }, [retiredDeepLink, router]);

  const PREV: Partial<Record<Step, Step>> = { terms: 'splash', role: 'terms', license: 'role' };
  const prevStep = step === 'info' ? (attendanceInvite ? 'terms' : 'role') : PREV[step];

  return (
    <main className="min-h-screen bg-white">
      {checkingDeepLink && <div className="min-h-screen flex items-center justify-center"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}
      {!checkingDeepLink && <>
      {/* 단계 이동 중 오입력 복구용 뒤로가기 */}
      {prevStep && !submitting && (
        <button
          type="button"
          aria-label="이전 단계로"
          onClick={() => go(prevStep)}
          className="fixed top-[calc(env(safe-area-inset-top)+8px)] left-4 z-40 w-11 h-11 rounded-full bg-bg text-ink text-[18px] flex items-center justify-center active:opacity-70"
        >
          ←
        </button>
      )}
      {step === 'splash' && <Splash inviteVariant={inviteVariant} />}
      {step === 'terms' && <Terms birth={fields.birth ?? ''} setBirth={birth => setEdits(current => ({ ...current, birth }))} onNext={(value) => { setTerms(value); if (attendanceInvite) { setRole('other'); go('info'); } else { go('role'); } }} />}
      {/* 가입은 짧게 — 면허·서류는 가입 뒤 내 정보 > 프로필에서(자격은 사업장이 근무 확정 전에 확인), 계좌는 내 정보 > 지급 계좌에서 받는다 */}
      {step === 'role' && <RoleSelect current={role} onNext={(value) => { setRole(value); go('info'); }} />}
      {step === 'license' && demoSession && <p role="status" className="mx-6 mt-16 rounded-xl bg-bg px-4 py-3 text-[13px] font-bold text-sub">{DEMO_SAVE_NOTICE}</p>}
      {step === 'license' && <LicenseUpload role={role} onNext={({ file, number }) => { setLicenseFile(file); setLicenseNumber(number); go('info'); }} onSkip={() => { setLicenseFile(null); setLicenseNumber(''); go('info'); }} />}
      {step === 'info' && terms && <BasicInfo birthDate={terms.birthDate} name={fields.name ?? ''} phone={fields.phone ?? ''} onEdit={change => setEdits(current => ({ ...current, ...change }))} fromKakao={Boolean(prefill.name || prefill.phone)} attendanceInvite={attendanceInvite} submitting={submitting} submitError={submitError} onNext={(value) => { void handleSubmit(value, attendanceInvite ? 'other' : role); }} />}
      </>}
    </main>
  );
}

export default function OnboardingPage() {
  // 계정이 바뀌면 앞 계정의 생년월일·이름·연락처와 동의 상태도 함께 비운다.
  const account = workerAccount(supabase);
  const generation = useSyncExternalStore(account.subscribe, account.version, () => 0);
  return <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}><OnboardingInner key={generation} /></Suspense>;
}
