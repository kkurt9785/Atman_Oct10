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

// 각 앱에 설치된 React로 시연 입구만 그린다. 로그인·초기화 요청은 보내지 않는다.
const adminPath = '../../../admin-web/app/login/page';
const { default: AdminLogin } = await import(adminPath);
const { renderToStaticMarkup } = require('react-dom/server');
const adminServer = require('../../../admin-web/node_modules/react-dom/server');
beforeAll(() => vi.stubGlobal('React', React));
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('근무자 시연 4직군과 초대 근무 시연을 열 수 있고 홈에서 사라진 펼치기를 안내하지 않는다', () => {
  const html: string = renderToStaticMarkup(React.createElement(WorkerDemoPage));
  for (const role of ['간호사', '간호조무사', '약사', '약국 전산·사무직']) expect(html).toContain(`>${role}</b>`);
  expect(html.match(/<button\b/g)).toHaveLength(4);
  expect(html).not.toMatch(/<button[^>]* disabled=/);
  expect(html).toContain('홈 아래에서');
  expect(html).not.toContain('다른 근무도 찾아보기');
  expect(html).toContain('href="/gig/demo"');
  const gig = renderToStaticMarkup(React.createElement(GigDemoPage));
  expect(gig).toMatch(/<button(?![^>]* disabled=)[^>]*>시연 계정으로 시작<\/button>/);
});

it('관리자 병원·약국·요양병원·단기 시연 4개 버튼이 활성화된다', () => {
  const html: string = adminServer.renderToStaticMarkup(React.createElement(AdminLogin));
  const section = html.split('id="demo-title"')[1].split('</section>')[0];
  for (const label of ['병원', '약국', '요양병원', '단기·행사 근태']) expect(section).toContain(`>${label}</span>`);
  expect(section.match(/<button\b/g)).toHaveLength(4);
  expect(section).not.toMatch(/<button[^>]* disabled=/);
});
