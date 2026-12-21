import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  contractObligations, expiryAlerts, formatWeeklyHours, planRenewal, weeklyScheduledHours, weeklyScheduledMinutes,
} from '../../../admin-web/lib/fixed-term-contract';
import { groupContractHistory } from '../../../admin-web/lib/db/contract-history';

// T-CON 2판 — 검증 T-CON v1·v2 반려 사유마다 반례 1개 이상 + 시연(시드·되살리기) 유지.
// 실제 서버 액션을 실행하고 DB 입출력만 메모리로 바꾼다(update 는 필터에 맞는 행만 바꾸고 바뀐 행을 돌려준다).
type Row = Record<string, any>;
const state = vi.hoisted(() => ({
  rows: [] as Row[], demo: false, capacity: { remaining: 5, limit: 5, betaLocked: false },
  updates: 0, beforeUpdate: null as null | (() => void), revalidate: vi.fn(), redirect: vi.fn(),
}));
vi.mock('../../../admin-web/lib/admin-auth', () => ({ requireAdminContext: async () => ({ facilityId: 'f1', userId: 'u1', role: 'owner' }) }));
vi.mock('../../../admin-web/lib/demo-guard', () => ({
  DEMO_BLOCKED_MESSAGE: '시연에서는 저장되지 않아요. 가입하고 내 사업장에서 써 보세요.',
  isDemoFacility: async () => state.demo,
  assertNotDemoFacility: async () => { if (state.demo) throw new Error('시연'); },
}));
vi.mock('../../../admin-web/lib/billing-gates', () => ({ getStaffCapacity: async () => ({ ...state.capacity, used: state.capacity.limit - state.capacity.remaining }) }));
vi.mock('../../../admin-web/lib/date', () => ({ todayKST: () => '2026-12-20' }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: query }) }));
vi.mock('next/cache', () => ({ revalidatePath: state.revalidate }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: state.revalidate }));
vi.mock('next/navigation', () => ({ redirect: state.redirect }));
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => ({ redirect: state.redirect }));

function query(table: string) {
  expect(table).toBe('facility_staff');
  const filters: Array<(row: Row) => boolean> = [];
  let update: Row | null = null; let wantRows = false; let columns = '*';
  const run = () => {
    const matched = state.rows.filter(row => filters.every(test => test(row)));
    if (update) {
      state.beforeUpdate?.(); state.beforeUpdate = null;
      const now = state.rows.filter(row => filters.every(test => test(row)));
      for (const row of now) Object.assign(row, update);
      state.updates += now.length;
      return { data: wantRows ? now.map(row => ({ id: row.id })) : null, error: null };
    }
    const pick = (row: Row) => columns === '*' ? { ...row } : Object.fromEntries(columns.split(',').map(key => [key, row[key]]));
    return { data: matched.map(pick), error: null };
  };
  const builder: any = new Proxy({}, { get: (_, key) => {
    if (key === 'then') return (resolve: (value: unknown) => void) => Promise.resolve(run()).then(resolve);
    return (...args: any[]) => {
      const [column, value] = args;
      if (key === 'select') { if (update) wantRows = true; else columns = column; }
      if (key === 'update') update = column;
      if (key === 'eq') filters.push(row => row[column] === value);
      if (key === 'neq') filters.push(row => row[column] !== value);
      if (key === 'in') filters.push(row => value.includes(row[column]));
      return builder;
    };
  } });
  return builder;
}

const staff = (over: Row): Row => ({
  id: 's1', facility_id: 'f1', name: '김지영', status: 'active', worker_id: null, phone: '010-1111-2222', worker_kind: 'staff',
  engagement_type: 'fixed_term', contract_start: '2026-07-01', contract_end: '2026-12-31', pay_basis: 'monthly', pay_rate: 3_000_000, ...over,
});
const form = (entries: string[], months = 3) => {
  const data = new FormData();
  for (const entry of entries) data.append('renew', entry);
  data.set('months', String(months));
  return data;
};
const load = async () => (await import('../../../admin-web/lib/actions/fixed-term-renewal')).renewFixedTermContractsAction;

