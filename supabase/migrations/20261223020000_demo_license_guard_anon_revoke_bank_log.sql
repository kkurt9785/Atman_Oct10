-- 보안 검토 2차 수정(SECFIX2, 2026-12-21) — 20261223010000(SECFIX) 뒤
--
--  1. SEC2 #5  시연 계정이 면허 번호·활동 지역을 바꾸지 못하게 한다(set_my_license_number·update_my_activity_areas).
--              20261221010000 과 같은 방식: 지금 정의의 맨 앞 BEGIN 뒤에 검사 한 줄을 끼운다(표시 demo_write_guard_20261223).
--  2. SEC2 #5  license-photos 저장소의 올리기·바꾸기·지우기 정책에 시연 계정 차단을 더한다.
--              is_demo_account(uuid) 는 authenticated 가 실행할 수 없으므로(20261005100000) 정책은 '나만' 묻는
--              is_my_account_demo() 를 쓴다(다른 사람 uid 는 물을 수 없다).
--  3. SEC #2   get_gig_shared_bank_accounts 복호화 실패 경고에서 계좌 행 id 를 빼고 건수·SQLSTATE 만 남긴다.
--              반환 행·권한 검사는 20261222002000 과 같다.
--  4. GAP 사소 save_facility_settings 에 has_parking·has_meals·has_uniform 키가 없으면 NULL 대신 false 로 저장한다(23502 방지).
--  5. SEC2 #7  public 스키마의 SECURITY DEFINER 함수에서 anon 직접 실행 권한을 거둔다.
--              비로그인 공개 함수 5개와, anon 권한으로 불릴 수 있는 함수(anon 에게 걸리는 정책·뷰·열 기본값·
--              anon 이 부를 수 있는 호출자 권한 함수 본문에 이름이 나오는 것)는 남긴다. 앞으로 만들 함수도 anon 기본 권한을 뺀다.
--
-- 여러 번 돌려도 같다. 기존 마이그레이션 파일은 고치지 않는다.

-- ── 1. 면허 번호·활동 지역: 시연 계정 차단 ─────────────────────────────────────
DO $patch$
DECLARE
  r record;
  v_def text;
  v_at integer;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.set_my_license_number(text)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정에서는 면허 번호를 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      ('public.update_my_activity_areas(jsonb)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정에서는 활동 지역을 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;')
    ) AS t(fn, guard)
  LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    CONTINUE WHEN v_def LIKE '%demo_write_guard_20261223%';
    v_at := strpos(v_def, E'\nBEGIN\n');
    IF v_at = 0 OR v_at < strpos(v_def, '$function$') THEN
      RAISE EXCEPTION 'demo_license_guard: % 본문 시작을 찾지 못했습니다', r.fn;
    END IF;
    v_def := left(v_def, v_at + 6)
      || E'  -- demo_write_guard_20261223: 공용 시연 계정은 다음 방문자에게 남는 값을 쓰지 않는다\n  '
      || r.guard || E'\n'
      || substr(v_def, v_at + 7);
    EXECUTE v_def;
  END LOOP;
END
$patch$;

-- ── 2. license-photos: 시연 계정은 올리기·바꾸기·지우기 불가(읽기는 그대로) ─────────────
CREATE OR REPLACE FUNCTION public.is_my_account_demo()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(public.is_demo_account(auth.uid()), false);
$$;
REVOKE ALL ON FUNCTION public.is_my_account_demo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_my_account_demo() TO authenticated;

DROP POLICY IF EXISTS license_photos_insert_own ON storage.objects;
CREATE POLICY license_photos_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text AND NOT public.is_my_account_demo());
DROP POLICY IF EXISTS license_photos_update_own ON storage.objects;
CREATE POLICY license_photos_update_own ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text AND NOT public.is_my_account_demo())
  WITH CHECK (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text AND NOT public.is_my_account_demo());
