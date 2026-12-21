-- 잇닿 돈 P0 조각 1 — H10 5인 판정(설계_최종.md §2.5·§3.3·§3.4·§4 단계 1)
-- 파일 번호: 2판 마지막(20261222225536) 뒤. 최종 번호는 92가 정한다.
--
-- 지금   : facilities.is_5plus = COALESCE(employee_count, 0) >= 5 → 인원 빈칸 사업장은 가산 0원.
--          소개 저장은 앱의 직접 UPDATE, 출퇴근 저장은 앱의 직접 UPSERT(트랜잭션 둘, 숨은 칸이 인원을 덮음).
--          recompute_shift_wage 는 승인된 공고의 wage_calculations 도 무조건 덮었다(K15).
-- 바뀐 뒤: ① is_5plus = employee_count IS NULL OR employee_count >= 5(빈칸 = 가산). 판정은 이 생성 열 한 곳.
--          ② employee_count 0~10,000 CHECK(NOT VALID → 자료 확인 → VALIDATE).
--          ③ facilities.profile_revision — save_facility_settings 만 올린다. 옛 판 화면의 저장은 STALE(ABA 포함, K3).
--          ④ private 스키마 + private.facility_headcount_events(감사 전용, 계산에서 읽지 않음, K5).
--          ⑤ public.save_facility_settings — 세 폼의 쓰기를 RPC 하나·트랜잭션 하나로(권한·시연 → 검사 → 쓰기 → 감사).
--          ⑥ public.recompute_shift_wage 전체 본문 — 지급 지시를 먼저 잠그고, draft·disputed 가 아니면 두 표 모두 쓰지 않는다.
-- 이미 저장된 정산·지급 지시는 이 파일이 다시 계산하지 않는다(UPDATE 없음, D-H10-3).
-- 여러 번 돌려도 같은 결과(IF NOT EXISTS · CREATE OR REPLACE · 식이 같으면 건너뜀).

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF current_setting('server_version_num')::int < 170000 THEN
    RAISE EXCEPTION 'h10: PostgreSQL 17 이상이 필요해요(ALTER COLUMN ... SET EXPRESSION). 지금 %', current_setting('server_version');
  END IF;
END
$pre$;

-- ---------------------------------------------------------------------------
-- 1. 상시 근로자 수 범위 CHECK — NOT VALID 로 붙이고, 범위 밖 행이 없을 때만 VALIDATE
-- ---------------------------------------------------------------------------
DO $range$
DECLARE
  v_bad bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                  WHERE conrelid = 'public.facilities'::regclass AND conname = 'facilities_employee_count_range') THEN
    ALTER TABLE public.facilities
      ADD CONSTRAINT facilities_employee_count_range
      CHECK (employee_count IS NULL OR employee_count BETWEEN 0 AND 10000) NOT VALID;
  END IF;
  SELECT count(*) INTO v_bad FROM public.facilities WHERE employee_count IS NOT NULL AND employee_count NOT BETWEEN 0 AND 10000;
  IF v_bad = 0 THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                WHERE conrelid = 'public.facilities'::regclass AND conname = 'facilities_employee_count_range' AND NOT convalidated) THEN
      ALTER TABLE public.facilities VALIDATE CONSTRAINT facilities_employee_count_range;
    END IF;
  ELSE
    -- 자료를 고치지 않는다. 운영 확인 목록으로 넘기고 새로 쓰는 값만 검사한다.
    RAISE NOTICE 'h10: 상시 근로자 수가 0~10,000 밖인 사업장 % 곳 — CHECK 는 NOT VALID 로 둔다', v_bad;
  END IF;
END
$range$;

-- ---------------------------------------------------------------------------
-- 2. 소개 판 번호
-- ---------------------------------------------------------------------------
ALTER TABLE public.facilities ADD COLUMN IF NOT EXISTS profile_revision bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.facilities.profile_revision IS
  '사업장 소개·규모(상시 근로자 수 포함)의 판 번호. public.save_facility_settings 만 올린다. 화면이 연 판과 다르면 저장을 거절한다(H10, ABA 원복 포함).';

