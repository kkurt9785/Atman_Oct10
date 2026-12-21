import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEMO_SAVE_NOTICE, isDemoGuardError, saveErrorMessage } from '../demo-save-notice';

// 시연 계정의 면허 번호·활동 지역·면허 사진 저장은 DB 가 막는다(20261223020000). 화면은 미리 안내하고, 막힌 오류는 같은 안내로 바꾼다.
const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../../../supabase/migrations/20261223020000_demo_license_guard_anon_revoke_bank_log.sql', import.meta.url), 'utf8');

describe('시연 저장 안내 문구', () => {
  it('해요체 한 줄이고 금지어가 없다', () => {
    expect(DEMO_SAVE_NOTICE).toBe('시연 계정에서는 저장되지 않아요. 내 계정으로 가입하면 저장돼요.');
    expect(DEMO_SAVE_NOTICE).not.toMatch(/매칭|중개|소개|추천|하세요/);
    expect(DEMO_SAVE_NOTICE).not.toMatch(/[A-Za-z]/);
  });
});

describe('서버 시연 막기 오류 → 안내', () => {
  it.each([
    '시연 계정에서는 면허 번호를 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요',
    '시연 계정에서는 활동 지역을 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요',
    'P0001: 시연 계정에서는 프로필을 바꿀 수 없어요',
    '시연 계정에서는 가입 정보를 바꿀 수 없어요',
  ])('DB 함수 오류 "%s" 는 계정 종류와 상관없이 안내로 바뀐다', (message) => {
    expect(isDemoGuardError({ message })).toBe(true);
    expect(saveErrorMessage({ message, code: 'P0001' }, '기본', false)).toBe(DEMO_SAVE_NOTICE);
  });

  it('마이그레이션이 내는 두 문구를 그대로 알아본다', () => {
    for (const [, text] of migration.matchAll(/RAISE EXCEPTION ''(시연 계정[^']+)''/g)) {
      expect(saveErrorMessage({ message: text }, '기본')).toBe(DEMO_SAVE_NOTICE);
    }
    expect([...migration.matchAll(/RAISE EXCEPTION ''(시연 계정[^']+)''/g)]).toHaveLength(2);
  });

  it.each([
    [{ message: 'new row violates row-level security policy', statusCode: '403' }],
    [{ message: 'new row violates row-level security policy for table "objects"' }],
    [{ message: 'permission denied for function is_my_account_demo', code: '42501' }],
    [{ message: 'Unauthorized', statusCode: '403' }],
  ])('시연 계정의 저장소(license-photos) 정책 오류 %j 도 안내로 바뀌고 영어가 보이지 않는다', (error) => {
    const shown = saveErrorMessage(error, '파일을 올리지 못했어요.', true);
    expect(shown).toBe(DEMO_SAVE_NOTICE);
    expect(shown).not.toMatch(/[A-Za-z]/);
  });

  it('시연 계정이 아니면 정책 오류를 시연 안내로 바꾸지 않는다(지금 동작 그대로)', () => {
    expect(isDemoGuardError({ message: 'new row violates row-level security policy' }, false)).toBe(false);
    expect(saveErrorMessage({ message: 'P0001: 지역을 1곳 이상 골라 주세요' }, '기본', false)).toBe('지역을 1곳 이상 골라 주세요');
    expect(saveErrorMessage({ message: '' }, '활동 지역을 저장하지 못했어요.', false)).toBe('활동 지역을 저장하지 못했어요.');
    expect(saveErrorMessage(null, '기본')).toBe('기본');
  });
});

describe('저장 화면 — 시연 계정은 누르기 전에 안내하고 저장·올리기를 잠근다', () => {
  it('활동 지역: 안내를 보이고 저장 버튼을 잠그며, 서버 오류는 안내로 바꾼다', () => {
    const page = read('app/settings/location/page.tsx');
    expect(page).toContain('const demo = useDemoSession();');
    expect(page).toContain('{demo && <p role="status"');
    expect(page).toContain('{DEMO_SAVE_NOTICE}');
    expect(page).toContain('disabled={saving || Boolean(demo)}');
    expect(page).toContain('if (demo) { setError(DEMO_SAVE_NOTICE); return; }');
    expect(page).toContain('saveErrorMessage(saveError,');
    expect(page).not.toContain('saveError.message.replace');
  });

  it('면허 번호 한 칸: 시연이면 입력칸 대신 안내, 저장을 건너뛰고, 서버 오류는 안내로 바꾼다', () => {
    const row = read('components/settings/LicenseNumberRow.tsx');
    expect(row).toContain('시연 계정에서는 면허 번호를 바꿀 수 없어요. 내 계정으로 가입하면 저장돼요.');
    expect(row).toContain('if (saving || demo || value.trim().length < 4) return;');
    expect(row).toContain("saveErrorMessage(error, '면허 번호를 저장하지 못했어요.', Boolean(demo))");
    expect(row).not.toContain('error.message.replace');
  });

  it('프로필 카드: 안내를 보이고 사진 고르기·저장 버튼을 잠그며, 올리기·저장 오류는 안내로 바꾼다', () => {
    const page = read('app/settings/profile/page.tsx');
    expect(page).toContain('const demo = useDemoSession();');
    expect(page).toContain('{demo && <p role="status"');
    expect(page.match(/disabled=\{(saving \|\| )?Boolean\(demo\)\}/g)).toHaveLength(2);
    expect(page).toContain('if (demo) { setError(DEMO_SAVE_NOTICE); return; }');
    expect(page).toContain('saveErrorMessage(uploadError,');
    expect(page).toContain('saveErrorMessage(updateError,');
    expect(page).not.toContain('throw uploadError;');
  });

  it('가입: 시연 계정은 면허 사진 올리기·번호 저장을 건너뛰어 멈추지 않고, 면허 단계에서 안내한다', () => {
    const page = read('app/onboarding/page.tsx');
    expect(page).toContain('const demo = isDemoEmail(user.email);');
    expect(page).toContain('if (licenseFile && !demo) {');
    expect(page).toContain('if (licenseNumber && !demo) {');
    expect(page).toContain("{step === 'license' && demoSession && <p role=\"status\"");
    expect(page).toContain("saveErrorMessage(rpcError, '가입 정보 저장에 실패했어요.', demo)");
    // 면허 단계는 건너뛰기가 그대로 있다
    expect(page).toContain("onSkip={() => { setLicenseFile(null); setLicenseNumber(''); go('info'); }}");
  });

  it('license-photos 에 올리는 화면은 이 두 곳뿐이고 둘 다 시연 계정을 다룬다', () => {
    for (const file of ['app/settings/profile/page.tsx', 'app/onboarding/page.tsx']) {
      expect(read(file)).toContain(".from('license-photos').upload(");
      expect(read(file)).toMatch(/useDemoSession|isDemoEmail/);
    }
  });
});
