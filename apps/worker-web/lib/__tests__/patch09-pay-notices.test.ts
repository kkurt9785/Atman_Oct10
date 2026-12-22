// 패치 09(2026-12-20 QA A-01·A-11): 표시만 더하고 금액·저장은 그대로인지 본다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fakeGigPreview, type FakeAttendance } from './support/gig-preview-fake';
const mocks = vi.hoisted(() => ({ client: vi.fn(), rpc: vi.fn() }));
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: mocks.client, userClient: () => ({rpc:mocks.rpc}) }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
vi.mock('../../../admin-web/lib/admin-auth',()=>({requireAdminContext:async()=>({facilityId:'facility',accessToken:'fixture',canViewPayroll:true})}));
import { getStaffWageMonth } from '../../../admin-web/lib/db/payroll';
import { belowMinimumHourlyWage } from '../../../../packages/gig-pay/minimum-wage';
import { isShortWork, SHORT_WORK_MINUTES } from '../../../admin-web/lib/gig-pay-review';
import { summarizeWork } from '../../../admin-web/lib/db/gig-payouts';
import { workChecks } from '../../../admin-web/lib/gig-pay-checks';

// readAllRows(id 커서)를 흉내 내는 최소 가짜 조회 — payroll-integrity.test.ts 와 같은 방식
let attendances: FakeAttendance[] = []; // 지급 보드 금액은 DB 미리보기(gig_pay_preview)의 시험용 가짜가 이 근태로 계산한다
function setData(data: Record<string, Record<string, unknown>[]>) {
  const tables = Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.map((row, i) => ({ id: `${t}-${String(i).padStart(6, '0')}`, ...row }))]));
  attendances = (tables.staff_attendances ?? []) as unknown as FakeAttendance[];
  mocks.client.mockReturnValue({ from: (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = []; let cap = Infinity; let single = false; let byId = false;
    const q: any = {
      select: () => q, gte: () => q, lte: () => q,
      order: (col: string) => { if (col === 'id') byId = true; return q; },
      eq: (col: string, val: unknown) => { filters.push(row => !(col in row) || row[col] === val); return q; },
      neq: (col: string, val: unknown) => { filters.push(row => row[col] !== val); return q; },
      gt: (col: string, val: string) => { filters.push(row => String(row[col]) > val); return q; },
      limit: (n: number) => { cap = n; return q; },
      maybeSingle: () => { single = true; return q; },
      then: (resolve: (v: unknown) => unknown, reject?: (r: unknown) => unknown) => {
        let rows = (tables[table] ?? []).filter(row => filters.every(f => f(row)));
        if (byId) rows = [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
        return Promise.resolve({ data: single ? (rows[0] ?? null) : rows.slice(0, cap), error: null }).then(resolve, reject);
      },
    };
    return q;
  } });
}

// RPC 고정 응답에서 미달 기준을 읽는다. 실제 단가·기간 계산은 합본 시험 U-P12~15가 검증한다.
function list(month:string,items:[string,number,number|null][]){
 const rows=items.map(([staff_id,gross,minimum])=>{
  const isMonthly=staff_id==='monthly';
  return {staff_id,worker_kind:'staff',name:staff_id,pay:{
   state:'draft',approvable:!minimum,blockers:minimum?[{code:'below_minimum',detail:{count:1}}]:[],
   gross,minutes:isMonthly?0:480,days:isMonthly?0:1,
   segments:[isMonthly
     ?{pay_basis:'monthly',pay_rate:gross,amount:gross,minutes:0,days:0}
     :{pay_basis:'hourly',pay_rate:Math.round((gross*60)/480),amount:gross,minutes:480,days:1}],
   lines:isMonthly?[]:[{kind:'counted'}],calc_token:'snapshot',stored:null,
   below_minimum:minimum?[{work_date:month+'-04',minutes:480,pay_rate:10320,minimum_reference:minimum,shortfall:3040}]:[],
   shortfall_total:minimum?3040:0,unknown_year:false,excluded_count:0,outside_contract:[],after_freeze_diff:null,
  }};
 })
 mocks.rpc.mockResolvedValue({data:{facility_id:'facility',month:month+'-01',count:rows.length,rows},error:null})
}
const hourly = { name: '시급 직원', engagement_type: 'regular', pay_basis: 'hourly', contract_start: '2026-10-01', contract_end: null, bank_name: null, account_last4: null, worker_id: null };
const jan = (staff_id: string) => ({ staff_id, work_date: '2027-01-04', status: 'completed', check_in_at: '2027-01-04T09:00:00+09:00', check_out_at: '2027-01-04T17:00:00+09:00', break_minutes: 0 });

