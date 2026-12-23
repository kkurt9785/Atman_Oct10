import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 다듬기 12/23 — (a) 375×667 시연 알약이 스크롤 중 지나가는 단추를 가리지 않게, (b) 관리자 직원 등록 도움말 12px → 13px.
const worker = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const admin = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');
const demoBar = worker('components/DemoBar.tsx');
const regForm = admin('app/staff/StaffRegistrationForm.tsx');
const convertForm = admin('app/staff/ConvertWorkerForm.tsx');

describe('다듬기 12/23 시연 알약', () => {
  it('높이 700 이하에서만 아래로 스크롤하는 동안 비켜 주고, 맨 위·맨 아래·위로 스크롤·키보드 초점이면 다시 보인다', () => {
    expect(demoBar).toContain("window.matchMedia('(max-height: 700px)')");
    expect(demoBar).toContain('if (!mq.matches || atEdge) { moved = 0; lastY = y; relayout = false; setTucked(false); return; }');
    expect(demoBar).toContain('[@media(max-height:700px)]:pointer-events-none [@media(max-height:700px)]:translate-y-4 [@media(max-height:700px)]:opacity-0');
    expect(demoBar).toContain('[@media(max-height:700px)]:has-[:focus-visible]:opacity-100');
    expect(demoBar).not.toContain('focus-within:');
    expect(demoBar).toContain("window.addEventListener('resize', onLayout);");
    expect(demoBar).toContain("window.removeEventListener('resize', onLayout);");
    expect(demoBar).toContain('if (relayout) { relayout = false; moved = 0; lastY = y; return; }');
    expect(demoBar).toContain('if (dy === 0) return;');
    expect(demoBar).toContain('bodyObserver?.disconnect();');
    expect(demoBar).toContain('onFocus={() => setTucked(false)}');
    expect(demoBar).toContain('if (frame) window.cancelAnimationFrame(frame);');
    expect(demoBar).toContain('motion-reduce:transition-none');
    expect(demoBar).toContain("{ passive: true }");
  });
  it('알약 크기·자리와 --demo-bar 계산은 그대로다', () => {
    expect(demoBar).toContain("root.style.setProperty('--demo-bar', `${el.offsetHeight + 8}px`)");
    expect(demoBar).toContain('[@media(max-height:700px)]:bottom-[calc(var(--bottom-nav-height)+4px+env(safe-area-inset-bottom))]');
  });
});

describe('다듬기 12/23 관리자 직원 등록 도움말', () => {
  it('등록 양식 도움말(등록 뒤 초대 안내 포함)과 직원 전환 시간 라벨을 13px 로 쓴다', () => {
    expect(regForm).toContain('<p className="mt-3 text-[0.8125rem] leading-5 text-sub">기본 근무는');
    expect(regForm).toContain('<section className="mt-4 rounded-xl bg-bg p-3 text-[0.8125rem] leading-5 text-sub">');
    expect(convertForm).toContain('<label className="text-[0.8125rem] text-sub">기본 출근');
    expect(convertForm).toContain('<label className="text-[0.8125rem] text-sub">기본 퇴근');
    expect(regForm).toContain('<p className="mt-1 text-[0.8125rem] leading-5 text-sub">전화번호 입력 여부와');
    expect(regForm).not.toContain('text-[0.75rem] leading-5 text-sub');
    expect(convertForm).not.toMatch(/<label className="text-\[0\.75rem\]/);
  });
});