DROP POLICY IF EXISTS license_photos_delete_own ON storage.objects;
CREATE POLICY license_photos_delete_own ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'license-photos' AND split_part(name, '/', 1) = auth.uid()::text AND NOT public.is_my_account_demo());
-- 20260711090000 이 같은 뜻으로 다시 만든 정책 2개(허용 정책은 OR 로 합쳐지므로 같이 막아야 한다)
DROP POLICY IF EXISTS license_upload_own ON storage.objects;
CREATE POLICY license_upload_own ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'license-photos' AND (storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_my_account_demo());
DROP POLICY IF EXISTS license_update_own ON storage.objects;
CREATE POLICY license_update_own ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'license-photos' AND (storage.foldername(name))[1] = auth.uid()::text AND NOT public.is_my_account_demo());

-- ── 3. 지급 계좌 조회: 복호화 실패 경고에 계좌 행 id 를 남기지 않는다 ─────────────────
CREATE OR REPLACE FUNCTION public.get_gig_shared_bank_accounts(p_facility_id uuid)
RETURNS TABLE (staff_id uuid,bank_name text,account_number text,account_last4 text,account_holder_name text,shared_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key text;
  v_failed integer := 0;
  v_state text;
  r record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_view_facility_payroll(p_facility_id)
     OR NOT coalesce(public.can_manage_facility(p_facility_id,ARRAY['owner','operator','super']::text[]),false) THEN
    RAISE EXCEPTION '지급 계좌를 볼 권한이 없어요';
  END IF;
  -- 키가 없으면(fail-closed) 번호는 하나도 풀지 않는다 — 화면은 열리고 모든 행이 '계좌 확인 필요'
  BEGIN
    v_key := public.bank_encryption_key();
  EXCEPTION WHEN OTHERS THEN
    v_key := NULL;
    RAISE WARNING 'get_gig_shared_bank_accounts: bank encryption key unavailable (%)', SQLSTATE;
  END;
  FOR r IN
    SELECT s.staff_id AS sid, b.bank_name AS bname, b.account_number_encrypted AS enc,
      b.account_number_last4 AS last4, b.account_holder_name AS holder, s.shared_at AS sat
    FROM public.gig_bank_account_shares s
    JOIN public.facility_staff fs ON fs.id=s.staff_id AND fs.facility_id=s.facility_id AND fs.worker_id=s.worker_id
    JOIN public.worker_bank_accounts b ON b.id=s.bank_account_id AND b.worker_id=s.worker_id AND b.is_primary AND b.deleted_at IS NULL
    WHERE s.facility_id=p_facility_id AND public.facility_worker_demo_scope_matches(s.facility_id,s.worker_id)
    ORDER BY s.shared_at DESC
  LOOP
    staff_id := r.sid; bank_name := r.bname; account_last4 := r.last4; account_holder_name := r.holder; shared_at := r.sat;
    account_number := NULL;
    IF v_key IS NOT NULL THEN
      BEGIN
        account_number := extensions.pgp_sym_decrypt(r.enc, v_key);
      EXCEPTION WHEN OTHERS THEN
        account_number := NULL;  -- 이 행만 '계좌 확인 필요'. 번호·키·계좌 행 id 는 기록하지 않는다
        v_failed := v_failed + 1;
        v_state := SQLSTATE;
      END;
    END IF;
    RETURN NEXT;
  END LOOP;
  IF v_failed > 0 THEN
    RAISE WARNING 'get_gig_shared_bank_accounts: % shared account(s) not readable (%)', v_failed, v_state;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.get_gig_shared_bank_accounts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gig_shared_bank_accounts(uuid) TO authenticated;

-- ── 4. 사업장 설정 저장: 편의 항목 키가 빠지면 false ──────────────────────────────
DO $patch$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.save_facility_settings(uuid,text,bigint,jsonb,jsonb)'::regprocedure);
  IF v_def LIKE '%coalesce((p_profile->''has_parking'') = ''true''::jsonb, false)%' THEN
    RETURN;  -- 이미 고침
  END IF;
  v_new := replace(replace(replace(v_def,
    'has_parking = (p_profile->''has_parking'') = ''true''::jsonb,', 'has_parking = coalesce((p_profile->''has_parking'') = ''true''::jsonb, false),'),
    'has_meals = (p_profile->''has_meals'') = ''true''::jsonb,', 'has_meals = coalesce((p_profile->''has_meals'') = ''true''::jsonb, false),'),
    'has_uniform = (p_profile->''has_uniform'') = ''true''::jsonb,', 'has_uniform = coalesce((p_profile->''has_uniform'') = ''true''::jsonb, false),');
  IF (length(v_new) - length(v_def)) <> 3 * length('coalesce(, false)') THEN
    RAISE EXCEPTION 'save_facility_settings: 편의 항목 대입 줄을 찾지 못했습니다(본문이 바뀜)';
  END IF;
  EXECUTE v_new;
END
$patch$;

-- ── 5. anon 실행 권한 회수(정의자 함수) ───────────────────────────────────────
DO $revoke$
DECLARE
  -- 비로그인 화면이 부르는 공개 함수(마이그레이션에서 anon 에 명시 부여한 것)
  v_keep constant text[] := ARRAY['list_public_shifts','get_public_shift','get_public_shift_flags','get_facility_staff_invite_preview','attendance_client_ip'];
  v_roles constant text[] := ARRAY['authenticated','service_role','supabase_auth_admin','supabase_storage_admin'];
  r record;
  v_role text;
  v_public boolean;
  v_count integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN RETURN; END IF;
  FOR r IN
    SELECT p.oid, p.oid::regprocedure::text AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosecdef
      AND p.prorettype <> 'trigger'::regtype
      AND NOT (p.proname = ANY (v_keep))
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
      -- 확장 함수(postgis 등)는 건드리지 않는다
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
      -- anon(또는 PUBLIC)에게 걸리는 정책 식에서 불리면 anon 권한으로 실행된다
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies pol
        WHERE pol.roles && ARRAY['public','anon']::name[]
          AND (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ ('\m' || p.proname || '\s*\('))
      -- 뷰 안의 함수는 뷰를 읽는 사람 권한으로 실행된다
      AND NOT EXISTS (
        SELECT 1 FROM pg_views v
        WHERE v.schemaname NOT IN ('pg_catalog', 'information_schema')
          AND v.definition ~ ('\m' || p.proname || '\s*\('))
      -- 열 기본값
      AND NOT EXISTS (
        SELECT 1 FROM pg_attrdef ad
        WHERE pg_get_expr(ad.adbin, ad.adrelid) ~ ('\m' || p.proname || '\s*\('))
      -- anon 이 부를 수 있는 호출자 권한(INVOKER) 함수 안에서 불리는 것
      AND NOT EXISTS (
        SELECT 1 FROM pg_proc q JOIN pg_namespace qn ON qn.oid = q.pronamespace
        WHERE qn.nspname = 'public' AND q.oid <> p.oid AND NOT q.prosecdef
          AND has_function_privilege('anon', q.oid, 'EXECUTE')
          AND q.prosrc ~ ('\m' || p.proname || '\s*\('))
  LOOP
    v_public := EXISTS (
      SELECT 1 FROM pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a
      WHERE p2.oid = r.oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE');
    IF v_public THEN
      -- PUBLIC 을 거두기 전에, 지금 실행할 수 있는 다른 역할은 명시 권한으로 남긴다(동작 그대로)
      FOREACH v_role IN ARRAY v_roles LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) AND has_function_privilege(v_role, r.oid, 'EXECUTE') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', r.sig, v_role);
        END IF;
      END LOOP;
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.sig);
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon', r.sig);
    v_count := v_count + 1;
  END LOOP;
  RAISE NOTICE 'anon_definer_revoke: % functions', v_count;
  -- 앞으로 이 역할이 public 에 만드는 함수도 anon 에 자동으로 열지 않는다(공개 함수는 GRANT ... TO anon 을 명시)
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon';
END
$revoke$;