-- ---------------------------------------------------------------------------
-- 3. 5인 판정 생성식 — 빈칸 = 5인 이상
-- ---------------------------------------------------------------------------
DO $expr$
DECLARE
  v_expr text;
BEGIN
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO v_expr
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.facilities'::regclass AND a.attname = 'is_5plus'
     AND a.attgenerated = 's' AND NOT a.attisdropped;
  IF v_expr IS NULL THEN
    RAISE EXCEPTION 'h10: public.facilities.is_5plus 생성 열을 찾지 못했어요';
  END IF;
  IF v_expr IS DISTINCT FROM '((employee_count IS NULL) OR (employee_count >= 5))' THEN
    EXECUTE 'ALTER TABLE public.facilities ALTER COLUMN is_5plus SET EXPRESSION AS (employee_count IS NULL OR employee_count >= 5)';
  END IF;
END
$expr$;

COMMENT ON COLUMN public.facilities.employee_count IS
  '상시 근로자 수(근로기준법 제11조·시행령 제7조의2: 산정 사유 발생일 전 1개월 연인원 ÷ 가동 일수). 0~10,000. 쓰기는 public.save_facility_settings(소개) 하나. 비어 있으면 is_5plus = true(H10).';
COMMENT ON COLUMN public.facilities.is_5plus IS
  '상시 5인 이상 → 연장·야간·휴일 가산(근로기준법 제11조·제56조). employee_count 가 비어 있으면 5인 이상(H10). 공고 정산은 모두 이 열 하나를 읽는다.';

-- ---------------------------------------------------------------------------
-- 4. private 스키마와 인원 감사 기록(K2·K5)
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
DO $roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA private FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA private FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM authenticated';
  END IF;
  ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM PUBLIC;
END
$roles$;
COMMENT ON SCHEMA private IS '돈 P0 내부 표·계산 함수. API 가 노출하지 않는다. 읽기·쓰기는 public 의 권한 확인 함수만 거친다.';

CREATE TABLE IF NOT EXISTS private.facility_headcount_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id uuid NOT NULL,
  profile_revision bigint NOT NULL,
  before_count integer,
  after_count integer,
  before_is_5plus boolean NOT NULL,
  after_is_5plus boolean NOT NULL,
  actor uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facility_headcount_events_facility_idx
  ON private.facility_headcount_events (facility_id, created_at DESC);
ALTER TABLE private.facility_headcount_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.facility_headcount_events FROM PUBLIC;
COMMENT ON TABLE private.facility_headcount_events IS
  '상시 근로자 수 감사 기록(K5). 소개 저장마다 전후 인원·판정·판 번호·행위자. 계산에서는 읽지 않는다(판정은 재계산 시점의 facilities.is_5plus, D-H10-2).';

