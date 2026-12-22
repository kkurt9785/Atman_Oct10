// 깎기 8 ③⑤(2026-12-22): 관리자 로그인의 시연 유형 버튼은 첫 화면 안에, 초대 근무 시연은 '폰 한 대로 볼 것'부터
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

it('③ 관리자 로그인: 시연 유형 버튼이 요금 안내보다 위(카카오 바로 아래)', () => {
  const login = read('admin-web/app/login/page.tsx');
  const kakao = login.indexOf('카카오로 시작하기');
  const demo = login.indexOf('aria-labelledby="demo-title"');
  const buttons = login.indexOf('DEMO_ACCOUNTS.map(');
  const plan = login.indexOf('aria-labelledby="plan-intro-title"');
  expect(kakao).toBeGreaterThan(-1);
  expect(kakao).toBeLessThan(demo);
  expect(demo).toBeLessThan(buttons);
  expect(buttons).toBeLessThan(plan);
  // 주의 문구는 버튼 아래 한 덩어리로 — 버튼보다 앞에 긴 안내가 오지 않는다
  expect(login.indexOf('실제 개인정보는 입력하지 마세요')).toBeGreaterThan(buttons);
  expect(login.match(/aria-labelledby="demo-title"/g)).toHaveLength(1);
});

it('⑤ 초대 근무 시연 입구: 번호 단계는 폰 한 대로 끝나고, 다른 기기 QR 출근은 선택으로', () => {
  const page = read('worker-web/app/gig/demo/page.tsx');
  expect(page).toContain('폰 한 대로 1분이면 돼요');
  const steps = page.slice(page.indexOf('<ol'), page.indexOf('</ol>'));
  expect(steps).toContain('초대 수락');
  expect(steps).toContain('사장님 대화');
  expect(steps).not.toContain('QR');
  expect(steps).not.toContain('길게');
  expect(page).toContain('출근까지 해 보려면(선택)');
  expect(page).not.toContain('길게 눌러');
});

it('⑤ 초대 근무 시연 계정의 빈 오늘 화면은 무엇부터 볼지 먼저 말한다(실제 계정 문구는 그대로)', () => {
  const gig = read('worker-web/app/gig/page.tsx');
  expect(gig).toContain('{gigDemo ? <>');
  expect(gig).toContain("setGigDemo(demoKindOf(user.email) === 'gig');");
  expect(gig).toContain('시연은 초대 수락부터 시작해요');
  expect(gig).toContain('아직 연결된 근무가 없어요');
  expect(read('worker-web/components/invite/GigInviteAction.tsx')).toContain("'팝업스토어 초대 보기'");
});
