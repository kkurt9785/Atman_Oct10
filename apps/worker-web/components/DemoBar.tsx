'use client';
import { useEffect, useRef, useState } from 'react';
import { endDemoSession, leaveDemoToStart, type DemoKind } from '@/lib/demo-session';
import { KakaoGlyph } from '@/lib/kakao-login';
import { DemoEndSheet } from './DemoSignup';

// 시연 중에는 어느 화면에서든 바로 실제로 시작하거나 처음 화면으로 돌아갈 수 있게 — 하단 탭 위(설치 안내 자리)에 띄운다.
//   · 근무 찾기 시연: 바로 카카오 가입
//   · 초대 근무 시연: 초대 링크가 있어야 시작되므로 시트(받은 링크 붙여넣기 / 사장님께 요청)
export function DemoBar({ kind, aboveNav }: { kind: DemoKind; aboveNav: boolean }) {
  const [leaving, setLeaving] = useState(false);
  const [sheet, setSheet] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  // 깎기9 ⑤(12/22): 높이 700px 이하 화면에서는 띠를 오른쪽 작은 알약(시작 단추 하나)으로 줄인다 — 375×667 근무자 홈 첫 공고의 '공고 상세'를 가리던 문제
  // 띠 높이를 --demo-bar 로 알린다 — 워크룸 입력칸 같은 하단 고정 요소가 띠 위로 올라간다(375×667에서 가려지던 문제)
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--demo-bar', `${el.offsetHeight + 8}px`);
    set();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(set);
    observer?.observe(el);
    return () => { observer?.disconnect(); root.style.removeProperty('--demo-bar'); };
  }, []);
  function start() {
    if (kind === 'gig') { setSheet(true); return; }
    setLeaving(true);
    void endDemoSession();
  }
  return (
    <>
      <div ref={barRef} role="region" aria-label="시연 안내"
        className={`fixed inset-x-3 z-40 mx-auto flex max-w-app flex-wrap items-center gap-2 rounded-2xl bg-deep px-3 py-2.5 text-white shadow-lg [@media(max-height:700px)]:left-auto [@media(max-height:700px)]:mx-0 [@media(max-height:700px)]:w-auto [@media(max-height:700px)]:rounded-full [@media(max-height:700px)]:p-1 ${aboveNav ? 'bottom-[calc(var(--bottom-nav-height)+8px+env(safe-area-inset-bottom))] [@media(max-height:700px)]:bottom-[calc(var(--bottom-nav-height)+4px+env(safe-area-inset-bottom))]' : 'bottom-[calc(12px+env(safe-area-inset-bottom))]'}`}>
        <span className="min-w-[6em] flex-1 leading-snug [@media(max-height:700px)]:hidden">
          <span className="block text-[11px] font-bold text-white/60 [@media(max-height:700px)]:hidden">지금은 시연 화면이에요</span>
          <button type="button" onClick={() => void leaveDemoToStart()} className="inline-flex min-h-11 items-center text-[13px] font-extrabold text-white underline decoration-white/40 underline-offset-2 active:opacity-70">처음 화면으로</button>
        </span>
        <button type="button" disabled={leaving} onClick={start}
          className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 [@media(max-height:700px)]:rounded-full text-[13px] font-extrabold active:opacity-80 disabled:opacity-60 ${kind === 'gig' ? 'bg-white text-ink' : 'bg-kakao text-ink'}`}>
          {kind === 'gig' ? '실제로 시작' : <><KakaoGlyph />{leaving ? '여는 중...' : '가입하고 시작'}</>}
        </button>
      </div>
      {sheet && <DemoEndSheet kind={kind} onClose={() => setSheet(false)} />}
    </>
  );
}