beforeEach(() => {
  state.rows = []; state.demo = false; state.capacity = { remaining: 5, limit: 5, betaLocked: false };
  state.updates = 0; state.beforeUpdate = null; state.revalidate.mockClear(); state.redirect.mockClear();
});

describe('반려 1 — 같은 화면을 두 번 보내도 한 번만 늘어난다', () => {
  it('2026-07-01~12-31, 같은 3개월 폼 두 번 → 2027-03-31 한 번, 두 번째는 그대로', async () => {
    const renew = await load();
    state.rows = [staff({})];
    const sameForm = () => form(['s1@2026-12-31'], 3);
    const first = await renew(sameForm());
    expect(first).toMatchObject({ ok: true, renewed: 1 });
    expect(state.rows[0].contract_end).toBe('2027-03-31');
    const second = await renew(sameForm());
    expect(second).toMatchObject({ ok: false, renewed: 0 });
    expect(second.lines[0]).toMatchObject({ outcome: 'skipped' });
    expect(second.lines[0].text).toContain('2027-03-31');
    expect(state.rows[0].contract_end).toBe('2027-03-31');
    expect(state.updates).toBe(1);
  });
  it('같은 사람이 다른 종료일로 두 번 오면 건너뛴다', async () => {
    const renew = await load();
    state.rows = [staff({})];
    const result = await renew(form(['s1@2026-12-31', 's1@2026-11-30']));
    expect(result.renewed).toBe(0);
    expect(state.rows[0].contract_end).toBe('2026-12-31');
  });
});

describe('반려 2 — 0행 수정은 성공으로 세지 않는다', () => {
  it('조회 뒤 수정 직전에 퇴사 처리 → 못 늘림, renewed 0', async () => {
    const renew = await load();
    state.rows = [staff({})];
    state.beforeUpdate = () => { state.rows[0].status = 'ended'; };
    const result = await renew(form(['s1@2026-12-31']));
    expect(result).toMatchObject({ ok: false, renewed: 0 });
    expect(result.lines[0].outcome).toBe('failed');
    expect(state.rows[0].contract_end).toBe('2026-12-31');
  });
});

describe('반려 3 — 만료 계약을 되살릴 때 관리 인원 한도를 지킨다', () => {
  it('정원 5/5 에서 어제 끝난 계약 3개월 갱신 → 못 늘림. 아직 안 끝난 계약은 자리를 쓰지 않아 늘어난다', async () => {
    const renew = await load();
    state.capacity = { remaining: 0, limit: 5, betaLocked: false };
    state.rows = [staff({ id: 'old', name: '어제만료', contract_start: '2026-06-20', contract_end: '2026-12-19', phone: null }), staff({ id: 'live', name: '진행중', phone: null })];
    const result = await renew(form(['old@2026-12-19', 'live@2026-12-31']));
    expect(result.renewed).toBe(1);
    expect(result.lines.find(line => line.staffId === 'old')).toMatchObject({ outcome: 'failed' });
    expect(result.lines.find(line => line.staffId === 'old')!.text).toContain('5명');
    expect(state.rows.find(row => row.id === 'old')!.contract_end).toBe('2026-12-19');
    expect(state.rows.find(row => row.id === 'live')!.contract_end).toBe('2027-03-31');
  });
  it('남은 자리 1 이면 되살리는 사람 2명 중 1명만', async () => {
    const renew = await load();
    state.capacity = { remaining: 1, limit: 5, betaLocked: false };
    state.rows = [staff({ id: 'a', name: '가', contract_end: '2026-12-18', phone: null }), staff({ id: 'b', name: '나', contract_end: '2026-12-19', phone: null })];
    const result = await renew(form(['a@2026-12-18', 'b@2026-12-19']));
    expect(result.renewed).toBe(1);
    expect(result.lines.map(line => line.outcome).sort()).toEqual(['failed', 'renewed']);
  });
});

