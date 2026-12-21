import { createRequire } from 'node:module';
import { afterAll, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/navigation', () => navigation);
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => navigation);
vi.mock('../../../admin-web/app/applications/actions', () => ({ acceptApplication: vi.fn(), rejectApplication: vi.fn() }));
vi.mock('@/lib/format', () => import('../../../admin-web/lib/format'));

const admin = createRequire(new URL('../../../admin-web/package.json', import.meta.url));
const React = admin('react');
const { renderToStaticMarkup } = admin('react-dom/server');
const cardPath = '../../../admin-web/app/applications/ApplicantCard';
const { ApplicantCard } = await import(cardPath);
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());

const at = '2026-12-20T15:03:04Z';
function render(credentialReviewStatus: string, credentialConfirmedAt: string | null = at, credentialVerificationMethod: string | null = 'official_lookup'): string {
  return renderToStaticMarkup(React.createElement(ApplicantCard, {
    applicant: { role: 'rn', name: '김가람', credentialReviewStatus, credentialConfirmedAt,
      credentialVerificationMethod, credentialConfirmedBy: 'private-admin-id' },
    shiftId: 'shift', estimatedPay: 1, shiftDate: '2026-12-22', startTime: '09:00', endTime: '17:00', requiredRole: 'rn', disabled: false,
  }));
}

it.each(['facility_confirmed', 'platform_verified'])('%s 카드에 확인 방식과 한국 시각만 보여요', status => {
  const html = render(status);
  expect(html.match(/공식 조회/g)).toHaveLength(1);
  expect(html).toContain('2026. 12. 21. 오전 12:03 (한국 시간)');
  expect(html).not.toContain('12:03:04');
  expect(html).not.toContain('private-admin-id');
  expect(html).not.toContain('채용 확정하기');
  expect(html).toContain('data-demo-target="accept-application"');
});

it('확인 전에는 지난 방식과 시각을 보여주지 않아요', () => {
  const html = render('pending_facility_check');
  expect(html).toContain('자격 확인 필요');
  expect(html).not.toMatch(/공식 조회|<time|private-admin-id/);
});

it('시각이 없거나 잘못되면 방식만 남고, 둘 다 없으면 배지만 남아요', () => {
  for (const value of [null, 'bad-date']) {
    const html = render('facility_confirmed', value);
    expect(html).toContain('공식 조회');
    expect(html).not.toMatch(/<time|Invalid Date/);
  }
  expect(render('platform_verified', null, null)).toContain('✓ 자격 확인');
  expect(render('facility_confirmed', at, null)).toContain('자격 확인 시각');
});
