-- 근태 수정 이력에도 출퇴근 위·경도를 남기지 않는다(2026-12-20 QA E-03, H8 ①, 승-06 — 패치 13 검증 v3·v4 반려 고침).
--
-- 지금: staff_attendance_change_logs 는 사업장 권한이 있는 로그인 사용자에게 표 전체 SELECT 가 열려 있고,
--       correct_staff_attendance(20261209100000·20261209120000 판)·confirm_gig_attendance_terms(20261117150000)가
--       근태 행 전체를 to_jsonb 로 before_data·after_data 에 복사한다. 그래서 20261221130000 으로 원본 표의 좌표 열을
--       막아도 관리자가 이력 JSON 의 check_in_location·check_out_location 으로 좌표를 읽을 수 있고,
--       90일 좌표 지우기(apply_attendance_location_retention)도 이력 사본은 지우지 않는다.
-- 바뀐 뒤: 이력 JSON 두 칸에서 좌표 키 두 개를 뺀다.
--       · 새 이력: BEFORE INSERT/UPDATE 트리거가 어느 함수가 쓰든(앞으로 생길 함수 포함) 좌표 키를 지우고 저장한다.
--       · 기존 이력: 한 번 훑어 좌표 키만 지운다.
--       · 누가·언제·무슨 사유로·무엇(시각·휴게·상태·거리 등)을 바꿨는지는 그대로 남는다. 좌표 원본은 근태 표에만 남고
--         90일 뒤 기존 함수가 지운다(처리방침의 '좌표 90일' 과 맞춘다 — 이력 사본이 그보다 오래 남지 않게).
--       · 출퇴근 판정·수정 함수의 본문은 바꾸지 않는다(트리거가 저장 직전에 거른다).
-- 여러 번 돌려도 같은 결과다(함수는 CREATE OR REPLACE, 트리거는 지우고 다시 만들고, 지울 키가 없는 행은 건드리지 않는다).
-- 표가 없으면 건너뛴다.

CREATE OR REPLACE FUNCTION public.strip_attendance_change_log_coordinates()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.before_data IS NOT NULL AND jsonb_typeof(NEW.before_data) = 'object' THEN
    NEW.before_data := NEW.before_data - ARRAY['check_in_location','check_out_location']::text[];
  END IF;
  IF NEW.after_data IS NOT NULL AND jsonb_typeof(NEW.after_data) = 'object' THEN
    NEW.after_data := NEW.after_data - ARRAY['check_in_location','check_out_location']::text[];
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.strip_attendance_change_log_coordinates() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.staff_attendance_change_logs') IS NULL THEN
    RAISE NOTICE 'staff_attendance_change_logs 없음 — 건너뜀';
    RETURN;
  END IF;

  EXECUTE 'DROP TRIGGER IF EXISTS staff_attendance_change_logs_strip_coordinates ON public.staff_attendance_change_logs';
  EXECUTE 'CREATE TRIGGER staff_attendance_change_logs_strip_coordinates
             BEFORE INSERT OR UPDATE OF before_data, after_data ON public.staff_attendance_change_logs
             FOR EACH ROW EXECUTE FUNCTION public.strip_attendance_change_log_coordinates()';

  -- 기존 이력: 좌표 키가 든 행만 고친다(트리거도 같은 일을 하지만, 식을 직접 적어 트리거 없이도 맞게 한다).
  UPDATE public.staff_attendance_change_logs
  SET before_data = CASE WHEN jsonb_typeof(before_data) = 'object'
                         THEN before_data - ARRAY['check_in_location','check_out_location']::text[]
                         ELSE before_data END,
      after_data  = CASE WHEN jsonb_typeof(after_data) = 'object'
                         THEN after_data - ARRAY['check_in_location','check_out_location']::text[]
                         ELSE after_data END
  WHERE (jsonb_typeof(before_data) = 'object' AND before_data ?| ARRAY['check_in_location','check_out_location'])
     OR (jsonb_typeof(after_data) = 'object' AND after_data ?| ARRAY['check_in_location','check_out_location']);
END $$;
