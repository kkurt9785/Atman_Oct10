import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const nav = vi.hoisted(() => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock('next/navigation', () => nav);
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => nav);
vi.mock('../../../admin-web/lib/actions/shifts', () => ({ createShiftAction: vi.fn() }));
vi.mock('@/lib/actions/shifts', () => ({ createShiftAction: vi.fn() }));
vi.mock('@/lib/pay', () => import('../../../admin-web/lib/pay'));
vi.mock('@/lib/format', () => import('../../../admin-web/lib/format'));
vi.mock('@/lib/date', () => import('../../../admin-web/lib/date'));

const adminReact = createRequire(import.meta.url)('../../../admin-web/node_modules/react');
const adminServer = createRequire(import.meta.url)('../../../admin-web/node_modules/react-dom/server');
const formPath: string = '../../../admin-web/app/shifts/new/NewShiftForm';
const { default: NewShiftForm } = await import(formPath);
const readAdmin = (rel: string) =>
  readFileSync(new URL('../../../admin-web/' + rel, import.meta.url), 'utf8');

beforeAll(() => vi.stubGlobal('React', adminReact));
afterAll(() => vi.unstubAllGlobals());

describe('A2-05: 한 분에게 근무 요청 직군 제한·제목 정리 및 요청 2종 구별', () => {
  it('간호사 한 분에게 다시 요청하면 제목이 한 분에게 근무 요청이고 간호사와 자격 무관 2개만 보여 준다', () => {
    const html = adminServer.renderToStaticMarkup(
      adminReact.createElement(NewShiftForm, {
        facilityType: 'nursing_hospital',
        recentShift: null,
        invitedWorker: { id: 'w-1', name: '배지호', role: 'rn', facilityId: 'f-1', previous: null },
      }),
    );
    expect(html).toContain('>한 분에게 근무 요청<');
    expect(html).not.toContain('>새 공고<');
    expect(html).toContain('>간호사<'); // 깎기 9: 약어 뺌
    expect(html).toContain('자격 무관');
    expect(html).not.toContain('간호조무사');
    expect(html).not.toContain('치과위생사');
    expect(html).not.toContain('>약사<');
  });

  it('반례 — 일반 공개 새 공고에서는 새 공고 제목과 전체 병원 직군 5개가 그대로 보인다', () => {
    const html = adminServer.renderToStaticMarkup(
      adminReact.createElement(NewShiftForm, {
        facilityType: 'clinic',
        recentShift: null,
        invitedWorker: null,
      }),
    );
    expect(html).toContain('>새 공고<');
    expect(html).toContain('>간호사<'); // 깎기 9: 약어 뺌
    expect(html).toContain('>간호조무사<');
    expect(html).toContain('치과위생사');
    expect(html).toContain('약사');
    expect(html).toContain('자격 무관');
  });

  it('공고 목록과 함께한 근무자에서 두 요청의 확정 방식 차이를 안내하고 취소 공고의 빈 조건 복사를 숨긴다', () => {
    const shiftsPage = readAdmin('app/shifts/page.tsx');
    expect(shiftsPage).toContain("s.status !== 'cancelled'");
    expect(shiftsPage).toContain('먼저 수락하면 확정돼요');
    expect(readAdmin('app/workforce/page.tsx')).toContain('수락하면 한 번 더 확정해요');
    expect(readAdmin('app/shifts/new/NewShiftForm.tsx')).not.toContain('선택하세요');
  });
});
