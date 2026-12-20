import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레포 맨 위 기준으로 읽는다(이 파일은 apps/worker-web/lib/__tests__).
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');

// 공용 시연 계정(@demo.atman.co.kr)은 누구나 같이 쓴다. 방문자 A 가 넣은 계좌 전체 번호·예금주가
// 다음 방문자 B 가 연 관리자 단기 시연 지급 화면에 나왔다(2026-12-20 통합 B-02, P0).
// 같은 계정으로 실제 사업장 만들기(B-04)·프로필 바꾸기(B-12)도 됐다. DB 함수에서 막고, 화면은 안내로 바꾼다.
// 실제 DB 동작은 supabase/tests/demo_write_guards_transaction.sql(scripts/qa-demo-write-guards-sql.mjs)이 본다.
const migration = read('supabase/migrations/20261221010000_demo_account_write_guards.sql');
const sqlTest = read('supabase/tests/demo_write_guards_transaction.sql');
const settlement = read('apps/worker-web/app/gig/settlement/page.tsx');

const GUARDED = [
  ['public.upsert_my_bank_account(text,text,text,text)', '시연 계정에서는 계좌를 저장할 수 없어요'],
  ['public.share_my_gig_bank_account(uuid)', '시연에서는 입력한 계좌를 전달할 수 없어요'],
  ['public.register_facility_self(text,text,text,double precision,double precision,text,text,text,integer,text)', '시연 계정으로는 사업장을 등록할 수 없어요'],
  ['public.submit_facility_registration_request(text,text,text,text,text,text)', '시연 계정으로는 사업장 등록을 요청할 수 없어요'],
  ['public.update_my_worker_profile(text,text,text,text,text[])', '시연 계정에서는 프로필을 바꿀 수 없어요'],
  ['public.complete_worker_onboarding(text,text,text,date,jsonb,text,text,text,text,text,jsonb)', '시연 계정에서는 가입 정보를 바꿀 수 없어요'],
] as const;

describe('시연 계정 쓰기 막기 — 마이그레이션', () => {
  it.each(GUARDED)('%s 는 시연 계정이면 오류를 낸다', (fn, message) => {
    const row = migration.slice(migration.indexOf(`('${fn}',`));
    expect(row.length).toBeLessThan(migration.length);
    // 그 함수 줄의 검사 한 줄(첫 END IF; 까지)
    const guard = row.slice(0, row.indexOf('END IF;') + 'END IF;'.length);
    expect(guard).toContain('public.is_demo_account(auth.uid())');
    expect(guard).toContain(message);
    // DB 시험도 같은 문구로 막혔는지 본다
    expect(sqlTest).toContain(message);
  });

  it('여러 번 돌려도 같다 — 표시가 있으면 건너뛰고, 기존 마이그레이션 파일은 고치지 않는다', () => {
    expect(migration).toContain("CONTINUE WHEN v_def LIKE '%demo_write_guard_20261221%'");
    expect(migration).toContain("IF v_def NOT LIKE '%scrub_demo_visitor_bank_accounts%'");
    expect(migration).toMatch(/RAISE EXCEPTION 'demo_account_write_guards: reset_gigworker_invite_demo_internal source drifted'/);
  });

  it('계좌 전달은 앱에서 넣은 계좌(sent·1원 발송)일 때만 막아 시연용 가상 계좌 전달은 그대로 둔다', () => {
    const share = migration.slice(migration.indexOf("('public.share_my_gig_bank_account(uuid)',"));
    expect(share).toContain("b.one_won_sent_at IS NOT NULL OR b.verification_status IS DISTINCT FROM ''verified''");
  });

  it('방문자가 넣은 시연 계좌는 지금 한 번, 그리고 초대 근무 시연을 되살릴 때마다 번호·예금주를 지운다', () => {
    expect(migration).toContain('SELECT public.scrub_demo_visitor_bank_accounts() AS demo_visitor_bank_accounts_scrubbed;');
    expect(migration).toContain("account_number_encrypted = decode(md5('DEMO-REMOVED-' || id::text), 'hex')");
    expect(migration).toContain("account_holder_name = '시연 입력 삭제'");
    expect(migration).toContain('PERFORM public.scrub_demo_visitor_bank_accounts(v_worker.id);');
    // 앱 역할은 지우기 함수를 부를 수 없다
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.scrub_demo_visitor_bank_accounts(uuid) FROM PUBLIC, anon, authenticated;');
  });

  it('이미 지웠는지는 예금주 글자만으로 정하지 않는다 — 방문자가 그 글자를 예금주로 넣은 계좌도 지운다(검증 반려 01-v1·v2)', () => {
    const scrub = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.scrub_demo_visitor_bank_accounts'), migration.indexOf('IF v_ids IS NULL'));
    expect(scrub).not.toContain("AND b.account_holder_name IS DISTINCT FROM '시연 입력 삭제'");
    for (const part of [
      "b.account_number_encrypted IS NOT DISTINCT FROM decode(md5('DEMO-REMOVED-' || b.id::text), 'hex')",
      "b.account_number_last4 IS NOT DISTINCT FROM '0000'",
      "b.account_holder_name IS NOT DISTINCT FROM '시연 입력 삭제'",
      'b.is_primary IS NOT TRUE',
      'b.deleted_at IS NOT NULL',
      'NOT EXISTS (SELECT 1 FROM public.gig_bank_account_shares g WHERE g.bank_account_id = b.id)',
    ]) expect(scrub).toContain(part);
    // DB 시험: 패치 전에 그 예금주로 저장·전달한 계좌가 적용 뒤 관리자 조회 0건·전달 0건·다시 지우기 0건
    expect(sqlTest).toContain("SELECT public.upsert_my_bank_account('088','신한은행','110987651357','시연 입력 삭제');");
    expect(sqlTest).toContain('pre-patch visitor bank still visible to admin');
    expect(sqlTest).toContain('pre-patch scrub not idempotent');
  });

  it('DB 시험은 일반 계정이 그대로 되는지도 본다', () => {
    expect(sqlTest).toContain("real upsert blocked");
    expect(sqlTest).toContain("real register blocked");
    expect(sqlTest).toContain('ROLLBACK;');
  });
});

describe('시연 계정 쓰기 막기 — 초대 근무 근태·지급 화면', () => {
  it('시연 계정이면 계좌 변경 버튼·입력 칸을 숨기고 시연용 가상 계좌 안내를 보인다', () => {
    expect(settlement).toContain("import { useDemoSession } from '@/lib/demo-session';");
    expect(settlement).toContain('{bank && demo === false && <button');
    expect(settlement).toContain('{bankOpen && demo === false && <div');
    expect(settlement).toContain('시연에서는 시연용 가상 계좌만 써요.');
    // 시연에선 사실이 아니던 '전달한 근무지 담당자만 볼 수 있어요'는 시연이 아닐 때만 보인다
    const demoBranch = settlement.slice(settlement.indexOf('{demo\n'), settlement.indexOf('{bankOpen && demo === false'));
    expect(demoBranch.indexOf('시연용 가상 계좌만')).toBeLessThan(demoBranch.indexOf('지급 담당자만 볼 수 있어요'));
  });
});
