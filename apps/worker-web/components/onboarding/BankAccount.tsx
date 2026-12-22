'use client';

import { useState, type ClipboardEvent } from 'react';
import { Button } from '@/components/ui/Button';

const BANKS = [
  { code: '090', name: '카카오뱅크' }, { code: '092', name: '토스뱅크' }, { code: '089', name: '케이뱅크' },
  { code: '088', name: '신한' }, { code: '004', name: 'KB국민' },
  { code: '081', name: '하나' }, { code: '020', name: '우리' },
  { code: '011', name: 'NH농협' }, { code: '003', name: 'IBK기업' },
  { code: '045', name: '새마을금고' }, { code: '048', name: '신협' }, { code: '071', name: '우체국' }, { code: '007', name: '수협' },
  { code: '023', name: 'SC제일' }, { code: '027', name: '씨티' }, { code: '002', name: '산업' },
  { code: '031', name: 'iM뱅크(대구)' }, { code: '032', name: '부산' }, { code: '039', name: '경남' },
  { code: '034', name: '광주' }, { code: '037', name: '전북' }, { code: '035', name: '제주' },
] as const;

export type BankAccountValue = { bankCode: string; bankName: string; accountNumber: string };

// 목록 표기와 번호 한 묶음이 정확히 일치할 때만 은행까지 바꾼다.
function accountPair(text: string) {
  const match = /^(\S+)\s+(\d+(?:-\d+)*)$/.exec(text.trim());
  if (!match) return null;
  const bank = BANKS.find(item => item.name === match[1]);
  const digits = match[2].replace(/-/g, '');
  if (!bank || digits.length < 8 || digits.length > 20) return null;
  // 하이픈 양쪽이 각각 온전한 번호일 수 있으면 은행을 자동 선택하지 않는다.
  let offset = 0;
  for (const group of match[2].split('-')) {
    offset += group.length;
    if (offset >= 8 && digits.length - offset >= 8) return null;
  }
  return { bank, digits };
}

// 자주 쓰는 은행은 펼쳐 둔 버튼으로 바로 고른다 — 목록을 여는 한 번을 없앴다(2026-12-09, 계좌 등록 6 → 3). 나머지는 '다른 은행'에서
const QUICK_BANK_CODES = ['090', '092', '004', '088', '081', '020', '011', '003'] as const;

