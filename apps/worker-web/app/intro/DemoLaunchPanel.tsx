'use client';

import { useRef } from 'react';
import { TYPES, selectionLabel, useDemoSelection } from './DemoSelection';
import type { DemoKind } from './demo-selection-params';

const WORKER_TYPES: ReadonlyArray<{ id: DemoKind; label: string }> = [{ id: 'hospital', label: '병원·약국 근무' }, { id: 'gigworker', label: '단기·행사 근무' }];

// 첫 화면에서 누를 것은 둘뿐이다 — 시연 열기, 유형 바꾸기(2026-12-09, 전에는 8~11개).
// 역할(사장님/근무자)은 주소(?role=)가 이미 안다. 유형 버튼은 '유형 바꾸기'를 눌렀을 때만 펼치고, 역할을 바꾸는 길도 그 안에 둔다.
// 홈 화면 추가는 아래 '선택한 시연 계속하기' 묶음(SelectedDemoActions)에, 공유·QR 은 DemoSharePanel 에 있다 — 써 보기로 정한 뒤에 필요한 것들이다.
export function DemoLaunchPanel() {
  const { role, setRole, kind, setKind, demoHref, chooserOpen, setChooserOpen } = useDemoSelection();
  const toggle = useRef<HTMLButtonElement>(null);
  const gig = kind === 'gigworker';
  const isSelected = (id: DemoKind) => (role === 'worker' ? (id === 'gigworker') === gig : kind === id);

  function choose(id: DemoKind) {
    setKind(id);
    setChooserOpen(false);
    toggle.current?.focus();
  }

  return (
    <section id="demo-start" className="mt-5 scroll-mt-4 rounded-2xl border border-line bg-white p-4 shadow-card" aria-label="시연 선택">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-[14px] font-bold text-ink">{selectionLabel(role, kind)} 화면</p>
        <button ref={toggle} type="button" aria-expanded={chooserOpen} aria-controls="demo-type-options" onClick={() => setChooserOpen(!chooserOpen)} className="-mr-2 min-h-11 shrink-0 rounded-xl px-2 text-[13px] font-bold text-primary">유형 바꾸기 <span aria-hidden="true">{chooserOpen ? '▴' : '▾'}</span></button>
      </div>
      {chooserOpen && (
        <div id="demo-type-options" className="mb-3 border-b border-line pb-1">
          <fieldset>
            <legend className="sr-only">{role === 'admin' ? '사업장 유형' : '근무 유형'}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(role === 'admin' ? TYPES : WORKER_TYPES).map((item) => (
                <button key={item.id} type="button" aria-pressed={isSelected(item.id)} onClick={() => choose(item.id)} className={`min-h-11 rounded-xl border px-2 py-3 text-[13px] font-bold ${isSelected(item.id) ? 'border-primary bg-primary-light text-primary-dark' : 'border-line text-sub'}`}>{item.label}</button>
              ))}
            </div>
          </fieldset>
          <button type="button" onClick={() => setRole(role === 'admin' ? 'worker' : 'admin')} className="mt-1 flex min-h-11 w-full items-center justify-center text-[13px] font-bold text-sub underline">{role === 'admin' ? '근무자 화면 보기' : '사장님·관리자 화면 보기'}</button>
        </div>
      )}
      <p className="text-[13px] leading-5 text-sub">{role === 'admin' ? (gig ? '근무자 초대 → 일정·출퇴근 확인 → 지급 기록' : '인력 모집 → 기존 직원·근태 관리 → 급여 검토') : (gig ? '초대 수락 → 내 근무 확인 → 출퇴근·지급 확인' : '직군 선택 → 근무 찾기 → 지원·출퇴근 확인')}</p>
      <a href={demoHref} className="mt-3 flex min-h-12 items-center justify-center rounded-xl bg-primary px-3 py-3 text-[15px] font-extrabold text-white">설치 없이 시연하기 →</a>
      <p className="mt-2 text-[13px] leading-5 text-sub">공용 시연 계정을 사용해요. 실제 개인정보는 입력하지 마세요.</p>
    </section>
  );
}
