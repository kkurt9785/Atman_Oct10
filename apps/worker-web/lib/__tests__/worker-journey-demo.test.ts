import React from 'react';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import WorkerDemoPage from '@/app/demo/page';
import GigDemoPage from '@/app/gig/demo/page';

vi.hoisted(() => vi.stubEnv('NEXT_PUBLIC_ENABLE_DEMO_LOGIN', '1'));
const navigation = vi.hoisted(() => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock('next/navigation', () => navigation);
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => navigation);
vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/worker-mode', () => ({}));
vi.mock('@/lib/push-subscribe', () => ({}));
vi.mock('@/components/InstallAppButton', () => ({ InstallAppButton: () => null }));
vi.mock('@/lib/supabase-browser', () => ({ supabase: {} }));
vi.mock('@/components/BrandMark', () => ({ Wordmark: () => null }));
vi.mock('@/components/AdminInstallButton', () => ({ AdminInstallButton: () => null }));
vi.mock('../../../admin-web/app/login/DemoShareCard', () => ({ DemoShareCard: () => null }));
vi.mock('@/lib/plan-intro', () => import('../../../admin-web/lib/plan-intro'));
// 관리자 로그인 하단 사업자 정보(2026-12-22). '@/lib/company' 는 근무자 앱 것으로 풀리지만 두 앱 값이 같다(admin-terms.test).
vi.mock('@/components/BusinessInfo', () => import('../../../admin-web/components/BusinessInfo'));

// 각 앱에 설치된 React로 시연 입구만 그린다. 로그인·초기화 요청은 보내지 않는다.
const adminPath = '../../../admin-web/app/login/page';
const { default: AdminLogin } = await import(adminPath);
const { renderToStaticMarkup } = require('react-dom/server');
const adminServer = require('../../../admin-web/node_modules/react-dom/server');
beforeAll(() => vi.stubGlobal('React', React));
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('시연에서 갈래와 채용 상태를 통일하고 목록 메뉴 이름은 유지한다', () => {
  const html: string = renderToStaticMarkup(React.createElement(WorkerDemoPage));
  // 릴리스3 합친곳: 갈래 머리는 A-01b 의 짧은 머리에 B-10 이름('공고 근무'), 설치 안내 둘째 줄은 A-01b 가 뺐다
  expect(html).toContain('>공고 근무</p>');
  expect(html).not.toContain('근무 찾기 · 직군을 골라 시작');
  expect(html).not.toContain('근무 찾기와 초대 근무');
  expect(html).toContain('채용 확정 → 사업장 채팅');
  expect(html).toContain('>‘근무 찾기’</b>');
});

it('근무자 시연 4직군과 초대 근무 시연을 열 수 있고 홈에서 사라진 펼치기를 안내하지 않는다', () => {
  const html: string = renderToStaticMarkup(React.createElement(WorkerDemoPage));
  for (const role of ['간호사', '간호조무사', '약사', '약국 전산·사무직']) expect(html).toContain(`>${role}</b>`);
  expect(html.match(/<button\b/g)).toHaveLength(4);
  expect(html).not.toMatch(/<button[^>]* disabled=/);
  expect(html).toContain('홈 아래나 하단 메뉴에 있어요');
  expect(html).not.toContain('다른 근무도 찾아보기');
  expect(html).not.toContain('지원하기를 누르면');
  expect(html).toContain('href="/gig/demo"');
  const gig = renderToStaticMarkup(React.createElement(GigDemoPage));
  expect(gig).toMatch(/<button(?![^>]* disabled=)[^>]*>시연 계정으로 시작<\/button>/);
});

it('/demo 안내 상자는 5개 시연 입구 아래에 두고 COPY1 문안과 비율 줄 높이를 쓴다', () => {
  const html: string = renderToStaticMarkup(React.createElement(WorkerDemoPage));
  const guideIdx = html.indexOf('aria-label="시연에서 눌러볼 것"');
  expect(guideIdx).toBeGreaterThan(-1);
  for (const entry of ['간호사', '간호조무사', '약사', '약국 전산·사무직', 'href="/gig/demo"']) {
    const idx = html.indexOf(entry);
    expect(idx).toBeGreaterThan(-1);
    expect(idx).toBeLessThan(guideIdx);
  }
  const plain = html.replace(/<[^>]+>/g, '');
  expect(plain).toContain('‘근무 찾기’는 홈 아래나 하단 메뉴에 있어요. 세전 예상액은 목록에서, 근무 조건은 ‘공고 상세’에서 봐요.');
  expect(plain).not.toContain('지원하기를 누르면');
  expect(plain).not.toContain('확인하세요.');
  expect(html).not.toMatch(/\bleading-[456]\b/);
});

it('/demo 안내 상자는 기본 접힘이고 첫 화면 초기 노출 글자가 약 110자(120자 이하)다', () => {
  const html: string = renderToStaticMarkup(React.createElement(WorkerDemoPage));
  const detailsMatch = html.match(/<details\b([^>]*)>([\s\S]*?)<\/details>/);
  expect(detailsMatch).not.toBeNull();
  expect(detailsMatch![1]).not.toMatch(/\bopen\b/);
  expect(detailsMatch![2]).toContain('<summary');
  expect(detailsMatch![2]).toContain('시연에서 이것만 눌러보세요');
  expect(detailsMatch![2]).toMatch(/\bhidden\b[^"]*group-open:block/);
  const guideAttr = html.indexOf('aria-label="시연에서 눌러볼 것"');
  const guideTagStart = html.lastIndexOf('<', guideAttr);
  const beforeGuideChars = html.slice(0, guideTagStart).replace(/<[^>]+>/g, '').replace(/\s/g, '').length;
  expect(beforeGuideChars).toBeLessThanOrEqual(90);
  // 접힌 <details> 안의 본문(</summary>~</details>)은 첫 화면에 보이지 않는다.
  const visibleHtml = html.replace(/(<\/summary>)[\s\S]*?(<\/details>)/g, '$1$2');
  // 테스트에서 InstallAppButton 은 null 목이므로 실제 브라우저 설치 버튼 문구까지 더해 상한을 검증한다.
  const visibleCharsWithInstall =
    visibleHtml.replace(/<[^>]+>/g, '').replace(/\s/g, '').length + '잇닿근무자앱설치'.length;
  expect(visibleCharsWithInstall).toBeLessThanOrEqual(120);
});

it('관리자 병원·약국·요양병원·단기 시연 4개 버튼이 활성화된다', () => {
  const html: string = adminServer.renderToStaticMarkup(React.createElement(AdminLogin));
  const section = html.split('id="demo-title"')[1].split('</section>')[0];
  for (const label of ['병원', '약국', '요양병원', '단기·행사 근태']) expect(section).toContain(`>${label}</span>`);
  expect(section.match(/<button\b/g)).toHaveLength(4);
  expect(section).not.toMatch(/<button[^>]* disabled=/);
});
