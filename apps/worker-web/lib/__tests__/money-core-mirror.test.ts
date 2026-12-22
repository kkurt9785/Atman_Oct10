// 돈 P0 조각 2(설계_최종.md §7.1): 최저임금의 기준은 DB 표 하나(private.minimum_wage_rates), 단기 지급액은 DB 한 곳(gig_pay_preview).
// 여기서는 앱 쪽이 그 DB 와 어긋나지 않는지 본다 — 씨앗 = TS 표, DB 문구 = TS 문구, 지급 보드 = DB 값 그대로, 고정값 0, 사본 하나.
// DB 자체의 값은 supabase/tests/money_core_transaction.sql(로컬 PG17, 같은 입력)이 확인한다.
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../../admin-web/lib/supabase', () => ({ adminClient: vi.fn(), userClient: vi.fn() }));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: vi.fn() }));
import {
  MINIMUM_WAGE_RATES, hourlyWageError, lastWorkDate, minimumHourlyWage, minimumWageOpenContractEnd, shiftHourlyWageError,
  staffHourlyWageError, staffPayPeriod, staffWageCheckPeriod,
} from '../../../../packages/gig-pay/minimum-wage';
import * as adminPay from '../../../admin-web/lib/pay';
import { dbGigPayPreview, readGigPayPreview, summarizeWork, type GigPayPreview } from '../../../admin-web/lib/db/gig-payouts';
import { calculateRecordedPay } from '../shared/gig-pay/recorded-pay';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const migration = read('supabase/migrations/20261223030000_money_core.sql');
const TODAY = '2026-12-21';

