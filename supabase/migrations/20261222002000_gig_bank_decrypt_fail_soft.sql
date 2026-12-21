-- 핫픽스 1 (2026-12-21) — 관리자 '지급 관리'(/gig-pay)가 "화면을 불러오지 못했어요"
--   운영 로그: GET /gig-pay  Error: Wrong key or corrupt data (pgcrypto 복호화 실패)
--
-- 원인: 20261222001000_demo_showcase_always_ready.sql 이 마이그레이션 실행 중(맨 끝 SELECT)
--   seed_gig_demo_payable_examples() 를 불러 시연용 가상 계좌 2개를 public.bank_encryption_key() 로 암호화했다.
--   bank_encryption_key()(20260710230000:246) 는 세션 설정값 app.bank_encryption_key 를 먼저 보고, 없을 때만 Vault 를 본다.
--   마이그레이션 세션(postgres 로 직접 접속)과 앱 런타임(PostgREST: authenticator → authenticated/service_role)은
--   세션 설정값이 다르다(역할·접속별 설정). 둘의 키 출처가 다르면, 마이그레이션에서 암호화한 행은 런타임에서 풀리지 않는다.
--   get_gig_shared_bank_accounts 는 RETURN QUERY 한 번으로 모든 행을 복호화해서, 한 행 실패가 함수 전체·지급 화면 전체를 죽였다.
--   seed 는 '이미 계좌가 있으면 다시 쓰는' 구조라, 이후 런타임 되살리기도 잘못 암호화된 그 계좌를 계속 전달했다.
--
-- 고침
--   1) get_gig_shared_bank_accounts: 행마다 복호화. 풀리지 않는 행은 account_number 만 NULL(앱이 '계좌 확인 필요'·끝 4자리로 가린다).
--      권한 확인·대상 행·반환 형식은 그대로다. 실제 사업장에도 같은 보호가 걸린다.
--   2) 이 마이그레이션은 계좌를 하나도 암호화하지도, 지우지도 않는다(핫픽스 1b — 1 의 지우기 범위가 넓어 반려).
--   3) 시연 가상 계좌는 런타임에서만 만들거나 다시 맞춘다: ensure_gig_demo_bank_account(사업장, 직원, 근무자, 자리, 예금주)는
--      시연 사업장 × 고정 직원 …-c1·c2 × 그 직원에 연결된 로그인하지 않는 시연 근무자 × 시드 표지(S·D, §2)인 주 계좌만
--      그 자리에서 런타임 키로 다시 암호화한다. 조건이 하나라도 빠지면 아무 행도 바꾸지 않는다. 지우는 줄이 없다.
--      seed_gig_demo_payable_examples()(되살리기 cron·근무자 초대 시연 입구가 부름)가 이를 쓴다.
--   4) ensure_gig_demo_payable_accounts(): 관리자 시연 입구(admin /api/demo-login, sales-demo-1)가 부른다.
--      계좌 전달이 없거나 안 풀리면 그 자리에서 맞춘다 — 다음 되살리기(08:30)를 기다리지 않는다. 근태·지급 기록은 건드리지 않는다.
--   참고: 20260804110000 이 일부 시연 근무자(kakao_demo_gwangju_gwangsan_*)에게 넣은 'DEMO-ONLY' 자리표시 계좌(표지 D)도
--      어떤 키로든 'Wrong key or corrupt data' 를 낸다. 20261222001000 시드는 이미 있는 verified 주 계좌를 다시 쓰므로,
--      고정 2명이 그런 근무자면 키가 같아도 같은 오류가 난다. 운영이 어느 쪽인지는 비밀 없이 볼 수 없어 둘 다 다룬다.

