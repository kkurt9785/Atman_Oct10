import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isBankDecryptError, maskedAccount, needsCheckBankMap, sharedBankMap } from '../../../admin-web/lib/gig-shared-bank';
import { payoutBlocker } from '../../../admin-web/lib/gig-pay-period';

// 핫픽스 1(2026-12-21): 관리자 '지급 관리'가 계좌 한 건 복호화 실패(Wrong key or corrupt data)로 화면 전체가 죽었다.
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261222002000_gig_bank_decrypt_fail_soft.sql');
const board = read('apps/admin-web/lib/db/gig-payouts.ts');
const demoLogin = read('apps/admin-web/app/api/demo-login/route.ts');
const ok = { payBasis: 'hourly', payRate: 12000, unpaidAmount: 170800, unpaidDays: 2, unpaidItems: [{}], rateReviewCount: 0 };

describe('지급 계좌 한 건을 못 풀어도 지급 화면은 열린다', () => {
  it('풀린 행은 그대로, 못 푼 행(번호 NULL)은 그 근무자만 계좌 확인 필요', () => {
    const map = sharedBankMap([
      { staff_id: 'a', bank_name: '카카오뱅크', account_number: '000012340001', account_last4: '0001', account_holder_name: '시연 한지우', shared_at: '2026-12-20T10:30:00Z' },
      { staff_id: 'b', bank_name: '카카오뱅크', account_number: null, account_last4: '0002', account_holder_name: '시연 오세린', shared_at: '2026-12-20T10:30:00Z' },
    ]);
    expect(map.get('a')).toMatchObject({ accountNumber: '000012340001', needsCheck: false });
    expect(map.get('b')).toMatchObject({ accountNumber: null, needsCheck: true });
    expect(maskedAccount(map.get('b')!)).toBe('카카오뱅크 ****0002');
    expect(payoutBlocker({ ...ok, accountNumber: '000012340001', bankNeedsCheck: false })).toBeNull();
    expect(payoutBlocker({ ...ok, accountNumber: null, bankNeedsCheck: true })).toBe('계좌 확인 필요');
    expect(payoutBlocker({ ...ok, accountNumber: null })).toBe('지급 계좌 전달 대기');
  });

  it('예전 DB 함수의 복호화 오류만 계좌 확인 필요로 바꾸고, 권한 오류는 그대로 오류다', () => {
    expect(isBankDecryptError('Wrong key or corrupt data')).toBe(true);
    expect(isBankDecryptError('bank_encryption_key is not configured')).toBe(true);
    expect(isBankDecryptError('P0001: 지급 계좌를 볼 권한이 없어요')).toBe(false);
    expect([...needsCheckBankMap(['a', 'a', null, 'b']).values()].every(v => v.needsCheck && v.accountNumber == null && v.bankName == null)).toBe(true);
    expect(board).toContain('if (!isBankDecryptError(bankError.message)) throw new Error(');
  });

  it('DB 함수는 행마다 복호화하고, 실패한 행만 번호를 비운다(권한 확인·반환 형식은 그대로)', () => {
    const fn = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.get_gig_shared_bank_accounts'), migration.indexOf('GRANT EXECUTE ON FUNCTION public.get_gig_shared_bank_accounts'));
    expect(fn).toContain('RETURNS TABLE (staff_id uuid,bank_name text,account_number text,account_last4 text,account_holder_name text,shared_at timestamptz)');
    expect(fn).toContain("RAISE EXCEPTION '지급 계좌를 볼 권한이 없어요'");
    expect(fn).toMatch(/BEGIN\s+account_number := extensions\.pgp_sym_decrypt\(r\.enc, v_key\);\s+EXCEPTION WHEN OTHERS THEN\s+account_number := NULL;/);
    expect(fn).not.toContain('RETURN QUERY');
  });

  it('마이그레이션은 계좌를 암호화하지도 지우지도 않는다(핫픽스 1b)', () => {
    const topLevel = migration.slice(migration.indexOf('-- ── 4. 마이그레이션은'));
    expect(topLevel).not.toMatch(/^\s*(DELETE|UPDATE|INSERT|DO|SELECT)\b/m);
    expect(migration).not.toMatch(/^SELECT public\.(seed_gig_demo_payable_examples|ensure_gig_demo_payable_accounts|ensure_gig_demo_bank_account)/m);
    expect(migration).not.toMatch(/DELETE FROM public\.(worker_bank_accounts|gig_bank_account_shares)/);
    // 시드의 계좌 만들기는 런타임 함수로만, 정확한 조건(사업장·직원·근무자·자리)으로
    const seed = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.seed_gig_demo_payable_examples()'), migration.indexOf('GRANT EXECUTE ON FUNCTION public.seed_gig_demo_payable_examples()'));
    expect(seed).not.toContain('pgp_sym_encrypt');
    expect(seed).toContain("v_bank := public.ensure_gig_demo_bank_account(v_facility, v_staff[i], v_workers[i], i, '시연 ' || v_names[i]);");
    expect(seed).toContain('CONTINUE WHEN v_bank IS NULL;');
  });

  it('시연 계좌 맞추기는 시연 사업장·고정 직원·연결된 시연 근무자·시드 표지가 모두 맞을 때만, 지우지 않고 다시 암호화한다', () => {
    const fn = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.ensure_gig_demo_bank_account'), migration.indexOf('GRANT EXECUTE ON FUNCTION public.ensure_gig_demo_bank_account'));
    expect(fn).not.toMatch(/DELETE\b/);
    expect(fn).toContain("p_staff IS DISTINCT FROM v_staff[p_slot]");
    expect(fn).toContain("f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo");
    expect(fn).toContain("s.id = p_staff AND s.facility_id = p_facility AND s.worker_id = p_worker AND p_holder = '시연 ' || s.name");
    expect(fn).toContain("w.is_demo AND w.deleted_at IS NULL AND w.auth_user_id IS NULL AND w.kakao_id LIKE 'kakao_demo_%'");
    expect(fn).toContain("b.bank_code = '090' AND b.account_number_last4 = right(v_number, 4) AND b.account_holder_name = p_holder");
    expect(fn).toContain("decode(md5('DEMO-ONLY-' || p_worker::text), 'hex')");
    expect(fn).not.toMatch(/SET is_primary/);
    const entry = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.ensure_gig_demo_payable_accounts()'), migration.indexOf('GRANT EXECUTE ON FUNCTION public.ensure_gig_demo_payable_accounts()'));
    expect(entry).toContain('x.staff_id = r.sid AND (x.facility_id <> v_facility OR x.worker_id <> r.wid)');
    expect(entry).toContain('public.gig_bank_account_shares.worker_id = EXCLUDED.worker_id');
  });

  it('관리자 단기 시연 입구가 계좌가 없으면 그 자리에서(런타임) 만든다', () => {
    expect(demoLogin).toContain("service.rpc('ensure_gig_demo_payable_accounts')");
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.ensure_gig_demo_payable_accounts() TO service_role;');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.ensure_gig_demo_bank_account(uuid, uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;');
  });
});
