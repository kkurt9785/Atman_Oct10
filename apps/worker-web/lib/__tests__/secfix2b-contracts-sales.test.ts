import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
// 관리자 화면은 관리자 앱의 react·react-dom 으로 그린다(gig-pay-trim9 와 같은 방식)
const adminRequire = createRequire(new URL('../../../admin-web/package.json', import.meta.url));
const React = adminRequire('react') as typeof import('react');
const { renderToStaticMarkup } = adminRequire('react-dom/server');
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

// 보안 검토 2차(SECFIX2b, 12/21): CON-FLEX 로 생긴 /staff/contracts(기간제 계약 만료·갱신 목록)도
// /staff 와 같이 영업(sales) 계정에는 열지 않는다(12/21 사용자 승인 'sales 는 /staff 차단'의 하위 경로).
const state = vi.hoisted(() => ({ context: null as null | Record<string, unknown>, getClinicStaff: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ getAdminContext: async () => state.context }));
vi.mock('@/lib/db/clinic-workforce', () => ({ getClinicStaff: state.getClinicStaff }));
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock('../../../admin-web/node_modules/next/link.js', () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/ui', () => ({ Card: ({ children }: { children: unknown }) => children }));
vi.mock('@/lib/db/shop', () => ({ getShop: async () => ({ is5Plus: true }) }));
vi.mock('@/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility-1' }));
vi.mock('@/lib/supabase', () => ({ adminClient: () => null }));
vi.mock('@/lib/demo-guard', () => ({ isDemoFacility: async () => false }));
vi.mock('@/lib/db/contract-history', () => ({ loadContractHistories: async () => new Map() }));
vi.mock('@/lib/date', () => ({ todayKST: () => '2026-12-21' }));
vi.mock('@/lib/staff-schedule', () => import('../../../admin-web/lib/staff-schedule'));
vi.mock('@/lib/pay', () => ({ hourlyWageError: () => null, staffPayPeriod: () => ({ start: '', end: '' }) }));
vi.mock('@/lib/fixed-term-contract', () => import('../../../admin-web/lib/fixed-term-contract'));
vi.mock('../../../admin-web/app/staff/contracts/RenewalForm', () => ({ RenewalForm: ({ children }: { children: unknown }) => children }));

const pagePath = '../../../admin-web/app/staff/contracts/page';
const { default: StaffContractsPage } = await import(/* @vite-ignore */ pagePath);

beforeEach(() => { state.getClinicStaff.mockReset(); state.getClinicStaff.mockResolvedValue([]); });

describe('/staff/contracts 영업 계정 차단', () => {
  it('sales·문맥 없음: 직원 목록을 읽지 않고 권한 안내만 보인다', async () => {
    for (const context of [{ facilityId: 'facility-1', accessRole: 'sales', canViewPayroll: false }, null]) {
      state.context = context;
      const html = renderToStaticMarkup(await StaffContractsPage());
      expect(html).toContain('직원 관리 권한이 필요해요');
      expect(html).not.toContain('계약 만료');
    }
    expect(state.getClinicStaff).not.toHaveBeenCalled();
  });

  it('운영자(급여 열람 끔)·소유자는 지금처럼 목록을 본다', async () => {
    for (const context of [{ facilityId: 'facility-1', accessRole: 'operator', canViewPayroll: false }, { facilityId: 'facility-1', accessRole: 'owner', canViewPayroll: true }]) {
      state.context = context;
      const html = renderToStaticMarkup(await StaffContractsPage());
      expect(html).toContain('계약 만료');
      expect(html).not.toContain('직원 관리 권한이 필요해요');
    }
    expect(state.getClinicStaff).toHaveBeenCalledTimes(2);
  });

  it('문구 규칙: 해요체, 매칭 없음', () => {
    const page = readFileSync(new URL('../../../admin-web/app/staff/contracts/page.tsx', import.meta.url), 'utf8');
    expect(page).toContain('사업장 소유자 또는 운영 담당자에게 요청해 주세요.');
    expect(page).not.toContain('매칭');
  });
});
