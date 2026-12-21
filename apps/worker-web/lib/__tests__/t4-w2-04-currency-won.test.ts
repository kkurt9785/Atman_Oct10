import { readFileSync } from 'node:fs';
import React, { createElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

const CURRENCY_FILES = [
  'app/applications/page.tsx',
  'app/store/credits/page.tsx',
  'app/cover/page.tsx',
  'app/map/page.tsx',
  'components/worker/HomePayCard.tsx',
  'components/gig/GigPayConfirmCard.tsx',
  'components/worker/StaffPayEstimate.tsx',
  'components/worker/PaySplitSummary.tsx', // 릴리스5 통합: 구조 S3 새 합계 칸도 같은 표기
] as const;

describe('W2-04 근무자 앱 금액 표기 원 통일', () => {
  beforeAll(() => vi.stubGlobal('React', React));
  afterAll(() => vi.unstubAllGlobals());

  it.each(CURRENCY_FILES)('%s 에서 ₩ 접두 금액 표기 없이 한국어 원 단위를 쓴다', (file) => {
    const src = read(file);
    expect(src).not.toContain('₩');
    expect(src).toContain('원');
  });

  it('지급 현황·대타 화면에서 시급과 지급액·가산액이 한 줄·한 카드 안에서 같은 원 표기를 쓴다', () => {
    const credits = read('app/store/credits/page.tsx');
    expect(credits).toContain('return `${Math.round(value).toLocaleString(\'ko-KR\')}원`;');
    expect(credits).toContain('+ 가산 ${won(breakdown[row.id].extra)}');

    const cover = read('app/cover/page.tsx');
    expect(cover).toContain('{cover.estimated_total_pay.toLocaleString(\'ko-KR\')}원');
    expect(cover).toContain('시급 {cover.hourly_wage.toLocaleString(\'ko-KR\')}원');
  });

  it('내 근무·지도·홈 받을 돈·초대 입금 확인·직원 예상 급여가 모두 원 단위로 포맷된다', async () => {
    expect(read('app/applications/page.tsx')).toContain('>{pay}원</p>');
    expect(read('app/map/page.tsx')).toContain('>{selected.estimated_total_pay.toLocaleString(\'ko-KR\')}원</b>');

    for (const file of [
      'components/worker/HomePayCard.tsx',
      'components/gig/GigPayConfirmCard.tsx',
      'components/worker/StaffPayEstimate.tsx',
    ] as const) {
      const src = read(file);
      expect(src).toMatch(/\$\{Math\.round\(value\)\.toLocaleString\('ko-KR'\)\}원/);
    }
    const { renderToStaticMarkup } = require('react-dom/server') as {
      renderToStaticMarkup: (node: React.ReactElement) => string;
    };
    const sample = renderToStaticMarkup(createElement('span', null, `${Math.round(108750).toLocaleString('ko-KR')}원`));
    expect(sample).toContain('108,750원');
  });
});