describe('최저임금 한 곳 — DB 씨앗과 TS 표(U-W19)', () => {
  it('TS 표가 마이그레이션 씨앗과 같다(해·금액)', () => {
    const seed = migration.slice(migration.indexOf('INSERT INTO private.minimum_wage_rates'), migration.indexOf('ON CONFLICT (year) DO NOTHING'));
    const rows = Object.fromEntries([...seed.matchAll(/\((20\d\d), (\d+), '/g)].map(([, year, wage]) => [Number(year), Number(wage)]));
    expect(rows).toEqual({ 2026: 10320, 2027: 10700 });
    expect({ ...MINIMUM_WAGE_RATES }).toEqual(rows);
    expect(minimumWageOpenContractEnd()).toBe('2027-12-31'); // = private.minimum_wage_open_contract_end()
  });
  it('TS 원본은 packages 하나 — 근무자 앱 사본 0, 관리자 앱은 바이트 같은 사본(money-core-2b.test.ts U-W19)', () => {
    expect(existsSync(join(root, 'apps/worker-web/lib/shared/gig-pay/minimum-wage.ts'))).toBe(false);
    expect(existsSync(join(root, 'apps/admin-web/lib/shared/gig-pay/minimum-wage.ts'))).toBe(true);
    for (const d of ['2026-12-31', '2027-01-01']) expect(adminPay.minimumHourlyWage(d)).toBe(minimumHourlyWage(d));
  });
  it('2026 고정 상수(MIN_HOURLY_WAGE_2026)가 앱·패키지 코드에 없다(G안 §3)', () => {
    expect('MIN_HOURLY_WAGE_2026' in adminPay).toBe(false);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(root, dir))) {
        if (['node_modules', '.next', '__tests__'].includes(name)) continue;
        const path = join(dir, name);
        if (statSync(join(root, path)).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && read(path).includes('MIN_HOURLY_WAGE_2026')) hits.push(path);
      }
    };
    for (const dir of ['apps/admin-web/app', 'apps/admin-web/lib', 'apps/admin-web/components', 'apps/worker-web/app', 'apps/worker-web/lib', 'apps/worker-web/components', 'packages']) walk(dir);
    expect(hits).toEqual([]);
  });
});

describe('직원·단기 계약 시급 — 앱 안내와 DB 저장 검사가 같다(U-W3)', () => {
  // supabase/tests/money_core_transaction.sql 의 U-W3 행과 같은 입력(KST 오늘 2026-12-21). null = 허용
  it.each([
    ['무기한 10,320', 10320, '2026-12-01', null, '10,700원 이상'],
    ['무기한 10,699', 10699, '2026-12-01', null, '10,700원 이상'],
    ['무기한 10,700', 10700, '2026-12-01', null, null],
    ['두 날짜 공란 10,320', 10320, null, null, '10,700원 이상'],
    ['두 날짜 공란 10,700', 10700, null, null, null],
    ['12/31 종료 10,320', 10320, '2026-12-01', '2026-12-31', null],
    ['1/1 종료 10,320', 10320, '2026-12-01', '2027-01-01', '10,700원 이상'],
    ['2027 입사 무기한 10,320', 10320, '2027-03-01', null, '10,700원 이상'],
    ['2027 입사 무기한 10,700', 10700, '2027-03-01', null, null],
    ['시급 공란', NaN, '2026-12-01', '2026-12-31', '원 이상이어야'],
    ['2028 입사 무기한(미등록 해)', 20000, '2028-03-01', null, '최저시급 기준이 등록되지 않아'],
  ] as const)('%s', (_label, rate, start, end, expected) => {
    const error = staffHourlyWageError(rate, start, end, TODAY);
    if (expected === null) expect(error).toBeNull();
    else expect(error).toContain(expected);
  });
  it('무기한 문구가 DB RAISE 문구와 글자까지 같다(이유 + 종료일 안내)', () => {
    const format = migration.match(/RAISE EXCEPTION '(계약 종료일이 없어서 [^']+)'/)![1];
    expect(staffHourlyWageError(10320, '2026-12-01', null, TODAY)).toBe(format.replace('%', '2027').replace('%', '10,700'));
    expect(staffHourlyWageError(10320, '2026-12-01', null, TODAY)).toBe('계약 종료일이 없어서 2027년에도 이어지는 계약으로 봐요. 선택한 근무 기간의 시급은 10,700원 이상이어야 해요. 종료일이 정해진 계약이면 종료일을 넣어 주세요.');
  });
  it('기한 계약·같은 해 무기한은 DB 와 같은 짧은 문구(= hourlyWageError)', () => {
    const plain = migration.match(/RAISE EXCEPTION '(선택한 근무 기간의 시급은 %원 이상이어야 해요\.)'/)![1].replace('%', '10,700');
    expect(staffHourlyWageError(10320, '2026-12-01', '2027-01-01', TODAY)).toBe(plain);
    expect(staffHourlyWageError(10320, '2027-03-01', null, TODAY)).toBe(plain);
    expect(hourlyWageError(10320, '2027-01-01')).toBe(plain);
  });
  it('검사 기간 = [오늘·계약 시작 중 늦은 날, 계약 종료 — 없으면 2027-12-31] · 급여 표시용 staffPayPeriod 는 1판 그대로', () => {
    expect(staffWageCheckPeriod('2025-01-01', null, TODAY)).toEqual({ start: TODAY, end: '2027-12-31' });
    expect(staffWageCheckPeriod('2027-03-01', '2027-02-01', TODAY)).toEqual({ start: '2027-03-01', end: '2027-03-01' });
    expect(staffWageCheckPeriod(null, null, '2028-01-02')).toEqual({ start: '2028-01-02', end: '2028-01-02' });
    expect(staffPayPeriod('2025-01-01', null, TODAY)).toEqual({ start: TODAY, end: TODAY });
  });
});

describe('공고·근무 건 하한(U-W5·W17 패키지)', () => {
  it('12/31 낮 공고는 10,320 허용, 1/1 로 넘어가는 밤샘은 10,700 필요', () => {
    expect(shiftHourlyWageError(10320, '2026-12-31', '09:00', '18:00')).toBeNull();
    expect(shiftHourlyWageError(10320, '2026-12-31', '22:00', '06:00')).toBe('선택한 근무 기간의 시급은 10,700원 이상이어야 해요.');
    expect(shiftHourlyWageError(10700, '2026-12-31', '22:00', '06:00')).toBeNull();
  });
  it('U-X11: 00:00 정각에 끝나는 12/31 공고·근무 건은 2026 기준(DB guard 와 같음), 00:30 까지면 2027', () => {
    expect(lastWorkDate('2026-12-31', '16:00', '00:00')).toBe('2026-12-31');
    expect(lastWorkDate('2026-12-31', '16:00:00', '00:00:00')).toBe('2026-12-31');
    expect(lastWorkDate('2026-12-31', '00:00', '00:00')).toBe('2026-12-31'); // 24시간 근무도 자정에 끝난다
    expect(lastWorkDate('2026-12-31', '16:00', '00:30')).toBe('2027-01-01');
    expect(shiftHourlyWageError(10320, '2026-12-31', '16:00', '00:00')).toBeNull();
    expect(shiftHourlyWageError(10320, '2026-12-31', '16:00', '00:30')).toBe('선택한 근무 기간의 시급은 10,700원 이상이어야 해요.');
    expect(migration).toContain("NEW.end_time <= NEW.start_time AND NEW.end_time <> time '00:00'");
  });
  it('2026 공고 10,000 은 "10,320원" 안내, 2027 근무일은 10,700', () => {
    expect(hourlyWageError(10000, '2026-12-22')).toBe('선택한 근무 기간의 시급은 10,320원 이상이어야 해요.');
    expect(minimumHourlyWage('2027-01-04')).toBe(10700);
  });
});

