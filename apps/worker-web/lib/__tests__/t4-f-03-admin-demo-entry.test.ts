import React from 'react';
import { afterAll, expect, it, vi } from 'vitest';

vi.mock('@/lib/pwa-install', () => ({ usePwaInstall: () => ({}) }));
vi.mock('@/lib/in-app-browser', () => ({}));
vi.mock('@/components/install/InstallSteps', () => ({}));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

// 관리자 앱의 React로 공개 화면만 그려요. 로그인이나 영상 재생은 하지 않아요.
const path = '../../../admin-web/app/demo/DemoLanding';
const { DemoLanding } = await import(path);
const { renderToStaticMarkup } = require('../../../admin-web/node_modules/react-dom/server');

it.each(['hospital', 'gigworker'])('%s 공유 화면에서 시연 입구와 주의문을 한 번씩 영상 앞에 보여 줘요', kind => {
  const html: string = renderToStaticMarkup(React.createElement(DemoLanding, { kind }));
  const [before, after] = html.split('<video');
  expect(before).toContain('</header>');
  expect(before).toContain(`href="/login?demo=${kind}"`);
  expect(before).toMatch(/<\/header>.*설치 없이 바로 눌러 보기 →<\/a>.*공용 시연 계정이에요. 실제 개인정보는 입력하지 마세요./);
  expect(html.match(/href="\/login\?demo=/g)).toHaveLength(1);
  expect(html.match(/공용 시연 계정/g)).toHaveLength(1);
  expect(after).toContain('관리자 앱 설치');
  expect(after).toContain('자세히 보기');
});
