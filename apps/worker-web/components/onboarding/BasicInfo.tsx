'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { AREA_COORDS, SUGGESTIONS } from '@/lib/service-areas';
import { DEFAULT_AREA, DEFAULT_AREA_TEXT } from '@/lib/default-area';

const DEFAULT_AREA_RADIUS = DEFAULT_AREA.radius_km;
import { displayBirthDate } from '@/lib/birth-date';
import { nearestArea } from '@/lib/signup-area';

// area: 가입 화면에서 고른 활동 지역 이름(서비스 지역 중 하나). 고르지 않으면 null — 가입은 지금처럼 기본 지역으로 시작한다.
export type BasicInfoValue = { name: string; phone: string; area?: string | null };

function formatPhone(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

export function BasicInfo({
  birthDate, name, phone, fromKakao, onEdit, attendanceInvite = false, submitting = false, submitError = '', onNext,
}: {
  birthDate: string;
  name: string;
  phone: string;
  fromKakao: boolean;
  onEdit: (change: Partial<Pick<BasicInfoValue, 'name' | 'phone'>>) => void;
  attendanceInvite?: boolean;
  submitting?: boolean;
  submitError?: string;
  onNext: (value: BasicInfoValue) => void;
}) {
  const phoneDigits = phone.replace(/\D/g, '');
  const phoneValid = /^010\d{8}$/.test(phoneDigits);
  const valid = name.trim().length >= 2 && (attendanceInvite ? phoneDigits.length === 0 || phoneValid : phoneValid);
  // 활동 지역은 처음에 비어 있다(전에는 모두 '수원 팔달구'로 고정 시작). 칩 한 번 또는 '내 위치로 고르기' 한 번으로 정한다.
  const [area, setArea] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [areaNote, setAreaNote] = useState('');
  // 고른 칩이 가로 줄 밖에 있으면 보이게 당긴다(내 위치로 고른 경우)
  function showChip(label: string) {
    requestAnimationFrame(() => document.querySelector(`[data-area="${label}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
  }
  function pickNearest() {
    if (locating) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setAreaNote('이 브라우저에서는 위치를 쓸 수 없어요. 아래에서 골라 주세요.'); return; }
    setLocating(true); setAreaNote('');
    navigator.geolocation.getCurrentPosition((position) => {
      const label = nearestArea({ lat: position.coords.latitude, lng: position.coords.longitude }, SUGGESTIONS, AREA_COORDS);
      if (label) { setArea(label); showChip(label); }
      else setAreaNote('가까운 서비스 지역이 아직 없어요. 지금은 아래 지역에서만 공고가 올라와요.');
      setLocating(false);
    }, () => {
      setAreaNote('위치를 확인하지 못했어요. 아래에서 골라 주세요.');
      setLocating(false);
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
  }

  return (
    <div className="flex flex-col min-h-screen px-6 pt-14 pb-10 [@media(max-height:700px)]:pt-12 [@media(max-height:700px)]:pb-6">
      <p className="text-[13px] font-medium text-tertiary mb-2">{attendanceInvite ? '근무자 간편 등록' : '마지막 단계'}</p>
      <h1 className="text-[28px] font-bold text-ink letter-tight mb-2">{attendanceInvite ? '내 인적사항을 등록해요' : fromKakao ? '본인 정보를 확인해 주세요' : '본인 정보를 입력해 주세요'}</h1>
      <p className="text-[15px] text-sub mb-8 [@media(max-height:700px)]:mb-4">{attendanceInvite ? '이름으로 사업장 프로필을 만들어요. 전화번호는 선택이며 관리자에게 공개하지 않아요.' : '지원자 확인과 급여 지급에 사용돼요.'}</p>

      <label htmlFor="worker-name" className="text-[13px] font-semibold text-sub mb-1.5">이름 (실명)</label>
      <input id="worker-name" type="text" autoComplete="name" placeholder="홍길동" value={name} onChange={(e) => onEdit({ name: e.target.value })} className="w-full h-[52px] px-4 bg-white rounded-card border border-line text-[16px] text-ink placeholder:text-tertiary focus:border-primary outline-none mb-5 [@media(max-height:700px)]:mb-4" />

      <label className="text-[13px] font-semibold text-sub mb-1.5">생년월일</label>
      <div className="w-full h-[52px] px-4 bg-bg rounded-card border border-line text-[16px] text-sub flex items-center mb-5 [@media(max-height:700px)]:mb-4">{displayBirthDate(birthDate)}</div>

      <label htmlFor="worker-phone" className="text-[13px] font-semibold text-sub mb-1.5">휴대폰 번호 {attendanceInvite && <span className="font-normal text-tertiary">· 선택</span>}</label>
      <input id="worker-phone" type="tel" inputMode="numeric" autoComplete="tel" placeholder={attendanceInvite?'입력하지 않아도 가입할 수 있어요':'010-0000-0000'} value={formatPhone(phone)} onChange={(e) => onEdit({ phone: formatPhone(e.target.value) })} className="w-full h-[52px] px-4 bg-white rounded-card border border-line text-[16px] text-ink placeholder:text-tertiary focus:border-primary outline-none mb-2" />
      <p className="text-[13px] text-tertiary">{attendanceInvite ? '입력해도 상대방에게는 보이지 않으며, 초대 수락은 일회용 링크로 확인해요.' : '공고 지원·채용 확정·급여 상태 알림을 받을 번호예요.'}</p>

      {/* 활동 지역 — 비어 있는 채로 시작하고 칩 한 번으로 고른다(2026-12-22 깎기 8, 전에는 모두 수원 팔달구로 고정 시작).
          칩은 한 줄 가로 넘김 — 두 줄이면 375×667 에서 '가입 완료'가 첫 화면 밖으로 밀린다. 낮은 화면은 위 여백도 조금 줄였다.
          고르지 않아도 가입은 된다(지금처럼 기본 지역). 초대로 온 직원은 근무를 찾지 않아 지역이 없다. */}
      {!attendanceInvite && <fieldset className="mt-4 min-w-0">
        <legend className="text-[13px] font-semibold text-sub mb-1.5">활동 지역 <span className="font-normal text-tertiary">· 공고 알림을 받을 곳 · 선택</span></legend>
        <div className="-mx-6 flex gap-1.5 overflow-x-auto whitespace-nowrap px-6 pb-1 [scrollbar-width:none]">
          <button type="button" onClick={pickNearest} disabled={locating} className="min-h-11 shrink-0 rounded-full border border-line bg-white px-3 text-[13px] font-bold text-ink disabled:opacity-60">{locating ? '위치 확인 중…' : '내 위치로 고르기'}</button>
          {SUGGESTIONS.map((label) => <button key={label} type="button" data-area={label} aria-pressed={area === label} onClick={() => { setArea(area === label ? null : label); setAreaNote(''); }}
            className={`min-h-11 shrink-0 rounded-full border px-3 text-[13px] font-bold ${area === label ? 'border-primary bg-primary-light text-primary-dark' : 'border-line bg-white text-sub'}`}>{label}</button>)}
        </div>
        <p role="status" className="mt-2 text-[13px] text-tertiary">{areaNote || (area ? `${area}·반경 ${DEFAULT_AREA_RADIUS}km로 시작해요. 가입 뒤에도 바꿀 수 있어요.` : `고르지 않으면 ${DEFAULT_AREA_TEXT}로 시작해요.`)}</p>
      </fieldset>}

      {submitError && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-3 text-[13px] font-bold text-red-600">{submitError}</p>}

      <div className="mt-auto">
        <Button onClick={() => onNext({ name: name.trim(), phone: formatPhone(phone), area: attendanceInvite ? null : area })} disabled={!valid || submitting} variant={valid ? 'primary' : 'outline'}>{submitting ? (attendanceInvite ? '등록 중...' : '가입하는 중...') : attendanceInvite ? '등록하고 초대 확인하기' : '가입 완료'}</Button>
      </div>
    </div>
  );
}
