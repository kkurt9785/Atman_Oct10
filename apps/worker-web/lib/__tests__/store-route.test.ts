import React from 'react';
import { expect, it, vi } from 'vitest';
import StorePage from '@/app/store/page';
import CreditsPage from '@/app/store/credits/page';
import EarningsPage from '@/app/earnings/page';
import { isMedicalShellPath } from '@/lib/worker-mode';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  useRouter: () => ({}),
}));

it('/store만 /earnings로 보내고 /store/credits는 급여 화면을 그대로 렌더링한다', () => {
  expect(StorePage).toThrow(new Error('REDIRECT /earnings'));
  expect(isMedicalShellPath('/store')).toBe(false);
  expect(isMedicalShellPath('/store/credits')).toBe(true);
  expect(isMedicalShellPath('/earnings')).toBe(true);
  expect(EarningsPage).toBe(CreditsPage);

  const { renderToStaticMarkup }: { renderToStaticMarkup: (element: React.ReactElement) => string } = require('react-dom/server');
  vi.stubGlobal('React', React);
  try {
    expect(renderToStaticMarkup(React.createElement(CreditsPage))).toContain('급여 지급 현황');
  } finally {
    vi.unstubAllGlobals();
  }
});
