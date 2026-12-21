-- 패치 01(통합 B-02·B-04·B-12) — 시연 계정 쓰기 막기.
-- 모든 마이그레이션을 올린 일회용/로컬 DB 에서 돈다. 20261221010000 을 APPLY_MIGRATION 에 두 번 넣어
-- (scripts/qa-demo-write-guards-sql.mjs) 여러 번 돌려도 같은지까지 본다. 전부 롤백한다.
-- 실제 authenticated 역할 + request.jwt.claim.sub(auth.uid()) 로 부른다.
BEGIN;
CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(('demo-write-guard-'||n)::text)::uuid $$;
-- 암호 키: upsert_my_bank_account 는 Vault 를 먼저, bank_encryption_key() 는 GUC 를 먼저 본다.
-- 로컬 DB 에 Vault 키가 있으면 GUC 를 그 값으로 맞춰 둘이 같은 키를 쓰게 한다(값은 출력하지 않는다).
DO $$
DECLARE v_key text;
BEGIN
  BEGIN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1' INTO v_key USING 'bank_encryption_key';
  EXCEPTION WHEN OTHERS THEN v_key := NULL;
  END;
  PERFORM set_config('app.bank_encryption_key', coalesce(v_key, 'demo-write-guard-local-test-key-0000'), true);
END $$;
-- 1 시연 근무자 · 2 일반 근무자 · 3 시연 관리자 · 4 일반 관리자
INSERT INTO auth.users(id,email) VALUES
  (pg_temp.uid(1),'qa-guard-worker@demo.atman.co.kr'),
  (pg_temp.uid(2),'qa-guard-worker@example.invalid'),
  (pg_temp.uid(3),'qa-guard-admin@demo.atman.co.kr'),
  (pg_temp.uid(4),'qa-guard-admin@example.invalid');
INSERT INTO auth.users(id,email) VALUES(pg_temp.uid(5),'qa-guard-worker2@demo.atman.co.kr');
-- 13 = 패치 전에 방문자가 계좌를 넣고 전달까지 한 두 번째 시연 근무자(예금주를 '시연 입력 삭제'로 넣은 경우)
INSERT INTO public.workers(id,auth_user_id,kakao_id,name,birth_date,role,verification_status,is_demo) VALUES
  (pg_temp.uid(11),pg_temp.uid(1),'qa_guard_demo','시연가드','1995-01-01','other','approved',true),
  (pg_temp.uid(12),pg_temp.uid(2),'qa_guard_real','실제가드','1995-01-01','other','approved',false),
  (pg_temp.uid(13),pg_temp.uid(5),'qa_guard_demo2','시연가드둘','1995-01-01','other','approved',true);
INSERT INTO public.profiles(id,role) VALUES(pg_temp.uid(3),'admin'),(pg_temp.uid(4),'admin') ON CONFLICT(id) DO UPDATE SET role='admin';
-- 시연 현장의 주인은 시연 관리자(3) — get_gig_shared_bank_accounts 로 관리자 조회를 본다
INSERT INTO public.facilities(id,name,facility_type,address_text,location,is_demo,is_active,registration_source,admin_user_id) VALUES
  (pg_temp.uid(21),'가드 시연 현장','small_hospital','수원시 팔달구 1',public.ST_SetSRID(public.ST_MakePoint(127.0,37.2),4326)::public.geography,true,true,'invite',pg_temp.uid(3));
INSERT INTO public.facility_staff(id,facility_id,worker_id,name,role,worker_kind) VALUES
  (pg_temp.uid(31),pg_temp.uid(21),pg_temp.uid(11),'시연가드','other','gig'),
  (pg_temp.uid(32),pg_temp.uid(21),pg_temp.uid(13),'시연가드둘','other','gig');
-- 시연용 가상 계좌(앱 밖에서 심은 verified, 20260928113000 과 같은 모양)
INSERT INTO public.worker_bank_accounts(id,worker_id,bank_code,bank_name,account_number_encrypted,account_number_last4,account_holder_name,verification_status,verified_at,is_primary,created_at)
VALUES(pg_temp.uid(41),pg_temp.uid(11),'090','카카오뱅크',extensions.pgp_sym_encrypt('000012345678',public.bank_encryption_key()),'5678','시연가드','verified',now(),true,now()-interval '1 day'),
      (pg_temp.uid(43),pg_temp.uid(13),'090','카카오뱅크',extensions.pgp_sym_encrypt('000012345678',public.bank_encryption_key()),'5678','시연가드둘','verified',now(),true,now()-interval '1 day');

-- 패치 전(기준점 함수 그대로): 방문자가 예금주를 정리 표시 글자와 같게 넣어 저장·전달 → 시연 관리자에게 전체 번호가 보인다
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(5)::text,true);
SELECT public.upsert_my_bank_account('088','신한은행','110987651357','시연 입력 삭제');
SELECT public.share_my_gig_bank_account(pg_temp.uid(32));
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.get_gig_shared_bank_accounts(pg_temp.uid(21)) WHERE account_number='110987651357') THEN
    RAISE EXCEPTION 'setup: visitor bank not visible before migration';
  END IF;
