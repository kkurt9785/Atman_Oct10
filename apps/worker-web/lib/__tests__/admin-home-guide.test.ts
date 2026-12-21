import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { needsHomeGuide } from '../../../admin-web/lib/db/guide';

const db = vi.hoisted(() => ({ from: vi.fn(), eq: vi.fn(), not: vi.fn(), limit: vi.fn() }));
vi.mock('../../../admin-web/node_modules/react', () => ({ cache: (fn: unknown) => fn }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'here' }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => db }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => '2026-12-21' }));

const linked = { workerId: 'w', workerKind: 'staff', checkInAt: null };
beforeEach(() => {
  vi.resetAllMocks();
  db.from.mockImplementation((table: string) => {
    const query = {
      select: () => query, eq: () => query, in: () => query, not: () => query, order: () => query,
      maybeSingle: () => ({ data: { created_at: '2026-12-20' } }), limit: () => ({ data: [] }),
    };
    if (table !== 'staff_attendances') return query;
    const history = { select: () => history, eq: db.eq, not: db.not, limit: db.limit };
    db.eq.mockReturnValue(history);
    db.not.mockReturnValue(history);
    return history;
  });
});

describe('관리자 홈의 업무와 시작 안내', () => {
  it('업무를 안내·운영 기준·오늘 근무보다 먼저 배치한다', () => {
    const page = readFileSync(new URL('../../../admin-web/app/page.tsx', import.meta.url), 'utf8');
    expect(page).toMatch(/확인이 필요한 업무[\s\S]+needsHomeGuide\(shop.isDemo, clinicStaff\)[\s\S]+<BetaGuide[\s\S]+인력 운영 기준[\s\S]+오늘 근무/);
  });
  it('시연은 기간 조회 없이, 출근까지 마친 곳은 이력 조회 없이 접는다', async () => {
    expect(await needsHomeGuide(true, [])).toBe(false);
    expect(db.from).not.toHaveBeenCalled();
    expect(await needsHomeGuide(false, [{ ...linked, checkInAt: '09:00' }])).toBe(false);
    expect(db.from).not.toHaveBeenCalledWith('staff_attendances');
  });
  it('안내 기간에 등록·연결·출근이 남아 있으면 안내한다', async () => {
    expect(await needsHomeGuide(false, [])).toBe(true);
    expect(await needsHomeGuide(false, [{ ...linked, workerId: null }])).toBe(true);
    db.limit.mockResolvedValue({ data: [] });
    expect(await needsHomeGuide(false, [linked])).toBe(true);
    expect(db.limit).toHaveBeenCalledWith(1);
  });
  it('휴무일에는 해당 사업장 직원의 과거 출근만 확인하고 조회 실패 시 안내를 유지한다', async () => {
    db.limit.mockResolvedValueOnce({ data: [{ id: 'old' }] }).mockRejectedValueOnce(new Error());
    expect(await needsHomeGuide(false, [linked])).toBe(false);
    expect(db.eq).toHaveBeenCalledWith('facility_id', 'here');
    expect(db.eq).toHaveBeenCalledWith('facility_staff.worker_kind', 'staff');
    expect(db.not).toHaveBeenCalledWith('check_in_at', 'is', null);
    expect(await needsHomeGuide(false, [linked])).toBe(true);
  });
});
