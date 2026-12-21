-- 출퇴근 인증 ATT-C (2026-12-20 사용자 "워커 인증 방식(GPS·QR·와이파이) — 같이 해봐", QA F-04·E-15)
--
-- ① 위치 없이 QR 로 통과(F-04)
--   지금: 'gps_qr' 사업장은 위치와 QR 을 둘 다 요구해, 위치 동의를 철회한(위치를 보내지 않는) 근무자는
--         현장 동적 QR 을 찍어도 GPS_ERROR 로 막힌다. 'gps' 사업장도 qr_fallback_enabled=false 면 막힌다.
--   바뀐 뒤: 위치 방식 사업장(gps·gps_qr·gps_or_qr)에서 위치가 아예 오지 않았고(v_point IS NULL)
--         그 사업장의 유효한 동적 QR(화면에서 60초마다 교체)을 찍었으면 QR_FALLBACK 으로 통과한다.
--         위치가 왔는데 반경 밖이면 지금처럼 판정한다(gps_qr 는 여전히 둘 다 필요). qr·network·admin 은 그대로.
-- ② 와이파이는 보조로만 — IP 바뀜 표시(network 단독 모드)
--   인증 기록에 요청 IP(client_ip)를 남기고, network 모드 사업장에서 이번 IP 가 그 사업장의 최근 성공 IP 와
--   다르면 review_reasons 에 'NETWORK_IP_CHANGED' 를 적는다(성공·실패 모두 — 실패면 사업장 공유기 IP 가 바뀐 신호).
-- ③ 의심 신호 표시(막지 않음) — 출퇴근 결과는 바꾸지 않고 사유 코드만 남긴다.
--   'SHARED_DEVICE'      같은 기기 표식(요청 헤더 x-itdot-device 의 sha256)으로 12시간 안에 다른 계정이 성공한 적 있음
--   'GPS_ACCURACY_ODD'   정확도가 0 이거나 상한의 90% 이상인 값이 이번 포함 최근 3번 연속
--   'IMPOSSIBLE_TRAVEL'  2시간 안의 직전 성공 위치에서 2km 넘게, 시속 180km 넘는 속도로 옮겨 옴
--   성공 기록이면 근태 행(staff_attendances·shift_attendances).review_reasons 에도 합쳐 적는다.
-- 좌표는 여전히 관리자에게 주지 않는다(패치 13 유지): review_reasons 열만 authenticated 에 SELECT 를 주고,
-- client_ip·device_hash 는 주지 않는다. 판정·사유 계산은 SECURITY DEFINER 안에서만 좌표를 쓴다.
-- 여러 번 돌려도 같은 결과다.

-- ---------------------------------------------------------------------------
-- 열
-- ---------------------------------------------------------------------------
ALTER TABLE public.attendance_auth_logs
  ADD COLUMN IF NOT EXISTS client_ip text,
  ADD COLUMN IF NOT EXISTS device_hash text,
  ADD COLUMN IF NOT EXISTS review_reasons text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.staff_attendances
  ADD COLUMN IF NOT EXISTS review_reasons text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.shift_attendances
  ADD COLUMN IF NOT EXISTS review_reasons text[] NOT NULL DEFAULT '{}'::text[];

COMMENT ON COLUMN public.attendance_auth_logs.review_reasons IS
  '확인 필요 사유 코드(막지 않음): NETWORK_IP_CHANGED·SHARED_DEVICE·GPS_ACCURACY_ODD·IMPOSSIBLE_TRAVEL';
COMMENT ON COLUMN public.staff_attendances.review_reasons IS '확인 필요 사유 코드(인증 기록에서 합침, 좌표 없음)';
COMMENT ON COLUMN public.shift_attendances.review_reasons IS '확인 필요 사유 코드(인증 기록에서 합침, 좌표 없음)';

-- 패치 13: 세 표는 열 단위 SELECT 라 새 열은 따로 준다. 사유 코드만 주고 IP·기기 표식은 주지 않는다.
GRANT SELECT (review_reasons) ON public.attendance_auth_logs TO authenticated;
GRANT SELECT (review_reasons) ON public.staff_attendances TO authenticated;
GRANT SELECT (review_reasons) ON public.shift_attendances TO authenticated;
REVOKE SELECT (client_ip, device_hash) ON public.attendance_auth_logs FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_attendance_auth_logs_user_created
  ON public.attendance_auth_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_auth_logs_device_created
  ON public.attendance_auth_logs(device_hash, created_at DESC) WHERE device_hash IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ②③ 인증 기록이 들어갈 때 사유를 계산한다(판정 결과는 바꾸지 않는다)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.attendance_auth_log_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_headers json;
  v_device text;
  v_mode text;
  v_max integer;
  v_reasons text[] := '{}'::text[];
  v_last_ip text;
  v_prev record;
  v_odd integer;
  v_meters double precision;
  v_seconds double precision;
