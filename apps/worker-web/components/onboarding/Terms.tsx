'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { birthDigits, formatBirthInput, toBirthDate } from '@/lib/birth-date';

export const CONSENT_VERSION = '2026-10-02';

export type TermsValue = {
  birthDate: string;
  consents: Array<{ type: string; version: string; granted: boolean }>;
};

const REQUIRED = [
  { id: 'age_over_18', label: '만 18세 이상입니다', href: null },
  { id: 'terms_of_service', label: '서비스 이용약관 동의', href: '/legal/terms' },
  { id: 'privacy_policy', label: '개인정보 수집·이용 동의', href: '/legal/privacy' },
  { id: 'location_data', label: '위치정보 이용 동의', href: '/legal/location' },
] as const;

// 누르는 곳은 둘 — 생년월일 한 칸, 그리고 동의와 '계속'을 겸하는 버튼(2026-12-09, 전에는 전체 동의 1 + 연·월·일 3 + 계속 1).
// 필수 넷은 하나라도 빠지면 가입할 수 없어 따로 체크하게 하지 않고, 항목과 '보기'를 그대로 보여 준 뒤 버튼 한 번으로 받는다.
// 선택(마케팅)은 그 버튼에 묶지 않는다 — 직접 켠 사람만 동의로 남는다.
export function Terms({ birth, setBirth, onNext }: {
  birth: string;
  setBirth: (birth: string) => void;
  onNext: (value: TermsValue) => void;
}) {
  const [marketing, setMarketing] = useState(false);
  const birthDate = toBirthDate(birth);

  function agreeAndContinue() {
    if (!birthDate) return;
    onNext({
      birthDate,
      consents: [
        ...REQUIRED.map((item) => ({ type: item.id, version: CONSENT_VERSION, granted: true })),
        { type: 'marketing', version: CONSENT_VERSION, granted: marketing },
      ],
    });
  }

  return (
    <div className="flex flex-col min-h-screen">
      <div className="flex-1 bg-black/40" />
      <div className="bg-white rounded-t-[24px] flex flex-col max-h-[92vh]">
        <div className="px-6 pt-6 pb-2 flex-shrink-0">
          <div className="w-10 h-1 bg-line rounded mx-auto mb-4" />
          <h2 className="text-[22px] font-bold text-ink mb-1">이용 전 확인해 주세요</h2>
          <p className="text-[15px] text-sub">카카오에서 받은 이름·휴대폰 번호·생년월일은 미리 채워요. 내용을 확인하고 빈칸은 직접 입력해 주세요.</p>
        </div>
        <div className="overflow-y-auto flex-1 px-6 pt-3">
          <div className="bg-bg rounded-card p-4 mb-2">
            <label htmlFor="birth-date" className="block text-[14px] font-semibold text-sub mb-2">생년월일 8자리</label>
            <input id="birth-date" type="tel" inputMode="numeric" autoComplete="bday" value={formatBirthInput(birth)} onChange={(e) => setBirth(birthDigits(e.target.value))} placeholder="예: 19900101" aria-describedby={birth.length === 8 && !birthDate ? 'birth-date-error' : undefined} className="w-full h-12 rounded-xl border border-line bg-white px-4 text-[16px] font-bold text-ink outline-none focus:border-primary placeholder:text-tertiary placeholder:font-normal" />
          </div>
          {birth.length === 8 && !birthDate && <p id="birth-date-error" role="alert" className="text-[12px] font-bold text-red-600 mb-2">생년월일을 다시 확인해 주세요. 만 18세 이상만 가입할 수 있어요.</p>}
          <ul className="mt-3">
            {/* '보기' 링크는 누르는 범위가 44px 이 되게 한다(2026-11-10 QA: 44px 미만 10곳) */}
            {REQUIRED.map((item) => (
              <li key={item.id} className="flex min-h-11 items-center justify-between gap-2">
                <span className="text-[15px] text-ink"><span className="text-primary font-medium">(필수) </span>{item.label}</span>
                {item.href && <Link href={item.href} target="_blank" aria-label={`${item.label} 보기`} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-[13px] text-tertiary underline px-2">보기</Link>}
              </li>
            ))}
          </ul>
          <div className="h-px bg-line my-2" />
          <div className="flex items-center justify-between w-full mb-1">
            <button type="button" role="checkbox" aria-checked={marketing} onClick={() => setMarketing((value) => !value)} className="flex min-h-11 flex-1 items-center gap-3 text-left">
              <span className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${marketing ? 'bg-primary' : 'border-2 border-line'}`}>
                {marketing && <svg width="12" height="9" viewBox="0 0 12 9" fill="none" aria-hidden="true"><path d="M1 4L4.5 7.5L11 1" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              </span>
              <span className="text-[15px] text-ink"><span className="text-tertiary font-medium">(선택) </span>마케팅 알림 수신</span>
            </button>
            <Link href="/legal/marketing" target="_blank" aria-label="마케팅 알림 수신 보기" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-[13px] text-tertiary underline px-2">보기</Link>
          </div>
        </div>
        <div className="px-6 pb-10 pt-3 flex-shrink-0 border-t border-line">
          <Button onClick={agreeAndContinue} disabled={!birthDate}>필수 항목에 모두 동의하고 계속하기</Button>
        </div>
      </div>
    </div>
  );
}
