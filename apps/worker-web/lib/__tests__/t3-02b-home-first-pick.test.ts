import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// T3-02b — 375×667 근무자 홈에서 첫 공고의 '공고 상세' 버튼이 시연 띠(DemoBar)에 가리지 않게.
// 픽셀 겹침은 브라우저에서만 잴 수 있다: 측정(worker-measure)이 이제 버튼 가운데·아래 끝을 실제로 짚어 가림을 '첫 화면 밖'으로 센다.
// 이 시험은 그 측정 규칙과, 홈이 줄인 자리(출퇴근 카드 안내 줄·시연 띠 여백)가 되돌아가지 않았는지를 본다.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const agenda = read('components/worker/WorkAgenda.tsx');
const demoBar = read('components/DemoBar.tsx');
const measure = readFileSync(new URL('../../../../scripts/review/worker-measure.mjs', import.meta.url), 'utf8');

describe('T3-02b 근무자 홈 첫 공고 상세 버튼과 시연 띠', () => {
  it('측정: 첫 화면 사각형 안이어도 하단 띠가 덮으면 ctaInView=false, ctaCovered=true', () => {
    expect(measure).toContain('document.elementFromPoint(x,y)');
    expect(measure).toContain('ctaInView=inView(el)&&!ctaCovered');
    expect(measure).toMatch(/s\.ctaCovered\?'주 버튼이 첫 화면\(375×667\) 안이지만 하단 띠에 가림'/);
  });

  it('홈 오늘 출퇴근 카드는 한 줄 머리 + 버튼 — 인증 방식 안내 줄을 숨긴다', () => {
    expect(agenda).toMatch(/<AttendanceActionButton[^>]*action=\{shiftAction\} hideModeHint /);
    expect(agenda).not.toContain('일이 끝나면 여기서 퇴근을 눌러요.');
    expect(agenda).not.toContain('도착하면 여기서 바로 출근을 눌러요.');
  });

  it('작은 화면(≤700px)에서 시연 띠의 위아래 여백과 하단 탭 간격을 줄이고 --demo-bar 계산은 그대로 둔다', () => {
    expect(demoBar).toContain("root.style.setProperty('--demo-bar', `${el.offsetHeight + 8}px`)");
    // 깎기9 ⑤: 작은 화면에서는 오른쪽 작은 알약(시작 단추 하나)으로 줄인다
    expect(demoBar).toContain('[@media(max-height:700px)]:p-1 ');
    expect(demoBar).toContain('[@media(max-height:700px)]:left-auto');
    expect(demoBar).toContain('flex-1 leading-snug [@media(max-height:700px)]:hidden');
    expect(demoBar).toContain('[@media(max-height:700px)]:bottom-[calc(var(--bottom-nav-height)+4px+env(safe-area-inset-bottom))]');
    expect(demoBar).toContain('min-h-11'); // 두 버튼 누르는 칸 44px 유지
  });
});
