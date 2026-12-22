import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_AREA, DEFAULT_AREA_TEXT } from '../default-area';

// 가입 → 홈을 16 → 9 로 줄인 것(2026-12-09)이 되돌아가지 않게 지킨다.
// 화면을 띄우지 않고 소스를 읽는다 — 가입은 실제로 눌러 볼 수 없는 흐름이라(카카오·쓰기) 단계 구성을 글자로 확인한다.
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const exists = (file: string) => existsSync(new URL(`../../${file}`, import.meta.url));
const page = read('app/onboarding/page.tsx');
const terms = read('components/onboarding/Terms.tsx');
const roleSelect = read('components/onboarding/RoleSelect.tsx');
const basicInfo = read('components/onboarding/BasicInfo.tsx');

describe('가입 단계 구성', () => {
  it('가입 단계는 시작·약관·직군·(서류)·본인 정보뿐이다', () => {
    expect(page).toContain("type Step = 'splash' | 'terms' | 'role' | 'license' | 'info';");
    for (const gone of ["step === 'area'", "step === 'bank'", "step === 'notification'", "step === 'review'", "step === 'approval'"]) {
      expect(page).not.toContain(gone);
    }
  });
  it('없앤 화면을 다시 끌어오지 않는다', () => {
    for (const name of ['ActivityArea', 'BankAccount', 'NotificationSetup', 'ReviewPending', 'Approval']) {
      expect(page).not.toMatch(new RegExp(`import[^;]*\\b${name}\\b`));
    }
    for (const file of ['NotificationSetup', 'Approval', 'ReviewPending']) {
      expect(exists(`components/onboarding/${file}.tsx`)).toBe(false);
    }
  });
  it('본인 정보의 버튼이 가입을 끝내고 바로 홈(또는 초대 화면)으로 간다', () => {
    expect(page).toMatch(/step === 'info' && terms && <BasicInfo[^\n]*onNext=\{\(value\) => \{ void handleSubmit\(value, attendanceInvite \? 'other' : role\); \}\}/);
    const submit = page.slice(page.indexOf('async function handleSubmit'), page.indexOf('// ?step= 딥링크'));
    expect(submit).toContain('finishOnboarding();');
    expect(submit).not.toMatch(/go\('/);
  });
  it('가입이 끝나면 버튼을 다시 열지 않는다(두 번 눌러 가입이 겹치지 않게)', () => {
    expect(page).toContain('if (submitting) return;');
    expect(page).toContain('if (!finished) setSubmitting(false);');
  });
  it('옛 주소(?step=area 등)로 오면 가입을 마친 사람은 홈으로, 아니면 처음으로 보낸다', () => {
    expect(page).toContain("const RETIRED_STEPS = new Set(['area','bank','notification','review','approval']);");
    expect(page).toMatch(/if \(profile\?\.onboarding_done\) \{[\s\S]*router\.replace\(next\?\.startsWith\('\/'\) \? next : '\/home'\);/);
  });
});

describe('활동 지역은 묻지 않고 기본값으로 시작한다', () => {
  it('근무를 찾는 가입은 기본 지역 하나를, 초대로 온 직원은 빈 목록을 보낸다', () => {
    // 2026-12-22 깎기 8: 가입 화면에서 고른 지역이 있으면 그 지역(같은 모양), 없으면 기본 지역
    expect(page).toContain('p_areas: attendanceInvite ? [] : [signupArea(info.area)],');
  });
  it('기본 지역은 서버가 받는 모양이고 지역 화면의 좌표와 같다', () => {
    expect(Object.keys(DEFAULT_AREA).sort()).toEqual(['label', 'lat', 'lng', 'radius_km']);
    expect(DEFAULT_AREA.radius_km).toBeGreaterThanOrEqual(1);
    const area = read('lib/service-areas.ts');
    const coords = area.match(new RegExp(`'${DEFAULT_AREA.label}':\\s*\\{ lat: ([\\d.]+), lng: ([\\d.]+) \\}`));
    expect(coords).not.toBeNull();
    expect(Number(coords![1])).toBe(DEFAULT_AREA.lat);
    expect(Number(coords![2])).toBe(DEFAULT_AREA.lng);
    expect(read('components/onboarding/ActivityArea.tsx')).toContain('initialLocations?.[0]?.label ?? DEFAULT_AREA.label');
  });
  it('가입 화면이 기본 지역과 바꾸는 곳을 알려 준다(초대 가입에는 보이지 않는다)', () => {
    expect(DEFAULT_AREA_TEXT).toBe('수원 팔달구·반경 5km');
    // 2026-12-22 깎기 8: 고정 문구 대신 빈 칩 + '내 위치로 고르기'. 고르지 않으면 기본 지역으로 시작한다는 말은 남는다
    expect(basicInfo).toContain('{!attendanceInvite && <fieldset');
    expect(basicInfo).toContain('`고르지 않으면 ${DEFAULT_AREA_TEXT}로 시작해요.`');
  });
  it('지역을 바꾸는 입구가 근무 찾기 화면에 있다', () => {
    expect(read('app/shifts/page.tsx')).toContain('/settings/location');
  });
});

describe('계좌는 가입에서 받지 않는다', () => {
  it('가입은 계좌 값을 비워 보낸다', () => {
    for (const key of ['p_bank_code', 'p_bank_name', 'p_account_number', 'p_account_holder_name']) {
      expect(page).toContain(`${key}: null,`);
    }
  });
  it('단기 초대는 수락 뒤 계좌 안내가 있다', () => {
    expect(read('components/invite/LinkedNotice.tsx')).toMatch(/notice\.bank === 'missing' && <Link href="\/gig\/settlement"/);
  });
});

describe('약관 화면 — 누르는 곳 둘', () => {
  it('생년월일 칸은 하나다', () => {
    expect(terms.match(/<input /g)).toHaveLength(1);
    expect(terms).toContain('id="birth-date"');
    expect(terms).toContain('inputMode="numeric"');
  });
  it('필수 넷은 버튼 한 번으로 동의로 남긴다', () => {
    for (const id of ['age_over_18', 'terms_of_service', 'privacy_policy', 'location_data']) expect(terms).toContain(`id: '${id}'`);
    expect(terms).toContain('...REQUIRED.map((item) => ({ type: item.id, version: CONSENT_VERSION, granted: true })),');
    expect(terms).toContain('<Button onClick={agreeAndContinue} disabled={!birthDate}>필수 항목에 모두 동의하고 계속하기</Button>');
  });
  it('필수 항목과 내용 보기를 버튼 위에 그대로 보여 준다', () => {
    expect(terms).toMatch(/REQUIRED\.map\(\(item\) => \(\s*<li /);
    for (const href of ['/legal/terms', '/legal/privacy', '/legal/location', '/legal/marketing']) expect(terms).toContain(href);
  });
  it('선택(마케팅)은 버튼에 묶지 않는다 — 꺼진 채 시작하고 직접 켠 사람만 동의로 남는다', () => {
    expect(terms).toContain('const [marketing, setMarketing] = useState(false);');
    expect(terms).toContain("{ type: 'marketing', version: CONSENT_VERSION, granted: marketing },");
    // 선택까지 한꺼번에 켜던 '전체 동의' 버튼은 없다(주석에만 남아 있다)
    expect(terms).not.toMatch(/>\s*전체 동의/);
    expect(terms.match(/setMarketing\(/g)).toHaveLength(1);
  });
});

describe('직군 화면 — 누르면 바로 다음', () => {
  it('직군 버튼이 곧 다음이다(다음 단계 버튼 없음)', () => {
    expect(roleSelect).toContain('onClick={() => onNext(r.id)}');
    expect(roleSelect).not.toMatch(/<Button\b/);
  });
  it('되돌아오면 골랐던 직군이 표시된다', () => {
    expect(roleSelect).toContain('aria-pressed={current === r.id}');
    expect(page).toContain('<RoleSelect current={role}');
  });
});

describe('알림은 가입이 아니라 쓸모가 생기는 때에 권한다', () => {
  it('지원 완료 화면에 알림 켜기 줄이 있다', () => {
    expect(read('components/shifts/ApplySheet.tsx')).toContain('<PushNudge applied />');
    expect(read('components/worker/PushNudge.tsx')).toContain('켜 두면 채용 확정을 바로 알려 드려요.');
  });
  it('홈에도 알림 줄이 남아 있다', () => {
    expect(read('app/home/page.tsx')).toContain('PushNudge');
  });
});