describe('2027 최저시급 미달 경고(A-01, 표시만)', () => {
  it('근무 기간 연도의 최저시급보다 낮을 때만 그 기준액을 돌려준다', () => {
    expect(belowMinimumHourlyWage(10320, '2027-01-01', '2027-01-31')).toBe(10700);
    expect(belowMinimumHourlyWage(10699, '2027-01-04')).toBe(10700);
    expect(belowMinimumHourlyWage(10700, '2027-01-01', '2027-01-31')).toBeNull();
    expect(belowMinimumHourlyWage(10320, '2026-12-01', '2026-12-31')).toBeNull();
    // 기준 미등록 연도·값 없음은 판정하지 않는다
    expect(belowMinimumHourlyWage(10320, '2028-01-01')).toBeNull();
    expect(belowMinimumHourlyWage(null, '2027-01-01')).toBeNull();
    expect(belowMinimumHourlyWage(NaN, '2027-01-01')).toBeNull();
  });
  beforeEach(() => { vi.clearAllMocks(); });
  it('2027-01 급여 행: 10,320원 시급은 경고, 10,700원은 없음 — 금액은 등록 시급 그대로', async () => {
    setData({
      facility_staff: [{ ...hourly, id: 'low', pay_rate: 10320 }, { ...hourly, id: 'ok', name: '시급 직원2', pay_rate: 10700 }, { ...hourly, id: 'monthly', name: '월급 직원', pay_basis: 'monthly', pay_rate: 2156880 }],
      staff_attendances: [jan('low'), jan('ok')],
    });
    list('2027-01',[['low',82560,10700],['ok',85600,null],['monthly',2156880,null]]);
    const { rows } = await getStaffWageMonth('2027-01');
    expect(rows.find(r => r.staffId === 'low')).toMatchObject({ workedMinutes: 480, grossAmount: 82560, minimumWageBelow: 10700 });
    expect(rows.find(r => r.staffId === 'ok')).toMatchObject({ grossAmount: 85600, minimumWageBelow: null });
    expect(rows.find(r => r.staffId === 'monthly')?.minimumWageBelow).toBeNull();
  });
  it('2026-12 에는 같은 10,320원 시급에 경고가 없다', async () => {
    setData({ facility_staff: [{ ...hourly, id: 'low', pay_rate: 10320 }], staff_attendances: [{ ...jan('low'), work_date: '2026-12-01', check_in_at: '2026-12-01T09:00:00+09:00', check_out_at: '2026-12-01T17:00:00+09:00' }] });
    list('2026-12',[['low',82560,null]]);
    const { rows } = await getStaffWageMonth('2026-12');
    expect(rows[0]).toMatchObject({ grossAmount: 82560, minimumWageBelow: null });
  });
  // 돈 P0 조각 2·2b(U-W19): TS 원본은 packages 하나. 두 앱 사본을 지웠고 관리자 앱은 원본을 직접 import 한다
  it('최저시급 TS 원본은 packages 하나 — 근무자 앱 사본 없음, 관리자 앱은 빌드용 사본(바이트 같음은 money-core-2b U-W19)', () => {
    expect(existsSync(new URL('../../../../packages/gig-pay/minimum-wage.ts', import.meta.url))).toBe(true);
    expect(existsSync(new URL('../../../admin-web/lib/shared/gig-pay/minimum-wage.ts', import.meta.url))).toBe(true);
    expect(existsSync(new URL('../shared/gig-pay/minimum-wage.ts', import.meta.url))).toBe(false);
  });
});

