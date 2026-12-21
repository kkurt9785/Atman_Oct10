import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readAdmin = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');
const appsPage = readAdmin('app/applications/page.tsx');
const homePage = readAdmin('app/page.tsx');
const measure = readFileSync(new URL('../../../../scripts/review/admin-measure.mjs', import.meta.url), 'utf8');

describe('T3-06 관리자 새 지원자 진입 시 #applicants 지원자 목록 바로 이동', () => {
  it('지원 현황 페이지의 지원자 필터와 목록에 #applicants 앵커를 두고 대타 요청 #cover 와 분리한다', () => {
    const coverIdx = appsPage.indexOf('id="cover"');
    const applicantsIdx = appsPage.indexOf('<section id="applicants" aria-label="지원자 목록" className="scroll-mt-20">');
    const filterIdx = appsPage.indexOf('aria-label="지원자 필터"');
    expect(coverIdx).toBeGreaterThan(-1);
    expect(applicantsIdx).toBeGreaterThan(coverIdx);
    expect(filterIdx).toBeGreaterThan(applicantsIdx);
    expect(appsPage).toContain("href={`/applications${value === 'all' ? '' : `?filter=${value}`}#applicants`}");
    expect(appsPage).not.toContain('매칭');
  });

  it('홈 새 지원자 링크는 /applications#applicants 로 연결하고 측정 스크립트 선택자와 맞춘다', () => {
    expect(homePage).toContain("label:'새 지원자',description:'지원자를 확인하고 근무를 확정해요',count:pendingCount,href:'/applications#applicants'");
    expect(homePage).toContain("label:'대타 승인'");
    expect(homePage).toContain("href:'/applications#cover'");
    expect(homePage).toContain("href:'/applications?filter=needs_check'");
    expect(measure).toContain('a[href^="/applications"]');
    expect(measure).not.toContain('a[href="/applications"]');
  });
});