describe('저장 오류 문구 — DB 가 거절한 최저시급 안내는 그대로 보인다', () => {
  it.each([
    [{ code: 'P0001', message: '선택한 근무 기간의 시급은 10,320원 이상이어야 해요.' }, '선택한 근무 기간의 시급은 10,320원 이상이어야 해요.'],
    [{ code: 'P0001', message: '계약 종료일이 없어서 2027년에도 이어지는 계약으로 봐요. 선택한 근무 기간의 시급은 10,700원 이상이어야 해요. 종료일이 정해진 계약이면 종료일을 넣어 주세요.' }, '계약 종료일이 없어서 2027년에도 이어지는 계약으로 봐요. 선택한 근무 기간의 시급은 10,700원 이상이어야 해요. 종료일이 정해진 계약이면 종료일을 넣어 주세요.'],
    [{ code: 'P0001', message: '2028년 최저시급 기준이 등록되지 않아 저장할 수 없어요' }, '2028년 최저시급 기준이 등록되지 않아 저장할 수 없어요'],
    [{ code: 'P0001', message: '근무 기간을 확인해 주세요' }, '근무 기간을 확인해 주세요'],
    [{ code: 'P0001', message: '다른 업무 규칙 오류' }, null],
    [{ code: '23505', message: 'duplicate key value violates unique constraint' }, null],
    [{ code: '42703', message: 'column "x" does not exist 10,320원 이상이어야 해요' }, null],
    [null, null],
  ])('%j → %s', (error, expected) => {
    expect(adminPay.minimumWageSaveError(error)).toBe(expected);
  });
  it('공고·서식·인원기준·근무 건 저장 8곳이 DB 문구를 거친다(일반 문구로 덮지 않음)', () => {
    const operations = read('apps/admin-web/app/operations/actions.ts'), projects = read('apps/admin-web/lib/actions/gig-projects.ts');
    for (const fallback of ['반복 일정을 저장하지 못했어요.', '필요 인원 기준을 저장하지 못했어요.', '반복 근무를 생성하지 못했어요.', '근무표 공백을 생성하지 못했어요.', '대체 모집 공고를 만들지 못했어요.', '긴급 대체 공고를 만들지 못했어요.'])
      expect(operations.split('\n').find(line => line.includes(fallback))).toContain('minimumWageSaveError(error) ??');
    for (const fallback of ['근무 건을 만들지 못했어요.', '근무 건을 수정하지 못했어요.'])
      expect(projects.split('\n').find(line => line.includes(fallback))).toContain('minimumWageSaveError(error) ??');
  });
  it('대체 근무 기본 시급은 근무일 해의 최저시급(고정 10,320 아님)', () => {
    const vacancy = read('apps/admin-web/lib/db/vacancy.ts');
    expect(vacancy).toContain('minimumHourlyWage(date, lastWorkDate(date, startTime, endTime))');
    expect(vacancy).not.toMatch(/\b10320\b|\b10_320\b/);
  });
});