describe('반려 4 — 2년 한도에 잘리면 실제 새 종료일과 늘어난 날 수를 알린다', () => {
  it('2025-02-01~2026-12-31 에 12개월 → 2027-01-31 까지 31일, 12개월 늘렸다고 하지 않는다', async () => {
    const renew = await load();
    state.rows = [staff({ contract_start: '2025-02-01', contract_end: '2026-12-31' })];
    const result = await renew(form(['s1@2026-12-31'], 12));
    expect(state.rows[0].contract_end).toBe('2027-01-31');
    expect(result.lines[0].text).toContain('2027-01-31까지 31일');
    expect(result.lines[0].text).not.toContain('12개월 늘렸어요');
    expect(planRenewal({ contractStart: '2025-03-01', contractEnd: '2026-12-31' }, 12)).toMatchObject({ newEnd: '2027-02-28', addedDays: 59, requestedMonths: 12, capped: true });
  });
});

describe('반려 5 — 주 15시간 미만을 반올림해 15시간으로 판정하지 않는다', () => {
  it('주 2일 09:00~17:29 휴게 60 = 898분 → 연차·퇴직금 없음, 화면 14.9시간', () => {
    const days = [{ start: '09:00', end: '17:29' }, { start: '09:00', end: '17:29' }];
    expect(weeklyScheduledMinutes(days, 60)).toBe(898);
    const hours = weeklyScheduledHours(days, 60);
    expect(hours).toBeLessThan(15);
    expect(formatWeeklyHours(hours)).toBe(14.9);
    const duty = contractObligations({ span: { start: '2026-01-01', end: '2026-12-31' }, weeklyHours: hours, fiveOrMore: true });
    expect(duty.annualLeaveDays).toBeNull();
    expect(duty.severance).toBe(false);
  });
  it('09:00~17:30 + 09:00~17:29 = 899분도 미만, 900분이면 15시간', () => {
    expect(weeklyScheduledHours([{ start: '09:00', end: '17:30' }, { start: '09:00', end: '17:29' }], 60)).toBeLessThan(15);
    const exact = weeklyScheduledHours([{ start: '09:00', end: '17:30' }, { start: '09:00', end: '17:30' }], 60);
    expect(exact).toBe(15);
    expect(contractObligations({ span: { start: '2026-01-01', end: '2026-12-31' }, weeklyHours: exact, fiveOrMore: true }).annualLeaveDays).toBe(11);
  });
});

describe('보고와 다른 동작 1 — 어제 2년을 채운 계약에는 체크 칸이 없다', () => {
  it('2024-12-20~2026-12-19, 오늘 2026-12-20 → 2년 넘음, renewable false', () => {
    const [alert] = expiryAlerts([{ id: 's', name: '가', engagementType: 'fixed_term', status: 'active', contractStart: '2024-12-20', contractEnd: '2026-12-19' }], '2026-12-20');
    expect(alert).toMatchObject({ kind: 'over_limit', renewable: false });
  });
  it('아직 한도 안에서 지난 계약은 계약 지남 + 갱신 가능', () => {
    const [alert] = expiryAlerts([{ id: 's', name: '가', engagementType: 'fixed_term', status: 'active', contractStart: '2026-06-20', contractEnd: '2026-12-19' }], '2026-12-20');
    expect(alert).toMatchObject({ kind: 'expired_working', renewable: true });
  });
});

