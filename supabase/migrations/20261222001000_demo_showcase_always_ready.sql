-- 시연이 시간과 상관없이 막히지 않게 (2026-12-20 운영 시연 점검 · out/시연점검/ADMIN.md · WORKER.md)
--
-- 1) 근무자 시연(간호사·간호조무사)의 공고가 23시 이후 0건이었다. 되살리기(08:30)가 '오늘' 공고만
--    07·15·23시로 만들어서, 23시 공고가 시작되면 다음 날 08:30까지 빈 목록이 된다.
--    → 내일·모레 모집 공고(DEMO-SHOWCASE-NEXT-*)를 시연 병원마다 날마다 한 건씩 둔다. 매시 5분에 채운다.
-- 2) 단기·행사 관리자 시연에서 선택 지급을 보여 줄 수 없었다(지급 가능한 근무자 0명, 2명 이상 필요).
--    → 시연 사업장에 '지난 주말 근무를 마치고 시연용 가상 계좌를 전달한' 시연 근무자 2명을 둔다.
--    단기 시연 정리(cleanup_gig_demo_facility)가 끝날 때마다 다시 둔다 — 관리자 되살리기와 근무자 초대 시연 입구가 둘 다 이 정리를 부른다.
-- 3) 시연 관리자가 예시 근태를 정정하거나 지급을 예정하면 매일 되살리기가 실패하거나(정정 기록 ON DELETE RESTRICT)
--    선택 지급이 1명으로 줄고, 주가 바뀌면 이전 주 정정 근태가 합산됐다(검증 DEMOc-v1·v2 반려).
--    → 지급 예시 2명(고정 직원 id …-c1·c2)의 정정 기록·지급 예정·근태·계좌 전달을 '전부 지우고 새로 만든다'.
--    지우는 조건은 언제나 시연 사업장 id 와 고정 직원 id 둘 다다(clear_gig_demo_payable_examples).
--
-- 대상은 시연 사업장(is_demo, DEMO-TARGET-* · DEMO-GIGWORKER-2026)과 시연 근무자(is_demo)뿐이다.
-- 실제 사업장·근무자 자료는 읽지도 바꾸지도 않는다. 여러 번 돌려도 같은 결과다(고정 id·날짜 열쇠).