// summarizeWork 의 근태 조회를 흉내 낸다(gig-pay.test.ts 와 같은 커서 방식)
function client(rows: Record<string, unknown>[]) {
  return { from: () => {
    let cursor = '', size = 500;
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'gte', 'lte', 'order']) query[name] = () => query;
    query.gt = (_column: string, value: string) => { cursor = value; return query; };
    query.limit = (value: number) => { size = value; return query; };
    query.then = (resolve: (result: unknown) => void) => resolve({ data: rows.filter(row => !cursor || String(row.id) > cursor).slice(0, size), error: null });
    return query;
  } } as unknown as Parameters<typeof summarizeWork>[0];
}
const att = (id: string, date: string, inAt: string, outAt: string, basis: string | null = 'hourly', rate: number | null = 10320) => ({
  id, work_date: date, status: 'completed', check_in_at: inAt, check_out_at: outAt, break_minutes: 0, scheduled_start: null, scheduled_end: null,
  gig_assignment_id: null, pay_basis_snapshot: basis, pay_rate_snapshot: rate, pay_terms_source: basis ? 'contract' : null,
});
const empty: GigPayPreview = { amount: 0, items: [], lines: [], workedMinutes: 0, workedDays: 0, breakMinutes: 0, shortfallTotal: 0, belowMinimumCount: 0, minimumReference: null, unknownYearCount: 0, reviewIds: [], breakExceedsCount: 0 };

describe('단기 지급 보드 = DB 미리보기 값 그대로(U-W6·W16·W17 관리자)', () => {
  const w1 = [att('w1-a', '2026-12-31', '2026-12-31T15:59:59+09:00', '2026-12-31T23:59:59+09:00'), att('w1-b', '2027-01-01', '2027-01-01T00:00:00+09:00', '2027-01-01T08:00:00+09:00')];
  it('W1: 금액·부족·기준·건수를 DB 가 준 그대로 옮긴다(기록 165,120 · 부족 3,040 · 비교 168,160)', async () => {
    const calls: string[][] = [];
    const preview = async (ids: string[]) => { calls.push(ids); return { ...empty, amount: 165120, items: [{ payBasis: 'hourly' as const, payRate: 10320, workedMinutes: 960, workedDays: 2, amount: 165120 }], workedMinutes: 960, workedDays: 2, shortfallTotal: 3040, belowMinimumCount: 1, minimumReference: 10700 }; };
    const work = await summarizeWork(client(w1), 'f', 's', '2020-01-01', '2027-01-01', { preview });
    expect(calls).toEqual([['w1-a', 'w1-b']]);
    expect(work).toMatchObject({ amount: 165120, minutes: 960, days: 2, belowMinimumRows: 1, belowMinimumShortfall: 3040, belowMinimumWage: 10700, unknownYearRows: 0 });
    expect(work.amount + work.belowMinimumShortfall).toBe(168160);
  });
  it('금액은 TS 로 다시 세지 않는다 — DB 값이 무엇이든 그대로(계산 한 곳)', async () => {
    const work = await summarizeWork(client(w1), 'f', 's', '2020-01-01', '2027-01-01', { preview: async () => ({ ...empty, amount: 12345, workedMinutes: 7, workedDays: 9 }) });
    expect(work).toMatchObject({ amount: 12345, minutes: 7, days: 9 });
  });
  it('U-W6: 근태 있는 단기 계약 2027 10,320 → 지급 행에 기록 82,560 · 부족 3,040', async () => {
    const rows = [att('w6', '2027-01-04', '2027-01-04T09:00:00+09:00', '2027-01-04T17:00:00+09:00')];
    const work = await summarizeWork(client(rows), 'f', 's', '2020-01-01', '2027-01-04', { preview: async () => ({ ...empty, amount: 82560, shortfallTotal: 3040, belowMinimumCount: 1, minimumReference: 10700, workedMinutes: 480, workedDays: 1 }) });
    expect(work).toMatchObject({ amount: 82560, belowMinimumRows: 1, belowMinimumShortfall: 3040, belowMinimumWage: 10700 });
  });
  it('U-W16 G9: 단가 스냅숏 없음 → 확인 1건 · 0원(현재 직원 단가로 대신 계산하지 않음)', async () => {
    const rows = [att('g9', '2026-12-15', '2026-12-15T09:00:00+09:00', '2026-12-15T17:00:00+09:00', null, null)];
    const work = await summarizeWork(client(rows), 'f', 's', '2020-01-01', '2026-12-15', { preview: async () => ({ ...empty, reviewIds: ['g9'], workedMinutes: 480, workedDays: 1 }) });
    expect(work.amount).toBe(0);
    expect(work.unresolvedWork).toEqual([{ id: 'g9', workDate: '2026-12-15', assignmentId: null, confirmable: true }]);
  });
  it('DB 미리보기가 실패하면 0원이나 TS 계산으로 대신하지 않고 멈춘다', async () => {
    await expect(summarizeWork(client(w1), 'f', 's', '2020-01-01', '2027-01-01', { preview: async () => { throw new Error('근태가 바뀌었어요. 화면을 새로고침해 주세요.'); } }))
      .rejects.toThrow('근태가 바뀌었어요');
  });
  it('dbGigPayPreview: 관리자 JWT 클라이언트로 gig_pay_preview 를 부르고 오류 문구를 고른다', async () => {
    const rpc = vi.fn(async () => ({ data: { ...empty, amount: 82560, items: [] }, error: null as null | { code: string; message: string } }));
    const preview = dbGigPayPreview({ rpc } as never, 'facility-1');
    expect((await preview(['a', 'b'])).amount).toBe(82560);
    expect(rpc).toHaveBeenCalledWith('gig_pay_preview', { p_facility_id: 'facility-1', p_attendance_ids: ['a', 'b'] });
    rpc.mockResolvedValueOnce({ data: null as never, error: { code: '42501', message: '급여 관리 권한이 없어요.' } });
    await expect(preview(['a'])).rejects.toThrow('급여 관리 권한이 없어요.');
    rpc.mockResolvedValueOnce({ data: null as never, error: { code: 'P0001', message: '근태가 바뀌었어요. 화면을 새로고침해 주세요.' } });
    await expect(preview(['a'])).rejects.toThrow('근태가 바뀌었어요.');
    rpc.mockResolvedValueOnce({ data: null as never, error: { code: '08006', message: 'connection failure' } });
    await expect(preview(['a'])).rejects.toThrow('지급 금액을 계산하지 못했어요.');
  });
  it('readGigPayPreview: 모양이 다른 결과는 0원으로 읽지 않는다', () => {
    expect(() => readGigPayPreview(null)).toThrow('지급 금액 결과를 읽지 못했어요');
    expect(() => readGigPayPreview({ amount: 1 })).toThrow('지급 금액 결과를 읽지 못했어요');
    expect(readGigPayPreview({ amount: 82560, items: [], shortfallTotal: 3040, belowMinimumCount: 1, minimumReference: 10700, reviewIds: ['x'] }))
      .toMatchObject({ amount: 82560, shortfallTotal: 3040, belowMinimumCount: 1, minimumReference: 10700, reviewIds: ['x'], unknownYearCount: 0 });
  });
});

