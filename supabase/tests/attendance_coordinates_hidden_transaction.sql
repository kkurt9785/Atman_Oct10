-- 패치 13(E-03, H8 ①, 승-06): 사업장 관리자는 출퇴근 위·경도를 못 읽고, 거리·판정은 그대로인지 본다.
-- 빈 DB 에서 돈다: 필요한 표만 작게 만들고, 아래 표시 줄(APPLY_MIGRATION) 두 곳에
-- supabase/migrations/20261221130000_attendance_coordinates_hidden_from_admin.sql 과
-- supabase/migrations/20261221131000_attendance_change_log_coordinates_removed.sql 을 차례로 넣어(두 번) 돌린다.
-- 근태 수정 이력(staff_attendance_change_logs)은 마이그레이션 앞에 1건, 뒤에 2건(직원 정정·단기 기준 확인 모양)을 만든다.
-- 모든 것은 ROLLBACK 된다. 운영 자료를 쓰지 않는다. 좌표 열 형식(geography)은 권한과 무관해 text 로 둔다.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS qa_coord;
GRANT USAGE ON SCHEMA qa_coord, public TO anon, authenticated;
CREATE FUNCTION qa_coord.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('qa.uid', true), '')::uuid
$$;
GRANT EXECUTE ON FUNCTION qa_coord.uid() TO anon, authenticated;

CREATE TABLE public.attendance_auth_logs(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, facility_id uuid NOT NULL,
  action text NOT NULL, authentication_method text NOT NULL, latitude double precision, longitude double precision,
  gps_accuracy_meters integer, distance_meters integer, result text NOT NULL, failure_reason text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.staff_attendances(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid NOT NULL, staff_id uuid, work_date date,
  check_in_at timestamptz, check_in_location text, check_out_location text, check_in_distance_m integer,
  break_minutes integer NOT NULL DEFAULT 0);
CREATE TABLE public.shift_attendances(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), worker_id uuid, facility_id uuid NOT NULL,
  check_in_at timestamptz, check_in_location text, check_out_location text, check_in_distance_m integer);
-- 근태 수정 이력(20260728100000 과 같은 모양: 사업장 권한이 있으면 표 전체 SELECT, 쓰기는 함수만)
CREATE TABLE public.staff_attendance_change_logs(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid NOT NULL, attendance_id uuid NOT NULL,
  changed_by uuid, action text NOT NULL, reason text NOT NULL, before_data jsonb, after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp());
-- Supabase 기본처럼 표 전체 SELECT 를 연다(지금 상태)
GRANT SELECT ON public.attendance_auth_logs, public.staff_attendances, public.shift_attendances TO anon, authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.staff_attendance_change_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.staff_attendance_change_logs TO authenticated;
ALTER TABLE public.staff_attendance_change_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY qa_admin_read ON public.staff_attendance_change_logs FOR SELECT
  USING (qa_coord.uid()='10000000-0000-4000-8000-000000000001' AND facility_id='20000000-0000-4000-8000-000000000001');
ALTER TABLE public.attendance_auth_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_attendances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_attendances ENABLE ROW LEVEL SECURITY;
-- 관리자(1000…0001)는 사업장 2000…0001 의 행을, 근무자(1000…0002)는 자기 행을 본다(실제 정책과 같은 모양)
CREATE POLICY qa_admin_read ON public.attendance_auth_logs FOR SELECT
  USING (qa_coord.uid()='10000000-0000-4000-8000-000000000001' AND facility_id='20000000-0000-4000-8000-000000000001');
CREATE POLICY qa_worker_read ON public.attendance_auth_logs FOR SELECT USING (user_id=qa_coord.uid());
CREATE POLICY qa_admin_read ON public.staff_attendances FOR SELECT
  USING (qa_coord.uid()='10000000-0000-4000-8000-000000000001' AND facility_id='20000000-0000-4000-8000-000000000001');
CREATE POLICY qa_admin_read ON public.shift_attendances FOR SELECT
  USING (qa_coord.uid()='10000000-0000-4000-8000-000000000001' AND facility_id='20000000-0000-4000-8000-000000000001');