-- ── 1. 내일·모레 시연 공고 ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ensure_demo_upcoming_open_shifts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_count integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('demo-upcoming-open-shifts'));

  -- 날짜가 지난 '다음 공고'는 지원·근태가 붙지 않은 것만 치운다(시연 중 지원한 건 되살리기 4단계가 치운다)
  DELETE FROM public.shifts s
  USING public.facilities f
  WHERE f.id = s.facility_id AND f.is_demo
    AND f.business_registration_number LIKE 'DEMO-TARGET-%'
    AND s.notes LIKE 'DEMO-SHOWCASE-NEXT-%'
    AND s.shift_date < v_today
    AND NOT EXISTS (SELECT 1 FROM public.shift_applications a WHERE a.shift_id = s.id)
    AND NOT EXISTS (SELECT 1 FROM public.shift_attendances a WHERE a.shift_id = s.id);

  -- 되살리기의 병원 시연 목록과 같은 대상: DEMO-TARGET-* 중 약국 제외(약국은 refresh_demo_pharmacy_workforce 가 맡는다)
  WITH targets AS (
    SELECT f.id, f.facility_type,
      row_number() OVER (ORDER BY f.business_registration_number) AS rn
    FROM public.facilities f
    WHERE f.is_demo AND f.is_active AND f.deleted_at IS NULL
      AND f.business_registration_number LIKE 'DEMO-TARGET-%'
      AND f.facility_type <> 'pharmacy'
  ), wanted AS (
    SELECT t.id AS facility_id, t.facility_type, d.n, (v_today + d.n) AS shift_date,
      -- 간호조무사 공고가 3건 중 1건은 되게 직군을 돌린다(전에는 간호조무사 시연에 1건뿐)
      CASE WHEN (t.rn + d.n) % 3 = 0 THEN 'na' ELSE 'rn' END AS role,
      -- 밤샘 없이 낮·오후 시간대. 시작 시각이 섞여 보이게 사업장·날짜로 돌린다
      (ARRAY['07:00','09:00','14:00']::time[])[((t.rn + d.n) % 3) + 1] AS st,
      (ARRAY['15:00','18:00','22:00']::time[])[((t.rn + d.n) % 3) + 1] AS et,
      format('DEMO-SHOWCASE-NEXT-%s-%s', lpad(t.rn::text, 4, '0'), to_char(v_today + d.n, 'YYYYMMDD')) AS notes
    FROM targets t
    CROSS JOIN (VALUES (1), (2)) AS d(n)
  ), inserted AS (
    INSERT INTO public.shifts (facility_id, required_role, shift_date, start_time, end_time, hourly_wage,
      estimated_total_pay, description, department, notes, status)
    SELECT w.facility_id, w.role, w.shift_date, w.st, w.et,
      CASE WHEN w.role = 'rn' THEN 17500 ELSE 14500 END,
      public.estimated_shift_pay(w.st, w.et, CASE WHEN w.role = 'rn' THEN 17500 ELSE 14500 END),
      '시연용 모집 공고예요. 지원하면 사업장 확인 중으로 바뀌고, 수락되면 채팅방이 열려요.',
      CASE WHEN w.facility_type IN ('general_hospital', 'small_hospital') THEN '일반병동' ELSE '요양병동' END,
      w.notes, 'open'
    FROM wanted w
    WHERE NOT EXISTS (SELECT 1 FROM public.shifts x WHERE x.facility_id = w.facility_id AND x.notes = w.notes)
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM inserted;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_demo_upcoming_open_shifts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_demo_upcoming_open_shifts() TO service_role;

-- ── 2. 단기·행사 시연: 지급 가능한 근무자 2명 ──────────────────────────────────
-- 2-1. 지급 예시 2명의 자료를 전부 지운다(시연 지급 예시 완전 초기화). 직원 행·배정·가상 계좌는 두고 다시 쓴다.
--      지우는 행은 '시연 사업장(DEMO-GIGWORKER-2026, is_demo) id' 와 '고정 직원 id 2개'를 둘 다 만족하는 것뿐이다.
--      인자를 받지 않는다 — 부르는 쪽이 실제 사업장·근무자를 가리킬 길이 없다.
--      정정 기록은 근태 삭제를 막으므로(ON DELETE RESTRICT, 20260728100000) 이 2명의 시연 근태 것만 먼저 지운다.
CREATE OR REPLACE FUNCTION public.clear_gig_demo_payable_examples()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_facility uuid;
  v_staff constant uuid[] := ARRAY['20261222-0000-4000-8000-0000000000c1', '20261222-0000-4000-8000-0000000000c2']::uuid[];
  v_removed integer := 0;
BEGIN
  SELECT f.id INTO v_facility FROM public.facilities f
  WHERE f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo = true
  ORDER BY f.created_at LIMIT 1;
  IF v_facility IS NULL THEN RETURN 0; END IF;

  -- ① 정정 기록: 시연 사업장의, 고정 2명의 근태에 달린 것만
  DELETE FROM public.staff_attendance_change_logs c
  USING public.staff_attendances a
  WHERE c.attendance_id = a.id
    AND c.facility_id = v_facility AND a.facility_id = v_facility
    AND a.staff_id = ANY (v_staff);
  -- ② 지급 예정·지급 기록(취소 포함 전부)
  DELETE FROM public.gig_payouts g
  WHERE g.facility_id = v_facility AND g.staff_id = ANY (v_staff);
  -- ③ 근태(어느 주·어떤 메모든 전부 — 방문자가 더하거나 정정한 것 포함)
  DELETE FROM public.staff_attendances a
  WHERE a.facility_id = v_facility AND a.staff_id = ANY (v_staff);
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  -- ④ 계좌 전달
  DELETE FROM public.gig_bank_account_shares b
  WHERE b.facility_id = v_facility AND b.staff_id = ANY (v_staff);
  RETURN v_removed;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_gig_demo_payable_examples() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_gig_demo_payable_examples() TO service_role;

-- 2-2. 전부 지운 뒤 지난 주말 근무 2건씩·계좌 전달을 새로 만든다. 여러 번 돌려도 같은 결과다.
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

    -- 시연용 가상 계좌(실제 송금용 아님). 'verified'·1원 인증 없음이라 방문자 계좌 지우기(scrub)의 대상이 아니다.
    SELECT b.id INTO v_bank FROM public.worker_bank_accounts b
    WHERE b.worker_id = v_workers[i] AND b.is_primary AND b.deleted_at IS NULL
      AND b.verification_status = 'verified' AND b.one_won_sent_at IS NULL
    ORDER BY b.created_at DESC LIMIT 1;
    IF v_bank IS NULL THEN
      UPDATE public.worker_bank_accounts SET is_primary = false
      WHERE worker_id = v_workers[i] AND is_primary;
      INSERT INTO public.worker_bank_accounts (worker_id, bank_code, bank_name, account_number_encrypted,
        account_number_last4, account_holder_name, verification_status, verified_at, is_primary)
      VALUES (v_workers[i], '090', '카카오뱅크',
        extensions.pgp_sym_encrypt(CASE i WHEN 1 THEN '000012340001' ELSE '000012340002' END, public.bank_encryption_key()),
        CASE i WHEN 1 THEN '0001' ELSE '0002' END, '시연 ' || v_names[i], 'verified', now(), true)
      RETURNING id INTO v_bank;
    END IF;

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

-- ── 3. 단기 시연 정리 뒤에도 지급 가능한 근무자 2명 ────────────────────────────
-- 초대 근무 시연 입구(worker-web /api/demo-login → reset_gigworker_invite_demo → _internal)도
-- cleanup_gig_demo_facility 를 부른다. 정리가 고정 근무자 1명 밖의 직원을 지우면서 위 2명(근태·계좌 전달 CASCADE)도
-- 지워, 관리자 되살리기(08:30)가 다시 만들 때까지 선택 지급 대상이 0명이 됐다(검증 DEMOFIXb-v2 반려).
-- → 정리 함수 끝에서 지급 예시를 다시 만든다. 관리자 되살리기·근무자 입구 어느 쪽으로 정리해도 2명·근태 4·전달 2.
-- → 직원 삭제 앞에서 지급 예시 2명의 정정 기록·지급·근태·계좌 전달을 먼저 지운다(DEMOc-v1·v2: 정정 기록이 삭제를 막았다).
-- 정리 함수는 런타임 패치(pg_get_functiondef + replace) 대상이 아니다: 최신 정의는 20261112120000(375–394) 그대로다.
-- 그 정의를 통째로 다시 쓰고 끝에 한 단계만 더한다. 혹시 운영 정의에 이 본문에 없는 줄이 있으면 덮어쓰지 않고 멈춘다(아래 확인).
CREATE TEMP TABLE demo_showcase_c_old_cleanup AS
SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'public.cleanup_gig_demo_facility(uuid,uuid)'::regprocedure;

CREATE OR REPLACE FUNCTION public.cleanup_gig_demo_facility(p_keep_staff uuid, p_keep_invite uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_facility uuid;
BEGIN
  SELECT id INTO v_facility FROM public.facilities
  WHERE business_registration_number = 'DEMO-GIGWORKER-2026' AND is_demo = true;
  IF v_facility IS NULL THEN RETURN; END IF;

  -- 대화방: 공지·대화·확인 요청 전부 (9/22부터 쌓인 자동 근태 알림 포함)
  DELETE FROM public.facility_workroom_messages WHERE facility_id = v_facility;
  DELETE FROM public.facility_workroom_checks WHERE facility_id = v_facility;
  -- 방문자가 만든 초대·근무자 (고정 시드 제외). 지급·배정·근태·계좌 전달은 CASCADE
  DELETE FROM public.facility_staff_invites WHERE facility_id = v_facility AND id <> p_keep_invite;
  -- 지급 예시 2명의 정정 기록·지급·근태·계좌 전달을 먼저 지운다(2026-12-22). 시연 관리자가 예시 근태를 정정하면
  -- 정정 기록(ON DELETE RESTRICT)이 아래 직원 삭제를 막아 매일 되살리기가 실패했다(검증 DEMOc-v1·v2).
  PERFORM public.clear_gig_demo_payable_examples();
  DELETE FROM public.facility_staff WHERE facility_id = v_facility AND id <> p_keep_staff;
  -- 참여자가 아무도 없는 근무 건 (방문자가 만든 QA-… 등). 고정 근무자가 배정된 건은 남는다
  DELETE FROM public.gig_projects p
  WHERE p.facility_id = v_facility
    AND NOT EXISTS (SELECT 1 FROM public.gig_assignments a WHERE a.project_id = p.id);

  -- 시연용 근무 건 3개를 다시 만든다(2026-11-12)
  BEGIN
    PERFORM public.seed_gig_demo_projects();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'seed_gig_demo_projects skipped: %', SQLERRM;
  END;
  -- 시연 대화(공지·1:1·출석 확인)를 다시 넣는다(2026-11-12)
  BEGIN
    PERFORM public.seed_demo_workroom(v_facility);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'seed_demo_workroom skipped: %', SQLERRM;
  END;
  -- 지급 가능한 시연 근무자 2명(지난 주말 완료 근무·시연용 가상 계좌 전달)을 다시 둔다(2026-12-22).
  -- 위 직원 정리가 이 2명도 지우므로 정리 끝에서 만든다. 실패해도 시연 입구는 막지 않는다.
  BEGIN
    PERFORM public.seed_gig_demo_payable_examples();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'seed_gig_demo_payable_examples skipped: %', SQLERRM;
  END;
END;
$$;
REVOKE ALL ON FUNCTION public.cleanup_gig_demo_facility(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_gig_demo_facility(uuid, uuid) TO service_role;

-- 확인: 바꾸기 전 정의의 모든 줄이 새 정의에 있어야 한다(누가 런타임으로 끼운 줄을 지우지 않게). 아니면 이 마이그레이션을 멈춘다.
DO $check$
DECLARE
  v_new text := (SELECT p.prosrc FROM pg_proc p WHERE p.oid = 'public.cleanup_gig_demo_facility(uuid,uuid)'::regprocedure);
  v_lost text;
BEGIN
  SELECT string_agg(btrim(l), ' | ') INTO v_lost
  FROM demo_showcase_c_old_cleanup o, regexp_split_to_table(o.prosrc, E'\n') AS l
  WHERE btrim(l) <> '' AND position(btrim(l) IN v_new) = 0;
  IF v_lost IS NOT NULL THEN
    RAISE EXCEPTION 'demo_showcase_always_ready: cleanup_gig_demo_facility 의 지금 정의에 새 정의에 없는 줄이 있어요: %', v_lost;
  END IF;
  IF position('seed_gig_demo_payable_examples' IN v_new) = 0 OR position('clear_gig_demo_payable_examples' IN v_new) = 0 THEN
    RAISE EXCEPTION 'demo_showcase_always_ready: cleanup_gig_demo_facility 에 지급 예시 초기화·다시 만들기 단계가 없어요';
  END IF;
END
$check$;
DROP TABLE demo_showcase_c_old_cleanup;

-- 매시 5분: 내일·모레 공고를 채운다(되살리기가 하루 빠져도 시연 공고가 비지 않게)
SELECT cron.schedule('demo-upcoming-open-shifts-hourly', '5 * * * *', 'SELECT public.ensure_demo_upcoming_open_shifts();');

-- 지금 바로 한 번 채운다
SELECT public.ensure_demo_upcoming_open_shifts() AS demo_upcoming_open_shifts;
SELECT public.seed_gig_demo_payable_examples() AS demo_gig_payable_examples;
