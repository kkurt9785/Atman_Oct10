'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BackButton } from '@/components/BackButton';
import { getGigworkerModePreference, setGigworkerModePreference } from '@/lib/worker-mode';
import { useDemoSession } from '@/lib/demo-session';
import { withdrawWorkerAccount } from '@/lib/withdraw-account';
import { supabase } from '@/lib/supabase';
import { withdrawMentionsLicense } from '@/lib/profile-fields';

export default function WithdrawPage() {
  const demo = useDemoSession();
  if (demo === null) return <main className="p-5 text-sub" role="status">계정을 확인하고 있어요.</main>;
  if (demo === false) return <WithdrawForm />;

  const settings = demo === 'gig' ? '앱 설정' : '내 정보';
  return (
    <main className="min-h-screen bg-bg px-5 pb-28 pt-6">
      <BackButton href={demo === 'gig' ? '/gig/settings' : '/settings'} label={settings} />
      <h1 className="mt-3 text-[24px] font-extrabold text-ink">회원 탈퇴</h1>
      <p className="mt-2 text-[14px] leading-6 text-sub">여러 사람이 함께 쓰는 시연 계정은 탈퇴할 수 없어요.</p>
      <p className="mt-4 text-[14px] leading-6 text-sub">{settings} 화면으로 돌아가 ‘처음 화면으로’를 눌러 시연을 끝내세요. 본인 계정으로 로그인한 뒤 내 정보 또는 초대 근무의 앱 설정에서 ‘회원 탈퇴’를 선택해 주세요.</p>
      <Link href="/account-deletion" className="mt-2 inline-flex min-h-11 items-center text-[14px] font-bold text-primary underline">웹에서 계정 삭제 방법과 보관되는 기록 확인하기</Link>
    </main>
  );
}

// 일반 계정으로 확인된 뒤에만 개인정보를 조회하고 탈퇴 절차를 연다.
function WithdrawForm() {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  // 면허 삭제 안내는 면허를 낼 일이 있는 직군이거나 실제로 올린 사람에게만 — 못 읽으면 그대로 보여 준다(lib/profile-fields.ts)
  const [mentionsLicense, setMentionsLicense] = useState(true);
  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error: loadError } = await supabase.from('workers').select('role, license_number, license_photo_url').eq('auth_user_id', user.id).maybeSingle();
      if (active && !loadError && data) setMentionsLicense(withdrawMentionsLicense(data));
    })().catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function withdraw() {
    if (!agreed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await withdrawWorkerAccount();
      setGigworkerModePreference(false);
      try { window.localStorage.clear(); } catch { /* 저장소 접근 불가 */ }
      setDone(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '처리 결과를 확인하지 못했어요. 다시 시도해 주세요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (done) {
    return (
      <main className="min-h-screen bg-white px-6 pt-20 text-center">
        <p className="text-[22px] font-extrabold text-ink">탈퇴가 끝났어요</p>
        <p className="mt-3 text-[14px] leading-6 text-sub">그동안 잇닿을 이용해 주셔서 고마워요.<br />다시 일을 찾을 때 언제든 카카오로 새로 시작할 수 있어요.</p>
        <Link href="/" className="mt-8 inline-flex h-12 items-center justify-center rounded-btn bg-bg px-6 text-[15px] font-bold text-ink">처음 화면으로</Link>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-bg px-5 pb-28 pt-6">
      {!busy && <BackButton href="/" label="이전 화면" anyPrevious />}
      <h1 className="mt-3 text-[24px] font-extrabold text-ink">회원 탈퇴</h1>
      <p className="mt-2 text-[14px] leading-6 text-sub">탈퇴하면 바로 처리되고 되돌릴 수 없어요.</p>

      <section className="mt-5 rounded-2xl bg-white p-5 shadow-sm">
        <p className="text-[15px] font-bold text-ink">탈퇴하면 삭제돼요</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] leading-6 text-sub">
          <li>로그인 계정, 연락처, 생년월일 중 월·일, 프로필 사진, 최근 근무지</li>
          <li>활동 지역, 전체 계좌번호와 예금주 정보, 알림 설정</li>
          {mentionsLicense && <li>면허·자격번호와 면허증·자격증·이력서 파일(사진·PDF)</li>}
        </ul>
        {mentionsLicense && <p className="mt-2 text-[12px] leading-5 text-sub">서류 파일은 탈퇴 후 서버에서 순차 삭제해요. 일시적으로 실패하면 자동으로 다시 처리해요.</p>}
        <p className="mt-4 text-[15px] font-bold text-ink">근무 요청과 지원은 취소돼요</p>
        <p className="mt-2 text-[14px] leading-6 text-sub">아직 답변이 없는 근무 요청과 지원, 내가 올린 진행 중인 대타 요청은 취소돼요. 내가 맡기로 한 다른 사람의 대타 요청은 다시 모집 상태로 돌아가요.</p>
        <p className="mt-4 text-[15px] font-bold text-ink">탈퇴 후 3년이 지나면 이렇게 처리해요</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] leading-6 text-sub">
          <li>근무·지급 이력 확인을 위해 보관한 근무자 프로필의 이름, 출생연도, 경력 연수, 근무 부서와 계좌번호 끝 4자리를 지우거나 가려요. 동의·철회 기록은 삭제해요. 직군과 근무·출퇴근·지급 내역은 남아요.</li>
          <li>공고 지원 대화에서는 시스템 안내를 제외하고 양쪽이 보낸 메시지 본문을 삭제 안내 문구로 바꿔요.</li>
          <li>워크룸에서는 내가 보낸 글만 본문을 삭제 안내 문구로, 발신자명을 ‘탈퇴한 회원’으로 바꿔요.</li>
        </ul>
        <p className="mt-4 text-[15px] font-bold text-ink">3년 뒤에도 따로 남는 기록이 있어요</p>
        <p className="mt-2 text-[14px] leading-6 text-sub">워크룸의 관리자 답글과 시스템 안내는 그대로 남아요. 사업장 직원 명부와 워크룸 참여 알림에 적힌 이름도 따로 보관해요.</p>
        <p className="mt-2 text-[14px] leading-6 text-sub">친구 초대 코드와 연결 내역, 보상 기록은 초대·보상 이력 관리를 위해 보관하며 3년 뒤에도 자동으로 삭제되지 않아요.</p>
        <p className="mt-4 rounded-xl bg-bg px-3 py-2.5 text-[13px] leading-5 text-sub">앞으로 확정된 근무가 남아 있으면 탈퇴할 수 없어요. 내 근무에서 대타를 구하거나 사업장과 먼저 정리해 주세요.</p>
      </section>

      <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <input type="checkbox" checked={agreed} disabled={busy} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#4A2FD0]" />
        <span className="text-[14px] font-semibold text-ink">위 내용을 확인했고 탈퇴할게요</span>
      </label>

      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-[13px] font-bold text-red-600">{error}</p>}

      <button type="button" onClick={withdraw} disabled={!agreed || busy} className="mt-4 h-12 w-full rounded-btn border border-red-200 bg-white text-[15px] font-bold text-red-600 disabled:opacity-50">
        {busy ? '처리 중…' : '탈퇴하기'}
      </button>
      <button type="button" disabled={busy} onClick={() => router.replace(getGigworkerModePreference() ? '/gig/settings' : '/settings')} className="mt-2 flex h-12 w-full items-center justify-center rounded-btn bg-primary text-[15px] font-extrabold text-white disabled:opacity-50">계속 이용할게요</button>
    </main>
  );
}