END $$;
RESET ROLE;
CREATE TEMP TABLE pre_visitor ON COMMIT DROP AS
  SELECT id, account_number_encrypted AS enc FROM public.worker_bank_accounts
  WHERE worker_id=pg_temp.uid(13) AND one_won_sent_at IS NOT NULL;
DO $$ BEGIN
  IF (SELECT count(*) FROM pre_visitor)<>1 THEN RAISE EXCEPTION 'setup: visitor bank row'; END IF;
END $$;

-- APPLY_MIGRATION

-- 적용(두 번) 뒤: 그 계좌도 지워졌다 — 관리자 조회 0건, 전달 0건, 번호 대체, 내림, 가상 계좌 되살림, 다시 지우기 0건
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.get_gig_shared_bank_accounts(pg_temp.uid(21)) WHERE staff_id=pg_temp.uid(32)) THEN
    RAISE EXCEPTION 'pre-patch visitor bank still visible to admin';
  END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.gig_bank_account_shares s JOIN pre_visitor v ON v.id=s.bank_account_id) THEN RAISE EXCEPTION 'pre-patch share kept'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.worker_bank_accounts b JOIN pre_visitor v ON v.id=b.id
                WHERE b.account_number_encrypted = decode(md5('DEMO-REMOVED-'||b.id::text),'hex')
                  AND b.account_number_encrypted IS DISTINCT FROM v.enc
                  AND b.account_number_last4='0000' AND b.account_holder_name='시연 입력 삭제'
                  AND b.is_primary IS NOT TRUE AND b.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'pre-patch visitor bank not scrubbed';
  END IF;
  IF (SELECT id FROM public.worker_bank_accounts WHERE worker_id=pg_temp.uid(13) AND is_primary AND deleted_at IS NULL) IS DISTINCT FROM pg_temp.uid(43) THEN
    RAISE EXCEPTION 'pre-patch placeholder not revived';
  END IF;
  IF public.scrub_demo_visitor_bank_accounts(pg_temp.uid(13))<>0 THEN RAISE EXCEPTION 'pre-patch scrub not idempotent'; END IF;
END $$;

-- 마이그레이션 두 번 = 본문에 검사 한 번씩
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS fn, pg_get_functiondef(p.oid) AS def FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND p.proname IN (
      'upsert_my_bank_account','share_my_gig_bank_account','register_facility_self',
      'submit_facility_registration_request','update_my_worker_profile','complete_worker_onboarding',
      'reset_gigworker_invite_demo_internal')
  LOOP
    IF (length(r.def)-length(replace(r.def,'demo_write_guard_20261221','')))/length('demo_write_guard_20261221')<>1 THEN
      RAISE EXCEPTION '% 검사 표시가 한 번이 아님', r.fn;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated','public.scrub_demo_visitor_bank_accounts(uuid)','execute')
     OR has_function_privilege('anon','public.scrub_demo_visitor_bank_accounts(uuid)','execute') THEN
    RAISE EXCEPTION '계좌 지우기 함수를 앱 역할이 부를 수 있음';
  END IF;
END $$;