// onSkip 이 오면 계좌 없이 가입을 끝낼 수 있다. 사업장이 초대한 직원은 급여를
// 사업장에서 직접 받으므로 가입 첫날 계좌를 요구할 이유가 없다.
// compact: 설정 화면 안에 끼워 넣을 때 (온보딩용 제목·여백 없이 은행·계좌번호·저장 버튼만)
// skipLabel·skipHint: 건너뛰기 버튼 문구와 그 아래 한 줄 (긱 초대 가입은 '근태·지급에서 나중에 등록'을 알려 준다)
export function BankAccount({ onNext, onSkip, submitting, submitError, compact = false, shareOnInviteAccept = false, skipLabel = '계좌 없이 시작하기 · 나중에 등록', skipHint }: { onNext: (value: BankAccountValue) => void; onSkip?: () => void; submitting?: boolean; submitError?: string; compact?: boolean; shareOnInviteAccept?: boolean; skipLabel?: string; skipHint?: string }) {
  const [bankCode, setBankCode] = useState('');
  const [account, setAccount] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const selected = BANKS.find((bank) => bank.code === bankCode);

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const pair = accountPair(event.clipboardData.getData('text/plain'));
    // 나머지는 기본 붙여넣기와 onChange에 맡겨 선택 영역 교체와 숫자 20자리 제한을 유지한다.
    if (!pair) return;
    event.preventDefault();
    setBankCode(pair.bank.code);
    setAccount(pair.digits);
    setShowDropdown(false);
  }

  return (
    <div className={compact ? 'flex flex-col' : 'flex flex-col min-h-screen px-6 pt-14 pb-10'}>
      {!compact && <p className="text-[13px] font-medium text-tertiary mb-2">가입 정보 마지막</p>}
      {!compact && <h1 className="text-[28px] font-bold text-ink letter-tight mb-2">임금 지급 계좌</h1>}
      {/* 초대 가입에서는 저장하면 수락과 함께 바로 전달된다 — 아래 안내와 반대되는 말을 같이 보여 줬다(2026-11-11 단기 근로 QA) */}
      {!compact && <p className="text-[15px] text-sub mb-8">{shareOnInviteAccept ? '저장하면 초대 수락과 함께 이 근무지의 지급 담당자에게 전달돼요.' : '미리 안전하게 저장해 두고, 근무 완료 뒤 내가 전달할 때만 해당 관리자에게 보여요.'}</p>}
      <div className="relative mb-4">
        <p id="bank-label" className="block text-[13px] font-bold text-ink mb-2">은행</p>
        <div role="group" aria-labelledby="bank-label" className="grid grid-cols-3 gap-2">
          {QUICK_BANK_CODES.map((code) => { const bank = BANKS.find((item) => item.code === code)!; const on = bankCode === code; return <button key={code} type="button" aria-pressed={on} onClick={() => { setBankCode(code); setShowDropdown(false); }} className={`h-11 rounded-xl border px-2 text-[14px] font-bold ${on ?'border-primary bg-primary-light text-primary-dark' : 'border-line bg-white text-ink'}`}>{bank.name}</button>; })}
          {(() => { const other = selected && !(QUICK_BANK_CODES as readonly string[]).includes(selected.code); return <button type="button" aria-haspopup="listbox" aria-expanded={showDropdown} aria-controls="bank-options" aria-pressed={Boolean(other)} onClick={() => setShowDropdown((value) => !value)} className={`h-11 rounded-xl border px-2 text-[14px] font-bold ${other ?'border-primary bg-primary-light text-primary-dark' : 'border-line bg-white text-sub'}`}>{other ? selected!.name : '다른 은행'} <span aria-hidden="true">⌄</span></button>; })()}
        </div>
        {showDropdown && <div id="bank-options" role="listbox" aria-labelledby="bank-label" className="absolute top-full left-0 right-0 mt-1 bg-white rounded-card shadow-card border border-line z-10 overflow-hidden">{BANKS.map((bank) => <button type="button" role="option" aria-selected={bank.code === bankCode} key={bank.code} onClick={() => { setBankCode(bank.code); setShowDropdown(false); }} className="w-full px-4 py-3.5 text-left text-[16px] text-ink hover:bg-bg border-b border-line last:border-0">{bank.name}</button>)}</div>}
      </div>
      <label htmlFor="account-number" className="text-[13px] font-bold text-ink mb-2">계좌번호</label>
      <input id="account-number" type="tel" inputMode="numeric" autoComplete="off" aria-describedby="account-paste account-help"
        placeholder="숫자만 입력" value={account} onPaste={handlePaste}
        onChange={(e) => setAccount(e.target.value.replace(/\D/g, '').slice(0, 20))} className="w-full h-[52px] px-4 bg-white rounded-card border border-line text-[16px] text-ink placeholder:text-tertiary focus:border-primary outline-none mb-2" />
      <p id="account-paste" className="mb-3 text-[13px] leading-5 text-sub">
        목록의 은행명과 계좌번호를 띄어 써서 붙여넣으면 은행도 선택돼요. 그 외에는 숫자만 입력돼요. 저장 전에 두 칸을 확인해 주세요.
      </p>
      <div className={`bg-bg border border-line rounded-xl p-3 ${compact ? "mb-4" : "mb-10"}`}>
        <p id="account-help" className="text-[13px] text-sub leading-5">{shareOnInviteAccept
          ? '계좌번호는 서버에서 암호화해요. 다음 화면에서 초대를 수락하면 해당 근무지의 지급 담당자에게만 전달돼요.'
          : '계좌번호는 서버에서 암호화해요. 등록만으로 관리자에게 공개되지 않으며, 내가 전달한 근무지에서만 확인할 수 있어요.'}</p>
      </div>
      <div className="mt-auto">
        {submitError && <p role="alert" className="text-[13px] font-bold text-red-600 text-center mb-3">{submitError}</p>}
        <Button onClick={() => selected && onNext({ bankCode: selected.code, bankName: selected.name, accountNumber: account })} disabled={!selected || account.length < 8 || submitting}>{submitting ? '처리 중...' : shareOnInviteAccept ? '계좌 저장하고 초대로 돌아가기' : compact ? '계좌 저장하기' : '등록하고 시작하기'}</Button>
        {onSkip && (
          <button type="button" onClick={onSkip} disabled={submitting} className="mt-3 h-11 w-full text-[14px] font-bold text-sub disabled:opacity-50">
            {skipLabel}
          </button>
        )}
        {onSkip && skipHint && <p className="mt-1 text-center text-[12px] leading-5 text-sub">{skipHint}</p>}
      </div>
    </div>
  );
}
