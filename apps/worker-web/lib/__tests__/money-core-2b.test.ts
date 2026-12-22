// 돈 P0 조각 2b(검증-조각2-v1·v2 반려 사유만): 반례를 그대로 시험으로 둔다.
// U-W19 — 최저임금 TS 원본은 packages/gig-pay. 관리자 앱은 Vercel 빌드 범위 때문에 바이트 같은 사본, 근무자 앱 사본 0.
// U-W20 — 휴게가 분보다 큰 근무는 0분·확인 표시. 정상 근무와 섞여 합계가 0원보다 커도 지급 행에 표시가 남는다.
// U-W4·U-W4b(옛 복합 폼)는 supabase/tests/money_core_transaction.sql에서 DB 거절을, money-core-2c.test.ts에서 액션의 오류 전달을 검사한다.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeGigPreview, type FakeAttendance } from './support/gig-preview-fake';

type Row = Record<string, unknown>;
const mocks = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, rpc: vi.fn() }));
// 지급 보드가 부르는 조회만 흉내 낸다(필터는 보드가 쓰는 것만 실제로 거른다). 금액은 DB 규칙과 같은 시험용 가짜 미리보기가 센다.
function table(name: string) {
  const filters: Array<(row: Row) => boolean> = []; let cap = Infinity; let byId = false;
  const q: Record<string, unknown> = {};
  const add = (f: (row: Row) => boolean) => { filters.push(f); return q; };
  Object.assign(q, {
    select: () => q,
    eq: (col: string, val: unknown) => add(row => row[col] === val),
    neq: (col: string, val: unknown) => add(row => row[col] !== val),
    gte: (col: string, val: string) => add(row => String(row[col]) >= val),
    lte: (col: string, val: string) => add(row => String(row[col]) <= val),
    in: (col: string, vals: unknown[]) => add(row => vals.includes(row[col])),
    is: (col: string, val: unknown) => add(row => (row[col] ?? null) === val),
    not: (col: string, _op: string, val: unknown) => add(row => (row[col] ?? null) !== val),
    gt: (col: string, val: string) => add(row => String(row[col]) > val),
    order: (col: string) => { if (col === 'id') byId = true; return q; },
    limit: (n: number) => { cap = n; return q; },
    then: (resolve: (v: unknown) => unknown, reject?: (r: unknown) => unknown) => {
      let rows = (mocks.tables[name] ?? []).filter(row => filters.every(f => f(row)));
      if (byId) rows = [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return Promise.resolve({ data: rows.slice(0, cap), error: null }).then(resolve, reject);
    },
  });
  return q;
}
vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: () => ({ from: table }), userClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'facility' }));
import * as pkg from '../../../../packages/gig-pay/minimum-wage';
import * as adminPay from '../../../admin-web/lib/pay';
import { getGigPayoutBoard, summarizeWork } from '../../../admin-web/lib/db/gig-payouts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('U-W19 최저임금 TS 원본 = packages/gig-pay, 관리자 앱은 빌드 범위 안 사본(바이트 같음), 근무자 앱 사본 0', () => {
  // 12/22: Vercel admin-web 빌드는 apps/admin-web 밖(packages/)을 못 봐서 원본 직접 import 가 운영 빌드에서 깨졌다.
  // 그래서 관리자 앱은 lib/shared/gig-pay/minimum-wage.ts 사본을 쓰고, 이 시험이 사본 = 원본(머리 주석 한 줄 뺌)을 지킨다.
  const MIRROR = 'apps/admin-web/lib/shared/gig-pay/minimum-wage.ts';
  it('원본은 packages 하나, 관리자 사본은 원본과 바이트 같음, 근무자 앱 사본 0', () => {
    expect(existsSync(join(root, 'packages/gig-pay/minimum-wage.ts'))).toBe(true);
    expect(existsSync(join(root, 'apps/worker-web/lib/shared/gig-pay/minimum-wage.ts'))).toBe(false);
    const mirror = read(MIRROR);
    expect(mirror.startsWith('// Mirrored from /packages/gig-pay/minimum-wage.ts')).toBe(true);
    expect(mirror.slice(mirror.indexOf('\n') + 1)).toBe(read('packages/gig-pay/minimum-wage.ts'));
  });
  it('관리자 앱의 최저임금 import 는 모두 빌드 범위 안 사본을 가리킨다(pay.ts · payroll.ts), 앱 코드는 packages/ 를 직접 import 하지 않는다', () => {
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(root, dir))) {
        if (['node_modules', '.next', '__tests__'].includes(name)) continue;
        const path = join(dir, name);
        if (statSync(join(root, path)).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /\.test\./.test(name) === false) {
          const body = read(path);
          for (const [, from] of body.matchAll(/from '([^']*minimum-wage)'/g)) importers.push(`${path} <- ${from}`);
          expect(/from '[^']*packages\//.test(body), path).toBe(false);
          // 해별 표(2026: 10,320)가 사본 밖 앱 코드에 다시 생기면 그것도 사본이다
          if (path !== MIRROR) expect(/2026\s*:\s*10_?320/.test(body), path).toBe(false);
        }
      }
    };
    for (const dir of ['apps/admin-web/app', 'apps/admin-web/lib', 'apps/admin-web/components', 'apps/worker-web/app', 'apps/worker-web/lib', 'apps/worker-web/components']) walk(dir);
    expect(importers.sort()).toEqual([
      'apps/admin-web/lib/db/payroll.ts <- ../shared/gig-pay/minimum-wage',
      'apps/admin-web/lib/pay.ts <- ./shared/gig-pay/minimum-wage',
      'apps/admin-web/lib/pay.ts <- ./shared/gig-pay/minimum-wage',
    ]);
  });
  it('관리자 앱이 쓰는 함수는 원본과 같은 값을 낸다', () => {
    expect(adminPay.minimumHourlyWage('2026-12-31')).toBe(pkg.minimumHourlyWage('2026-12-31'));
    expect(adminPay.minimumHourlyWage('2027-01-01')).toBe(pkg.minimumHourlyWage('2027-01-01'));
    expect(adminPay.minimumHourlyWage('2026-12-31')).toBe(10320);
    expect(adminPay.minimumHourlyWage('2027-01-01')).toBe(10700);
    expect(adminPay.minimumWageOpenContractEnd()).toBe(pkg.minimumWageOpenContractEnd());
    for (const name of ['shiftHourlyWageError', 'staffHourlyWageError', 'hourlyWageError', 'staffPayPeriod', 'staffWageCheckPeriod', 'lastWorkDate', 'wageTodayKST'] as const) {
      expect(typeof (adminPay as Record<string, unknown>)[name], name).toBe('function');
    }
  });
});

