import { createRequire } from 'node:module';
import { afterAll, expect, it, vi } from 'vitest';

const shop = vi.hoisted(() => ({ mode: 'medical' }));
vi.mock('@/lib/db/shop', () => ({ getShop: async () => shop }));
vi.mock('@/lib/db/clinic-workforce', () => ({ getClinicStaff: async () => [], getTodayAttendanceFailures: async () => [] }));
vi.mock('@/lib/db/staff', () => ({ getStaff: async () => [], getUpcomingMatchedShifts: async () => [] }));
vi.mock('@/lib/db/operations', () => ({ getOperationsAlerts: async () => [] }));
vi.mock('@/lib/db/missing-checkouts', () => ({ getMissingCheckouts: async () => ({ items: [], total: 0 }) }));
vi.mock('@/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('@/lib/facility-label', () => ({ facilityTypeLabel: () => '사업장' }));
vi.mock('@/lib/constants', () => ({ STAFF_ROLE_LABEL: {} }));
vi.mock('@/lib/today-headcount', () => import('../../../admin-web/lib/today-headcount'));
// 릴리스5 통합: 운영 판 timesheet/page.tsx 가 불러오는 attendance-staff mock 추가(검증 v1mac 메모)
vi.mock('@/lib/attendance-staff', () => import('../../../admin-web/lib/attendance-staff'));
vi.mock('@/components/AttendanceTabs', () => ({ AttendanceTabs: () => null }));
vi.mock('@/components/OperationsFlow', () => ({ OperationsFlow: () => null }));
vi.mock('@/components/MissingCheckoutCard', () => ({ MissingCheckoutCard: () => '누락 목록' }));
vi.mock('@/components/AttendanceReview', () => ({ AttendanceReview: () => null }));
vi.mock('@/components/WorkforceActionForm', () => ({ WorkforceActionForm: () => null }));
vi.mock('@/components/ui', () => ({ Card: 'section' }));
vi.mock('../../../admin-web/app/timesheet/AttendanceRealtime', () => ({ AttendanceRealtime: () => null }));

const admin = createRequire(new URL('../../../admin-web/package.json', import.meta.url));
vi.stubGlobal('React', admin('react'));
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = admin('react-dom/server');
const pagePath = '../../../admin-web/app/timesheet/page';
const { default: TimesheetPage } = await import(pagePath);

async function render(mode: string): Promise<string> {
  shop.mode = mode;
  return renderToStaticMarkup(await TimesheetPage({ searchParams: Promise.resolve({}) }));
}

it('일반 사업장은 전체 내역이 제목 옆, 퇴근 누락 목록 앞에 한 번만 나와요', async () => {
  const html = await render('medical');
  expect(html.match(/href="\/attendance-history"/g)).toHaveLength(1);
  expect(html).toMatch(/오늘 근태<\/h1><a [^>]*min-h-11[^>]*>전체 내역·기록 수정/);
  expect(html.indexOf('전체 내역·기록 수정')).toBeLessThan(html.indexOf('누락 목록'));
});

it('단기 사업장은 기존 상단 전체 내역과 하단 월 요약·내역을 유지해요', async () => {
  const html = await render('gig');
  expect(html).not.toContain('전체 내역·기록 수정');
  expect(html.match(/href="\/attendance-history"/g)).toHaveLength(2);
  expect(html.indexOf('전체 내역')).toBeLessThan(html.indexOf('누락 목록'));
  expect(html).toContain('월 근태 요약');
  expect(html).toContain('전체 근태 내역');
});