-- ── 1. 지급 계좌 조회: 한 행 복호화 실패로 전체가 죽지 않게 ─────────────────────────
CREATE OR REPLACE FUNCTION public.get_gig_shared_bank_accounts(p_facility_id uuid)
RETURNS TABLE (staff_id uuid,bank_name text,account_number text,account_last4 text,account_holder_name text,shared_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_key text;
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
    SELECT s.staff_id AS sid, b.id AS bank_id, b.bank_name AS bname, b.account_number_encrypted AS enc,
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
        account_number := NULL;  -- 이 행만 '계좌 확인 필요'. 번호·키는 기록하지 않는다
        RAISE WARNING 'get_gig_shared_bank_accounts: bank account % not readable (%)', r.bank_id, SQLSTATE;
      END;
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.get_gig_shared_bank_accounts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_gig_shared_bank_accounts(uuid) TO authenticated;

-- ── 2. 시연 가상 계좌: 런타임 키로만 만들거나 다시 맞춘다(지우지 않는다) ─────────────────
-- 핫픽스 1b: 대상은 '시연 사업장 × 고정 직원 …-c1·c2 × 그 직원에 연결된 로그인하지 않는 시연 근무자 × 시드가 만든 표지가 있는 주 계좌' 뿐이다.
--   시드 표지 S(20261222001000·이 함수): 090 카카오뱅크·verified·1원 인증 없음·끝 0001(c1)/0002(c2)·예금주 '시연 <직원 이름>'(모두 정확히 일치)
--   시드 표지 D(20260804110000): account_number_encrypted = decode(md5('DEMO-ONLY-'||worker_id),'hex') — 처음부터 풀 수 없는 자리표시 값
-- 조건이 하나라도 빠지면 NULL 을 돌려주고 아무 행도 바꾸지 않는다. 표지가 맞는 행은 지우지 않고 그 자리에서 런타임 키로 다시 암호화한다
-- (계좌 id·주 계좌·삭제 표시·다른 사업장 전달은 그대로). 계좌가 아예 없을 때만 새로 만든다.
CREATE OR REPLACE FUNCTION public.ensure_gig_demo_bank_account(p_facility uuid, p_staff uuid, p_worker uuid, p_slot integer, p_holder text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff constant uuid[] := ARRAY['20261222-0000-4000-8000-0000000000c1', '20261222-0000-4000-8000-0000000000c2']::uuid[];
  v_key text;
  v_number text;
  v_last4 text;
  b record;
  v_n integer;
  v_id uuid;
BEGIN
  IF p_slot IS NULL OR p_slot NOT IN (1, 2) OR p_staff IS DISTINCT FROM v_staff[p_slot] THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.facilities f
    WHERE f.id = p_facility AND f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo AND f.deleted_at IS NULL) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.facility_staff s
    WHERE s.id = p_staff AND s.facility_id = p_facility AND s.worker_id = p_worker AND p_holder = '시연 ' || s.name) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workers w
    WHERE w.id = p_worker AND w.is_demo AND w.deleted_at IS NULL AND w.auth_user_id IS NULL AND w.kakao_id LIKE 'kakao_demo_%') THEN
    RETURN NULL;
  END IF;
  v_number := CASE p_slot WHEN 1 THEN '000012340001' ELSE '000012340002' END;
  v_key := public.bank_encryption_key();  -- 이 세션(런타임)의 키. 없으면 fail-closed 로 실패한다

  SELECT count(*) INTO v_n FROM public.worker_bank_accounts x
  WHERE x.worker_id = p_worker AND x.is_primary AND x.deleted_at IS NULL;
  IF v_n = 0 THEN
    -- 주 계좌가 없을 때만 새로 만든다(다른 계좌의 주 계좌 여부는 건드리지 않는다)
    INSERT INTO public.worker_bank_accounts (worker_id, bank_code, bank_name, account_number_encrypted,
      account_number_last4, account_holder_name, verification_status, verified_at, is_primary)
    VALUES (p_worker, '090', '카카오뱅크', extensions.pgp_sym_encrypt(v_number, v_key),
      right(v_number, 4), p_holder, 'verified', now(), true)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  IF v_n > 1 THEN RETURN NULL; END IF;  -- 주 계좌가 여럿이면 어느 것도 고치지 않는다

  SELECT x.* INTO b FROM public.worker_bank_accounts x
  WHERE x.worker_id = p_worker AND x.is_primary AND x.deleted_at IS NULL;
  IF b.verification_status IS DISTINCT FROM 'verified' OR b.one_won_sent_at IS NOT NULL THEN RETURN NULL; END IF;

  BEGIN
    PERFORM extensions.pgp_sym_decrypt(b.account_number_encrypted, v_key);
    RETURN b.id;  -- 이 키로 풀린다 → 그대로 쓴다
  EXCEPTION WHEN OTHERS THEN
    NULL;         -- 안 풀린다 → 표지가 정확히 맞을 때만 아래에서 다시 맞춘다
  END;

  IF b.bank_code = '090' AND b.account_number_last4 = right(v_number, 4) AND b.account_holder_name = p_holder THEN
    v_last4 := right(v_number, 4);                                   -- 표지 S
  ELSIF b.account_number_encrypted = decode(md5('DEMO-ONLY-' || p_worker::text), 'hex')
        AND b.account_number_last4 ~ '^[0-9]{4}$' THEN
    v_number := '00001234' || b.account_number_last4;                -- 표지 D: 화면의 끝 4자리와 맞춘 가상 번호
    v_last4 := b.account_number_last4;
  ELSE
    RETURN NULL;  -- 시드 표지가 아니다 → 이 계좌는 건드리지 않는다
  END IF;

  -- 키 다시 맞춤: 번호 암호문만 런타임 키로 바꾼다. 지우지 않고, 다른 열·다른 사업장 전달은 그대로.
  UPDATE public.worker_bank_accounts x SET account_number_encrypted = extensions.pgp_sym_encrypt(v_number, v_key)
  WHERE x.id = b.id AND x.worker_id = p_worker AND x.is_primary AND x.deleted_at IS NULL AND x.account_number_last4 = v_last4;
  RETURN b.id;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_gig_demo_bank_account(uuid, uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_gig_demo_bank_account(uuid, uuid, uuid, integer, text) TO service_role;

-- 2-2. 지급 예시 시드(20261222001000 과 같은 본문 — 계좌 만들기만 위 함수로 바꿨다)
CREATE OR REPLACE FUNCTION public.seed_gig_demo_payable_examples()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_facility uuid;
  v_admin uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_sat date;
  v_sun date;
  p_weekend constant uuid := '20261112-0000-4000-8000-0000000000a1';
  v_staff uuid[] := ARRAY['20261222-0000-4000-8000-0000000000c1', '20261222-0000-4000-8000-0000000000c2']::uuid[];
  v_names text[] := ARRAY['한지우', '오세린'];
  v_workers uuid[];
  v_bank uuid;
  v_assignment uuid;
  v_ready integer := 0;
  i integer;
BEGIN
  SELECT f.id, f.admin_user_id INTO v_facility, v_admin
  FROM public.facilities f
  WHERE f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo AND f.is_active AND f.deleted_at IS NULL;
  IF v_facility IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gig_projects p WHERE p.id = p_weekend AND p.facility_id = v_facility) THEN
    PERFORM public.seed_gig_demo_projects();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gig_projects p WHERE p.id = p_weekend AND p.facility_id = v_facility) THEN RETURN 0; END IF;

  -- 고정 직원 id 가 시연 사업장 밖의 행이면 아무것도 하지 않는다(실제 사업장 자료는 고치지도 지우지도 않는다)
  IF EXISTS (SELECT 1 FROM public.facility_staff s WHERE s.id = ANY (v_staff) AND s.facility_id <> v_facility) THEN
    RETURN 0;
  END IF;

  -- 로그인하지 않는 시연 근무자(kakao_demo_*) 중 고정 2명. 시연 입구 계정(auth 연결)은 쓰지 않는다.
  SELECT array_agg(x.id ORDER BY x.kakao_id) INTO v_workers
  FROM (
    SELECT w.id, w.kakao_id FROM public.workers w
    WHERE w.is_demo AND w.deleted_at IS NULL AND w.auth_user_id IS NULL AND w.kakao_id LIKE 'kakao_demo_%'
    ORDER BY w.kakao_id
    LIMIT 2
  ) x;
  IF coalesce(array_length(v_workers, 1), 0) < 2 THEN RETURN 0; END IF;

  -- 시연 지급 예시 완전 초기화: 방문자가 정정한 근태·예정한 지급·지난 주 근태·계좌 전달을 모두 지운다(DEMOc-v1·v2 반려).
  -- 예전에는 지급 기록이 있으면 -1 로 멈추고, 정정 기록이 달린 지난 주 근태를 남겨 선택 지급이 1명이 되거나 3일치가 합산됐다.
  PERFORM public.clear_gig_demo_payable_examples();

  -- 지난 주말 한 쌍: 오늘보다 앞선 가장 가까운 일요일을 먼저 정하고(isodow 월 1 … 일 7 → 일요일이면 7일 전), 그 전날이 토요일.
  v_sun := v_today - extract(isodow FROM v_today)::integer;
  v_sat := v_sun - 1;

  FOR i IN 1..2 LOOP
    INSERT INTO public.facility_staff (id, facility_id, worker_id, name, phone, worker_kind, role, department, source,
      engagement_type, contract_start, contract_end, work_weekdays, default_start_time, default_end_time,
      default_break_minutes, pay_basis, pay_rate, status, created_by)
    SELECT v_staff[i], v_facility, v_workers[i], v_names[i], NULL, 'gig', 'other', p.title, 'direct',
      'temporary', p.starts_on, p.ends_on, p.work_weekdays, p.start_time, p.end_time,
      p.break_minutes, p.pay_basis, p.pay_rate, 'active', v_admin
    FROM public.gig_projects p WHERE p.id = p_weekend
    ON CONFLICT (id) DO UPDATE SET
      facility_id = EXCLUDED.facility_id, worker_id = EXCLUDED.worker_id, name = EXCLUDED.name, worker_kind = 'gig',
      department = EXCLUDED.department, contract_start = EXCLUDED.contract_start, contract_end = EXCLUDED.contract_end,
      work_weekdays = EXCLUDED.work_weekdays, default_start_time = EXCLUDED.default_start_time,
      default_end_time = EXCLUDED.default_end_time, default_break_minutes = EXCLUDED.default_break_minutes,
      pay_basis = EXCLUDED.pay_basis, pay_rate = EXCLUDED.pay_rate, status = 'active'
    WHERE public.facility_staff.facility_id = v_facility;

    INSERT INTO public.gig_assignments (facility_id, staff_id, project_id, created_by)
    SELECT v_facility, v_staff[i], p_weekend, v_admin
    WHERE NOT EXISTS (SELECT 1 FROM public.gig_assignments g
      WHERE g.project_id = p_weekend AND g.staff_id = v_staff[i] AND g.status <> 'cancelled');
    SELECT g.id INTO v_assignment FROM public.gig_assignments g
    WHERE g.project_id = p_weekend AND g.staff_id = v_staff[i] AND g.status <> 'cancelled'
    ORDER BY g.created_at LIMIT 1;

    -- 근태는 위 초기화로 모두 지웠다 → 언제 돌려도 이번 주말 근무 2건뿐.
    -- 지난 토·일 11:00–19:00(휴게 60분) 완료 근무. 두 번째 근무자는 일요일 1시간 일찍 끝냈다.
    INSERT INTO public.staff_attendances (facility_id, staff_id, work_date, scheduled_start, scheduled_end,
      check_in_at, check_out_at, break_minutes, status, gig_assignment_id, pay_basis_snapshot, pay_rate_snapshot, note)
    SELECT v_facility, v_staff[i], d.day, '11:00'::time, '19:00'::time,
      (d.day + time '10:56') AT TIME ZONE 'Asia/Seoul',
      (d.day + CASE WHEN i = 2 AND d.day = v_sun THEN time '18:02' ELSE time '19:03' END) AT TIME ZONE 'Asia/Seoul',
      60, 'completed', v_assignment, 'hourly', 12000, '시연용 완료 근무'
    FROM (VALUES (v_sat), (v_sun)) AS d(day)
    ON CONFLICT (staff_id, work_date) DO UPDATE SET
      scheduled_start = EXCLUDED.scheduled_start, scheduled_end = EXCLUDED.scheduled_end,
      check_in_at = EXCLUDED.check_in_at, check_out_at = EXCLUDED.check_out_at, break_minutes = 60,
      status = 'completed', gig_assignment_id = EXCLUDED.gig_assignment_id,
      pay_basis_snapshot = 'hourly', pay_rate_snapshot = 12000, note = EXCLUDED.note;

    -- 시연용 가상 계좌(실제 송금용 아님). 이 함수가 도는 세션(런타임)의 키로 풀리는 것만 쓰고, 안 풀리면 그 자리에서 키를 다시 맞춘다(2026-12-21 핫픽스 1·1b).
    -- 마이그레이션은 이 함수를 부르지 않는다 — 계좌 암호화는 되살리기·시연 입구 같은 런타임 경로에서만 한다.
    -- 시드 표지가 정확히 맞는 계좌만 쓰거나 다시 맞춘다(핫픽스 1b). 조건이 하나라도 빠지면 NULL → 이 직원은 전달하지 않는다.
    v_bank := public.ensure_gig_demo_bank_account(v_facility, v_staff[i], v_workers[i], i, '시연 ' || v_names[i]);
    CONTINUE WHEN v_bank IS NULL;

    INSERT INTO public.gig_bank_account_shares (facility_id, staff_id, worker_id, bank_account_id, shared_at)
    VALUES (v_facility, v_staff[i], v_workers[i], v_bank, (v_sun + time '19:30') AT TIME ZONE 'Asia/Seoul')  -- 마지막 근무(일요일 19:03 퇴근) 뒤에 전달
    ON CONFLICT (staff_id) DO UPDATE SET facility_id = EXCLUDED.facility_id, worker_id = EXCLUDED.worker_id,
      bank_account_id = EXCLUDED.bank_account_id, shared_at = EXCLUDED.shared_at, updated_at = now();
    v_ready := v_ready + 1;
  END LOOP;
  RETURN v_ready;