// 검증-조각2-v1 재현: 11/05 09~10시 휴게 90분(초과 → 0분) + 11/06 09~18시 휴게 60분(480분) — 합계 480분·82,560원.
// 대조군은 첫날 휴게 60분(초과 아님). 1판 보드는 둘의 지급 행 HTML 이 바이트까지 같았다.
const day = (id: string, date: string, from: string, to: string, breakMinutes: number): FakeAttendance & Row => ({
  id, facility_id: 'facility', staff_id: 'gig-1', work_date: date, status: 'completed', check_in_at: `${date}T${from}:00+09:00`, check_out_at: `${date}T${to}:00+09:00`,
  break_minutes: breakMinutes, scheduled_start: null, scheduled_end: null, gig_assignment_id: null, pay_basis_snapshot: 'hourly', pay_rate_snapshot: 10320, pay_terms_source: 'contract',
});
const counterexample = (firstBreak: number) => [day('att-1105', '2026-11-05', '09:00', '10:00', firstBreak), day('att-1106', '2026-11-06', '09:00', '18:00', 60)];

describe('U-W20 초과 휴게는 0분·확인 표시 — 합계가 0원보다 커도 지급 행에 남는다', () => {
  beforeEach(() => { mocks.tables = {}; mocks.rpc.mockReset(); });
  const summarize = (rows: Array<FakeAttendance & Row>) => summarizeWork({ from: table } as never, 'facility', 'gig-1', '2026-11-01', '2026-11-30', { preview: fakeGigPreview(rows) });
  it.each([[90, 1], [60, 0]] as const)('집계: 첫날 휴게 %i분 → 480분 · 82,560원 · 초과 휴게 %i건', async (firstBreak, exceeds) => {
    mocks.tables.staff_attendances = counterexample(firstBreak);
    const work = await summarize(counterexample(firstBreak));
    expect(work).toMatchObject({ amount: 82560, minutes: 480, days: 2, breakExceedsRows: exceeds });
  });
  it('집계: DB 가 준 초과 휴게 건수를 그대로 옮긴다(TS 로 다시 세지 않음)', async () => {
    mocks.tables.staff_attendances = counterexample(60);
    const preview = fakeGigPreview(counterexample(60));
    const work = await summarizeWork({ from: table } as never, 'facility', 'gig-1', '2026-11-01', '2026-11-30', { preview: async ids => ({ ...(await preview(ids)), breakExceedsCount: 7 }) });
    expect(work.breakExceedsRows).toBe(7);
  });
  it.each([[90, 1], [60, 0]] as const)('지급 보드 행: 첫날 휴게 %i분 → unpaidBreakExceedsRows %i, 금액·분은 같다', async (firstBreak, exceeds) => {
    const rows = counterexample(firstBreak);
    mocks.tables = {
      facility_staff: [{ id: 'gig-1', facility_id: 'facility', worker_kind: 'gig', name: '단기', worker_id: null, pay_basis: 'hourly', pay_rate: 12000, contract_start: '2026-11-01', status: 'active', default_break_minutes: 0, gig_assignments: [] }],
      gig_payouts: [], staff_attendances: rows,
    };
    const preview = fakeGigPreview(rows);
    mocks.rpc.mockImplementation(async (name: string, args: { p_facility_id: string; p_attendance_ids: string[] }) => name === 'gig_pay_preview'
      ? { data: await preview(args.p_attendance_ids), error: null }
      : { data: [], error: null });
    const [row] = await getGigPayoutBoard('admin-jwt', '2026-11-30');
    expect(row).toMatchObject({ staffId: 'gig-1', unpaidAmount: 82560, unpaidMinutes: 480, unpaidDays: 2, unpaidBreakExceedsRows: exceeds, rateReviewCount: 0 });
    expect(preview.calls).toEqual([['att-1105', 'att-1106']]);
  });
  it('지급 화면: 초과 휴게 건수가 있으면 금액과 상관없이(0원 안내와 별도로) 확인 표시를 그린다', () => {
    const page = read('apps/admin-web/app/gig-pay/page.tsx');
    const line = page.split('\n').find(l => l.includes('row.unpaidBreakExceedsRows'));
    expect(line, '지급 행에 초과 휴게 표시 필요').toBeDefined();
    expect(line!.trimStart().startsWith('{row.unpaidBreakExceedsRows > 0 && <p')).toBe(true); // 시급·금액 조건 없이 건수만 본다
    expect(line).toContain('{row.unpaidBreakExceedsRows}건');
    expect(line).toContain('휴게가 출근~퇴근 시간보다 길게 적힌 근무');
    expect(line).toContain('0분·0원으로 계산했어요');
    expect(line).toContain('href="/attendance-history"');
  });
});