describe('짧은 근무 검토 표시(A-11, 금액 그대로)', () => {
  it('0분·29분·29분 59초는 짧은 근무, 30분부터는 아니다(반올림 전 분)', () => {
    expect(SHORT_WORK_MINUTES).toBe(30);
    expect(isShortWork(0)).toBe(true);
    expect(isShortWork(29)).toBe(true);
    expect(isShortWork(29.5)).toBe(true);
    expect(isShortWork(29 + 59 / 60)).toBe(true);
    expect(isShortWork(30)).toBe(false);
    expect(isShortWork(480)).toBe(false);
    expect(isShortWork(NaN)).toBe(false);
  });
  // 09:00:00 출근, 퇴근을 초 단위로 — 저장 기준(pay_basis_snapshot)이 금액을 정한다
  const rec = (id: string, date: string, seconds: number, basis: string | null, rate: number | null) => ({ id, work_date: date, status: 'completed', break_minutes: 0, scheduled_start: null, scheduled_end: null,
    check_in_at: `${date}T09:00:00+09:00`, check_out_at: new Date(Date.parse(`${date}T09:00:00+09:00`) + seconds * 1000).toISOString(), pay_basis_snapshot: basis, pay_rate_snapshot: rate });
  const summarize = () => summarizeWork(mocks.client(), 'facility', 'staff', '2026-12-01', '2027-01-31', { preview: fakeGigPreview(attendances) });
  it('지급 보드 집계: 일급 0분·29분·30분 완료 기록 → 짧은 근무 2건(둘 다 일급), 일수·금액은 그대로 3일', async () => {
    setData({ staff_attendances: [rec('a', '2026-12-01', 0, 'daily', 100000), rec('b', '2026-12-02', 29 * 60, 'daily', 100000), rec('c', '2026-12-03', 30 * 60, 'daily', 100000)] });
    expect(await summarize()).toMatchObject({ shortRows: 2, shortDailyRows: 2, days: 3, amount: 300000 });
  });
  it.each([
    [29 * 60 + 29, 1], [29 * 60 + 30, 1], [29 * 60 + 59, 1], [30 * 60, 0],
  ])('초 단위 경계: 09:00:00 → 퇴근 %i초 뒤 → 짧은 근무 %i건, 금액은 일급 100,000원 그대로', async (seconds, expected) => {
    setData({ staff_attendances: [rec('a', '2027-01-04', seconds, 'daily', 100000)] });
    expect(await summarize()).toMatchObject({ shortRows: expected, shortDailyRows: expected, amount: 100000 });
  });
  it('저장 기준이 시급이면(지금 직원 설정과 무관) 짧은 근무로 세되 1일 안내 대상은 아니다', async () => {
    setData({ staff_attendances: [rec('a', '2027-01-04', 29, 'hourly', 10700)] });
    expect(await summarize()).toMatchObject({ shortRows: 1, shortDailyRows: 0, amount: 0 });
    setData({ staff_attendances: [rec('a', '2027-01-04', 10 * 60, 'hourly', 12000)] });
    expect(await summarize()).toMatchObject({ shortRows: 1, shortDailyRows: 0, amount: 2000 });
  });
  it('저장 기준이 일급이면 1일 안내 대상, 혼합이면 일급 건만 센다 · 저장 기준이 없는 기록은 1일로 단정하지 않는다', async () => {
    setData({ staff_attendances: [rec('a', '2027-01-04', 0, 'daily', 100000)] });
    expect(await summarize()).toMatchObject({ shortRows: 1, shortDailyRows: 1, amount: 100000 });
    setData({ staff_attendances: [rec('a', '2027-01-04', 10 * 60, 'hourly', 12000), rec('b', '2027-01-05', 5 * 60, 'daily', 100000), rec('c', '2027-01-06', 8 * 3600, 'daily', 100000), rec('d', '2027-01-07', 60, null, null)] });
    expect(await summarize()).toMatchObject({ shortRows: 3, shortDailyRows: 1, amount: 202000 });
  });
});

describe('지급 보드 화면 문구(A-11): 1일 안내는 저장 기준 일급 건수로만', () => {
  // 깎기2 9번: 카드 문구가 lib/gig-pay-checks.ts 의 꼬리표로 옮겨 갔다 — 같은 규칙을 함수로 본다
  const page = readFileSync(new URL('../../../admin-web/app/gig-pay/page.tsx', import.meta.url), 'utf8');
  const base = { unpaidOverScheduleRows: 0, unpaidNoBreakRows: 0, unpaidShortRows: 2, unpaidShortDailyRows: 0 };
  it('현재 직원 단가 종류(row.payBasis)로 1일 안내를 정하지 않는다', () => {
    expect(workChecks({ ...base, payBasis: 'daily' })).toEqual([{ kind: 'short', label: '30분 미만 2' }]);
    expect(workChecks({ ...base, payBasis: 'hourly', unpaidShortDailyRows: 1 })).toEqual([{ kind: 'short', label: '30분 미만 2(일급 1)' }]);
    expect(workChecks({ ...base, payBasis: null, unpaidShortDailyRows: 2 })[0].label).toContain('(일급 2)');
    expect(page).toContain('{workChecks(row).length > 0 &&');
  });
});
