-- 고리 2차 ① 되돌림 — 마이그레이션 폴더 밖이라 `supabase db push` 가 적용하지 않는다. 실행은 사용자·배포 담당이 직접(SQL 편집기 또는 psql).
-- 대상: migrations/20261223040000_new_shift_notify_opt_out.sql
-- 앱도 함께: worker-web '새 공고 알림 받기' 토글이 set_my_new_shift_notify 를 부른다 — 이 SQL 만 되돌리면 토글 저장이 실패한다(알림 동작은 예전과 같아짐).
-- worker_preferences 의 값(근무자가 끈 기록)은 지우지 않는다. 예전 RPC 는 이 칸을 읽지 않으므로 되돌리면 모두 다시 받는다.
-- 수신자 RPC 본문은 610a41c(운영과 같음) 마이그레이션을 재생한 5090 사본의 pg_get_functiondef 그대로다.
-- 다시 올리려면: supabase migration repair --status reverted 20261223040000 --linked
BEGIN;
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
  JOIN public.worker_location_prefs pref ON pref.worker_id = w.auth_user_id
  CROSS JOIN LATERAL jsonb_array_elements(pref.locations) loc
  WHERE s.id = p_shift_id
    AND s.audience = 'public'
    AND f.is_active = true
    AND COALESCE(f.is_demo, false) = COALESCE(w.is_demo, false) -- 데모 워커는 데모 사업장만, 실제 워커는 실제 사업장만
    AND f.deleted_at IS NULL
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

DROP FUNCTION IF EXISTS public.set_my_new_shift_notify(boolean);
COMMIT;
