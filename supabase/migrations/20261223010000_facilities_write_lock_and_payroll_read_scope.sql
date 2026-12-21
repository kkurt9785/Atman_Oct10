-- 보안 검토 SEC2 1·3번(12/21) — 사업장 직접 쓰기 닫기 · 마스터 코드 시연 전용 · 급여 표 4개 읽기 범위.
--
-- 1) public.facilities 직접 쓰기 닫기
--    20260709000000 은 SELECT 만 회수해, Supabase 기본 INSERT/UPDATE/DELETE 권한과
--    facilities_admin_write(FOR UPDATE USING admin_user_id = auth.uid(), WITH CHECK 없음) 정책이 남아 있었다.
--    소유자가 PostgREST PATCH 한 번으로 employee_count·profile_revision·공표 플래그·is_demo 를 바꿀 수 있었다
--    (save_facility_settings 의 검증·판 번호·인원 감사 원장을 건너뜀).
--    앱(apps/*)의 facilities 쓰기는 전부 service_role(adminClient) 이거나 SECURITY DEFINER RPC 다
--    (claim_facility_secure·register_facility_self·register_gigworker_site·register_gigworker_workspace·
--     submit_facility_brn_document·save_facility_settings·update_facility_location·rotate_facility_invite_code·
--     close_my_facility·withdraw_my_admin_account·set_live_demo_attendance_location). 이 함수들은 postgres 소유라
--    권한 회수·정책 삭제의 영향을 받지 않는다. 열 단위 SELECT 허용(20261014170000 등)은 그대로 둔다.
--
-- 2) claim_facility_secure 시연 경계
--    - 시연 계정은 일반 초대 코드 경로로 사업장을 연결하지 못한다(실제 사업장 오입력 잠금 유발 차단).
--    - 마스터 코드 경로는 시연 계정 + 시연 사업장 + 실제 사업장을 갖지 않은 계정일 때만 통한다
--      (실제 신규 관리자가 '2026' 으로 시연 사업장을 선점하던 길 차단). 20261015060000 의 문자열 치환 가드를
--      전체 정의로 다시 적는다. 나머지 동작(일반 경로 잠금·크레딧·감사 기록)은 그대로다.
--
-- 3) 급여 표 4개(wage_calculations·payroll_ledger·payslips·settlements)의 사업장 읽기 정책을
--    can_view_facility_payroll 로 좁힌다 — 20261014190000 이 나머지 4개 표에 한 것과 같다.
--    근무자 본인 행 정책(*_select_worker)은 건드리지 않는다.
--
-- 여러 번 돌려도 같은 결과다(REVOKE·DROP IF EXISTS·CREATE OR REPLACE).

-- ── 1. facilities 직접 쓰기 닫기 ─────────────────────────────────────────
REVOKE INSERT, UPDATE, DELETE ON public.facilities FROM anon, authenticated;
DROP POLICY IF EXISTS facilities_admin_write ON public.facilities;

-- ── 2. claim_facility_secure: 시연 계정·마스터 코드 경계 ─────────────────
CREATE OR REPLACE FUNCTION public.claim_facility_secure(
  p_facility_id uuid,
  p_invite_code text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_facility public.facilities%ROWTYPE;
  v_is_admin boolean;
  v_is_demo_account boolean;
  v_master public.app_demo_settings%ROWTYPE;
  v_master_ok boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '로그인이 필요해요';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  ) INTO v_is_admin;
  IF NOT v_is_admin THEN
    RAISE EXCEPTION '관리자 계정만 병원을 연결할 수 있어요';
  END IF;

  v_is_demo_account := coalesce(public.is_demo_account(auth.uid()), false);

  SELECT * INTO v_facility
  FROM public.facilities
  WHERE id = p_facility_id
    AND is_active = true
    AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '병원을 찾을 수 없어요';
  END IF;

  SELECT * INTO v_master FROM public.app_demo_settings WHERE id = true;
  IF FOUND
     AND v_master.master_invite_enabled
     AND v_master.master_invite_code_hash IS NOT NULL
     AND extensions.crypt(upper(trim(p_invite_code)), v_master.master_invite_code_hash)
         = v_master.master_invite_code_hash THEN
    v_master_ok := true;
  END IF;

  IF v_master_ok THEN
    -- 시연 전용 경로: 시연 계정이 시연 사업장으로 옮겨 갈 때만. 실제 사업장을 가진 계정은 쓰지 못한다.
    IF NOT v_is_demo_account
       OR NOT coalesce(v_facility.is_demo, false)
       OR EXISTS (SELECT 1 FROM public.facilities WHERE admin_user_id = auth.uid() AND NOT coalesce(is_demo, false)) THEN
      RAISE EXCEPTION '시연용 코드는 시연 계정으로 시연 사업장에서만 쓸 수 있어요';
    END IF;

    -- 반복 시연을 위해 이 계정이 잡고 있던 다른 시연 사업장만 풀고 대상 시연 사업장을 넘겨받는다.
    UPDATE public.facilities
    SET admin_user_id = NULL, updated_at = now()
    WHERE admin_user_id = auth.uid() AND id <> p_facility_id AND coalesce(is_demo, false);

    UPDATE public.facilities
    SET admin_user_id = auth.uid(),
        invite_code_used_at = now(),
        invite_failed_attempts = 0,
        invite_locked_until = NULL,
        updated_at = now()
    WHERE id = p_facility_id;

    INSERT INTO public.audit_logs (
      actor_type, actor_id, action, entity_type, entity_id, after_data
    ) VALUES (
      'admin', auth.uid(), 'facility.claim.demo_master', 'facility', p_facility_id,
      jsonb_build_object('admin_user_id', auth.uid())
    );

    RETURN p_facility_id;
  END IF;

  -- 시연 계정은 일반 초대 코드 경로를 쓰지 못한다(실제 사업장 연결·오입력 잠금 유발 차단).
  IF v_is_demo_account THEN
    RAISE EXCEPTION '시연 계정으로는 사업장을 연결할 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요';
  END IF;

  -- ── 이하 정상 경로 (기존 로직 그대로) ──────────────────────────────
  IF v_facility.admin_user_id IS NOT NULL AND v_facility.admin_user_id <> auth.uid() THEN
    RAISE EXCEPTION '이미 다른 계정에서 연결된 병원이에요';
  END IF;
  IF v_facility.invite_locked_until IS NOT NULL AND v_facility.invite_locked_until > now() THEN
    RAISE EXCEPTION '초대 코드 입력이 잠시 잠겼어요. 나중에 다시 시도해 주세요';
  END IF;
  IF v_facility.invite_code_hash IS NULL
     OR (v_facility.invite_code_expires_at IS NOT NULL AND v_facility.invite_code_expires_at <= now()) THEN
    RAISE EXCEPTION '초대 코드가 만료됐어요. 새 코드를 요청해 주세요';
  END IF;

  IF extensions.crypt(upper(trim(p_invite_code)), v_facility.invite_code_hash) <> v_facility.invite_code_hash THEN
    UPDATE public.facilities
    SET invite_failed_attempts = invite_failed_attempts + 1,
        invite_locked_until = CASE
          WHEN invite_failed_attempts + 1 >= 5 THEN now() + interval '15 minutes'
          ELSE invite_locked_until
        END
    WHERE id = p_facility_id;
    RAISE EXCEPTION '초대 코드가 올바르지 않아요';
  END IF;

  UPDATE public.facilities
  SET admin_user_id = auth.uid(),
      invite_code = NULL,
      invite_code_used_at = now(),
      invite_failed_attempts = 0,
      invite_locked_until = NULL,
      updated_at = now()
  WHERE id = p_facility_id;

  INSERT INTO public.credit_ledger (org_id, delta, kind, ref, expires_at)
  SELECT p_facility_id, 30000, 'onboard_signup', 'facility-claim', NULL
  WHERE NOT EXISTS (
    SELECT 1 FROM public.credit_ledger
    WHERE org_id = p_facility_id AND kind = 'onboard_signup'
  );

  INSERT INTO public.audit_logs (
    actor_type, actor_id, action, entity_type, entity_id, after_data
  ) VALUES (
    'admin', auth.uid(), 'facility.claim', 'facility', p_facility_id,
    jsonb_build_object('admin_user_id', auth.uid())
  );

  RETURN p_facility_id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_facility_secure(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_facility_secure(uuid, text) TO authenticated;

-- ── 3. 급여 표 4개 사업장 읽기 = 급여 열람 권한 ──────────────────────────
DROP POLICY IF EXISTS wage_calculations_select_facility ON public.wage_calculations;
CREATE POLICY wage_calculations_select_facility ON public.wage_calculations
  FOR SELECT USING (public.can_view_facility_payroll(org_id));

DROP POLICY IF EXISTS payroll_ledger_select_facility ON public.payroll_ledger;
CREATE POLICY payroll_ledger_select_facility ON public.payroll_ledger
  FOR SELECT USING (public.can_view_facility_payroll(org_id));

DROP POLICY IF EXISTS payslips_select_facility ON public.payslips;
CREATE POLICY payslips_select_facility ON public.payslips
  FOR SELECT USING (public.can_view_facility_payroll(org_id));

DROP POLICY IF EXISTS settlements_select_facility ON public.settlements;
CREATE POLICY settlements_select_facility ON public.settlements
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.shifts s
      WHERE s.id = shift_id AND public.can_view_facility_payroll(s.facility_id)
    )
  );

-- ── 4. 내부 정보 함수 5개: authenticated 직접 실행도 회수(SEC2 4번) ────────
--    20261221020000 은 anon 만 거뒀다. 앱(apps/*)은 이 함수를 직접 부르지 않고, 부르는 곳은 전부
--    postgres 소유 SECURITY DEFINER 함수다(approve_shift_cover·claim_shift_cover·request_shift_cover·
--    list_claimable_shift_covers·respond_to_shift_invitation·vacancy_block_reason·can_cover_shift·
--    트리거 resync_pool_on_attendance_change·sync_facility_worker_pool). 정의자 권한으로 돌기 때문에 영향이 없다.
REVOKE EXECUTE ON FUNCTION public.facility_notification_recipients(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.has_overlapping_accepted_shift(uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.can_cover_shift(uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.prior_facility_credential(uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_facility_worker_pool(uuid, uuid) FROM authenticated;
