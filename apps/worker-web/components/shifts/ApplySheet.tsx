'use client';

import { useEffect, useRef, useState } from 'react';
import type { Shift } from '@/app/shifts/page';
import { applyToShift } from '@/lib/shifts';
import { shiftDates } from '@/lib/shift-dates';
import { SHIFT_ROLE_LABEL } from '@/lib/roles';
import { slotLabel } from '@/lib/work-agenda';
import { distanceKm, facilityName, facilityOf, mobilityLabel, timeLabel } from '@/lib/shift-display';
import { payBasisLabel } from '@/lib/shift-pay-basis';
import { overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import { loadPublicFlags, type PublicFlags } from '@/lib/public-flags';
import { PublicFlagNotes } from './PublicFlags';
import { ReportPostingForm } from './ReportPostingForm';
import { PushNudge } from '@/components/worker/PushNudge';

type Props = {
  shift: Shift;
  slotName?: string;
  onClose: () => void;
  // 홈은 성공 즉시 집계를 갱신하고 완료 창은 그대로 둔다. 목록·지도는 기존 확인 동작을 쓴다.
  onSuccess?: (shiftId: string) => void;
  onApplied?: () => void;
};

type ApplyState = 'confirm' | 'loading' | 'success' | 'no_auth' | 'no_worker' | 'error';

export function ApplySheet({ shift, slotName, onClose, onApplied = onClose, onSuccess }: Props) {
  const [state, setState] = useState<ApplyState>('confirm');
  const [errorMsg, setErrorMsg] = useState('');
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 직업안정법 §25 — 목록·지도에서 사업장 시트를 거치지 않고 바로 지원하므로 공표 정보는 여기서 확인하고 보여 준다.
  // 확인 못 하면 지원 버튼을 잠근다(공표 사업장인데 문구 없이 지원되는 일이 없게)
  const [flags, setFlags] = useState<PublicFlags | null>(null);
  const [flagsState, setFlagsState] = useState<'loading' | 'ok' | 'error'>(shift.facility_id ? 'loading' : 'ok');
  const [flagsRetry, setFlagsRetry] = useState(0);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    sheetRef.current?.focus();
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busyRef.current) closeRef.current();
      }
      if (event.key !== 'Tab') return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const controls = Array.from(sheet.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]'));
      const first = controls[0], last = controls[controls.length - 1];
      if (!first) { event.preventDefault(); sheet.focus(); }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === sheet)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (!shift.facility_id) return;
    let active = true;
    setFlagsState('loading');
    void loadPublicFlags([shift.facility_id]).then((map) => {
      if (!active) return;
      if (!map) { setFlagsState('error'); return; }
      setFlags(map.get(shift.facility_id) ?? null); setFlagsState('ok');
    }, () => { if (active) setFlagsState('error'); });
    return () => { active = false; };
  }, [shift.facility_id, flagsRetry]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
    sheetRef.current?.focus();
  }, [state]);

  const pay = shift.estimated_total_pay.toLocaleString('ko-KR');
  const hourlyWage = shift.hourly_wage.toLocaleString('ko-KR');
  const facility = facilityOf(shift);
  const payBasis = payBasisLabel(shift);
  const dates = shiftDates(shift);
  const sameDay = Boolean(dates && dates.first === dates.last);
  const mobility = mobilityLabel(shift);

  async function handleApply() {
    if (busyRef.current) return;
    busyRef.current = true;
    setState('loading');
    try {
      const result = await applyToShift(shift.id);
      if (result.ok) {
        setState('success');
        onSuccess?.(shift.id);
        return;
      }

      if (result.reason === 'auth') { setState('no_auth'); return; }
      if (result.reason === 'worker') { setState('no_worker'); return; }

      setErrorMsg(result.message);
      setState('error');
    } catch {
      setErrorMsg('지원 결과를 확인하지 못했어요. 내 근무에서 지원 상태를 확인한 뒤 다시 시도해 주세요.');
      setState('error');
    } finally { busyRef.current = false; }
  }

  return (
    <>
      {/* 딤 배경 */}
      <div
        className="fixed inset-0 bg-black/40 z-40"
        onClick={state === 'loading' ? undefined : onClose}
      />

      {/* 바텀시트 */}
      <div ref={sheetRef} role="dialog" aria-modal="true" aria-label="근무 지원" aria-busy={state === 'loading'} tabIndex={-1} className="fixed bottom-0 inset-x-0 mx-auto max-w-app max-h-[90dvh] flex flex-col overflow-hidden bg-white rounded-t-[24px] z-50">
        {/* 핸들 */}
        <div className="shrink-0 pt-4 pb-3">
          <div className="w-10 h-1 bg-line rounded-full mx-auto" />
        </div>

        <div ref={bodyRef} className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 ${state === 'confirm' ? 'pb-4' : 'pb-[calc(2.5rem+env(safe-area-inset-bottom))]'}`}>
        {/* confirm 상태 */}
        {state === 'confirm' && (
          <>
            <p className="text-[13px] leading-normal font-bold text-primary">
              {SHIFT_ROLE_LABEL[shift.required_role]} · {slotName ?? slotLabel(shift.start_time, shift.required_role)}
              {shift.department && ` · ${shift.department}`}
            </p>
            <h2 className="mt-1 text-[22px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere]">{facilityName(shift)}</h2>
            <div className="mb-4 mt-1">
              {facility?.address_text && <p className="text-[13px] leading-normal text-sub">{facility.address_text}</p>}
              {mobility && (!facility?.address_text || Number.isFinite(distanceKm(shift))) && (
                <p className="mt-1 text-[13px] leading-normal font-semibold text-primary">{mobility}</p>
              )}
              <PublicFlagNotes flags={flags} />
              {flagsState === 'error' && <div role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] font-bold leading-normal text-amber-800">사업장 공표 정보를 확인하지 못했어요. 확인한 뒤 지원할 수 있어요. <button type="button" onClick={() => setFlagsRetry((v) => v + 1)} className="min-h-11 underline">다시 확인</button></div>}
            </div>

            <div className="mb-4 rounded-card bg-primary-light p-4">
              {dates ? sameDay ? (
                <div className="tabular-nums">
                  <p className="text-xs leading-normal font-bold text-sub">{dates.first}</p>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-2xl leading-tight font-extrabold text-ink">{shift.start_time.slice(0, 5)}</span>
                    <span aria-hidden="true" className="text-xl leading-tight text-primary">→</span>
                    <span className="text-2xl leading-tight font-extrabold text-ink">{shift.end_time.slice(0, 5)}</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 tabular-nums">
                  <div className="min-w-0">
                    <p className="text-xs leading-normal font-bold text-sub">{dates.first} 출근</p>
                    <p className="mt-0.5 text-2xl leading-tight font-extrabold text-ink">{shift.start_time.slice(0, 5)}</p>
                  </div>
                  <span aria-hidden="true" className="text-xl leading-tight text-primary">→</span>
                  <div className="min-w-0">
                    <p className="text-xs leading-normal font-bold text-sub">{dates.last} 퇴근</p>
                    <p className="mt-0.5 text-2xl leading-tight font-extrabold text-ink">{shift.end_time.slice(0, 5)}</p>
                  </div>
                </div>
              ) : <p className="leading-normal">{shift.shift_date} · {timeLabel(shift)}</p>}
              <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-primary/15 pt-3">
                <p className="text-[13px] leading-normal text-sub">시급 {hourlyWage}원</p>
                <p className="text-[13px] leading-normal text-sub">세전 예상 <b className="text-lg leading-tight text-primary">{pay}원</b></p>
              </div>
              {payBasis && <p className="mt-1 text-[13px] leading-normal text-sub">{payBasis}</p>}
              <p className="mt-1 text-[13px] leading-normal text-sub">공제 후 금액은 사업장이 확인해요.</p>
              {overlapsNightPremium(shift.start_time, shift.end_time) && (
                <p className="mt-2 rounded-lg bg-white px-3 py-2 text-[12px] leading-normal text-ink">밤 10시~아침 6시에 일한 시간은 5인 이상 사업장이면 정산 때 50%가 더해져요. 예상액에는 빠져 있어요.</p>
              )}
            </div>

            <div className="bg-white border border-line rounded-card p-4 mb-4">
              <p className="text-[13px] leading-normal font-extrabold text-ink mb-2">지원 전 확인</p>
              <div className="flex flex-col gap-1.5 text-[13px] leading-normal text-sub">
                <p>사업장이 지원을 검토하고 수락하면 근무가 확정돼요.</p>
                {(shift.required_role === 'rn' || shift.required_role === 'na' || shift.required_role === 'pharmacist') && <p>면허 미등록 상태여도 지원할 수 있어요. 근무 확정 전에 사업장이 자격을 확인해요.</p>}
                <p>확정된 근무를 당일에 취소하려면 사업장에 먼저 연락해 주세요.</p>
                {shift.notes && !/^(DEMO-|LIVE-SALES-DEMO|인력 공백)/.test(shift.notes) && <p className="text-ink font-semibold">{shift.notes}</p>}
              </div>
            </div>

            {/* 직업안정법 §25 — 허위·과장 공고 신고 입구(사업장 시트와 같은 폼) */}
            {shift.facility_id && <div className="mt-3 border-t border-line pt-3"><ReportPostingForm facilityId={shift.facility_id} shiftId={shift.id} /></div>}
          </>
        )}

        {/* 로딩 상태 */}
        {state === 'loading' && (
          <div className="flex flex-col items-center py-10 gap-3">
            <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
            <p className="text-[15px] text-sub">지원 중...</p>
          </div>
        )}

        {/* 성공 상태 */}
        {state === 'success' && (
          <div className="flex flex-col items-center py-6 gap-3">
            <div className="w-16 h-16 rounded-full bg-success-light flex items-center justify-center mb-2">
              <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
                <path d="M7 16L13 22L25 10" stroke="#007A47" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <h2 className="text-[20px] font-extrabold text-ink">지원 완료!</h2>
            <p className="text-[14px] text-sub text-center">
              지금은 사업장 확인 중이에요.<br />수락되면 채용 확정 알림을 보내드릴게요
            </p>
            {/* 알림이 꺼져 있을 때만 보인다 — 가입에서 묻지 않고 첫 지원 뒤인 여기서 권한다 */}
            <div className="w-full text-left"><PushNudge applied /></div>
            <button
              onClick={onApplied}
              className="mt-4 w-full h-14 bg-primary text-white text-[17px] font-bold rounded-btn shadow-btn active:opacity-80"
            >
              확인
            </button>
          </div>
        )}

        {/* 미로그인 */}
        {state === 'no_auth' && (
          <div className="flex flex-col items-center py-6 gap-3">
            <span className="text-5xl">🔐</span>
            <h2 className="text-[20px] font-extrabold text-ink">로그인이 필요해요</h2>
            <p className="text-[14px] text-sub text-center">
              근무는 먼저 둘러볼 수 있고,<br />가입하면 바로 지원할 수 있어요
            </p>
            <button
              onClick={() => { window.localStorage.setItem('atman_auth_next', `/shifts?highlight=${shift.id}`); window.location.href = '/onboarding?step=splash'; }}
              className="mt-4 w-full h-14 bg-primary text-white text-[17px] font-bold rounded-btn shadow-btn active:opacity-80"
            >
              카카오로 1분 가입하기
            </button>
            <button onClick={onClose} className="text-[14px] text-sub py-2">계속 둘러보기</button>
          </div>
        )}

        {/* 로그인은 됐지만 워커 등록/승인 미완료 */}
        {state === 'no_worker' && (
          <div className="flex flex-col items-center py-6 gap-3">
            <span className="text-5xl">📋</span>
            <h2 className="text-[20px] font-extrabold text-ink">프로필 승인 후 지원 가능해요</h2>
            <p className="text-[14px] text-sub text-center">
              자격증과 신원 정보를 등록하면<br />검토 후 지원할 수 있어요
            </p>
            <button
              onClick={() => { window.localStorage.setItem('atman_auth_next', `/shifts?highlight=${shift.id}`); window.location.href = '/onboarding'; }}
              className="mt-4 w-full h-14 bg-primary text-white text-[17px] font-bold rounded-btn shadow-btn active:opacity-80"
            >
              프로필 등록하기
            </button>
            <button onClick={onClose} className="text-[14px] text-sub py-2">계속 둘러보기</button>
          </div>
        )}

        {/* 에러 상태 */}
        {state === 'error' && (
          <div className="flex flex-col items-center py-6 gap-3">
            <ApplyFailure message={errorMsg} onRetry={() => setState('confirm')} />
            <button onClick={onClose} className="text-[14px] text-sub py-2">
              닫기
            </button>
          </div>
        )}
        </div>

        {/* confirm 하단 고정 CTA — 본문은 위에서 스크롤하고 지원·취소 버튼은 첫 화면 안에 유지 */}
        {state === 'confirm' && (
          <div className="shrink-0 border-t border-line bg-white px-6 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button
              onClick={handleApply}
              disabled={flagsState !== 'ok'}
              className="w-full min-h-14 py-3 bg-primary text-white text-[17px] leading-snug font-bold rounded-btn shadow-btn active:opacity-80 disabled:opacity-50"
            >
              {flagsState === 'loading' ? '사업장 정보 확인 중…' : '이 공고에 지원하기'}
            </button>
            <button
              onClick={onClose}
              className="mt-1 w-full min-h-11 py-2 text-[15px] leading-snug font-medium text-sub"
            >
              취소
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// 시연 공고도 조회와 지원은 가능하다. 시연 제한이나 확정 근무와의 시간 충돌은 다시 눌러도 해결되지 않는다.
export function ApplyFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  if (/^(?:시연|데모).*(?:할 수 없|저장되지 않)|^DEMO_BLOCKED$/.test(message)) {
    return <p role="status" className="text-center font-bold text-ink">시연에서는 할 수 없어요. 내 계정으로 지원해 주세요.</p>;
  }
  if (message.includes('같은 시간대에 확정된 다른 근무')) {
    return <p role="status" className="text-center font-bold text-ink">이미 확정된 근무와 시간이 겹쳐요.</p>;
  }
  return (
    <>
      <span className="text-5xl">⚠️</span>
      <h2 className="text-[20px] font-extrabold text-ink">지원 실패</h2>
      <p className="text-[14px] text-sub text-center">{message}</p>
      <button type="button" onClick={onRetry} className="mt-4 w-full h-14 bg-primary text-white text-[17px] font-bold rounded-btn shadow-btn active:opacity-80">
        다시 시도
      </button>
    </>
  );
}
