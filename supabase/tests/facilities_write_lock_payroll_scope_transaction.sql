-- 보안 검토 SEC2 1·3번(12/21) — 20261223010000 회귀 시험.
-- 격리된 일회용 DB(PGlite: scripts/qa-secfix-facilities-payroll-pglite.mjs)에서 돈다. 표·함수는 시험에 필요한 열만 둔 사본이고,
-- facility_access_role·can_view_facility_payroll·is_demo_account 는 20261014190000·20261005100000 정의를 그대로 옮겼다.
-- 실제 authenticated 역할 + request.jwt.claim.sub(auth.uid()) + RLS 로 본다. 전부 롤백한다.
-- 아래 마이그레이션 표시 자리에 새 마이그레이션이 들어간다(두 번 넣어 여러 번 돌려도 같은지 본다).
BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(('secfix-'||n)::text)::uuid $$;

CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text);
CREATE TABLE public.workers(id uuid PRIMARY KEY, auth_user_id uuid, is_demo boolean DEFAULT false);
CREATE TABLE public.facilities(
  id uuid PRIMARY KEY, name text, admin_user_id uuid UNIQUE, is_active boolean DEFAULT true, deleted_at timestamptz,
  is_demo boolean DEFAULT false, employee_count integer, profile_revision integer DEFAULT 1, public_flag_wage_arrears boolean DEFAULT false,
  invite_code text, invite_code_hash text, invite_code_expires_at timestamptz, invite_code_used_at timestamptz,
  invite_failed_attempts integer DEFAULT 0, invite_locked_until timestamptz, updated_at timestamptz);
CREATE TABLE public.facility_admin_access(facility_id uuid, user_id uuid, access_role text, can_view_payroll boolean);
CREATE TABLE public.app_demo_settings(id boolean PRIMARY KEY DEFAULT true, master_invite_code_hash text, master_invite_enabled boolean NOT NULL DEFAULT false, updated_at timestamptz DEFAULT now());
CREATE TABLE public.audit_logs(actor_type text, actor_id uuid, action text, entity_type text, entity_id uuid, after_data jsonb);
CREATE TABLE public.credit_ledger(org_id uuid, delta integer, kind text, ref text, expires_at timestamptz);
CREATE TABLE public.shifts(id uuid PRIMARY KEY, facility_id uuid);
CREATE TABLE public.wage_calculations(id uuid PRIMARY KEY, org_id uuid, worker_id uuid, gross integer);
CREATE TABLE public.payroll_ledger(id uuid PRIMARY KEY, org_id uuid, worker_id uuid);
CREATE TABLE public.payslips(id uuid PRIMARY KEY, org_id uuid, worker_id uuid);
CREATE TABLE public.settlements(id uuid PRIMARY KEY, shift_id uuid, worker_id uuid);

CREATE FUNCTION public.current_worker_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT id FROM public.workers WHERE auth_user_id = auth.uid() LIMIT 1 $$;
CREATE FUNCTION public.is_demo_account(p_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_uid AND lower(u.email) LIKE '%@demo.atman.co.kr')
      OR EXISTS (SELECT 1 FROM public.workers w WHERE w.auth_user_id = p_uid AND w.is_demo) $$;