BEGIN
  BEGIN
    v_headers := NULLIF(current_setting('request.headers', true), '')::json;
  EXCEPTION WHEN others THEN v_headers := NULL;
  END;
  IF NEW.client_ip IS NULL THEN NEW.client_ip := public.attendance_client_ip(); END IF;
  v_device := NULLIF(trim(COALESCE(v_headers->>'x-itdot-device', '')), '');
  -- 요청 본문으로 전달된 값은 신뢰하지 않고 항상 헤더에서 다시 계산한다.
  NEW.device_hash := CASE WHEN v_device IS NOT NULL
    THEN encode(extensions.digest(v_device, 'sha256'), 'hex') END;

  -- 사유 계산이 어떤 까닭으로 실패해도 출퇴근 기록은 그대로 들어가야 한다(막지 않음).
  BEGIN
  SELECT s.authentication_mode, s.max_gps_accuracy_meters INTO v_mode, v_max
  FROM public.facility_attendance_settings s WHERE s.facility_id = NEW.facility_id;
  v_mode := COALESCE(v_mode, 'gps');
  v_max := COALESCE(v_max, 80);

  -- ② network 단독 모드: 그 사업장의 최근 성공 IP 와 다르면
  IF v_mode = 'network' AND NEW.client_ip IS NOT NULL THEN
    SELECT l.client_ip INTO v_last_ip
    FROM public.attendance_auth_logs l
    WHERE l.facility_id = NEW.facility_id AND l.result = 'SUCCESS' AND l.client_ip IS NOT NULL
    ORDER BY l.created_at DESC LIMIT 1;
    IF v_last_ip IS NOT NULL AND v_last_ip <> NEW.client_ip THEN
      v_reasons := array_append(v_reasons, 'NETWORK_IP_CHANGED');
    END IF;
  END IF;

  -- ③-1 같은 기기 표식으로 여러 계정
  IF NEW.device_hash IS NOT NULL AND NEW.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.attendance_auth_logs l
    WHERE l.device_hash = NEW.device_hash AND l.result = 'SUCCESS'
      AND l.user_id IS NOT NULL AND l.user_id <> NEW.user_id
      AND l.created_at > now() - interval '12 hours'
  ) THEN
    v_reasons := array_append(v_reasons, 'SHARED_DEVICE');
  END IF;

  IF NEW.user_id IS NOT NULL AND NEW.gps_accuracy_meters IS NOT NULL THEN
    -- ③-2 정확도 비정상(0 또는 상한 근처)이 이번 포함 3번 연속
    IF NEW.gps_accuracy_meters <= 0 OR NEW.gps_accuracy_meters >= ceil(v_max * 0.9) THEN
      SELECT count(*) FILTER (WHERE x.acc <= 0 OR x.acc >= ceil(v_max * 0.9)) INTO v_odd
      FROM (
        SELECT l.gps_accuracy_meters AS acc FROM public.attendance_auth_logs l
        WHERE l.user_id = NEW.user_id AND l.gps_accuracy_meters IS NOT NULL
        ORDER BY l.created_at DESC LIMIT 2
      ) x;
      IF v_odd >= 2 THEN v_reasons := array_append(v_reasons, 'GPS_ACCURACY_ODD'); END IF;
    END IF;
  END IF;

  -- ③-3 짧은 시간 먼 거리 이동(직전 성공 위치 기준)
  IF NEW.user_id IS NOT NULL AND NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    SELECT l.latitude, l.longitude, l.created_at INTO v_prev
    FROM public.attendance_auth_logs l
    WHERE l.user_id = NEW.user_id AND l.result = 'SUCCESS'
      AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL
      AND l.created_at > now() - interval '2 hours'
    ORDER BY l.created_at DESC LIMIT 1;
    IF FOUND THEN
      v_meters := public.ST_Distance(
        public.ST_SetSRID(public.ST_MakePoint(v_prev.longitude, v_prev.latitude), 4326)::public.geography,
        public.ST_SetSRID(public.ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::public.geography);
      v_seconds := GREATEST(extract(epoch FROM (now() - v_prev.created_at)), 1);
      IF v_meters > 2000 AND v_meters / v_seconds > 50 THEN
        v_reasons := array_append(v_reasons, 'IMPOSSIBLE_TRAVEL');
      END IF;
    END IF;
  END IF;

  IF cardinality(v_reasons) > 0 THEN
    NEW.review_reasons := ARRAY(SELECT DISTINCT r FROM unnest(COALESCE(NEW.review_reasons, '{}') || v_reasons) r ORDER BY r);
    IF NEW.result = 'SUCCESS' THEN
      IF NEW.staff_attendance_id IS NOT NULL THEN
        UPDATE public.staff_attendances a
        SET review_reasons = ARRAY(SELECT DISTINCT r FROM unnest(a.review_reasons || v_reasons) r ORDER BY r)
        WHERE a.id = NEW.staff_attendance_id AND NOT (a.review_reasons @> v_reasons);
      END IF;
      IF NEW.shift_attendance_id IS NOT NULL THEN
        UPDATE public.shift_attendances a
        SET review_reasons = ARRAY(SELECT DISTINCT r FROM unnest(a.review_reasons || v_reasons) r ORDER BY r)
        WHERE a.id = NEW.shift_attendance_id AND NOT (a.review_reasons @> v_reasons);
      END IF;
    END IF;
  END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'attendance_auth_log_review 건너뜀 (SQLSTATE %)', SQLSTATE;
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.attendance_auth_log_review() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS attendance_auth_log_review ON public.attendance_auth_logs;
CREATE TRIGGER attendance_auth_log_review
  BEFORE INSERT ON public.attendance_auth_logs
  FOR EACH ROW EXECUTE FUNCTION public.attendance_auth_log_review();

-- ---------------------------------------------------------------------------
-- ① 판정 함수: 위치가 없고 유효한 동적 QR 이면 통과 (본문은 여러 번 런타임 패치돼 있어 문자열 삽입으로 고친다)
-- ---------------------------------------------------------------------------
DO $qr_path$
DECLARE
  fn regprocedure := to_regprocedure(
    'public.record_unified_attendance_v2(text,uuid,text,double precision,double precision,double precision,text,uuid,date,integer,text)');
  def text;
  needle text := $old$  IF v_setting.authentication_mode='network' THEN$old$;
  -- 인증 방식 판정만 교체한다. 뒤의 계약 기간·근무요일(NOT_SCHEDULED)과 시간 창 판정은 그대로 둔다.
  replacement text := $add$  -- 위치가 없는 근무자의 현장 동적 QR (ATT-R ①, F-04)
  IF v_setting.authentication_mode IN ('gps','gps_qr','gps_or_qr')
     AND p_lat IS NULL AND p_lng IS NULL AND v_point IS NULL AND v_qr_valid THEN
    v_method:='QR_FALLBACK';
  ELSIF v_setting.authentication_mode='network' THEN$add$;
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'record_unified_attendance_v2 not found'; END IF;
  def := pg_get_functiondef(fn);
  IF position(replacement in def) > 0 THEN RETURN; END IF;
  IF position('ATT-C ①' in def) > 0 THEN
    RAISE EXCEPTION '이전 ATT-C가 남아 있습니다. 3차 바탕을 확인해 주세요';
  END IF;
  IF (length(def) - length(replace(def, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION '인증 방식 판정 위치를 하나로 찾지 못했습니다 — record_unified_attendance_v2 본문이 예상과 다릅니다';
  END IF;
  EXECUTE replace(def, needle, replacement);
END;
$qr_path$;

DO $verify$
DECLARE
  def text := pg_get_functiondef(to_regprocedure(
    'public.record_unified_attendance_v2(text,uuid,text,double precision,double precision,double precision,text,uuid,date,integer,text)'));
BEGIN
  IF position('ATT-R ①' in def) = 0 THEN RAISE EXCEPTION 'QR 대체 길 반영 실패'; END IF;
  IF has_column_privilege('authenticated', 'public.attendance_auth_logs', 'latitude', 'SELECT') THEN
    RAISE EXCEPTION '좌표 열이 authenticated 에 열려 있음 — 20261221130000 이 먼저 돌아야 한다';
  END IF;
  IF has_column_privilege('authenticated', 'public.attendance_auth_logs', 'client_ip', 'SELECT')
    OR has_column_privilege('authenticated', 'public.attendance_auth_logs', 'device_hash', 'SELECT')
    OR has_column_privilege('anon', 'public.attendance_auth_logs', 'client_ip', 'SELECT')
    OR has_column_privilege('anon', 'public.attendance_auth_logs', 'device_hash', 'SELECT') THEN
    RAISE EXCEPTION 'IP 또는 기기 표식 열이 공개되어 있음';
  END IF;
END;
$verify$;
