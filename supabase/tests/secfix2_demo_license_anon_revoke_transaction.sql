-- 보안 검토 2차(SECFIX2, 12/21) — 20261223020000 회귀 시험.
-- 격리된 일회용 DB(PGlite: scripts/qa-secfix2-demo-license-anon-pglite.mjs)에서 돈다. 표·함수는 시험에 필요한 열만 둔 사본이다.
--   set_my_license_number·is_demo_account·current_worker_id 는 운영 정의를 그대로 옮겼다.
--   update_my_activity_areas·save_facility_settings 는 서명과 고칠 줄(편의 항목 대입 3줄)만 운영과 같은 시험용 본문이다(postgis·H10 표 없이).
--   get_gig_shared_bank_accounts 가 부르는 권한 함수는 시험용 간이 정의다.
-- 실제 authenticated·anon 역할 + request.jwt.claim.sub(auth.uid()) + RLS 로 본다. 전부 롤백한다.
BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA storage;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(('secfix2-'||n)::text)::uuid $$;
CREATE FUNCTION pg_temp.as_user(n integer) RETURNS text LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', CASE WHEN n IS NULL THEN '' ELSE pg_temp.uid(n)::text END, true) $$;
CREATE FUNCTION pg_temp.reject(p_sql text, p_expect text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF position(p_expect IN SQLERRM) = 0 AND SQLSTATE <> p_expect THEN
      RAISE EXCEPTION 'expected % for [%], got % %', p_expect, p_sql, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'expected rejection (%) but succeeded: %', p_expect, p_sql;
END $$;

-- Supabase 기본 권한 흉내: postgres 가 public 에 만드는 함수는 anon·authenticated·service_role 에 열린다
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public, auth, extensions, storage TO anon, authenticated, service_role;

CREATE TABLE public.workers(id uuid PRIMARY KEY, auth_user_id uuid, is_demo boolean DEFAULT false, role text, license_number text,
  verification_status text DEFAULT 'approved', verified_at timestamptz DEFAULT now(), rejection_reason text, updated_at timestamptz, deleted_at timestamptz);
CREATE TABLE public.worker_location_prefs(worker_id uuid PRIMARY KEY, locations jsonb, updated_at timestamptz);
CREATE TABLE public.facilities(id uuid PRIMARY KEY, admin_user_id uuid, is_active boolean DEFAULT true,
  has_parking boolean NOT NULL DEFAULT false, has_meals boolean NOT NULL DEFAULT false, has_uniform boolean NOT NULL DEFAULT false, updated_at timestamptz);
CREATE TABLE public.facility_staff(id uuid PRIMARY KEY, facility_id uuid, worker_id uuid);
CREATE TABLE public.worker_bank_accounts(id uuid PRIMARY KEY, worker_id uuid, bank_name text, account_number_encrypted bytea, account_number_last4 text,
  account_holder_name text, is_primary boolean DEFAULT true, deleted_at timestamptz);
CREATE TABLE public.gig_bank_account_shares(staff_id uuid PRIMARY KEY, facility_id uuid, worker_id uuid, bank_account_id uuid, shared_at timestamptz DEFAULT now());
CREATE TABLE public.notices(id integer PRIMARY KEY, body text);  -- anon 이 읽는 표(정책이 함수를 부름)

CREATE FUNCTION public.current_worker_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT id FROM public.workers WHERE auth_user_id = auth.uid() LIMIT 1 $$;
CREATE FUNCTION public.is_demo_account(p_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_uid AND lower(u.email) LIKE '%@demo.atman.co.kr')
      OR EXISTS (SELECT 1 FROM public.workers w WHERE w.auth_user_id = p_uid AND w.is_demo) $$;
REVOKE ALL ON FUNCTION public.is_demo_account(uuid) FROM PUBLIC, anon, authenticated;

-- 20260730120000 정의 그대로
CREATE FUNCTION public.set_my_license_number(p_number text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker_id uuid := public.current_worker_id();
  v_number text := NULLIF(trim(COALESCE(p_number, '')), '');
  v_role text;
BEGIN
  IF v_worker_id IS NULL THEN RAISE EXCEPTION '워커 정보를 찾을 수 없어요'; END IF;
  SELECT role INTO v_role FROM public.workers WHERE id=v_worker_id AND deleted_at IS NULL;
  IF v_role NOT IN ('rn','na','pharmacist') THEN
    RAISE EXCEPTION '면허가 필요한 직군만 면허 번호를 등록할 수 있어요';
  END IF;
  IF v_number IS NULL OR length(v_number) NOT BETWEEN 4 AND 100 OR v_number ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION '면허 번호를 확인해 주세요';
  END IF;
  UPDATE public.workers
  SET license_number=v_number,
      verification_status=CASE WHEN license_number IS DISTINCT FROM v_number THEN 'reviewing' ELSE verification_status END,
      verified_at=CASE WHEN license_number IS DISTINCT FROM v_number THEN NULL ELSE verified_at END,
      rejection_reason=NULL, updated_at=now()
  WHERE id=v_worker_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_my_license_number(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_license_number(text) TO authenticated;

CREATE FUNCTION public.update_my_activity_areas(p_areas jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker_id uuid := public.current_worker_id();
BEGIN
  IF v_worker_id IS NULL THEN RAISE EXCEPTION '워커 정보를 찾을 수 없어요'; END IF;
  INSERT INTO public.worker_location_prefs (worker_id, locations, updated_at) VALUES (auth.uid(), p_areas, now())
  ON CONFLICT (worker_id) DO UPDATE SET locations = EXCLUDED.locations, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.update_my_activity_areas(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_activity_areas(jsonb) TO authenticated;

-- 편의 항목 대입 3줄은 20261222230000:251-253 과 글자까지 같다
CREATE FUNCTION public.save_facility_settings(p_facility_id uuid, p_save_part text, p_expected_profile_revision bigint, p_profile jsonb DEFAULT NULL, p_attendance jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요해요'; END IF;
  UPDATE public.facilities f
  SET
      has_parking = (p_profile->'has_parking') = 'true'::jsonb,
      has_meals = (p_profile->'has_meals') = 'true'::jsonb,
      has_uniform = (p_profile->'has_uniform') = 'true'::jsonb,
      updated_at = now()
  WHERE f.id = p_facility_id AND f.admin_user_id = auth.uid();
  RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) TO authenticated;

-- 지급 계좌 조회가 부르는 함수(시험용 간이 정의) — 시설 소유자만 통과
CREATE FUNCTION public.can_view_facility_payroll(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = p AND f.admin_user_id = auth.uid()) $$;
CREATE FUNCTION public.can_manage_facility(p uuid, r text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.can_view_facility_payroll(p) $$;
CREATE FUNCTION public.facility_worker_demo_scope_matches(f uuid, w uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT true $$;
CREATE FUNCTION public.bank_encryption_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT 'qa-key' $$;
REVOKE ALL ON FUNCTION public.bank_encryption_key() FROM PUBLIC, anon, authenticated;

-- SEC2 #7 대상들
CREATE FUNCTION public.qa_internal_definer(p uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT p $$;   -- 기본 권한 그대로(anon 열림)
CREATE FUNCTION public.qa_public_only_definer() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT 7 $$;
REVOKE EXECUTE ON FUNCTION public.qa_public_only_definer() FROM anon, authenticated, service_role;  -- PUBLIC 으로만 열린 함수
CREATE FUNCTION public.list_public_shifts(p_limit integer DEFAULT 20) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT p_limit $$;
REVOKE ALL ON FUNCTION public.list_public_shifts(integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.list_public_shifts(integer) TO anon, authenticated;
CREATE FUNCTION public.qa_policy_helper() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT true $$;
CREATE FUNCTION public.qa_invoker_helper() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT 3 $$;
CREATE FUNCTION public.qa_public_invoker() RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $$ SELECT public.qa_invoker_helper() + 1 $$;
ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.notices TO anon, authenticated;
CREATE POLICY notices_read ON public.notices FOR SELECT USING (public.qa_policy_helper());
INSERT INTO public.notices VALUES (1, '공지');

-- 저장소: 운영과 같은 license-photos 정책 출발점(20260710230000 + 20260711090000)
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT ALL ON storage.objects TO authenticated;
CREATE POLICY license_photos_select_own ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text);
CREATE POLICY license_photos_insert_own ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text);
CREATE POLICY license_photos_update_own ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text) WITH CHECK (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text);
CREATE POLICY license_photos_delete_own ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text);
CREATE POLICY license_upload_own ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'license-photos' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY license_update_own ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'license-photos' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY license_read_own ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'license-photos' AND (storage.foldername(name))[1] = auth.uid()::text);

-- 1 실제 근무자(간호사) · 2 공용 시연 근무자(@demo) · 3 사업장 소유자 · 4 시연 표시(workers.is_demo) 근무자
INSERT INTO auth.users VALUES (pg_temp.uid(1),'nurse@example.invalid'),(pg_temp.uid(2),'worker-demo-qa@demo.atman.co.kr'),(pg_temp.uid(3),'owner@example.invalid'),(pg_temp.uid(4),'flag@example.invalid');
INSERT INTO public.workers(id,auth_user_id,is_demo,role,license_number) VALUES
  (pg_temp.uid(11),pg_temp.uid(1),false,'rn','11112222'),(pg_temp.uid(12),pg_temp.uid(2),false,'rn','55556666'),(pg_temp.uid(14),pg_temp.uid(4),true,'rn','77778888');
INSERT INTO public.facilities(id,admin_user_id,has_parking) VALUES (pg_temp.uid(30),pg_temp.uid(3),true);
INSERT INTO public.facility_staff VALUES (pg_temp.uid(40),pg_temp.uid(30),pg_temp.uid(11)),(pg_temp.uid(41),pg_temp.uid(30),pg_temp.uid(12));
INSERT INTO public.worker_bank_accounts(id,worker_id,bank_name,account_number_encrypted,account_number_last4,account_holder_name) VALUES
  (pg_temp.uid(50),pg_temp.uid(11),'KB국민',extensions.pgp_sym_encrypt('123456783444','qa-key'),'3444','김하나'),
  (pg_temp.uid(51),pg_temp.uid(12),'카카오뱅크',extensions.pgp_sym_encrypt('999988880001','other-key'),'0001','시연');
INSERT INTO public.gig_bank_account_shares(staff_id,facility_id,worker_id,bank_account_id) VALUES
  (pg_temp.uid(40),pg_temp.uid(30),pg_temp.uid(11),pg_temp.uid(50)),(pg_temp.uid(41),pg_temp.uid(30),pg_temp.uid(12),pg_temp.uid(51));
INSERT INTO storage.objects(bucket_id,name) VALUES ('license-photos', pg_temp.uid(2)||'/old.jpg');

-- 20261222002000 의 지급 계좌 조회(경고에 계좌 행 id 를 남기는 판)
CREATE FUNCTION public.get_gig_shared_bank_accounts(p_facility_id uuid)
RETURNS TABLE (staff_id uuid,bank_name text,account_number text,account_last4 text,account_holder_name text,shared_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_key text; r record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_view_facility_payroll(p_facility_id) THEN RAISE EXCEPTION '지급 계좌를 볼 권한이 없어요'; END IF;
  v_key := public.bank_encryption_key();
  FOR r IN SELECT s.staff_id AS sid, b.id AS bank_id, b.bank_name AS bname, b.account_number_encrypted AS enc, b.account_number_last4 AS last4, b.account_holder_name AS holder, s.shared_at AS sat
    FROM public.gig_bank_account_shares s JOIN public.worker_bank_accounts b ON b.id = s.bank_account_id WHERE s.facility_id = p_facility_id
  LOOP
    staff_id := r.sid; bank_name := r.bname; account_last4 := r.last4; account_holder_name := r.holder; shared_at := r.sat; account_number := NULL;
    BEGIN account_number := extensions.pgp_sym_decrypt(r.enc, v_key);
    EXCEPTION WHEN OTHERS THEN account_number := NULL; RAISE WARNING 'get_gig_shared_bank_accounts: bank account % not readable (%)', r.bank_id, SQLSTATE; END;
    RETURN NEXT;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.get_gig_shared_bank_accounts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gig_shared_bank_accounts(uuid) TO authenticated;

-- ── 패치 전: 결함이 실제로 재현되는지(시험이 헛돌지 않게) ──────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(2);
SELECT public.set_my_license_number('88887777');
RESET ROLE;
DO $$ BEGIN IF (SELECT verification_status FROM public.workers WHERE id = pg_temp.uid(12)) <> 'reviewing' THEN RAISE EXCEPTION 'setup: demo license overwrite should succeed before migration'; END IF; END $$;
UPDATE public.workers SET license_number = '55556666', verification_status = 'approved' WHERE id = pg_temp.uid(12);
DO $$ BEGIN IF NOT has_function_privilege('anon', 'public.qa_internal_definer(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'setup: anon should execute internal definer before migration'; END IF; END $$;
-- APPLY_MIGRATION
-- ── 1. 면허 번호·활동 지역: 시연 계정 차단, 실제 근무자 그대로 ───────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(2);
SELECT pg_temp.reject($q$SELECT public.set_my_license_number('88887777')$q$, '시연 계정에서는 면허 번호를 바꿀 수 없어요');
SELECT pg_temp.reject($q$SELECT public.update_my_activity_areas('[{"label":"강남구","lat":37.5,"lng":127.0,"radius_km":5}]'::jsonb)$q$, '시연 계정에서는 활동 지역을 바꿀 수 없어요');
SELECT pg_temp.as_user(4);
SELECT pg_temp.reject($q$SELECT public.set_my_license_number('12121212')$q$, '시연 계정에서는 면허 번호를 바꿀 수 없어요');
SELECT pg_temp.as_user(1);
SELECT public.set_my_license_number('33334444');
SELECT public.update_my_activity_areas('[{"label":"강남구","lat":37.5,"lng":127.0,"radius_km":5}]'::jsonb);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT license_number FROM public.workers WHERE id = pg_temp.uid(12)) <> '55556666' OR (SELECT verification_status FROM public.workers WHERE id = pg_temp.uid(12)) <> 'approved' THEN RAISE EXCEPTION 'demo worker changed'; END IF;
  IF (SELECT license_number FROM public.workers WHERE id = pg_temp.uid(11)) <> '33334444' OR (SELECT verification_status FROM public.workers WHERE id = pg_temp.uid(11)) <> 'reviewing' THEN RAISE EXCEPTION 'real worker license save broken'; END IF;
  IF (SELECT count(*) FROM public.worker_location_prefs) <> 1 THEN RAISE EXCEPTION 'activity area save'; END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proname IN ('set_my_license_number','update_my_activity_areas') AND prosrc LIKE '%demo_write_guard_20261223%demo_write_guard_20261223%') > 0 THEN RAISE EXCEPTION 'guard inserted twice'; END IF;
END $$;
-- ── 2. license-photos: 시연 계정은 올리기·바꾸기·지우기 불가, 읽기·실제 근무자는 그대로 ─────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(2);
SELECT pg_temp.reject(format('INSERT INTO storage.objects(bucket_id,name) VALUES (%L,%L)', 'license-photos', pg_temp.uid(2)||'/new.jpg'), '42501');
UPDATE storage.objects SET name = pg_temp.uid(2)||'/moved.jpg' WHERE bucket_id = 'license-photos';
DELETE FROM storage.objects WHERE bucket_id = 'license-photos';
DO $$ BEGIN IF (SELECT count(*) FROM storage.objects) <> 1 THEN RAISE EXCEPTION 'demo should still read own photo'; END IF; END $$;
SELECT pg_temp.reject('SELECT public.is_demo_account(auth.uid())', '42501');
DO $$ BEGIN IF public.is_my_account_demo() IS NOT TRUE THEN RAISE EXCEPTION 'is_my_account_demo'; END IF; END $$;
SELECT pg_temp.as_user(1);
INSERT INTO storage.objects(bucket_id,name) VALUES ('license-photos', pg_temp.uid(1)||'/license.jpg');
UPDATE storage.objects SET name = pg_temp.uid(1)||'/license2.jpg' WHERE name = pg_temp.uid(1)||'/license.jpg';
SELECT pg_temp.reject(format('INSERT INTO storage.objects(bucket_id,name) VALUES (%L,%L)', 'license-photos', pg_temp.uid(2)||'/x.jpg'), '42501');
DELETE FROM storage.objects WHERE name = pg_temp.uid(1)||'/license2.jpg';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT name FROM storage.objects WHERE bucket_id = 'license-photos') <> pg_temp.uid(2)||'/old.jpg' OR (SELECT count(*) FROM storage.objects) <> 1 THEN RAISE EXCEPTION 'storage rows wrong'; END IF;
END $$;
-- ── 3. 지급 계좌 조회: 풀리지 않는 행은 번호 NULL, 경고에 계좌 행 id 없음 ─────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(3);
DO $$ BEGIN
  IF (SELECT account_number FROM public.get_gig_shared_bank_accounts(pg_temp.uid(30)) WHERE staff_id = pg_temp.uid(40)) <> '123456783444' THEN RAISE EXCEPTION 'readable account'; END IF;
  IF (SELECT account_number FROM public.get_gig_shared_bank_accounts(pg_temp.uid(30)) WHERE staff_id = pg_temp.uid(41)) IS NOT NULL THEN RAISE EXCEPTION 'unreadable account should be NULL'; END IF;
  IF (SELECT count(*) FROM public.get_gig_shared_bank_accounts(pg_temp.uid(30))) <> 2 THEN RAISE EXCEPTION 'row count'; END IF;
END $$;
SELECT pg_temp.as_user(1);
SELECT pg_temp.reject(format('SELECT * FROM public.get_gig_shared_bank_accounts(%L)', pg_temp.uid(30)), '지급 계좌를 볼 권한이 없어요');
RESET ROLE;
DO $$ DECLARE v text := (SELECT prosrc FROM pg_proc WHERE proname = 'get_gig_shared_bank_accounts'); BEGIN
  IF v LIKE '%bank_id%' OR v LIKE '%bank account %%' OR v NOT LIKE '%v_failed%' THEN RAISE EXCEPTION 'warning still carries bank row id'; END IF;
END $$;
-- ── 4. 사업장 설정 저장: 편의 항목 키가 없어도 23502 없이 false ─────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(3);
SELECT public.save_facility_settings(pg_temp.uid(30), 'profile', 0, '{"employee_count":4}'::jsonb, NULL);
RESET ROLE;
DO $$ BEGIN IF (SELECT has_parking OR has_meals OR has_uniform FROM public.facilities WHERE id = pg_temp.uid(30)) THEN RAISE EXCEPTION 'missing keys should save false'; END IF; END $$;
SET LOCAL ROLE authenticated;
SELECT public.save_facility_settings(pg_temp.uid(30), 'profile', 0, '{"has_parking":true,"has_meals":false,"has_uniform":true}'::jsonb, NULL);
RESET ROLE;
DO $$ BEGIN IF (SELECT NOT has_parking OR has_meals OR NOT has_uniform FROM public.facilities WHERE id = pg_temp.uid(30)) THEN RAISE EXCEPTION 'explicit booleans changed'; END IF; END $$;
-- ── 5. anon 실행 권한: 내부 정의자 함수는 닫히고, 공개·정책·호출자 함수 경로는 그대로 ──────────
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.qa_internal_definer(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'anon still executes internal definer'; END IF;
  IF has_function_privilege('anon', 'public.qa_public_only_definer()', 'EXECUTE') THEN RAISE EXCEPTION 'anon still executes via PUBLIC'; END IF;
  IF has_function_privilege('anon', 'public.save_facility_settings(uuid,text,bigint,jsonb,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'anon save_facility_settings'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.qa_internal_definer(uuid)', 'EXECUTE') OR NOT has_function_privilege('service_role', 'public.qa_internal_definer(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated/service_role lost internal definer'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.qa_public_only_definer()', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated lost PUBLIC-only definer'; END IF;
  IF NOT has_function_privilege('anon', 'public.list_public_shifts(integer)', 'EXECUTE') THEN RAISE EXCEPTION 'public list lost anon'; END IF;
  IF NOT has_function_privilege('anon', 'public.qa_policy_helper()', 'EXECUTE') OR NOT has_function_privilege('anon', 'public.qa_invoker_helper()', 'EXECUTE') THEN RAISE EXCEPTION 'anon helpers used by policy/invoker lost'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.set_my_license_number(text)', 'EXECUTE') THEN RAISE EXCEPTION 'authenticated lost app rpc'; END IF;
END $$;
SET LOCAL ROLE anon;
SELECT pg_temp.as_user(NULL);
SELECT pg_temp.reject(format('SELECT public.qa_internal_definer(%L)', pg_temp.uid(1)), '42501');
DO $$ BEGIN
  IF public.list_public_shifts(5) <> 5 OR public.qa_public_invoker() <> 4 OR (SELECT count(*) FROM public.notices) <> 1 THEN RAISE EXCEPTION 'anon public paths broken'; END IF;
END $$;
RESET ROLE;
-- 앞으로 만드는 함수: PUBLIC 을 거두면 anon 도 닫힌다(기본 권한에서 anon 을 뺐다)
CREATE FUNCTION public.qa_future_fn() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION public.qa_future_fn() FROM PUBLIC;
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.qa_future_fn()', 'EXECUTE') THEN RAISE EXCEPTION 'default privileges still grant anon'; END IF;
  IF NOT has_function_privilege('authenticated', 'public.qa_future_fn()', 'EXECUTE') THEN RAISE EXCEPTION 'default privileges for authenticated changed'; END IF;
END $$;
SELECT 'PASS demo license/activity guard · license-photos demo block · bank warning w/o id · facility settings booleans · anon definer revoke' AS result;
ROLLBACK;
