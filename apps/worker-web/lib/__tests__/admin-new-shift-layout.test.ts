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
const formPath = '../../../admin-web/app/shifts/new/NewShiftForm';
const { default: NewShiftForm } = await import(formPath);

beforeAll(() => vi.stubGlobal('React', adminReact));
afterAll(() => vi.unstubAllGlobals());

type RecentShift = {
  required_role: 'rn' | 'na' | 'dental_hygienist' | 'pharmacist' | 'pharmacy_staff' | 'any';
  start_time: string;
  end_time: string;
  hourly_wage: number;
  description: string;
  department: string | null;
  notes: string | null;
};

type InvitedWorker = {
  id: string;
  name: string;
  role: 'rn' | 'na' | 'dental_hygienist' | 'pharmacist' | 'pharmacy_staff' | 'any';
  facilityId: string;
  previous: { date: string; start: string; end: string; wage: number } | null;
};

function renderForm(props: {
  facilityType: string;
  recentShift?: RecentShift | null;
  copiedShift?: boolean;
  invitedWorker?: InvitedWorker | null;
}): string {
  return adminServer.renderToStaticMarkup(adminReact.createElement(NewShiftForm, props));
}

describe('새 공고 배치 — 지난 공고 요약·일정 우선 및 하단 제출 바 가림 해소', () => {
  it.each([
    ['clinic', 'rn', '간호사 (RN)', '09:00', '17:00', 18000, '병동 지원'],
    ['pharmacy', 'pharmacist', '약사', '09:00', '18:00', 35000, '토요일 대체약사'],
    ['nursing_hospital', 'na', '간호조무사 (NA)', '22:00', '06:00', 15000, '야간 병동 보조'],
  ] as const)('%s 지난 공고를 불러오면 요약과 일정 칸이 필요 자격보다 먼저 나오고 하단 고정 바가 없다', (facilityType, required_role, roleLabel, start_time, end_time, hourly_wage, description) => {
    const recentShift: RecentShift = { required_role, start_time, end_time, hourly_wage, description, department: null, notes: null };
    const html = renderForm({ facilityType, recentShift });
    expect(html).toContain('지난 공고 조건으로 채웠어요');
    expect(html).toContain(roleLabel);
    expect(html).toContain(`${start_time}~${end_time}`);
    expect(html).toContain(`시급 ${hourly_wage.toLocaleString('ko-KR')}원`);
    const scheduleIdx = html.indexOf('name="shift_date"');
    const roleIdx = html.indexOf('필요 자격 *');
    expect(scheduleIdx).toBeGreaterThan(-1);
    expect(roleIdx).toBeGreaterThan(-1);
    expect(scheduleIdx).toBeLessThan(roleIdx);
    // 하단 제출 바는 sticky 고정을 제거해 일반 흐름으로 내려 화면 가림 0px 유지
    expect(html).not.toMatch(/class="[^"]*sticky[^"]*bottom-/);
    expect(html).toContain('날짜를 고르면 공고 올리기');
    expect(html).not.toContain('근무 날짜·시간·시급을 입력하면 등록할 수 있어요');
  });

  it('반례 — 400자 긴 업무 설명을 불러와도 상단 요약은 32자·2줄로 줄여 일정 칸을 밀어내지 않고 원문은 입력칸에 유지한다', () => {
    const longDescription = '일반병동 간호 지원'.repeat(40);
    const recentShift: RecentShift = {
      required_role: 'rn',
      start_time: '07:00',
      end_time: '15:00',
      hourly_wage: 17000,
      description: longDescription,
      department: '일반병동',
      notes: null,
    };
    const html = renderForm({ facilityType: 'clinic', recentShift });
    const statusMatch = html.match(/<div role="status"[^>]*>[\s\S]*?<\/div>/);
    expect(statusMatch).not.toBeNull();
    const statusHtml = statusMatch![0];
    expect(statusHtml).toContain('line-clamp-2');
    expect(statusHtml).toContain(`${longDescription.slice(0, 32)}…`);
    expect(statusHtml).not.toContain(longDescription);
    // 실제 제출용 textarea 에는 400자 원문이 그대로 남는다
    expect(html).toContain(`>${longDescription}</textarea>`);
  });

  it('반례 — 비공개 반복근무 요청에서는 필요 자격이 먼저 나오고 비활성 버튼도 공개 공고 문구 대신 요청 문구를 쓴다', () => {
    const invitedWorker: InvitedWorker = { id: 'w-1', name: '김간호', role: 'rn', facilityId: 'f-1', previous: null };
    const html = renderForm({ facilityType: 'clinic', recentShift: null, invitedWorker });
    expect(html.indexOf('필요 자격 *')).toBeLessThan(html.indexOf('name="shift_date"'));
    expect(html).toContain('날짜를 고르면 반복근무 요청 보내기');
    expect(html).not.toContain('공고 올리기');
    expect(html).not.toMatch(/class="[^"]*sticky[^"]*bottom-/);
  });

  it('빈 공고에서는 필요 자격이 일정보다 먼저 나오고 27자 안내 줄과 하단 고정 바가 없다', () => {
    const blankHtml = renderForm({ facilityType: 'clinic', recentShift: null });
    expect(blankHtml.indexOf('필요 자격 *')).toBeLessThan(blankHtml.indexOf('name="shift_date"'));
    expect(blankHtml).not.toContain('근무 날짜·시간·시급을 입력하면 등록할 수 있어요');
    expect(blankHtml).not.toMatch(/class="[^"]*sticky[^"]*bottom-/);
  });
});