describe('미달 안내와 새 계약 링크(U-W6·W7 · L2)', () => {
  const page = read('apps/admin-web/app/gig-pay/page.tsx');
  const line = page.split('\n').find(l => l.includes('row.unpaidBelowMinimumRows > 0'))!;
  it('지급 행: 기록 시급 그대로 + 차액 + "정산 뒤 새 계약" + 단기 근무자 등록 입구', () => {
    expect(line).toContain('{won(row.unpaidBelowMinimumShortfall)}');
    expect(line).toContain('위 지급액은 기록된 시급 그대로예요');
    expect(line).toContain('이번 근무를 정산한 뒤');
    expect(line).toContain('href="/staff?view=contract&entry=gigworker#staff-register"');
    expect(page).toContain('row.unpaidUnknownYearRows > 0');
  });
  it('링크 도착: entry=gigworker 면 의원·약국·단기 사업장 모두 등록 양식이 열리고 worker_kind=gig 로 보낸다', () => {
    const staff = read('apps/admin-web/app/staff/page.tsx'), form = read('apps/admin-web/app/staff/StaffRegistrationForm.tsx');
    expect(staff).toContain("const isGigworkerEntry=params.entry==='gigworker';");
    // 6차(5차 S2)부터 등록 양식은 StaffRegistrationPanel 이 연다 — entry=gigworker 면 처음부터 열고, #staff-register 해시는 OpenOnHash 가 연다
    const panel = read('apps/admin-web/app/staff/StaffRegistrationPanel.tsx');
    expect(staff).toContain('<StaffRegistrationPanel key={`${context.facilityId}-${isGigworkerEntry}`}');
    expect(staff).toContain('gigworkerMode={gigworkerMode} isGigworkerEntry={isGigworkerEntry}');
    expect(staff).toContain('<OpenOnHash />');
    expect(panel).toContain('<details id="staff-register" open={open}');
    expect(panel).toContain('useState(gigworkerMode ? !hasStaff : isGigworkerEntry || !hasStaff)');
    expect(staff).toContain("workerKind={gigworkerMode||isGigworkerEntry?'gig':'staff'}");
    expect(form).toContain("const useGigForm=isGigworker||workerKind==='gig';");
    expect(form).toContain('<input type="hidden" name="worker_kind" value="gig"/>');
  });
});

