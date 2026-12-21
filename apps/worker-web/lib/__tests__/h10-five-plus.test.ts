import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EMPLOYEE_COUNT_INVALID_MESSAGE, EMPLOYEE_COUNT_REQUIRED_MESSAGE, FACILITY_MISMATCH_MESSAGE, PROFILE_STALE_MESSAGE, STALE_FORM_MESSAGE,
  checkFormFacility, parseEmployeeCount, parseProfileRevision, parseSavePart,
} from '../../../admin-web/lib/facility-headcount';

// 잇닿 돈 P0 조각 1 — H10 5인 판정(설계_최종.md §2.5·§5.1).
// 앱은 설정 저장을 DB RPC public.save_facility_settings 한 번으로 보낸다. 여기서는 실제 저장 액션·조회 함수를 돌리고
// RPC·조회 결과만 바꿔 끼운다. RPC 안의 규칙(판 번호·필수·트랜잭션)은 로컬 PostgreSQL 17 시험(out/2판/돈/조각1-시험)이 본다.
const DEMO_MESSAGE = '시연에서는 저장되지 않아요. 가입하고 내 사업장에서 써 보세요.';
const io = vi.hoisted(() => ({
  demo: false,
  guardFail: false,
  // 선택 쿠키가 가리키는 지금 사업장(관리자 문맥). 두 사업장을 관리하는 사람이 다른 탭에서 바꾸면 이 값이 바뀐다.
  contextFacility: 'f-h10',
  rpcCalls: [] as Array<{ fn: string; args: Record<string, any> }>,
  rpcResult: { data: { ok: true, profile_revision: 8 } as any, error: null as null | { message: string } },
  facilityRow: { employee_count: 4, profile_revision: 7, intro: 'old' } as Record<string, any> | null,
  facilityError: null as null | { message: string },
  attendanceRow: { gps_radius_meters: 50 } as Record<string, any> | null,
  attendanceError: null as null | { message: string },
  shopRow: { name: '시험 병원', facility_type: 'clinic', employee_count: null, is_5plus: true } as Record<string, any>,
  shopRefetch: { is_5plus: true } as Record<string, any> | null,
  shopSelects: [] as string[],
}));
function from(table: string) {
  return {
    select(fields: string) {
      return { eq: () => {
        const read = async () => {
          if (table === 'facility_attendance_settings') return { data: io.attendanceRow, error: io.attendanceError };
          if (fields === 'is_5plus') { io.shopSelects.push('refetch'); return { data: io.shopRefetch, error: null }; }
          if (fields.startsWith('name, facility_type')) { io.shopSelects.push('shop'); return { data: io.shopRow, error: null }; }
          return { data: io.facilityRow, error: io.facilityError };
        };
        return { single: read, maybeSingle: read };
      } };
    },
    update() { throw new Error('H10: 앱은 사업장·출퇴근 설정을 직접 쓰지 않는다'); },
    upsert() { throw new Error('H10: 앱은 사업장·출퇴근 설정을 직접 쓰지 않는다'); },
    insert() { throw new Error('H10: 감사 기록은 RPC 안에서 남긴다'); },
  };
}
vi.mock('../../../admin-web/lib/admin-auth', () => ({
  requireAdminContext: async () => ({ facilityId: io.contextFacility, user: { id: 'admin-h10' } }),
  requireAdminSession: async () => ({ accessToken: 'token-h10', user: { id: 'admin-h10' } }),
  getAdminContext: vi.fn(), setFacilityContextCookie: vi.fn(),
}));
vi.mock('../../../admin-web/lib/admin-invite', () => ({ issueAdminInvite: vi.fn(), readAdminInvite: vi.fn() }));
vi.mock('../../../admin-web/lib/supabase', () => ({
  adminClient: () => ({ from }),
  userClient: (token: string) => ({
    from,
    rpc: async (fn: string, args: Record<string, any>) => {
      expect(token).toBe('token-h10');
      io.rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
      return io.rpcResult;
    },
  }),
}));
// 실제 시연 가드는 'server-only' 를 불러 이 시험 환경에서 못 쓴다 — 같은 판정(조회 실패도 시연으로 봄)을 흉내 낸다.
vi.mock('../../../admin-web/lib/demo-guard', () => ({
  assertNotDemoFacility: async () => { if (io.demo || io.guardFail) throw new Error(DEMO_MESSAGE); },
}));
vi.mock('../../../admin-web/lib/facility', () => ({ getCurrentFacilityId: async () => 'f-h10' }));
vi.mock('react', async (orig) => ({ ...(await orig<object>()), cache: (fn: Function) => fn }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('next/navigation', () => ({ unstable_rethrow: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/cache.js', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/headers.js', () => ({ headers: vi.fn() }));
vi.mock('../../../admin-web/node_modules/next/navigation.js', () => ({ unstable_rethrow: vi.fn() }));
vi.mock('../../../admin-web/node_modules/react/index.js', async (orig) => ({ ...(await orig<object>()), cache: (fn: Function) => fn }));

const { saveFacilityProfileResult: save, getFacilityProfile } = await import('../../../admin-web/lib/actions/facility');
const { getShop } = await import('../../../admin-web/lib/db/shop');
const root = new URL('../../../../', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), 'utf8');

// 1판(3c8edd2 이전) 출퇴근 화면이 실제로 보내던 값: 저장 구분 없음 + 숨은 소개·규모 칸(인원·소개)까지 함께.
function legacyForm(count: string, radius: string) {
  const f = new FormData();
  f.set('employee_count', count); f.set('intro', 'old'); f.set('attendance_mode', 'gps_or_qr');
  f.set('gps_radius_meters', radius); f.set('max_gps_accuracy_meters', '80'); f.set('qr_fallback_enabled', 'on');
  return f;
}
function profileForm(count: string | null, revision: string | null, intro = 'new', facility: string | null = 'f-h10') {
  const f = new FormData();
  f.set('save_part', 'profile');
  if (facility !== null) f.set('expected_facility_id', facility);
  if (count !== null) f.set('employee_count', count);
  if (revision !== null) f.set('expected_profile_revision', revision);
  f.set('intro', intro);
  return f;
}
function attendanceForm(radius: string, extra: Record<string, string> = {}) {
  const f = new FormData();
  f.set('save_part', 'attendance'); f.set('expected_facility_id', 'f-h10'); f.set('attendance_mode', 'gps_or_qr');
  f.set('gps_radius_meters', radius); f.set('max_gps_accuracy_meters', '80'); f.set('qr_fallback_enabled', 'on');
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
}

beforeEach(() => {
  io.demo = false; io.guardFail = false; io.rpcCalls.length = 0; io.contextFacility = 'f-h10';
  io.rpcResult = { data: { ok: true, profile_revision: 8 }, error: null };
  io.facilityRow = { employee_count: 4, profile_revision: 7, intro: 'old' }; io.facilityError = null;
  io.attendanceRow = { gps_radius_meters: 50 }; io.attendanceError = null;
  io.shopRow = { name: '시험 병원', facility_type: 'clinic', employee_count: null, is_5plus: true };
  io.shopRefetch = { is_5plus: true }; io.shopSelects.length = 0;
});

describe('U-H2 — 저장 구분 없음·빈 구분·모르는 구분은 RPC 전에 거절(쓰기 0)', () => {
  it('1판 출퇴근 폼(구분 없음, 숨은 인원 4 포함)', async () => {
    expect(await save(legacyForm('4', '50'))).toEqual({ ok: false, error: STALE_FORM_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it.each([[''], ['unknown'], ['ATTENDANCE'], ['profile '], ['all ']])('구분 %j', async (part) => {
    const f = legacyForm('', '50'); f.set('save_part', part);
    expect(await save(f)).toEqual({ ok: false, error: STALE_FORM_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it('1판 소개 폼(구분·판 번호 없음)의 빈칸', async () => {
    const f = new FormData(); f.set('employee_count', ''); f.set('intro', '');
    expect((await save(f)).ok).toBe(false);
    expect(io.rpcCalls).toEqual([]);
  });
});

describe('U-H1·U-H2 — 출퇴근 저장은 인원·소개를 보내지 않는다', () => {
  it('출퇴근 반경 50m: RPC 한 번, p_profile·판 번호 null, 반경만', async () => {
    expect(await save(attendanceForm('50'))).toEqual({ ok: true, data: { profileRevision: 8 } });
    expect(io.rpcCalls).toHaveLength(1);
    const [{ fn, args }] = io.rpcCalls;
    expect(fn).toBe('save_facility_settings');
    expect(args).toMatchObject({ p_facility_id: 'f-h10', p_save_part: 'attendance', p_expected_profile_revision: null, p_profile: null });
    expect(args.p_attendance).toEqual({
      authentication_mode: 'gps_or_qr', gps_radius_meters: 50, max_gps_accuracy_meters: 80, qr_fallback_enabled: true,
      check_in_before_minutes: 60, check_in_after_minutes: 60, check_out_before_minutes: 60, check_out_after_minutes: 120,
      late_grace_minutes: 20, early_leave_grace_minutes: 10,
    });
  });
  it('출퇴근 요청에 옛 인원·소개·판 번호를 끼워 넣어도 보내지 않는다', async () => {
    await save(attendanceForm('50', { employee_count: '4', intro: 'injected', expected_profile_revision: '3' }));
    const { args } = io.rpcCalls[0];
    expect([args.p_profile, args.p_expected_profile_revision]).toEqual([null, null]);
    expect(JSON.stringify(args)).not.toMatch(/injected|employee_count/);
  });
  it('소개 저장은 출퇴근 칸을 보내지 않는다(다른 탭의 200m 를 되돌리지 않음)', async () => {
    const f = profileForm('7', '7'); f.set('gps_radius_meters', '30');
    await save(f);
    const { args } = io.rpcCalls[0];
    expect(args).toMatchObject({ p_save_part: 'profile', p_expected_profile_revision: 7, p_attendance: null });
    expect(args.p_profile.employee_count).toBe(7);
  });
});

describe('U-H3 — 상시 근로자 수는 서버가 늘 필수로 검사(DB 도 다시 검사)', () => {
  it.each([[null], [''], ['   '], ['-1'], ['4.9'], ['4명'], ['1e3'], ['0x5'], ['10001'], ['+5']])('%j 는 거부, RPC 0', async (bad) => {
    const f = profileForm(bad, '7');
    f.set('employee_count_required', '0'); // 반려본의 '선택 입력' 표시 위조
    expect((await save(f)).ok).toBe(false);
    expect(io.rpcCalls).toEqual([]);
  });
  it.each([['0', 0], ['4', 4], [' 5 ', 5], ['10000', 10000]])('%j 는 숫자 %d 로 보낸다', async (ok, value) => {
    expect((await save(profileForm(ok, '7'))).ok).toBe(true);
    expect(io.rpcCalls[0].args.p_profile.employee_count).toBe(value);
  });
  it('빈칸·형식 오류 문구', async () => {
    expect(await save(profileForm('', '7'))).toEqual({ ok: false, error: EMPLOYEE_COUNT_REQUIRED_MESSAGE });
    expect(await save(profileForm('4명', '7'))).toEqual({ ok: false, error: EMPLOYEE_COUNT_INVALID_MESSAGE });
  });
});

describe('U-H11 — 소개 판 번호: 없거나 틀리면 RPC 전에 거절, DB 의 STALE 은 그대로 보인다', () => {
  it.each([[null], [''], ['v1:4'], ['-1'], ['7.0'], ['abc']])('판 번호 %j', async (bad) => {
    expect(await save(profileForm('5', bad))).toEqual({ ok: false, error: STALE_FORM_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it('DB 가 판 불일치로 거절하면 "다시 열어 주세요"', async () => {
    io.rpcResult = { data: null, error: { message: PROFILE_STALE_MESSAGE } };
    expect(await save(profileForm('4', '7', '옛 탭 소개'))).toEqual({ ok: false, error: PROFILE_STALE_MESSAGE });
  });
  it('성공하면 새 판 번호를 돌려준다(같은 화면 재저장용)', async () => {
    io.rpcResult = { data: { ok: true, profile_revision: 12 }, error: null };
    expect(await save(profileForm('5', '11'))).toEqual({ ok: true, data: { profileRevision: 12 } });
  });
});

describe('U-H11 확장(조각 1 v1 반려 근거 1) — 다른 사업장을 연 옛 화면은 저장하지 않는다', () => {
  // 두 사업장을 관리하는 사람: A(f-h10, 4명) 소개 화면을 연 채 다른 탭에서 B(f-b, 5명)로 바꾼다. 판 번호는 둘 다 0.
  it('A 화면(판 0·인원 4)을 B 로 바꾼 뒤 소개 글만 고쳐 제출 → RPC 0, "다른 사업장" 안내', async () => {
    io.contextFacility = 'f-b';
    expect(await save(profileForm('4', '0', '소개만 고침', 'f-h10'))).toEqual({ ok: false, error: FACILITY_MISMATCH_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it('출퇴근·통합 화면도 같다(A 의 반경이 B 에 쓰이지 않음)', async () => {
    io.contextFacility = 'f-b';
    expect(await save(attendanceForm('200'))).toEqual({ ok: false, error: FACILITY_MISMATCH_MESSAGE });
    const all = profileForm('4', '0'); all.set('save_part', 'all'); all.set('gps_radius_meters', '50');
    expect(await save(all)).toEqual({ ok: false, error: FACILITY_MISMATCH_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it.each([[null], [''], ['  ']])('사업장 칸이 없는 화면(%j)은 예전 화면으로 거절', async (bad) => {
    const f = profileForm('5', '7', 'new', null); if (bad !== null) f.set('expected_facility_id', bad);
    expect(await save(f)).toEqual({ ok: false, error: STALE_FORM_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it('대조군: B 화면을 B 에서 저장하면 RPC 는 B 를 대상으로 한 번', async () => {
    io.contextFacility = 'f-b';
    expect(await save(profileForm('5', '0', 'B 소개', 'f-b'))).toEqual({ ok: true, data: { profileRevision: 8 } });
    expect(io.rpcCalls).toHaveLength(1);
    expect(io.rpcCalls[0].args).toMatchObject({ p_facility_id: 'f-b', p_save_part: 'profile', p_expected_profile_revision: 0 });
  });
  it('시연 사업장으로 바꾼 뒤의 옛 화면은 시연 안내가 먼저(U-H6 순서 유지)', async () => {
    io.contextFacility = 'f-b'; io.demo = true;
    expect(await save(profileForm('4', '0', 'x', 'f-h10'))).toEqual({ ok: false, error: DEMO_MESSAGE });
    expect(io.rpcCalls).toEqual([]);
  });
  it('조회한 프로필은 연 사업장을 담고, 폼은 그것을 숨은 칸으로 보낸다', async () => {
    io.contextFacility = 'f-b';
    expect(await getFacilityProfile()).toMatchObject({ facility_id: 'f-b' });
    const form = read('apps/admin-web/app/settings/FacilityProfileForm.tsx');
    expect(form).toContain('<input type="hidden" name="expected_facility_id" value={profile?.facility_id ?? \'\'} />');
    expect(checkFormFacility('f-a', 'f-a')).toEqual({ ok: true, value: 'f-a' });
    expect(checkFormFacility('f-a', 'f-b')).toEqual({ ok: false, error: FACILITY_MISMATCH_MESSAGE });
    expect(checkFormFacility(undefined, 'f-b')).toEqual({ ok: false, error: STALE_FORM_MESSAGE });
  });
});

describe('U-H5·U-H6 — 통합 저장과 시연', () => {
  it('통합(all): 두 묶음을 RPC 한 번에 보낸다', async () => {
    const f = profileForm('5', '7'); f.set('save_part', 'all');
    f.set('attendance_mode', 'gps_or_qr'); f.set('gps_radius_meters', '27'); f.set('max_gps_accuracy_meters', '80');
    io.rpcResult = { data: null, error: { message: '근태 인증 설정을 다시 확인해 주세요.' } };
    expect(await save(f)).toEqual({ ok: false, error: '근태 인증 설정을 다시 확인해 주세요.' });
    expect(io.rpcCalls).toHaveLength(1);
    expect(io.rpcCalls[0].args).toMatchObject({ p_save_part: 'all', p_expected_profile_revision: 7 });
    expect(io.rpcCalls[0].args.p_profile.employee_count).toBe(5);
    expect(io.rpcCalls[0].args.p_attendance.gps_radius_meters).toBe(27);
  });
  it('시연 사업장·시연 판별 실패: 어떤 폼이든 시연 안내가 먼저, RPC 0', async () => {
    for (const flag of ['demo', 'guardFail'] as const) {
      io[flag] = true;
      for (const f of [profileForm('', ''), profileForm('4', '7'), attendanceForm('50'), legacyForm('', '50')]) {
        expect(await save(f)).toEqual({ ok: false, error: DEMO_MESSAGE });
      }
      io[flag] = false;
    }
    expect(io.rpcCalls).toEqual([]);
  });
  it('DB 가 시연으로 판별해 쓰기 0 결과를 주면 그 안내를 보인다', async () => {
    io.rpcResult = { data: { ok: false, demo: true, message: DEMO_MESSAGE }, error: null };
    expect(await save(attendanceForm('50'))).toEqual({ ok: false, error: DEMO_MESSAGE });
  });
});

describe('U-H7 — 조회 실패를 기본값으로 꾸미지 않는다 · 앱은 DB is_5plus 만 쓴다', () => {
  it('getFacilityProfile: 사업장·출퇴근 조회 어느 쪽이 실패해도 null(폼을 그리지 않음)', async () => {
    expect(await getFacilityProfile()).toMatchObject({ employee_count: 4, profile_revision: 7, gps_radius_meters: 50 });
    io.attendanceError = { message: 'x' };
    expect(await getFacilityProfile()).toBeNull();
    io.attendanceError = null; io.facilityError = { message: 'x' };
    expect(await getFacilityProfile()).toBeNull();
    io.facilityError = null; io.facilityRow = null;
    expect(await getFacilityProfile()).toBeNull();
  });
  it('getShop: is_5plus 는 DB 값 그대로(빈칸 → true, 4 → false)', async () => {
    expect((await getShop())?.is5Plus).toBe(true);
    io.shopRow = { ...io.shopRow, employee_count: 4, is_5plus: false };
    expect((await getShop())?.is5Plus).toBe(false);
    expect(io.shopSelects).toEqual(['shop', 'shop']);
  });
  it('getShop: 생성값이 빠지면 DB 에 다시 묻고, 그래도 없으면 null(false 로 바꾸지 않음)', async () => {
    io.shopRow = { name: '시험 병원', facility_type: 'clinic', employee_count: 4 };
    io.shopRefetch = { is_5plus: false };
    expect((await getShop())?.is5Plus).toBe(false);
    io.shopRow = { name: '시험 병원', facility_type: 'clinic', employee_count: null };
    io.shopRefetch = { is_5plus: true };
    expect((await getShop())?.is5Plus).toBe(true);
    io.shopRefetch = null;
    expect((await getShop())?.is5Plus).toBeNull();
    expect(io.shopSelects).toEqual(['shop', 'refetch', 'shop', 'refetch', 'shop', 'refetch']);
  });
  it('설정 화면: 불러오기 실패면 폼 대신 오류 안내', () => {
    const page = read('apps/admin-web/app/settings/page.tsx');
    expect(page).toMatch(/\(profile\s*\?\s*<FacilityProfileForm/);
    expect(page).toContain('사업장 설정을 불러오지 못했어요. 저장하지 않았어요. 새로 고침해 주세요.');
  });
});

describe('U-H4 — 화면 안내', () => {
  it('소개 화면에만 필수 표시·빈칸 가산 안내·시행령 제7조의2 산정 설명, 브라우저 required 없음', () => {
    const form = read('apps/admin-web/app/settings/FacilityProfileForm.tsx');
    const input = form.match(/<input\s+id="employee_count"[\s\S]*?\/>/)?.[0] ?? '';
    expect(input).toContain('aria-required="true"');
    expect(input.replace(/aria-required="true"/, '')).not.toMatch(/\brequired\b/);
    expect(form).toContain('<input type="hidden" name="save_part" value={part ?? \'all\'} />');
    expect(form).toContain('<input type="hidden" name="expected_profile_revision" value={revision} />');
    expect(form).not.toContain('employee_count_token');
    expect(form).toContain("{part!=='attendance'&&<div>");
    expect(form).toContain("{part!=='profile'&&<div>");
    expect(form).not.toMatch(/비워.{0,10}5인 미만/);
    expect(form).toMatch(/입력 전에는 5인 이상으로 보고 가산해요/);
    expect(form).toMatch(/1개월[\s\S]{0,40}연인원[\s\S]{0,40}가동 일수로 나눈 값[\s\S]{0,200}절반[\s\S]{0,60}시행령 제7조의2/);
    // 필수 표시와 안내는 소개 묶음(part!=='attendance') 안에만 있다
    const attendanceBlock = form.slice(form.indexOf("{part!=='profile'&&<div>"));
    expect(attendanceBlock).not.toMatch(/상시 근로자 수|5인 이상/);
  });
  it('설정 목록: 빈칸이면 입력 요청·가산 안내, 0명은 미입력 표시 없음, 조회 실패는 따로', () => {
    const page = read('apps/admin-web/app/settings/page.tsx');
    expect(page).toContain("profile?.employee_count != null ? `상시 근로자 ${profile.employee_count}명`");
    expect(page).toContain('상시 근로자 수를 입력해 주세요 · 입력 전에는 5인 이상으로 계산해요');
    expect(page).toContain("warn={!profile || profile.employee_count == null}");
  });
});

describe('파싱 도우미(판정 함수 없음)', () => {
  it('인원·구분·판 번호', () => {
    expect(parseEmployeeCount(' 7 ')).toEqual({ ok: true, value: 7 });
    expect(['profile', 'attendance', 'all', undefined, null, '', 'x'].map(parseSavePart)).toEqual(['profile', 'attendance', 'all', null, null, null, null]);
    expect(parseProfileRevision('0')).toEqual({ ok: true, value: 0 });
    expect(parseProfileRevision(' 41 ')).toEqual({ ok: true, value: 41 });
    expect(parseProfileRevision(null).ok).toBe(false);
  });
});

describe('U-X7(5인) — 앱에 5인 판정 함수가 없다', () => {
  const walk = (dir: string): string[] => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(e => {
    if (['node_modules', '.next', '__tests__'].includes(e.name)) return [];
    const p = `${dir}${e.name}`;
    return e.isDirectory() ? walk(`${p}/`) : /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
  const files = [...walk('apps/admin-web/app/'), ...walk('apps/admin-web/lib/'), ...walk('apps/admin-web/components/'),
    ...walk('apps/worker-web/app/'), ...walk('apps/worker-web/lib/'), ...walk('apps/worker-web/components/')];
  it('isFivePlus·employee_count 로 5 비교·is_5plus ?? false 가 없다', () => {
    expect(files.length).toBeGreaterThan(100);
    const hits = files.filter(f => /isFivePlus|employee_?[cC]ount\s*(>=|>|<)\s*5|is_5plus\s*\?\?\s*false/.test(read(f)));
    expect(hits).toEqual([]);
  });
  it('shop.ts 에 ?? false 판정이 없다', () => {
    const shop = read('apps/admin-web/lib/db/shop.ts');
    expect(shop).not.toMatch(/is_5plus\s*\?\?/);
    expect(shop).toContain("typeof f.is_5plus === 'boolean' ? f.is_5plus : await refetchIsFivePlus(sb, facilityId)");
  });
  it('앱은 facilities·출퇴근 설정을 직접 쓰지 않는다(설정 저장은 RPC 하나)', () => {
    const action = read('apps/admin-web/lib/actions/facility.ts');
    const save = action.slice(action.indexOf('export async function saveFacilityProfile'), action.indexOf('const MAX_WORKPLACE_IPS'));
    expect(save).toContain("sb.rpc('save_facility_settings'");
    expect(save).not.toMatch(/\.update\(|\.upsert\(|\.insert\(|adminClient\(/);
  });
});

describe('마이그레이션(§4 단계 1) — 이름·내용', () => {
  const dir = 'supabase/migrations/';
  const names = readdirSync(new URL(dir, root)).filter(n => /h10/i.test(n));
  const m = names.length === 1 ? read(dir + names[0]) : '';
  it('H10 파일은 …_h10_headcount.sql 하나, 2판 마지막(20261222225536) 뒤', () => {
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^\d{14}_h10_headcount\.sql$/);
    expect(names[0].slice(0, 14) > '20261222225536').toBe(true);
  });
  it('생성식·CHECK(NOT VALID → VALIDATE)·판 번호·private·감사 표·RPC·재계산 전체 본문', () => {
    expect(m).toContain('ALTER TABLE public.facilities ALTER COLUMN is_5plus SET EXPRESSION AS (employee_count IS NULL OR employee_count >= 5)');
    expect(m).toMatch(/CHECK \(employee_count IS NULL OR employee_count BETWEEN 0 AND 10000\) NOT VALID/);
    expect(m).toContain('VALIDATE CONSTRAINT facilities_employee_count_range');
    expect(m).toContain('ADD COLUMN IF NOT EXISTS profile_revision bigint NOT NULL DEFAULT 0');
    expect(m).toContain('CREATE SCHEMA IF NOT EXISTS private');
    expect(m).toContain('CREATE TABLE IF NOT EXISTS private.facility_headcount_events');
    expect(m).toContain('CREATE OR REPLACE FUNCTION public.save_facility_settings(');
    expect(m).toContain("p_save_part NOT IN ('profile', 'attendance', 'all')");
    expect(m).toContain('WHERE f.id = p_facility_id AND f.profile_revision = p_expected_profile_revision');
    expect(m).toContain('CREATE OR REPLACE FUNCTION public.recompute_shift_wage(p_attendance_id uuid)');
    expect(m).toMatch(/FROM public\.wage_payment_instructions w\s+WHERE w\.attendance_id = p_attendance_id\s+FOR UPDATE;/);
    expect(m).toContain("v_facility.is_5plus, v_shift.is_holiday");
    expect(m).not.toMatch(/COALESCE\(v_facility\.is_5plus/);
    expect(m).not.toMatch(/pg_get_functiondef\([^)]*\)\s*,|replace\(\s*def/); // 글자 치환 수술 금지(규칙 ⑥)
  });
  it('기존 정산·지급 지시를 다시 계산하는 일괄 문장이 없다(D-H10-3)', () => {
    const outsideFunctions = m.replace(/\$function\$[\s\S]*?\$function\$/g, '').replace(/^--.*$/gm, '');
    expect(outsideFunctions).not.toMatch(/\bUPDATE\s+public\.|\bDELETE\s+FROM|\bINSERT\s+INTO|(PERFORM|SELECT)\s+public\.recompute_shift_wage/i);
  });
});