describe('보고와 다른 동작 2 — 지난 계약 이력을 합쳐 2년을 센다', () => {
  it('같은 전화번호의 끝난 행 2024-03-01~2026-02-28 + 지금 2026-03-01~2027-01-10 → 화면은 2년 넘음, 갱신은 저장 안 함', async () => {
    const prior = staff({ id: 'prior', status: 'ended', contract_start: '2024-03-01', contract_end: '2026-02-28', phone: '01011112222' });
    const current = staff({ id: 'cur', contract_start: '2026-03-01', contract_end: '2027-01-10', phone: '010-1111-2222' });
    const history = groupContractHistory([{ id: 'cur', phone: current.phone }], [prior, current] as any).get('cur')!;
    expect(history).toEqual([{ start: '2024-03-01', end: '2026-02-28' }]);
    const [alert] = expiryAlerts([{ id: 'cur', name: '가', engagementType: 'fixed_term', status: 'active', contractStart: '2026-03-01', contractEnd: '2027-01-10', history }], '2026-12-20');
    expect(alert).toMatchObject({ kind: 'over_limit', renewable: false });

    const renew = await load();
    state.rows = [prior, current];
    const result = await renew(form(['cur@2027-01-10'], 12));
    expect(result.renewed).toBe(0);
    expect(state.rows.find(row => row.id === 'cur')!.contract_end).toBe('2027-01-10');
  });
  it('전화번호가 다르거나 없으면 합치지 않는다(남의 행을 끌어오지 않음)', () => {
    const rows = [staff({ id: 'x', phone: '010-9999-0000', contract_start: '2024-01-01', contract_end: '2025-12-31' }), staff({ id: 'y', phone: null, contract_start: '2024-01-01', contract_end: '2025-12-31' })];
    expect(groupContractHistory([{ id: 'me', phone: '010-1111-2222' }, { id: 'nophone', phone: null }], rows as any)).toEqual(new Map([['me', []], ['nophone', []]]));
  });
});

describe('보고와 다른 동작 3 — 이름·사유를 주소에 싣지 않는다', () => {
  it('결과는 돌려주고 redirect 하지 않는다', async () => {
    const renew = await load();
    state.rows = [staff({ pay_basis: 'hourly', pay_rate: 10_000 })];
    const result = await renew(form(['s1@2026-12-31']));
    expect(state.redirect).not.toHaveBeenCalled();
    expect(result.lines[0]).toMatchObject({ name: '김지영', outcome: 'failed' });
  });
});

describe('시연 유지 — 시연 사업장은 오류 대신 안내, 시드·되살리기 모양 그대로', () => {
  it('시연 사업장에서 갱신을 누르면 throw 없이 안내만, 저장 0건', async () => {
    const renew = await load();
    state.demo = true;
    state.rows = [staff({})];
    const result = await renew(form(['s1@2026-12-31']));
    expect(result).toMatchObject({ ok: false, demo: true, renewed: 0 });
    expect(result.message).toContain('시연에서는 저장되지 않아요');
    expect(state.updates).toBe(0);
    expect(state.rows[0].contract_end).toBe('2026-12-31');
  });
  // 20260908150000_demo_isolation_and_shift_gate.sql 시드(매일 되살리기): 기간제·임시는 오늘-30 ~ 오늘+60, 단기는 따로
  const seed = (today: string) => {
    const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    return [
      { id: 'd1', name: '김민서 (데모)', engagementType: 'regular', status: 'active', contractStart: null, contractEnd: null },
      { id: 'd3', name: '이민준 (데모)', engagementType: 'fixed_term', status: 'active', contractStart: shift(-30), contractEnd: shift(60) },
      { id: 'd4', name: '최하은 (데모)', engagementType: 'temporary', status: 'active', contractStart: shift(-30), contractEnd: shift(60) },
      { id: 'd5', name: '정도윤 (데모)', engagementType: 'daily', status: 'active', contractStart: shift(-30), contractEnd: shift(60) },
    ];
  };
  it('되살린 당일(D-60)은 알림 0건 — 화면은 빈 안내로 열린다(오류 없음)', () => {
    expect(expiryAlerts(seed('2026-12-20'), '2026-12-20')).toEqual([]);
  });
  it('되살리지 못한 채 31일이 지나면(D-29) 기간제·임시 2명만 만료 예정 + 갱신 가능, 단기는 빠진다', () => {
    const alerts = expiryAlerts(seed('2026-12-20'), '2027-01-20');
    expect(alerts.map(alert => [alert.staffId, alert.kind, alert.renewable])).toEqual([['d3', 'expiring', true], ['d4', 'expiring', true]]);
  });
});