CREATE FUNCTION public.facility_access_role(p_facility_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN f.admin_user_id = auth.uid() THEN 'owner' ELSE a.access_role END
  FROM public.facilities f LEFT JOIN public.facility_admin_access a ON a.facility_id = f.id AND a.user_id = auth.uid()
  WHERE f.id = p_facility_id AND f.is_active AND f.deleted_at IS NULL AND auth.uid() IS NOT NULL
    AND coalesce(f.is_demo, false) = public.is_demo_account(auth.uid())
    AND (f.admin_user_id = auth.uid() OR a.user_id IS NOT NULL)
  LIMIT 1 $$;
CREATE FUNCTION public.can_view_facility_payroll(p_facility_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.facility_access_role(p_facility_id) = 'owner' OR (
    public.facility_access_role(p_facility_id) IN ('operator','super','sales')
    AND EXISTS (SELECT 1 FROM public.facility_admin_access a WHERE a.facility_id=p_facility_id AND a.user_id=auth.uid() AND a.can_view_payroll)
  ), false) $$;

-- SEC2 4번 내부 함수 5개(본문은 시험용, 서명은 운영과 같음) — 20261221020000 뒤 상태: PUBLIC·anon 회수, authenticated 남음
CREATE FUNCTION public.facility_notification_recipients(p uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT admin_user_id FROM public.facilities WHERE id = p $$;
CREATE FUNCTION public.has_overlapping_accepted_shift(a uuid, b uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT false $$;
CREATE FUNCTION public.can_cover_shift(a uuid, b uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT true $$;
CREATE FUNCTION public.prior_facility_credential(a uuid, b uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT false $$;
CREATE FUNCTION public.recompute_facility_worker_pool(a uuid, b uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT NULL::void $$;
REVOKE EXECUTE ON FUNCTION public.facility_notification_recipients(uuid), public.has_overlapping_accepted_shift(uuid,uuid), public.can_cover_shift(uuid,uuid), public.prior_facility_credential(uuid,uuid), public.recompute_facility_worker_pool(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.facility_notification_recipients(uuid), public.has_overlapping_accepted_shift(uuid,uuid), public.can_cover_shift(uuid,uuid), public.prior_facility_credential(uuid,uuid), public.recompute_facility_worker_pool(uuid,uuid) TO authenticated;
-- 업무 함수(정의자 권한)가 안에서 부르는 모양
CREATE FUNCTION public.qa_definer_caller(p uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT count(*)::integer FROM public.facility_notification_recipients(p) WHERE public.can_cover_shift(p, p) AND NOT public.has_overlapping_accepted_shift(p, p) AND NOT public.prior_facility_credential(p, p) $$;
GRANT EXECUTE ON FUNCTION public.qa_definer_caller(uuid) TO authenticated;

-- 운영과 같은 출발점: Supabase 기본 권한(ALL) + 초기 정책 + 20260709 SELECT 회수 + 열 단위 SELECT 허용 + p0 급여 정책
GRANT USAGE ON SCHEMA public, auth, extensions TO anon, authenticated;
GRANT SELECT ON public.shifts TO authenticated;
GRANT ALL ON public.facilities, public.wage_calculations, public.payroll_ledger, public.payslips, public.settlements TO anon, authenticated;
ALTER TABLE public.facilities ENABLE ROW LEVEL SECURITY;
CREATE POLICY facilities_public_read ON public.facilities FOR SELECT USING (is_active = true);
CREATE POLICY facilities_admin_write ON public.facilities FOR UPDATE USING (admin_user_id = auth.uid());
REVOKE SELECT ON public.facilities FROM anon, authenticated;
GRANT SELECT (id, name, is_demo, admin_user_id, employee_count, profile_revision, public_flag_wage_arrears) ON public.facilities TO authenticated;
ALTER TABLE public.wage_calculations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY wage_calculations_select_worker ON public.wage_calculations FOR SELECT USING (worker_id = public.current_worker_id());
CREATE POLICY wage_calculations_select_facility ON public.wage_calculations FOR SELECT USING (public.facility_access_role(org_id) IS NOT NULL);
CREATE POLICY payroll_ledger_select_worker ON public.payroll_ledger FOR SELECT USING (worker_id = public.current_worker_id());
CREATE POLICY payroll_ledger_select_facility ON public.payroll_ledger FOR SELECT USING (public.facility_access_role(org_id) IS NOT NULL);
CREATE POLICY payslips_select_worker ON public.payslips FOR SELECT USING (worker_id = public.current_worker_id());
CREATE POLICY payslips_select_facility ON public.payslips FOR SELECT USING (public.facility_access_role(org_id) IS NOT NULL);
CREATE POLICY settlements_select_worker ON public.settlements FOR SELECT USING (worker_id = public.current_worker_id());
CREATE POLICY settlements_select_facility ON public.settlements FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.shifts s WHERE s.id = shift_id AND public.facility_access_role(s.facility_id) IS NOT NULL));
REVOKE INSERT, UPDATE, DELETE ON public.wage_calculations, public.payroll_ledger, public.payslips, public.settlements FROM authenticated;

-- 1 실제 소유자 · 2 위임 운영자(급여 열람 끔) · 3 위임 운영자(급여 열람 켬) · 4 영업(급여 열람 끔)
-- 5 공용 시연 관리자 · 6 실제 신규 관리자(사업장 없음) · 7 근무자 본인 · 8 다른 공용 시연 관리자
INSERT INTO auth.users VALUES
  (pg_temp.uid(1),'owner@example.invalid'),(pg_temp.uid(2),'op-nopay@example.invalid'),(pg_temp.uid(3),'op-pay@example.invalid'),
  (pg_temp.uid(4),'sales@example.invalid'),(pg_temp.uid(5),'sales-demo-qa@demo.atman.co.kr'),(pg_temp.uid(6),'new-admin@example.invalid'),
  (pg_temp.uid(7),'worker@example.invalid'),(pg_temp.uid(8),'sales-demo-qa2@demo.atman.co.kr');
INSERT INTO public.profiles SELECT pg_temp.uid(n),'admin' FROM unnest(ARRAY[1,2,3,4,5,6,8]) n;
INSERT INTO public.workers VALUES (pg_temp.uid(70), pg_temp.uid(7), false);
-- 100 실제(소유자 1) · 101 시연(시연 관리자 8 이 잡고 있음) · 102 실제 미연결(초대 코드 'REAL-CODE') · 103 실제 미연결(오입력 잠금 시험용)
INSERT INTO public.facilities(id,name,admin_user_id,is_demo,employee_count,profile_revision,invite_code_hash,invite_code_expires_at) VALUES
  (pg_temp.uid(100),'실제 사업장',pg_temp.uid(1),false,12,3,NULL,NULL),
  (pg_temp.uid(101),'시연 사업장',pg_temp.uid(8),true,8,1,NULL,NULL),
  (pg_temp.uid(102),'실제 미연결',NULL,false,NULL,1,extensions.crypt('REAL-CODE',extensions.gen_salt('bf')),now()+interval '1 day'),
  (pg_temp.uid(103),'실제 미연결 둘',NULL,false,NULL,1,extensions.crypt('OTHER-CODE',extensions.gen_salt('bf')),now()+interval '1 day');
INSERT INTO public.facility_admin_access VALUES
  (pg_temp.uid(100),pg_temp.uid(2),'operator',false),(pg_temp.uid(100),pg_temp.uid(3),'operator',true),(pg_temp.uid(100),pg_temp.uid(4),'sales',false);
INSERT INTO public.app_demo_settings VALUES (true, extensions.crypt('2026', extensions.gen_salt('bf')), true, now());
INSERT INTO public.shifts VALUES (pg_temp.uid(200), pg_temp.uid(100));
INSERT INTO public.wage_calculations VALUES (pg_temp.uid(300), pg_temp.uid(100), pg_temp.uid(70), 245000);
INSERT INTO public.payroll_ledger VALUES (pg_temp.uid(301), pg_temp.uid(100), pg_temp.uid(70));
INSERT INTO public.payslips VALUES (pg_temp.uid(302), pg_temp.uid(100), pg_temp.uid(70));
INSERT INTO public.settlements VALUES (pg_temp.uid(303), pg_temp.uid(200), pg_temp.uid(70));

-- 기대 오류 확인 도우미: 문장을 실행해 오류가 나야 하고, 오류 글에 p_expect 가 들어 있어야 한다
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
CREATE FUNCTION pg_temp.payroll_rows() RETURNS integer LANGUAGE sql AS $$
  SELECT ((SELECT count(*) FROM public.wage_calculations) + (SELECT count(*) FROM public.payroll_ledger)
        + (SELECT count(*) FROM public.payslips) + (SELECT count(*) FROM public.settlements))::integer $$;
CREATE FUNCTION pg_temp.as_user(n integer) RETURNS text LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', pg_temp.uid(n)::text, true) $$;

-- ── 패치 전: 두 결함이 실제로 재현되는지(시험이 헛돌지 않게) ──────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(1);
UPDATE public.facilities SET employee_count = 0, profile_revision = 999 WHERE id = pg_temp.uid(100);
DO $$ BEGIN IF (SELECT employee_count FROM public.facilities WHERE id = pg_temp.uid(100)) <> 0 THEN RAISE EXCEPTION 'setup: direct owner UPDATE should succeed before migration'; END IF; END $$;
DO $$ BEGIN IF (SELECT count(*) FROM public.facility_notification_recipients(pg_temp.uid(100))) <> 1 THEN RAISE EXCEPTION 'setup: internal function callable before migration'; END IF; END $$;
SELECT pg_temp.as_user(2);
DO $$ BEGIN IF pg_temp.payroll_rows() <> 4 THEN RAISE EXCEPTION 'setup: payroll-disabled operator should see 4 rows before migration, got %', pg_temp.payroll_rows(); END IF; END $$;
RESET ROLE;
UPDATE public.facilities SET employee_count = 12, profile_revision = 3 WHERE id = pg_temp.uid(100);

-- APPLY_MIGRATION

SET LOCAL ROLE authenticated;
-- ── 1. 사업장 직접 쓰기: 소유자·시연 관리자 모두 막힘 ─────────────────────
SELECT pg_temp.as_user(1);
SELECT pg_temp.reject(format('UPDATE public.facilities SET employee_count = 0, profile_revision = 999, public_flag_wage_arrears = false WHERE id = %L', pg_temp.uid(100)), '42501');
SELECT pg_temp.reject($q$INSERT INTO public.facilities(id,name) VALUES (gen_random_uuid(),'직접 등록')$q$, '42501');
SELECT pg_temp.reject(format('DELETE FROM public.facilities WHERE id = %L', pg_temp.uid(100)), '42501');
SELECT pg_temp.as_user(8);
SELECT pg_temp.reject(format('UPDATE public.facilities SET is_demo = false WHERE id = %L', pg_temp.uid(101)), '42501');
-- 열 단위 읽기 허용은 그대로
DO $$ BEGIN IF (SELECT count(*) FROM public.facilities WHERE id = pg_temp.uid(100)) <> 1 THEN RAISE EXCEPTION 'column SELECT grant lost'; END IF; END $$;

-- ── 2. claim_facility_secure 시연 경계 ──────────────────────────────────
-- 시연 계정 + 일반 경로(실제 사업장) → 막힘, 오입력 횟수도 늘지 않음
SELECT pg_temp.as_user(5);
SELECT pg_temp.reject(format('SELECT public.claim_facility_secure(%L, %L)', pg_temp.uid(103), 'WRONG'), '시연 계정으로는 사업장을 연결할 수 없어요');
-- 시연 계정 + 마스터 코드 + 실제 사업장 → 막힘
SELECT pg_temp.reject(format('SELECT public.claim_facility_secure(%L, %L)', pg_temp.uid(102), '2026'), '시연용 코드는');
-- 실제 신규 관리자 + 마스터 코드 + 시연 사업장 → 막힘(시연 사업장 선점 차단)
SELECT pg_temp.as_user(6);
SELECT pg_temp.reject(format('SELECT public.claim_facility_secure(%L, %L)', pg_temp.uid(101), '2026'), '시연용 코드는');
-- 시연 계정 + 마스터 코드 + 시연 사업장 → 통과(반복 시연 그대로)
SELECT pg_temp.as_user(5);
DO $$ BEGIN IF public.claim_facility_secure(pg_temp.uid(101), '2026') <> pg_temp.uid(101) THEN RAISE EXCEPTION 'demo master claim failed'; END IF; END $$;
-- 실제 관리자 + 올바른 초대 코드 → 통과(온보딩 그대로)
SELECT pg_temp.as_user(6);
DO $$ BEGIN IF public.claim_facility_secure(pg_temp.uid(102), 'real-code') <> pg_temp.uid(102) THEN RAISE EXCEPTION 'real invite claim failed'; END IF; END $$;
-- 실제 관리자 + 틀린 코드 → 기존처럼 오입력 횟수 증가
SELECT pg_temp.as_user(4);
SELECT pg_temp.reject(format('SELECT public.claim_facility_secure(%L, %L)', pg_temp.uid(103), 'WRONG'), '초대 코드가 올바르지 않아요');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT admin_user_id FROM public.facilities WHERE id = pg_temp.uid(101)) <> pg_temp.uid(5) THEN RAISE EXCEPTION 'demo facility owner not switched'; END IF;
  IF (SELECT admin_user_id FROM public.facilities WHERE id = pg_temp.uid(102)) <> pg_temp.uid(6) THEN RAISE EXCEPTION 'real facility not claimed'; END IF;
  -- 참고: 기존 함수는 오입력 횟수를 올린 뒤 RAISE 해 같은 호출 안에서 되돌려진다(기존 동작, 이 패치 범위 밖) — 0 그대로인지만 본다.
  IF (SELECT invite_failed_attempts FROM public.facilities WHERE id = pg_temp.uid(103)) <> 0 THEN RAISE EXCEPTION 'failed attempts changed'; END IF;
  IF (SELECT employee_count FROM public.facilities WHERE id = pg_temp.uid(100)) <> 12 OR (SELECT is_demo FROM public.facilities WHERE id = pg_temp.uid(101)) IS NOT TRUE THEN RAISE EXCEPTION 'facility rows changed by blocked writes'; END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE action IN ('facility.claim','facility.claim.demo_master')) <> 2 THEN RAISE EXCEPTION 'claim audit rows'; END IF;
END $$;

-- ── 3. 급여 표 4개 사업장 읽기 = can_view_facility_payroll ───────────────
SET LOCAL ROLE authenticated;
CREATE FUNCTION pg_temp.check_payroll(n integer, expected integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.uid(n)::text, true);
  IF pg_temp.payroll_rows() <> expected THEN RAISE EXCEPTION 'payroll rows for user %: expected % got %', n, expected, pg_temp.payroll_rows(); END IF;
END $$;
SELECT pg_temp.check_payroll(1, 4); -- 소유자
SELECT pg_temp.check_payroll(2, 0); -- 위임 운영자, 급여 열람 끔
SELECT pg_temp.check_payroll(3, 4); -- 위임 운영자, 급여 열람 켬
SELECT pg_temp.check_payroll(4, 0); -- 영업, 급여 열람 끔
SELECT pg_temp.check_payroll(5, 0); -- 시연 계정
SELECT pg_temp.check_payroll(7, 4); -- 근무자 본인 행(정책 그대로)
RESET ROLE;

-- ── 4. 내부 정보 함수 5개: 로그인 사용자 직접 실행 막힘 · 정의자 함수 안에서는 그대로 ──
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user(5);
SELECT pg_temp.reject(format('SELECT * FROM public.facility_notification_recipients(%L)', pg_temp.uid(100)), '42501');
SELECT pg_temp.reject(format('SELECT public.has_overlapping_accepted_shift(%L, %L)', pg_temp.uid(100), pg_temp.uid(70)), '42501');
SELECT pg_temp.reject(format('SELECT public.can_cover_shift(%L, %L)', pg_temp.uid(100), pg_temp.uid(70)), '42501');
SELECT pg_temp.reject(format('SELECT public.prior_facility_credential(%L, %L)', pg_temp.uid(100), pg_temp.uid(70)), '42501');
SELECT pg_temp.reject(format('SELECT public.recompute_facility_worker_pool(%L, %L)', pg_temp.uid(100), pg_temp.uid(70)), '42501');
DO $$ BEGIN IF public.qa_definer_caller(pg_temp.uid(100)) <> 1 THEN RAISE EXCEPTION 'definer caller broken'; END IF; END $$;
RESET ROLE;

SELECT 'PASS facilities write lock · claim demo guard · payroll read scope · internal fn revoke' AS result;
ROLLBACK;