-- ---------------------------------------------------------------------------
-- 5. 설정 저장 RPC — 세 폼(소개 / 출퇴근 / 통합)의 쓰기는 여기 하나
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_facility_settings(
  p_facility_id uuid,
  p_save_part text,
  p_expected_profile_revision bigint,
  p_profile jsonb DEFAULT NULL,
  p_attendance jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  c_stale_form constant text := '설정 화면이 예전 화면이에요. 새로 고침한 뒤 다시 저장해 주세요.';
  c_stale constant text := '다른 화면에서 사업장 정보가 바뀌었어요. 다시 열어 주세요.';
  c_count_required constant text := '상시 근로자 수를 입력해 주세요. 5인 이상인지에 따라 야간·연장·휴일 가산이 달라져요.';
  c_count_invalid constant text := '상시 근로자 수는 0~10,000 사이의 숫자로 입력해 주세요.';
  v_uid uuid := auth.uid();
  v_fac record;
  v_write_profile boolean;
  v_write_attendance boolean;
  v_count integer;
  v_bed integer;
  v_rx integer;
  v_handover integer;
  v_mode text;
  v_radius integer;
  v_accuracy integer;
  v_in_before integer;
  v_in_after integer;
  v_out_before integer;
  v_out_after integer;
  v_late integer;
  v_early integer;
  v_qr boolean;
  v_ips text[];
  v_new_count integer;
  v_new_5plus boolean;
  v_new_revision bigint;
  v_profile_after jsonb;
  v_attendance_after jsonb;
BEGIN
  -- (1) 권한 → 시연 판별 → 저장 구분. 어느 것이든 실패하면 쓰기 0.
  IF v_uid IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']::text[]) IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '이 사업장을 수정할 권한이 없어요.';
  END IF;

  SELECT f.id, f.is_demo, f.employee_count, f.is_5plus, f.profile_revision
    INTO v_fac
    FROM public.facilities f
   WHERE f.id = p_facility_id AND f.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = '사업장 정보를 확인하지 못했어요. 잠시 후 다시 저장해 주세요.';
  END IF;
  IF v_fac.is_demo IS DISTINCT FROM false THEN
    RETURN jsonb_build_object('ok', false, 'demo', true,
      'message', '시연에서는 저장되지 않아요. 가입하고 내 사업장에서 써 보세요.');
  END IF;

  IF p_save_part IS NULL OR p_save_part NOT IN ('profile', 'attendance', 'all') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = c_stale_form;
  END IF;
  v_write_profile := p_save_part IN ('profile', 'all');
  v_write_attendance := p_save_part IN ('attendance', 'all');

  -- (2) 검사를 모두 마친 뒤에 쓴다. 출퇴근 저장은 p_profile 을 읽지도 않는다(끼워 넣은 인원 무시).
  IF v_write_profile THEN
    IF p_expected_profile_revision IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = c_stale_form;
    END IF;
    IF p_profile IS NULL OR jsonb_typeof(p_profile) <> 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = c_stale_form;
    END IF;
    IF p_profile->'employee_count' IS NULL OR jsonb_typeof(p_profile->'employee_count') = 'null' THEN
      RAISE EXCEPTION USING ERRCODE = '23502', MESSAGE = c_count_required;
    END IF;
    IF jsonb_typeof(p_profile->'employee_count') <> 'number'
       OR (p_profile->>'employee_count')::numeric <> trunc((p_profile->>'employee_count')::numeric)
       OR (p_profile->>'employee_count')::numeric NOT BETWEEN 0 AND 10000 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = c_count_invalid;
    END IF;
    v_count := (p_profile->>'employee_count')::integer;
    v_bed := private.h10_optional_int(p_profile, 'bed_count', 0, 10000, '병상 수를 다시 확인해 주세요.');
    v_rx := private.h10_optional_int(p_profile, 'average_daily_prescriptions', 0, 10000, '일평균 처방전 수를 확인해 주세요.');
    v_handover := private.h10_optional_int(p_profile, 'handover_minutes', 0, 240, '인수인계 시간을 확인해 주세요.');
  END IF;

  IF v_write_attendance THEN
    IF p_attendance IS NULL OR jsonb_typeof(p_attendance) <> 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = c_stale_form;
    END IF;
    v_mode := p_attendance->>'authentication_mode';
    v_radius := private.h10_required_int(p_attendance, 'gps_radius_meters', 10, 200, '근태 인증 설정을 다시 확인해 주세요.');
    v_accuracy := private.h10_required_int(p_attendance, 'max_gps_accuracy_meters', 10, 500, '근태 인증 설정을 다시 확인해 주세요.');
    IF v_mode IS NULL OR v_mode NOT IN ('gps','gps_qr','qr','network','admin','gps_or_qr')
       OR v_radius NOT IN (10, 20, 30, 50, 100, 200) THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '근태 인증 설정을 다시 확인해 주세요.';
    END IF;
    v_late := private.h10_required_int(p_attendance, 'late_grace_minutes', 0, 120, '지각 유예 시간은 0~120분 사이로 입력해 주세요.');
    v_early := private.h10_required_int(p_attendance, 'early_leave_grace_minutes', 0, 120, '조퇴 유예 시간은 0~120분 사이로 입력해 주세요.');
    v_in_before := private.h10_required_int(p_attendance, 'check_in_before_minutes', 0, 360, '출퇴근 가능 시간을 다시 확인해 주세요.');
    v_in_after := private.h10_required_int(p_attendance, 'check_in_after_minutes', 0, 360, '출퇴근 가능 시간을 다시 확인해 주세요.');
    v_out_before := private.h10_required_int(p_attendance, 'check_out_before_minutes', 0, 360, '출퇴근 가능 시간을 다시 확인해 주세요.');
    v_out_after := private.h10_required_int(p_attendance, 'check_out_after_minutes', 0, 720, '출퇴근 가능 시간을 다시 확인해 주세요.');
    IF jsonb_typeof(p_attendance->'qr_fallback_enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '근태 인증 설정을 다시 확인해 주세요.';
    END IF;
    v_qr := (p_attendance->>'qr_fallback_enabled')::boolean;

    SELECT s.allowed_ips INTO v_ips
      FROM public.facility_attendance_settings s WHERE s.facility_id = p_facility_id FOR UPDATE;
    IF v_mode = 'network' AND COALESCE(cardinality(v_ips), 0) = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '사업장 Wi-Fi 인증을 선택하려면 먼저 현재 네트워크를 등록해 주세요.';
    END IF;
  END IF;

  -- (3) 쓰기 — 이 함수 하나가 한 트랜잭션이다. 뒤 단계(출퇴근·감사)가 실패하면 인원도 바뀌지 않는다.
  IF v_write_profile THEN
    UPDATE public.facilities f SET
      employee_count = v_count,
      bed_count = v_bed,
      main_department = NULLIF(left(btrim(COALESCE(p_profile->>'main_department', '')), 100), ''),
      has_parking = (p_profile->'has_parking') = 'true'::jsonb,
      has_meals = (p_profile->'has_meals') = 'true'::jsonb,
      has_uniform = (p_profile->'has_uniform') = 'true'::jsonb,
      emr_system = NULLIF(left(btrim(COALESCE(p_profile->>'emr_system', '')), 100), ''),
      intro = NULLIF(left(btrim(COALESCE(p_profile->>'intro', '')), 2000), ''),
      pharmacy_type = NULLIF(left(btrim(COALESCE(p_profile->>'pharmacy_type', '')), 50), ''),
      pharmacy_system = NULLIF(left(btrim(COALESCE(p_profile->>'pharmacy_system', '')), 100), ''),
      average_daily_prescriptions = v_rx,
      handover_minutes = v_handover,
      profile_revision = f.profile_revision + 1,
      updated_at = now()
     WHERE f.id = p_facility_id AND f.profile_revision = p_expected_profile_revision
    RETURNING f.employee_count, f.is_5plus, f.profile_revision,
              jsonb_build_object('employee_count', f.employee_count, 'is_5plus', f.is_5plus,
                'profile_revision', f.profile_revision, 'bed_count', f.bed_count, 'main_department', f.main_department,
                'has_parking', f.has_parking, 'has_meals', f.has_meals, 'has_uniform', f.has_uniform,
                'emr_system', f.emr_system, 'intro', f.intro, 'pharmacy_type', f.pharmacy_type,
                'pharmacy_system', f.pharmacy_system, 'average_daily_prescriptions', f.average_daily_prescriptions,
                'handover_minutes', f.handover_minutes)
      INTO v_new_count, v_new_5plus, v_new_revision, v_profile_after;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = c_stale;
    END IF;

    INSERT INTO private.facility_headcount_events(
      facility_id, profile_revision, before_count, after_count, before_is_5plus, after_is_5plus, actor)
    VALUES (p_facility_id, v_new_revision, v_fac.employee_count, v_new_count, v_fac.is_5plus, v_new_5plus, v_uid);
  END IF;

  IF v_write_attendance THEN
    INSERT INTO public.facility_attendance_settings AS s(
      facility_id, authentication_mode, gps_radius_meters, max_gps_accuracy_meters, qr_fallback_enabled,
      check_in_before_minutes, check_in_after_minutes, check_out_before_minutes, check_out_after_minutes,
      late_grace_minutes, early_leave_grace_minutes, updated_by, updated_at)
    VALUES (p_facility_id, v_mode, v_radius, v_accuracy, v_qr, v_in_before, v_in_after, v_out_before, v_out_after,
            v_late, v_early, v_uid, now())
    ON CONFLICT (facility_id) DO UPDATE SET
      authentication_mode = EXCLUDED.authentication_mode,
      gps_radius_meters = EXCLUDED.gps_radius_meters,
      max_gps_accuracy_meters = EXCLUDED.max_gps_accuracy_meters,
      qr_fallback_enabled = EXCLUDED.qr_fallback_enabled,
      check_in_before_minutes = EXCLUDED.check_in_before_minutes,
      check_in_after_minutes = EXCLUDED.check_in_after_minutes,
      check_out_before_minutes = EXCLUDED.check_out_before_minutes,
      check_out_after_minutes = EXCLUDED.check_out_after_minutes,
      late_grace_minutes = EXCLUDED.late_grace_minutes,
      early_leave_grace_minutes = EXCLUDED.early_leave_grace_minutes,
      updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at;
    v_attendance_after := jsonb_build_object(
      'authentication_mode', v_mode, 'gps_radius_meters', v_radius, 'max_gps_accuracy_meters', v_accuracy,
      'qr_fallback_enabled', v_qr, 'check_in_before_minutes', v_in_before, 'check_in_after_minutes', v_in_after,
      'check_out_before_minutes', v_out_before, 'check_out_after_minutes', v_out_after,
      'late_grace_minutes', v_late, 'early_leave_grace_minutes', v_early);
  END IF;

  -- 감사 기록이 실패하면 전체가 취소된다(1판은 실패를 로그만 남겼다).
  INSERT INTO public.audit_logs(actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ('admin', v_uid,
          CASE WHEN v_write_profile THEN 'facility.profile.update' ELSE 'facility.attendance_settings.update' END,
          'facility', p_facility_id,
          jsonb_build_object('employee_count', v_fac.employee_count, 'is_5plus', v_fac.is_5plus,
                             'profile_revision', v_fac.profile_revision),
          COALESCE(v_profile_after, '{}'::jsonb)
            || CASE WHEN v_attendance_after IS NULL THEN '{}'::jsonb
                    ELSE jsonb_build_object('attendance', v_attendance_after) END
            || jsonb_build_object('save_part', p_save_part));

  RETURN jsonb_build_object(
    'ok', true,
    'save_part', p_save_part,
    'profile_revision', CASE WHEN v_write_profile THEN v_new_revision ELSE v_fac.profile_revision END,
    'employee_count', CASE WHEN v_write_profile THEN v_new_count ELSE v_fac.employee_count END,
    'is_5plus', CASE WHEN v_write_profile THEN v_new_5plus ELSE v_fac.is_5plus END);
END;
$function$;

-- 입력 칸 도우미(정수만, 소수·문자열·범위 밖 거절). 검사 전용, 쓰기 없음.
CREATE OR REPLACE FUNCTION private.h10_optional_int(p jsonb, p_key text, p_min integer, p_max integer, p_message text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
BEGIN
  IF p->p_key IS NULL OR jsonb_typeof(p->p_key) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(p->p_key) <> 'number'
     OR (p->>p_key)::numeric <> trunc((p->>p_key)::numeric)
     OR (p->>p_key)::numeric NOT BETWEEN p_min AND p_max THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = p_message;
  END IF;
  RETURN (p->>p_key)::integer;
END;
$function$;

CREATE OR REPLACE FUNCTION private.h10_required_int(p jsonb, p_key text, p_min integer, p_max integer, p_message text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
  v integer := private.h10_optional_int(p, p_key, p_min, p_max, p_message);
BEGIN
  IF v IS NULL THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = p_message; END IF;
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION private.h10_optional_int(jsonb, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.h10_required_int(jsonb, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) FROM PUBLIC;
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) TO authenticated';
  END IF;
END
$grant$;
COMMENT ON FUNCTION public.save_facility_settings(uuid, text, bigint, jsonb, jsonb) IS
  '사업장 설정 저장(H10). save_part ∈ profile·attendance·all, 그 밖은 거절. profile·all 은 상시 근로자 수 필수(0~10,000 정수)와 profile_revision 일치가 조건. attendance 는 인원·소개 칸을 읽지도 쓰지도 않는다. 한 트랜잭션.';

-- ---------------------------------------------------------------------------
-- 6. 공고 근무 임금 재계산 — 전체 본문(K15). 산술(calculate_shift_wage_secure)은 바꾸지 않는다.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recompute_shift_wage(p_attendance_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_att public.shift_attendances%ROWTYPE;
  v_shift public.shifts%ROWTYPE;
  v_facility public.facilities%ROWTYPE;
  v_wage jsonb;
  v_gross integer;
  v_wage_id uuid;
  v_bank public.worker_bank_accounts%ROWTYPE;
  v_instr_found boolean;
  v_instr_status text;
  v_instr_gross integer;
BEGIN
  -- 근태 행을 먼저 잠근다(잠금 순서: 근태 → 지급 지시. correct_shift_attendance·record_unified_attendance 와 같은 순서라 교착이 없다).
  -- 다른 트랜잭션이 출퇴근 시각을 고치는 중이면 그 커밋까지 기다렸다가 커밋된 최신 시각을 읽는다.
  -- 잠금 없이 먼저 읽고 지시 잠금을 기다리면, 기다리는 사이 커밋된 정정(예: 07시 → 06시)을 못 보고
  -- 옛 시각의 금액으로 두 표를 덮는다(조각 1 v1 반려 근거 2: 06시 근태에 07시 금액 159,500 저장).
  SELECT * INTO v_att FROM public.shift_attendances WHERE id = p_attendance_id FOR UPDATE;
  IF NOT FOUND OR v_att.check_in_at IS NULL OR v_att.check_out_at IS NULL THEN RETURN NULL; END IF;

  -- 그다음 지급 지시를 잠근다. 승인 등 다른 쓰기가 끝날 때까지 기다린 뒤, 그 결과 상태로 판단한다.
  SELECT w.status, w.gross_amount INTO v_instr_status, v_instr_gross
    FROM public.wage_payment_instructions w
   WHERE w.attendance_id = p_attendance_id
   FOR UPDATE;
  v_instr_found := FOUND;

  -- 두 잠금을 얻은 다음 문장에서 근태를 다시 읽고 그 값으로만 계산한다(설계 §2.5 '잠금 뒤 다음 문장에서 다시 계산').
  -- 근태 행은 위에서 잠갔으므로 이 값은 이 트랜잭션이 끝날 때까지 바뀌지 않는다.
  SELECT * INTO v_att FROM public.shift_attendances WHERE id = p_attendance_id;
  IF NOT FOUND OR v_att.check_in_at IS NULL OR v_att.check_out_at IS NULL THEN RETURN NULL; END IF;

  SELECT * INTO v_shift FROM public.shifts WHERE id = v_att.shift_id;
  SELECT * INTO v_facility FROM public.facilities WHERE id = v_shift.facility_id;
  IF v_facility.id IS NULL THEN
    RAISE EXCEPTION '사업장을 찾지 못해 임금을 계산하지 못했어요.';
  END IF;
  -- 5인 판정은 생성 열 하나(빈칸 = 5인 이상). 생성 열은 NULL 이 될 수 없다.
  v_wage := public.calculate_shift_wage_secure(
    v_att.check_in_at, v_att.check_out_at, v_shift.hourly_wage,
    v_facility.is_5plus, v_shift.is_holiday
  );
  v_gross := (v_wage->>'gross')::integer;

  -- 확정(승인·내보내기·지급·근무자 확인 등 draft·disputed 밖) 지시: 계산 행도 지시도 쓰지 않는다.
  -- 확정 뒤 차이는 별도 검토 대상으로 알리기만 하고, 확정 금액을 돌려준다.
  IF v_instr_found AND (v_instr_status IS NULL OR v_instr_status NOT IN ('draft', 'disputed')) THEN
    IF v_gross IS DISTINCT FROM v_instr_gross THEN
      RAISE NOTICE 'recompute_shift_wage: 확정 지시 % (상태 %) — 확정 %원, 지금 계산 %원, 차이 %원(별도 검토, 쓰지 않음)',
        p_attendance_id, v_instr_status, v_instr_gross, v_gross, v_gross - v_instr_gross;
    END IF;
    RETURN v_instr_gross;
  END IF;

  INSERT INTO public.wage_calculations(
    attendance_id, org_id, worker_id, shift_id, rule_version, worked_minutes,
    night_minutes, overtime_minutes, break_minutes, base, overtime_premium,
    night_premium, holiday_premium, gross, breakdown, calculated_at
  ) VALUES (
    v_att.id, v_shift.facility_id, v_att.worker_id, v_shift.id, v_wage->>'ruleVersion',
    (v_wage->>'workedMinutes')::integer, (v_wage->>'nightMinutes')::integer,
    (v_wage->>'overtimeMinutes')::integer, (v_wage->>'breakMinutes')::integer,
    (v_wage->>'base')::integer, (v_wage->>'overtimePremium')::integer,
    (v_wage->>'nightPremium')::integer, (v_wage->>'holidayPremium')::integer,
    v_gross, v_wage, now()
  ) ON CONFLICT (attendance_id) DO UPDATE SET
    rule_version = EXCLUDED.rule_version,
    worked_minutes = EXCLUDED.worked_minutes, night_minutes = EXCLUDED.night_minutes,
    overtime_minutes = EXCLUDED.overtime_minutes, break_minutes = EXCLUDED.break_minutes,
    base = EXCLUDED.base, overtime_premium = EXCLUDED.overtime_premium,
    night_premium = EXCLUDED.night_premium, holiday_premium = EXCLUDED.holiday_premium,
    gross = EXCLUDED.gross, breakdown = EXCLUDED.breakdown, calculated_at = EXCLUDED.calculated_at
  RETURNING id INTO v_wage_id;

  -- 주 계좌가 없어도 지급 지시는 만든다(D8). 승인 단계가 은행·계좌 끝 4자리를 요구하므로 잘못 나가지 않는다.
  SELECT * INTO v_bank FROM public.worker_bank_accounts
   WHERE worker_id = v_att.worker_id AND is_primary = true AND deleted_at IS NULL
   ORDER BY created_at DESC LIMIT 1;
  INSERT INTO public.wage_payment_instructions(
    facility_id, worker_id, shift_id, attendance_id, wage_calculation_id,
    bank_account_id, gross_amount, deduction_status, net_amount, due_date,
    bank_name_snapshot, account_last4_snapshot
  ) VALUES (
    v_shift.facility_id, v_att.worker_id, v_shift.id, v_att.id, v_wage_id,
    v_bank.id, v_gross, 'unconfirmed', v_gross, v_shift.shift_date + 7,
    v_bank.bank_name, v_bank.account_number_last4
  ) ON CONFLICT (attendance_id) DO UPDATE SET
    wage_calculation_id = EXCLUDED.wage_calculation_id,
    gross_amount = EXCLUDED.gross_amount,
    -- 금액이 바뀌면 이전에 확인한 공제는 맞지 않으므로 다시 확인하게 한다
    deduction_status = CASE WHEN public.wage_payment_instructions.gross_amount = EXCLUDED.gross_amount
      THEN public.wage_payment_instructions.deduction_status ELSE 'unconfirmed' END,
    income_tax_amount = CASE WHEN public.wage_payment_instructions.gross_amount = EXCLUDED.gross_amount
      THEN public.wage_payment_instructions.income_tax_amount ELSE 0 END,
    local_tax_amount = CASE WHEN public.wage_payment_instructions.gross_amount = EXCLUDED.gross_amount
      THEN public.wage_payment_instructions.local_tax_amount ELSE 0 END,
    other_deduction_amount = CASE WHEN public.wage_payment_instructions.gross_amount = EXCLUDED.gross_amount
      THEN public.wage_payment_instructions.other_deduction_amount ELSE 0 END,
    net_amount = CASE WHEN public.wage_payment_instructions.gross_amount = EXCLUDED.gross_amount
      THEN public.wage_payment_instructions.net_amount ELSE EXCLUDED.gross_amount END,
    bank_account_id = COALESCE(public.wage_payment_instructions.bank_account_id, EXCLUDED.bank_account_id),
    bank_name_snapshot = COALESCE(public.wage_payment_instructions.bank_name_snapshot, EXCLUDED.bank_name_snapshot),
    account_last4_snapshot = COALESCE(public.wage_payment_instructions.account_last4_snapshot, EXCLUDED.account_last4_snapshot),
    updated_at = now()
  -- 위에서 잠근 뒤 확인했지만, 잠금 전에 없던 지시가 그사이 생겨 확정된 경우도 덮지 않는다
  WHERE public.wage_payment_instructions.status IN ('draft', 'disputed');
  RETURN v_gross;
END;
$function$;
REVOKE ALL ON FUNCTION public.recompute_shift_wage(uuid) FROM PUBLIC;
DO $grant_recompute$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.recompute_shift_wage(uuid) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.recompute_shift_wage(uuid) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.recompute_shift_wage(uuid) TO service_role';
  END IF;
END
$grant_recompute$;

-- ---------------------------------------------------------------------------
-- 7. 확인
-- ---------------------------------------------------------------------------
DO $verify$
DECLARE
  v_expr text;
BEGIN
  SELECT pg_get_expr(d.adbin, d.adrelid) INTO v_expr
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.facilities'::regclass AND a.attname = 'is_5plus';
  IF v_expr IS DISTINCT FROM '((employee_count IS NULL) OR (employee_count >= 5))' THEN
    RAISE EXCEPTION 'h10: is_5plus 생성식 확인 실패: %', v_expr;
  END IF;
  IF to_regprocedure('public.save_facility_settings(uuid,text,bigint,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'h10: save_facility_settings 없음';
  END IF;
  IF position('FOR UPDATE' in pg_get_functiondef('public.recompute_shift_wage(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'h10: recompute_shift_wage 가 지급 지시를 잠그지 않음';
  END IF;
  IF position('public.shift_attendances WHERE id = p_attendance_id FOR UPDATE' in pg_get_functiondef('public.recompute_shift_wage(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'h10: recompute_shift_wage 가 근태 행을 먼저 잠그지 않음';
  END IF;
  RAISE NOTICE 'h10: 5인 판정·설정 저장 RPC·재계산 확정 보호 적용 완료';
END
$verify$;