END;
$$;
REVOKE ALL ON FUNCTION public.seed_gig_demo_payable_examples() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_gig_demo_payable_examples() TO service_role;

-- ── 3. 관리자 시연 입구: 계좌 전달이 없거나 안 풀리면 그 자리에서 만든다 ─────────────
-- 근태·지급·정정 기록은 건드리지 않는다(방문자가 보던 시연을 지우지 않는다). 2명이 아예 없으면 지급 예시 전체를 만든다.
CREATE OR REPLACE FUNCTION public.ensure_gig_demo_payable_accounts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_facility uuid;
  v_staff uuid[] := ARRAY['20261222-0000-4000-8000-0000000000c1', '20261222-0000-4000-8000-0000000000c2']::uuid[];
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_sun date;
  v_bank uuid;
  v_ready integer := 0;
  r record;
BEGIN
  SELECT f.id INTO v_facility
  FROM public.facilities f
  WHERE f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo AND f.is_active AND f.deleted_at IS NULL;
  IF v_facility IS NULL THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('gig-demo-payable-accounts'));

  IF (SELECT count(*) FROM public.facility_staff s WHERE s.facility_id = v_facility AND s.id = ANY (v_staff)) < 2 THEN
    RETURN public.seed_gig_demo_payable_examples();
  END IF;

  v_sun := v_today - extract(isodow FROM v_today)::integer;
  FOR r IN
    SELECT s.id AS sid, s.worker_id AS wid, s.name AS sname
    FROM public.facility_staff s
    JOIN public.workers w ON w.id = s.worker_id
    WHERE s.facility_id = v_facility AND s.id = ANY (v_staff)
      AND w.is_demo AND w.deleted_at IS NULL AND w.auth_user_id IS NULL AND w.kakao_id LIKE 'kakao_demo_%'
    ORDER BY s.id
  LOOP
    -- 이 직원의 전달 행이 다른 사업장·다른 근무자 것이면 건드리지 않는다(핫픽스 1b)
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.gig_bank_account_shares x
      WHERE x.staff_id = r.sid AND (x.facility_id <> v_facility OR x.worker_id <> r.wid));
    v_bank := public.ensure_gig_demo_bank_account(v_facility, r.sid, r.wid, CASE WHEN r.sid = v_staff[1] THEN 1 ELSE 2 END, '시연 ' || r.sname);
    CONTINUE WHEN v_bank IS NULL;  -- 시드 표지가 아닌 계좌 → 이 직원은 그대로 둔다
    INSERT INTO public.gig_bank_account_shares (facility_id, staff_id, worker_id, bank_account_id, shared_at)
    VALUES (v_facility, r.sid, r.wid, v_bank, (v_sun + time '19:30') AT TIME ZONE 'Asia/Seoul')
    ON CONFLICT (staff_id) DO UPDATE SET bank_account_id = EXCLUDED.bank_account_id, updated_at = now()
    WHERE public.gig_bank_account_shares.facility_id = v_facility
      AND public.gig_bank_account_shares.worker_id = EXCLUDED.worker_id
      AND public.gig_bank_account_shares.bank_account_id IS DISTINCT FROM EXCLUDED.bank_account_id;
    v_ready := v_ready + 1;
  END LOOP;
  RETURN v_ready;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_gig_demo_payable_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_gig_demo_payable_accounts() TO service_role;

-- ── 4. 마이그레이션은 아무 행도 지우거나 암호화하지 않는다(핫픽스 1b) ─────────────────────
-- 핫픽스 1 은 여기서 시연 계좌·전달을 지웠는데, 조건이 넓어 제3의 시연 근무자 계좌·다른 시연 사업장 전달까지 지웠다(검증 HF1 v1·v2 반려).
-- 이제 이 마이그레이션 뒤에 남은 '안 풀리는 시연 계좌'는 §1 로 그 행만 '계좌 확인 필요'가 되고,
-- 런타임 경로(관리자 단기 시연 입구 ensure_gig_demo_payable_accounts·되살리기 seed_gig_demo_payable_examples)가
-- §2 의 정확한 조건에 맞는 행만 그 자리에서 런타임 키로 다시 맞춘다. 마이그레이션 세션에서는 암호화하지 않는다(근본 원인).
-- 이 마이그레이션은 seed_gig_demo_payable_examples()·ensure_gig_demo_payable_accounts()·ensure_gig_demo_bank_account() 를 부르지 않는다.