// U-X6(단기 몫): 같은 근태면 관리자 보드(DB gig_pay_preview) = 지급 저장값(DB 트리거, SQL 시험의 87,720 지급 행) = 근무자 앱 정산 화면.
// 근무자 앱은 아직 TS(calculateRecordedPay)로 센다(조각 5·6 정리 대상) — SQL 시험과 같은 입력이면 DB 가 낸 금액과 같은지 본다.
describe('U-X6 단기: 근무자 앱 정산 = DB 금액(SQL 시험과 같은 입력)', () => {
  const rec = (date: string, inAt: string, outAt: string, rate: number, breakMinutes = 0) => ({
    id: `${date}-${inAt}`, work_date: date, status: 'completed', check_in_at: inAt, check_out_at: outAt, break_minutes: breakMinutes, pay_basis_snapshot: 'hourly', pay_rate_snapshot: rate,
  });
  it.each([
    ['U-W17 W1 12/31·1/1 각 8시간', [rec('2026-12-31', '2026-12-31T15:59:59+09:00', '2026-12-31T23:59:59+09:00', 10320), rec('2027-01-01', '2027-01-01T00:00:00+09:00', '2027-01-01T08:00:00+09:00', 10320)], 165120, 960],
    ['U-W20 11월 09~18 휴게 60', [rec('2026-11-09', '2026-11-09T09:00:00+09:00', '2026-11-09T18:00:00+09:00', 10320, 60)], 82560, 480],
    ['U-W20 11/30 22~12/01 07 휴게 60', [rec('2026-11-30', '2026-11-30T22:00:00+09:00', '2026-12-01T07:00:00+09:00', 10320, 60)], 82560, 480],
    ['U-W21 #33 130분 12,345', [rec('2026-11-11', '2026-11-11T10:00:00+09:00', '2026-11-11T12:10:00+09:00', 12345)], 26748, 130],
    ['U-W21 #36 240분 10,320', [rec('2026-11-12', '2026-11-12T10:00:00+09:00', '2026-11-12T14:00:00+09:00', 10320)], 41280, 240],
    ['U-W21 #37 20일 9,600분', Array.from({ length: 20 }, (_, i) => { const d = `2026-10-${String(i + 1).padStart(2, '0')}`; return rec(d, `${d}T09:00:00+09:00`, `${d}T17:00:00+09:00`, 10320); }), 1651200, 9600],
    ['U-W21 #39 540분 휴게 30', [rec('2026-11-04', '2026-11-04T09:00:00+09:00', '2026-11-04T18:00:00+09:00', 10320, 30)], 87720, 510],
    ['U-X1 09:00:00.000400~17:00:30.000300', [rec('2026-11-02', '2026-11-02T09:00:00.000400+09:00', '2026-11-02T17:00:30.000300+09:00', 10320)], 82732, 481],
    ['U-X1 8시간 30초 + 별도 29초', [rec('2026-11-02', '2026-11-02T09:00:00+09:00', '2026-11-02T17:00:30+09:00', 10320), rec('2026-11-03', '2026-11-03T09:00:00+09:00', '2026-11-03T09:00:29+09:00', 10320)], 82732, 481],
    ['U-X11 2027 8시간 10,320(기록 금액)', [rec('2027-01-04', '2027-01-04T09:00:00+09:00', '2027-01-04T17:00:00+09:00', 10320)], 82560, 480],
  ] as const)('%s → %i원 · %i분', (_label, rows, amount, minutes) => {
    const result = calculateRecordedPay([...rows]);
    expect(result.unresolvedIds).toEqual([]);
    expect(result.amount).toBe(amount);
    expect(result.items.reduce((sum, item) => sum + item.workedMinutes, 0)).toBe(minutes);
  });
});
