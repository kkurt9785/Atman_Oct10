-- 고리 2차 ① 새 공고 알림만 끄기(2026-12-22 설계: ~/Downloads/20261222_잇닿_고리1차.md 3-1)
-- 바로잡음: 설계 문서는 'profiles.notify_new_shifts' 라고 적었지만 실제 열은 public.worker_preferences.notify_new_shifts
--           (초기 스키마 20260603000000 217줄, 기본값 TRUE). 지금까지 아무 곳에서도 읽지 않았다.
-- 바뀌는 것: 공개 공고 수신자 RPC 가 notify_new_shifts = false 인 근무자를 뺀다. 행이 없으면 켬으로 본다(지금과 같음).
--   이 RPC 를 부르는 곳 = 새 공개 공고(lib/actions/shifts.ts)·결원 공고(vacancy)·인력 공백 대체·긴급 대체(operations)·시연(live-demo).
--   반복근무 요청(invited)·확정·출근·지급·사업장 채팅 알림은 이 RPC 를 거치지 않아 그대로 간다.
-- 근무자 본인이 값을 바꾸는 RPC set_my_new_shift_notify(boolean) 하나를 더한다.
-- 되돌림: supabase/rollback/20261223040000_새공고알림끄기_되돌림.sql

CREATE OR REPLACE FUNCTION public.get_shift_notification_recipients(p_shift_id uuid)
 RETURNS TABLE(auth_user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT DISTINCT w.auth_user_id
  FROM public.shifts s
  JOIN public.facilities f ON f.id = s.facility_id
  JOIN public.workers w
    ON s.required_role IN (w.role, 'any')
   AND (w.role IN ('rn', 'na', 'pharmacist') OR w.verification_status = 'approved')
   AND w.deleted_at IS NULL
   AND w.auth_user_id IS NOT NULL
  LEFT JOIN public.worker_preferences wp ON wp.worker_id = w.id
  JOIN public.worker_location_prefs pref ON pref.worker_id = w.auth_user_id
  CROSS JOIN LATERAL jsonb_array_elements(pref.locations) loc
  WHERE s.id = p_shift_id
    AND s.audience = 'public'
    AND f.is_active = true
    AND COALESCE(f.is_demo, false) = COALESCE(w.is_demo, false) -- 데모 워커는 데모 사업장만, 실제 워커는 실제 사업장만
    AND f.deleted_at IS NULL
    AND COALESCE(wp.notify_new_shifts, true) -- 근무자가 '새 공고 알림 받기'를 끈 경우만 뺀다(행 없음 = 켬)
    AND COALESCE(loc->>'lat', '') ~ '^-?[0-9]+([.][0-9]+)?$'
    AND COALESCE(loc->>'lng', '') ~ '^-?[0-9]+([.][0-9]+)?$'
    AND (loc->>'lat')::double precision BETWEEN -90 AND 90
    AND (loc->>'lng')::double precision BETWEEN -180 AND 180
    AND public.ST_DWithin(
      f.location,
      public.ST_SetSRID(public.ST_MakePoint(
        (loc->>'lng')::double precision,
        (loc->>'lat')::double precision
      ), 4326)::public.geography,
      LEAST(30000, GREATEST(1000, COALESCE((loc->>'radius_km')::double precision, 5) * 1000))
    );
$function$;

REVOKE ALL ON FUNCTION public.get_shift_notification_recipients(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shift_notification_recipients(uuid) TO service_role;

-- 근무자 본인 값만 바꾼다. 시연 계정은 여러 사람이 함께 쓰므로 저장하지 않는다(다른 방문자의 시연 알림이 꺼지지 않게).
CREATE OR REPLACE FUNCTION public.set_my_new_shift_notify(p_enabled boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_worker_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION '로그인이 필요해요.' USING ERRCODE = '42501';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION '켬 또는 끔을 골라 주세요.' USING ERRCODE = '22004';
  END IF;
  IF public.is_demo_account(auth.uid()) THEN
    RAISE EXCEPTION '시연에서는 알림 설정을 저장하지 않아요.' USING ERRCODE = '42501';
  END IF;

  SELECT w.id INTO v_worker_id
  FROM public.workers w
  WHERE w.auth_user_id = auth.uid() AND w.deleted_at IS NULL
  ORDER BY w.created_at
  LIMIT 1;
  IF v_worker_id IS NULL THEN
    RAISE EXCEPTION '근무자 정보를 찾지 못했어요.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.worker_preferences (worker_id, notify_new_shifts)
  VALUES (v_worker_id, p_enabled)
  ON CONFLICT (worker_id) DO UPDATE
    SET notify_new_shifts = EXCLUDED.notify_new_shifts, updated_at = now();
  RETURN p_enabled;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_my_new_shift_notify(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_new_shift_notify(boolean) TO authenticated, service_role;
