-- 사업장 관리자에게 근무자 출퇴근 위·경도를 주지 않는다(2026-12-20 QA E-03, H8 ①, 승-06).
--
-- 지금: attendance_auth_logs 와 staff_attendances·shift_attendances 는 authenticated 에 표 전체 SELECT 가
--       열려 있어, 사업장 권한이 있는 사람이 공개 키 + 자기 로그인으로 latitude·longitude·check_*_location 을
--       읽을 수 있다. attendance_auth_logs 는 supabase_realtime 발행에 들어 있어 관리자 화면의
--       실시간 INSERT 알림(AttendanceRealtime)에 행 전체(좌표 포함)가 실려 간다.
-- 바뀐 뒤: 세 표의 SELECT 를 열 단위로 다시 준다 — 좌표 열만 빼고 나머지 열은 그대로.
--       · PostgREST(관리자·근무자 로그인 조회)에서 좌표 열을 고르면 권한 오류, 나머지 열은 그대로 읽힘.
--       · Realtime postgres_changes 는 받는 역할의 열 권한(has_column_privilege)으로 실을 열을 고르므로
--         INSERT 알림에 좌표가 빠진다(거리 distance_meters·정확도는 그대로 실림).
--       · 출퇴근 판정(거리 계산·좌표 저장)은 SECURITY DEFINER 함수가 하므로 그대로 동작한다.
--         서비스 키(adminClient)·90일 좌표 지우기·3년 보관도 그대로.
-- 여러 번 돌려도 같은 결과다(열 목록을 표에서 매번 다시 읽는다). 표가 없으면 건너뛴다.
-- 주의: 뒤에 이 세 표에 열을 더하는 마이그레이션은 authenticated 에 그 열의 SELECT 를 따로 줘야 한다.

DO $$
DECLARE
  v_target record;
  v_cols text;
  v_hidden text;
BEGIN
  FOR v_target IN
    SELECT * FROM (VALUES
      ('attendance_auth_logs', ARRAY['latitude','longitude']::text[]),
      ('staff_attendances',    ARRAY['check_in_location','check_out_location']::text[]),
      ('shift_attendances',    ARRAY['check_in_location','check_out_location']::text[])
    ) AS t(table_name, hidden_columns)
  LOOP
    IF to_regclass('public.'||v_target.table_name) IS NULL THEN
      CONTINUE;
    END IF;

    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum)
    INTO v_cols
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = to_regclass('public.'||v_target.table_name)
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attname <> ALL(v_target.hidden_columns);

    -- 표 단위 SELECT 가 있으면 열 단위 회수가 듣지 않으므로 표 단위로 먼저 거둔다(anon 은 행이 0개라 다시 주지 않는다).
    EXECUTE format('REVOKE SELECT ON public.%I FROM anon, authenticated', v_target.table_name);
    -- 좌표 열에 따로 준 열 단위 권한이 있어도 거둔다.
    SELECT string_agg(quote_ident(a.attname), ',')
    INTO v_hidden
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = to_regclass('public.'||v_target.table_name)
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attname = ANY(v_target.hidden_columns);
    IF v_hidden IS NOT NULL THEN
      EXECUTE format('REVOKE SELECT (%s) ON public.%I FROM anon, authenticated', v_hidden, v_target.table_name);
    END IF;
    -- 좌표가 아닌 열은 로그인 사용자에게 그대로 읽게 한다(행은 기존 RLS 정책이 고른다).
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO authenticated', v_cols, v_target.table_name);
  END LOOP;
END $$;