-- 시연 계정에서 막히는 것: 계좌 저장(B-02 ①)·프로필·가입 정보(B-12)·사업장 등록·요청(B-04)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
DO $$ BEGIN
  BEGIN PERFORM public.upsert_my_bank_account('088','신한은행','110987654321','방문자A'); RAISE EXCEPTION 'demo upsert passed';
  EXCEPTION WHEN raise_exception THEN IF position('시연 계정에서는 계좌를 저장할 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN PERFORM public.update_my_worker_profile('RN-1',NULL,'3년','방문자 병원',ARRAY['내과']); RAISE EXCEPTION 'demo profile passed';
  EXCEPTION WHEN raise_exception THEN IF position('시연 계정에서는 프로필을 바꿀 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN PERFORM public.complete_worker_onboarding('other','방문자이름','01012345678','1995-01-01'::date,'[]'::jsonb,NULL,NULL,NULL,NULL,NULL,'{}'::jsonb); RAISE EXCEPTION 'demo onboarding passed';
  EXCEPTION WHEN raise_exception THEN IF position('시연 계정에서는 가입 정보를 바꿀 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
END $$;
-- 시연용 가상 계좌는 그대로 전달된다(초대 근무 시연이 지금처럼 보인다)
SELECT public.share_my_gig_bank_account(pg_temp.uid(31));
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.worker_bank_accounts WHERE worker_id=pg_temp.uid(11))<>1 THEN RAISE EXCEPTION 'demo bank row added'; END IF;
  IF (SELECT bank_account_id FROM public.gig_bank_account_shares WHERE staff_id=pg_temp.uid(31)) IS DISTINCT FROM pg_temp.uid(41) THEN RAISE EXCEPTION 'placeholder share missing'; END IF;
  IF (SELECT last_workplace FROM public.workers WHERE id=pg_temp.uid(11)) IS NOT DISTINCT FROM '방문자 병원' THEN RAISE EXCEPTION 'demo profile changed'; END IF;
END $$;

-- 패치 전에 방문자가 넣어 둔 계좌(앱 저장 모양: sent·one_won_sent_at)는 전달이 막힌다
-- 예금주를 정리 표시 글자와 같게 넣은 경우도 똑같이 막히고 지워진다
UPDATE public.worker_bank_accounts SET is_primary=false,deleted_at=now() WHERE id=pg_temp.uid(41);
INSERT INTO public.worker_bank_accounts(id,worker_id,bank_code,bank_name,account_number_encrypted,account_number_last4,account_holder_name,verification_status,one_won_sent_at,is_primary)
VALUES(pg_temp.uid(42),pg_temp.uid(11),'088','신한은행',extensions.pgp_sym_encrypt('110987654321','k'),'4321','시연 입력 삭제','sent',now(),true);
DELETE FROM public.gig_bank_account_shares WHERE staff_id=pg_temp.uid(31);
CREATE TEMP TABLE pre_visitor2 ON COMMIT DROP AS
  SELECT id, account_number_encrypted AS enc FROM public.worker_bank_accounts WHERE id=pg_temp.uid(42);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
DO $$ BEGIN
  BEGIN PERFORM public.share_my_gig_bank_account(pg_temp.uid(31)); RAISE EXCEPTION 'visitor bank shared';
  EXCEPTION WHEN raise_exception THEN IF position('시연에서는 입력한 계좌를 전달할 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
END $$;
RESET ROLE;
-- 되살리기(지우기)는 번호·예금주를 덮어쓰고 가상 계좌를 다시 주 계좌로 — 두 번째는 0건
DO $$ BEGIN
  IF public.scrub_demo_visitor_bank_accounts(pg_temp.uid(11))<>1 THEN RAISE EXCEPTION 'scrub count'; END IF;
  IF public.scrub_demo_visitor_bank_accounts(pg_temp.uid(11))<>0 THEN RAISE EXCEPTION 'scrub not idempotent'; END IF;
  -- 원래 저장한 바이트와 비교(같은 값을 다시 암호화하면 결과가 달라 그걸로는 못 가른다)하고, 정해진 대체 값과도 맞춘다
  IF EXISTS(SELECT 1 FROM public.worker_bank_accounts b JOIN pre_visitor2 v ON v.id=b.id
            WHERE b.account_number_last4='4321' OR b.account_number_encrypted IS NOT DISTINCT FROM v.enc
               OR b.account_number_encrypted IS DISTINCT FROM decode(md5('DEMO-REMOVED-'||b.id::text),'hex')
               OR b.is_primary OR b.deleted_at IS NULL) THEN RAISE EXCEPTION 'visitor bank kept'; END IF;
  IF (SELECT id FROM public.worker_bank_accounts WHERE worker_id=pg_temp.uid(11) AND is_primary AND deleted_at IS NULL) IS DISTINCT FROM pg_temp.uid(41) THEN
    RAISE EXCEPTION 'placeholder not revived';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(1)::text,true);
SELECT public.share_my_gig_bank_account(pg_temp.uid(31));

-- 시연 관리자는 실제 사업장을 만들거나 등록을 요청하지 못한다(B-04)
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(3)::text,true);
DO $$ BEGIN
  BEGIN PERFORM public.register_facility_self('가드시연이만든병원','small_hospital','수원시 팔달구 2',127.0,37.2,NULL,NULL,NULL,NULL,'self_kakao'); RAISE EXCEPTION 'demo admin registered';
  EXCEPTION WHEN raise_exception THEN IF position('시연 계정으로는 사업장을 등록할 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN PERFORM public.submit_facility_registration_request('small_hospital','가드시연요청병원','수원시 팔달구 3','방문자','01012345678',NULL); RAISE EXCEPTION 'demo admin requested';
  EXCEPTION WHEN raise_exception THEN IF position('시연 계정으로는 사업장 등록을 요청할 수 없어요' IN SQLERRM)=0 THEN RAISE; END IF; END;
END $$;

-- 일반 계정은 그대로 된다
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(2)::text,true);
SELECT public.upsert_my_bank_account('088','신한은행','110000001234','실제가드');
SELECT set_config('request.jwt.claim.sub',pg_temp.uid(4)::text,true);
SELECT public.register_facility_self('가드실제병원','small_hospital','수원시 팔달구 4',127.0,37.2,NULL,NULL,NULL,NULL,'self_kakao');
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.worker_bank_accounts WHERE worker_id=pg_temp.uid(12) AND is_primary AND account_number_last4='1234') THEN RAISE EXCEPTION 'real upsert blocked'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.facilities WHERE name='가드실제병원' AND admin_user_id=pg_temp.uid(4) AND NOT is_demo) THEN RAISE EXCEPTION 'real register blocked'; END IF;
  IF EXISTS(SELECT 1 FROM public.facilities WHERE name='가드시연이만든병원') THEN RAISE EXCEPTION 'demo facility created'; END IF;
END $$;
SELECT 'demo_write_guards_transaction: ok' AS result;
ROLLBACK;
