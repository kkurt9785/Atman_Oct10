import Link from 'next/link';
import { COMPANY } from '@/components/legal/LegalDoc';
import { AccountDeletionAccess } from '@/components/settings/AccountDeletionAccess';
import { BackButton } from '@/components/BackButton';

export const metadata = { title: '잇닿 계정 및 개인정보 삭제', robots: { index: false, follow: false } };

export default function AccountDeletionPage() {
  return <main className="mx-auto min-h-screen max-w-lg bg-white px-6 pb-10 pt-4">
    {/* 설치한 앱에는 브라우저 뒤로가기가 없다 — 설정·스토어 어디서 왔든 앞 화면으로 */}
    <BackButton href="/" label="이전 화면" anyPrevious />
    <p className="mt-4 text-[14px] font-bold text-primary">잇닿 근무자 - 간호사·약사 근무와 출퇴근<br />KESHER({COMPANY.name})</p>
    <h1 className="mt-3 text-[26px] font-extrabold text-ink">계정 및 개인정보 삭제</h1>
    <p className="mt-3 text-[15px] leading-6 text-sub">앱을 설치하지 않아도 이 웹페이지에서 삭제를 진행할 수 있어요. 가입할 때 사용한 카카오 계정으로 본인을 확인한 뒤, 삭제 안내를 읽고 직접 요청해 주세요.</p>
    <AccountDeletionAccess />
    <section className="mt-8 space-y-3 text-[14px] leading-[1.7] text-sub [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
      <h2 className="text-[17px] font-bold text-ink">삭제되는 정보와 보관되는 기록</h2>
      <p>근무자가 탈퇴하면 로그인 계정, 연락처, 생년월일 중 월·일, 프로필 사진, 최근 근무지, 활동 지역, 전체 계좌번호와 예금주 정보, 알림 설정, 면허·자격번호를 삭제합니다. 면허증·자격증·이력서 파일(사진·PDF)은 탈퇴 후 서버에서 순차적으로 삭제합니다.</p>
      <p>아직 답변이 없는 근무 요청과 지원, 본인이 올린 진행 중인 대타 요청은 취소합니다. 본인이 맡기로 한 다른 사람의 대타 요청은 다시 모집 상태로 돌아갑니다.</p>
      <p>근무·지급 이력 확인을 위해 근무자 프로필의 이름, 출생연도, 경력 연수, 근무 부서와 계좌번호 끝 4자리를 탈퇴 후 3년간 보관합니다. 이후 이 정보를 지우거나 가리고 동의·철회 기록은 삭제합니다. 직군과 근무·출퇴근·지급 내역은 남습니다.</p>
      <p>탈퇴 후 3년이 지나면 공고 지원 대화에서 시스템 안내를 제외한 양쪽의 메시지 본문을 삭제 안내 문구로 바꿉니다. 워크룸에서는 탈퇴한 근무자가 보낸 글만 본문을 삭제 안내 문구로, 발신자명을 ‘탈퇴한 회원’으로 바꿉니다.</p>
      <p>워크룸의 관리자 답글과 시스템 안내는 그대로 남습니다. 사업장 직원 명부와 워크룸 참여 알림에 기록된 이름도 별도로 보관합니다.</p>
      <p>친구 초대 코드와 연결 내역, 보상 기록은 초대·보상 이력 관리를 위해 탈퇴 후에도 보관하며, 3년 후 자동 삭제 대상에 포함되지 않습니다.</p>
      <p>앞으로 확정된 근무가 있으면 사업장과 정리가 필요합니다. 관리자 계정은 운영 중인 사업장을 먼저 종료해야 하며, 근무자 계정을 함께 사용하면 관리자 연결과 근무자 탈퇴를 각각 처리합니다.</p>
      <a href="https://admin.itdot.co.kr/settings?section=account" className="inline-flex min-h-11 items-center font-bold text-primary underline">관리자 계정 삭제 화면 열기</a>
      <h2 className="pt-3 text-[17px] font-bold text-ink">로그인하거나 삭제할 수 없다면</h2>
      <p>고객센터 <a href={`tel:${COMPANY.phone}`} className="font-bold text-primary underline">{COMPANY.phone}</a>로 계정 삭제를 요청해 주세요. 본인 확인에 필요한 절차와 보관 대상 기록을 안내합니다. 비밀번호나 전체 계좌번호는 보내지 마세요.</p>
      <Link href="/legal/privacy" className="inline-flex min-h-11 items-center font-bold text-primary underline">개인정보 처리방침 확인</Link>
    </section>
  </main>;
}
