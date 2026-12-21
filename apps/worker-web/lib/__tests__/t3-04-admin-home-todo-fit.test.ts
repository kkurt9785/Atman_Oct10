import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');
const home = read('app/page.tsx');
const demoBar = read('components/AdminDemoBar.tsx');

describe('T3-04 관리자 홈 확인이 필요한 업무 5개 항목 DemoBar 위 노출', () => {
  it('인사·빠른 버튼·업무 카드 행 높이를 줄여 375×667에서 지급 대기까지 모두 보이게 한다', () => {
    expect(home).toContain('<section className="mt-4" data-credential-check={credentialCheckCount}>');
    expect(home).toContain('[@media(max-height:700px)]:mb-2');
    expect(home).toContain('min-h-11 items-center justify-center');
    expect(home).toContain('min-h-[56px] items-center justify-between gap-3 px-4 py-2');
    expect(home).toContain('[@media(max-height:700px)]:min-h-[52px] [@media(max-height:700px)]:py-1.5');
    for (const label of ['대타 승인', '출퇴근 확인', '연차 신청', '새 지원자', '지급 대기']) {
      expect(home).toContain(`label:'${label}'`);
    }
    expect(home).not.toContain('매칭');
  });

  it('작은 화면(<=700px)에서 AdminDemoBar 높이와 하단 간격을 줄이고 --demo-bar 계산을 유지한다', () => {
    expect(demoBar).toContain("root.style.setProperty('--demo-bar'");
    expect(demoBar).toContain('[@media(max-height:700px)]:bottom-[calc(var(--bottom-nav-height)+4px+env(safe-area-inset-bottom))]');
    expect(demoBar).toContain('[@media(max-height:700px)]:py-1');
  });
});