-- 출퇴근 판정 함수 모양(실제 함수도 SECURITY DEFINER): 좌표를 받아 거리를 재고 반경 안이면 성공으로 남긴다
CREATE FUNCTION qa_coord.check_in(p_lat double precision, p_lng double precision) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_distance integer; v_result text;
BEGIN
  -- 사업장 기준점 37.2636,127.0286 에서 거리(m, 가까운 거리 근사)
  v_distance := round(sqrt(power((p_lat-37.2636)*111320,2)+power((p_lng-127.0286)*111320*cos(radians(37.2636)),2)));
  v_result := CASE WHEN v_distance<=30 THEN 'SUCCESS' ELSE 'FAIL' END;
  INSERT INTO public.attendance_auth_logs(user_id,facility_id,action,authentication_method,latitude,longitude,distance_meters,result,failure_reason)
  VALUES (qa_coord.uid(),'20000000-0000-4000-8000-000000000001','check_in','GPS',p_lat,p_lng,v_distance,v_result,
          CASE WHEN v_result='FAIL' THEN 'OUT_OF_RANGE' END);
  INSERT INTO public.staff_attendances(facility_id,staff_id,work_date,check_in_at,check_in_location,check_in_distance_m)
  VALUES ('20000000-0000-4000-8000-000000000001',qa_coord.uid(),current_date,now(),format('POINT(%s %s)',p_lng,p_lat),v_distance);
  INSERT INTO public.shift_attendances(worker_id,facility_id,check_in_at,check_in_location,check_in_distance_m)
  VALUES (qa_coord.uid(),'20000000-0000-4000-8000-000000000001',now(),format('POINT(%s %s)',p_lng,p_lat),v_distance);
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION qa_coord.check_in(double precision,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qa_coord.check_in(double precision,double precision) TO authenticated;

-- 근태 정정 함수 모양(correct_staff_attendance 20261209100000 판과 같이 행 전체를 to_jsonb 로 이력에 복사, SECURITY DEFINER)
CREATE FUNCTION qa_coord.correct(p_attendance_id uuid, p_break integer, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before public.staff_attendances; v_after public.staff_attendances;
BEGIN
  SELECT * INTO v_before FROM public.staff_attendances WHERE id=p_attendance_id FOR UPDATE;
  UPDATE public.staff_attendances SET break_minutes=p_break WHERE id=p_attendance_id RETURNING * INTO v_after;
  INSERT INTO public.staff_attendance_change_logs(facility_id,attendance_id,changed_by,action,reason,before_data,after_data)
  VALUES(v_before.facility_id,p_attendance_id,qa_coord.uid(),'correct',p_reason,to_jsonb(v_before),to_jsonb(v_after));
END $$;
-- 단기 급여 기준 확인 모양(confirm_gig_attendance_terms 20261117150000: to_jsonb(a),to_jsonb(b))
CREATE FUNCTION qa_coord.confirm_terms(p_attendance_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.staff_attendances; b public.staff_attendances;
BEGIN
  SELECT * INTO a FROM public.staff_attendances WHERE id=p_attendance_id;
  b := a;  -- 기준 확인 본문(급여 기준 칸 채우기)은 권한과 무관해 줄이고, 복사 방식만 같게 둔다
  INSERT INTO public.staff_attendance_change_logs(facility_id,attendance_id,changed_by,action,reason,before_data,after_data)
  VALUES(a.facility_id,a.id,qa_coord.uid(),'correct','단기 급여 기준 확인',to_jsonb(a),to_jsonb(b));
END $$;
REVOKE ALL ON FUNCTION qa_coord.correct(uuid,integer,text), qa_coord.confirm_terms(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qa_coord.correct(uuid,integer,text), qa_coord.confirm_terms(uuid) TO authenticated;

-- 마이그레이션 앞: 좌표가 든 근태 1건과, 관리자가 고친 이력 1건(지금처럼 좌표가 JSON 에 복사됨)
INSERT INTO public.staff_attendances(id,facility_id,staff_id,work_date,check_in_at,check_in_location,check_out_location,check_in_distance_m)
VALUES ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',
        current_date-1,now()-interval '1 day','POINT(127.11111 37.11111)','POINT(127.22222 37.22222)',12);
SET LOCAL qa.uid='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT qa_coord.correct('30000000-0000-4000-8000-000000000001',30,'휴게 30분 정정(적용 전)');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.staff_attendance_change_logs WHERE before_data ? 'check_in_location' AND after_data ? 'check_out_location')<>1 THEN
    RAISE EXCEPTION '시험 준비 실패: 적용 전 이력에 좌표 사본이 없음';
  END IF;
END $$;

-- APPLY_MIGRATION
-- APPLY_MIGRATION

-- ① 권한: 좌표 열만 닫히고 나머지는 열림, anon 은 표 SELECT 없음
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.attendance_auth_logs','latitude',false),('public.attendance_auth_logs','longitude',false),
    ('public.attendance_auth_logs','distance_meters',true),('public.attendance_auth_logs','gps_accuracy_meters',true),
    ('public.attendance_auth_logs','facility_id',true),('public.attendance_auth_logs','id',true),
    ('public.staff_attendances','check_in_location',false),('public.staff_attendances','check_out_location',false),
    ('public.staff_attendances','check_in_distance_m',true),
    ('public.shift_attendances','check_in_location',false),('public.shift_attendances','check_out_location',false),
    ('public.shift_attendances','check_in_distance_m',true)) AS t(tbl,col,expected)
  LOOP
    IF has_column_privilege('authenticated',r.tbl,r.col,'SELECT')<>r.expected THEN
      RAISE EXCEPTION 'authenticated %.% SELECT 권한이 % 가 아님',r.tbl,r.col,r.expected;
    END IF;
    IF has_column_privilege('anon',r.tbl,r.col,'SELECT') THEN
      RAISE EXCEPTION 'anon 이 %.% 를 읽을 수 있음',r.tbl,r.col;
    END IF;
  END LOOP;
END $$;

-- ② 근무자가 출근(판정 함수)하면 거리 계산·좌표 저장은 그대로 된다
SET LOCAL qa.uid='10000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF qa_coord.check_in(37.2637,127.0287)<>'SUCCESS' THEN RAISE EXCEPTION '반경 안 출근이 성공이 아님'; END IF;
  IF qa_coord.check_in(37.2700,127.0286)<>'FAIL' THEN RAISE EXCEPTION '반경 밖 출근이 실패가 아님'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.attendance_auth_logs WHERE latitude IS NOT NULL AND distance_meters IS NOT NULL)<>2 THEN
    RAISE EXCEPTION '판정 기록에 좌표·거리가 저장되지 않음';
  END IF;
  IF (SELECT distance_meters FROM public.attendance_auth_logs WHERE result='FAIL')<700 THEN
    RAISE EXCEPTION '반경 밖 거리 계산이 틀림';
  END IF;
END $$;

-- ③ 관리자 로그인: 거리·결과는 읽히고, 좌표 열과 * 는 권한 오류
SET LOCAL qa.uid='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
DECLARE n integer; q text;
BEGIN
  SELECT count(*) INTO n FROM (SELECT id,distance_meters,gps_accuracy_meters,result,failure_reason FROM public.attendance_auth_logs) x;
  IF n<>2 THEN RAISE EXCEPTION '관리자가 거리·결과 행을 못 읽음(%)',n; END IF;
  SELECT count(*) INTO n FROM (SELECT id,check_in_distance_m FROM public.staff_attendances) x;
  IF n<>3 THEN RAISE EXCEPTION '관리자가 직원 근태 거리를 못 읽음(%)',n; END IF;
  FOREACH q IN ARRAY ARRAY[
    'SELECT latitude FROM public.attendance_auth_logs','SELECT longitude FROM public.attendance_auth_logs',
    'SELECT * FROM public.attendance_auth_logs','SELECT check_in_location FROM public.staff_attendances',
    'SELECT check_out_location FROM public.shift_attendances','SELECT * FROM public.shift_attendances']
  LOOP
    BEGIN
      EXECUTE q;
      RAISE EXCEPTION 'expected failure did not happen: %',q;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
RESET ROLE;

-- ④ 실시간 알림: Realtime 은 받는 역할(authenticated)의 열 권한으로 실을 열을 고른다 — 같은 기준으로 행을 걸러 본다
DO $$
DECLARE payload jsonb;
BEGIN
  SELECT jsonb_object_agg(e.key,e.value) INTO payload
  FROM public.attendance_auth_logs l, jsonb_each(to_jsonb(l)) e
  WHERE l.result='FAIL' AND has_column_privilege('authenticated','public.attendance_auth_logs',e.key,'SELECT');
  IF payload ? 'latitude' OR payload ? 'longitude' THEN RAISE EXCEPTION '실시간 알림에 좌표가 실림: %',payload; END IF;
  IF NOT (payload ? 'distance_meters' AND payload ? 'failure_reason' AND payload ? 'action') THEN
    RAISE EXCEPTION '실시간 알림에 거리·판정이 빠짐: %',payload;
  END IF;
END $$;

-- ⑤ 근태 수정 이력: 적용 뒤에도 정정·기준 확인을 하고, 관리자·무관한 사용자로 읽어 본다
SET LOCAL qa.uid='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT qa_coord.correct('30000000-0000-4000-8000-000000000001',35,'휴게 35분 정정(적용 뒤)');
SELECT qa_coord.confirm_terms('30000000-0000-4000-8000-000000000001');
DO $$
DECLARE n integer; r record;
BEGIN
  SELECT count(*) INTO n FROM public.staff_attendance_change_logs;
  IF n<>3 THEN RAISE EXCEPTION '관리자가 이력 3건(적용 전 1·뒤 2)을 못 읽음(%)',n; END IF;
  FOR r IN SELECT * FROM public.staff_attendance_change_logs LOOP
    IF r.before_data ?| ARRAY['check_in_location','check_out_location'] OR r.after_data ?| ARRAY['check_in_location','check_out_location']
       OR r.before_data::text LIKE '%127.11111%' OR r.after_data::text LIKE '%127.22222%' OR r.before_data::text LIKE '%127.22222%' OR r.after_data::text LIKE '%127.11111%' THEN
      RAISE EXCEPTION '관리자가 이력 JSON 에서 좌표를 읽음: % / %',r.before_data,r.after_data;
    END IF;
    -- 좌표가 아닌 감사 정보는 그대로
    IF r.changed_by IS NULL OR r.reason IS NULL OR NOT (r.before_data ? 'break_minutes' AND r.after_data ? 'check_in_distance_m'
       AND r.after_data ? 'check_in_at' AND r.before_data ? 'id') THEN
      RAISE EXCEPTION '이력의 좌표 아닌 정보가 빠짐: % / %',r.before_data,r.after_data;
    END IF;
  END LOOP;
  IF (SELECT (before_data->>'break_minutes')::int*100+(after_data->>'break_minutes')::int FROM public.staff_attendance_change_logs WHERE reason='휴게 30분 정정(적용 전)')<>30
     OR (SELECT (before_data->>'break_minutes')::int*100+(after_data->>'break_minutes')::int FROM public.staff_attendance_change_logs WHERE reason='휴게 35분 정정(적용 뒤)')<>3035
     OR (SELECT (after_data->>'check_in_distance_m')::int FROM public.staff_attendance_change_logs WHERE reason='단기 급여 기준 확인')<>12 THEN
    RAISE EXCEPTION '이력의 변경 전·후 값(휴게·거리)이 바뀜';
  END IF;
END $$;
RESET ROLE;
-- 사업장 권한이 없는 로그인은 이력 0건
SET LOCAL qa.uid='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.staff_attendance_change_logs)<>0 THEN RAISE EXCEPTION '무관한 사용자가 이력을 읽음'; END IF;
END $$;
RESET ROLE;
-- 원본 근태 표에는 좌표가 그대로 남아 있다(90일 지우기 전까지 — 판정·보관 동작 그대로)
DO $$ BEGIN
  IF (SELECT check_in_location FROM public.staff_attendances WHERE id='30000000-0000-4000-8000-000000000001') IS DISTINCT FROM 'POINT(127.11111 37.11111)' THEN
    RAISE EXCEPTION '원본 근태 좌표가 바뀜';
  END IF;
END $$;

SELECT 'PASS attendance_coordinates_hidden' AS result;
ROLLBACK;
