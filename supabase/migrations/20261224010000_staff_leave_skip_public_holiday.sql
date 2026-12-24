-- 잇닿 공휴일 낀 연차는 공휴일을 차감하지 않는다 — 2026-12-24 사용자 "공휴일 낀 휴가는 차감하지 않게 해".
-- 지금  : 연차 기간에 공휴일이 끼면 그날도 연차로 차감하고 경고만 띄운다(20261223050000, 결정 전 임시).
-- 바뀐 뒤: 5인 이상(또는 인원 모름 = is_5plus true) 사업장은 공휴일을 연차·반차·반반차·시간차에서 뺀다.
--   - 여러 날 연차: 기간 안 공휴일은 건너뛰고 셈(잔여 차감·날짜별 기록·연차수당 모두 공휴일 없이).
--   - 하루짜리 연차·반차·반반차·시간차가 공휴일이면 신청·등록·승인을 막고 까닭을 알린다(쉬는 날이라 연차를 쓸 필요가 없음).
--   - 기간이 모두 공휴일·쉬는 날이면 '근무일이 없어요'로 막는다.
--   - 5인 미만 사업장은 공휴일이 법정 유급휴일이 아니어서(근로기준법 제55조②은 5인 이상 적용) 지금처럼 차감한다.
--   - 병가·기타(잔여 차감 없음, 무급)는 그대로.
-- 지키는 것: 이미 승인된 휴가(잔여를 뺀 행)는 소급하지 않는다(확정 급여·잔여가 움직이지 않게). 바로잡으려면 그 휴가를 취소하고 다시 등록.
--   대기(pending) 연차는 아직 잔여를 빼지 않았으므로 새 규칙으로 다시 계산한다(승인 때도 다시 계산함).
-- 공휴일 표: private.kr_public_holiday(2026~2027, 앱 표 apps/admin-web/lib/kr-holidays.ts 와 같음). 해마다 늘릴 것.
-- 되돌림: supabase/rollback/20261224010000_공휴일미차감_되돌림.sql (마이그레이션 폴더 밖).

-- ── 1. 공휴일 판정(한 곳) ──────────────────────────────────────────────────────────────
-- 그날이 그 직원 사업장에서 '연차를 쓰지 않는 공휴일'이면 공휴일 이름, 아니면 NULL.
CREATE OR REPLACE FUNCTION private.staff_leave_public_holiday(p_staff_id uuid, p_date date)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT private.kr_public_holiday(p_date)
  FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id
  WHERE s.id = p_staff_id AND f.is_5plus IS NOT FALSE;
$$;
REVOKE ALL ON FUNCTION private.staff_leave_public_holiday(uuid, date) FROM PUBLIC;

-- ── 2. 새 행 날짜별 기록: 여러 날 연차는 공휴일을 건너뜀 ─────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_leave_fill_days()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_weekdays smallint[];
  v_days jsonb := '[]'::jsonb;
  v_sum numeric := 0;
  v_base integer;
  v_m numeric;
  v_d date;
BEGIN
  IF TG_OP = 'UPDATE' AND coalesce(current_setting('app.leave_recalc', true), '') <> 'on' THEN
    -- 기록은 바꾸지 않는다(금액·잔여 기준이 승인 뒤에 움직이지 않게). 대기 신청을 승인할 때·마이그레이션의 대기 행 재계산만
    -- app.leave_recalc='on' 으로 새 산식 기록을 다시 쓴다.
    NEW.minutes_basis := OLD.minutes_basis;
    NEW.leave_days := OLD.leave_days;
    RETURN NEW;
  END IF;
  IF NEW.minutes_basis IS DISTINCT FROM 'contract' THEN
    NEW.leave_days := NULL;
    RETURN NEW;
  END IF;
  BEGIN
    SELECT s.work_weekdays INTO v_weekdays FROM public.facility_staff s WHERE s.id = NEW.staff_id;
    IF NEW.start_date = NEW.end_date THEN
      v_base := private.staff_leave_day_base(NEW.staff_id, NEW.start_date);
      v_m := CASE WHEN NEW.leave_type IN ('half_day','quarter_day','hourly') THEN NEW.requested_minutes ELSE v_base END;
      IF v_base > 0 THEN
        v_days := jsonb_build_array(jsonb_build_object('d', NEW.start_date, 'm', v_m, 'b', v_base));
        v_sum := v_m;
      END IF;
    ELSE
      FOR v_d IN SELECT g::date FROM generate_series(NEW.start_date, NEW.end_date, interval '1 day') g LOOP
        CONTINUE WHEN NOT (extract(isodow FROM v_d)::smallint = ANY (v_weekdays));
        -- 2026-12-24: 연차 기간의 공휴일(5인 이상)은 차감하지 않는다.
        CONTINUE WHEN NEW.leave_type = 'annual' AND private.staff_leave_public_holiday(NEW.staff_id, v_d) IS NOT NULL;
        v_base := private.staff_leave_day_base(NEW.staff_id, v_d);
        CONTINUE WHEN v_base <= 0;
        v_days := v_days || jsonb_build_object('d', v_d, 'm', v_base, 'b', v_base);
        v_sum := v_sum + v_base;
      END LOOP;
    END IF;
    -- 시연 사업장의 되살리기 함수는 종일 휴가를 480분으로 넣는다(야간 7시간 직원 등) — 시연 행만 계약 분으로 맞춘다.
    IF jsonb_array_length(v_days) > 0 AND v_sum <> NEW.requested_minutes AND NEW.leave_type IN ('annual','sick','other')
       AND EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = NEW.facility_id AND f.is_demo) THEN
      NEW.requested_minutes := v_sum;
    END IF;
    IF jsonb_array_length(v_days) = 0 OR v_sum <> NEW.requested_minutes
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_days) e WHERE (e->>'m')::numeric > (e->>'b')::numeric) THEN
      NEW.minutes_basis := NULL;
      NEW.leave_days := NULL;
    ELSE
      NEW.leave_days := v_days;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NEW.minutes_basis := NULL;
    NEW.leave_days := NULL;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.staff_leave_fill_days() FROM PUBLIC;

-- ── 3. 휴가 분 계산(신청·등록·승인이 부른다) ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.calculate_staff_leave_minutes(p_staff_id uuid, p_leave_type text, p_start_date date, p_end_date date, p_hourly_minutes integer DEFAULT NULL::integer)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_weekdays smallint[];
  v_base integer;
  v_total numeric := 0;
  v_d date;
  v_holiday text;
  v_skipped integer := 0;
BEGIN
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date
     OR extract(year from p_start_date) <> extract(year from p_end_date) THEN
    RAISE EXCEPTION '휴가는 같은 연도 안에서 올바른 날짜로 신청해 주세요.';
  END IF;
  IF p_leave_type NOT IN ('annual','half_day','quarter_day','hourly','sick','other') THEN
    RAISE EXCEPTION '휴가 유형을 확인해 주세요.';
  END IF;
  IF p_leave_type IN ('half_day','quarter_day','hourly') AND p_end_date <> p_start_date THEN
    RAISE EXCEPTION '부분 휴가는 하루만 신청할 수 있어요.';
  END IF;
  SELECT work_weekdays INTO v_weekdays FROM public.facility_staff WHERE id = p_staff_id;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾지 못했어요.'; END IF;
  IF NOT (extract(isodow from p_start_date)::smallint = ANY(v_weekdays))
     AND p_start_date = p_end_date THEN
    RAISE EXCEPTION '선택한 날짜는 이 직원의 근무요일이 아니에요.';
  END IF;
  IF p_start_date = p_end_date THEN
    -- 2026-12-24: 공휴일(5인 이상)은 쉬는 날이라 연차·반차·반반차·시간차를 쓰지 않는다.
    IF p_leave_type IN ('annual','half_day','quarter_day','hourly') THEN
      v_holiday := private.staff_leave_public_holiday(p_staff_id, p_start_date);
      IF v_holiday IS NOT NULL THEN
        RAISE EXCEPTION '%월 %일은 공휴일(%)이라 연차를 쓰지 않아도 돼요.',
          extract(month FROM p_start_date)::integer, extract(day FROM p_start_date)::integer, v_holiday;
      END IF;
    END IF;
    v_base := private.staff_leave_day_base(p_staff_id, p_start_date);
    IF v_base <= 0 THEN
      RAISE EXCEPTION '그날 계약 근무시간이 없어 휴가 시간을 정할 수 없어요. 직원 근무시간을 먼저 확인해 주세요.';
    END IF;
    IF p_leave_type = 'hourly' THEN
      IF p_hourly_minutes IS NULL OR p_hourly_minutes < 60 OR p_hourly_minutes > 420
         OR p_hourly_minutes % 60 <> 0 THEN
        RAISE EXCEPTION '시간차는 1시간 단위로 1~7시간까지 신청할 수 있어요.';
      END IF;
      IF p_hourly_minutes > v_base THEN
        RAISE EXCEPTION '시간차는 그날 근무시간(%)까지 신청할 수 있어요.',
          CASE WHEN v_base % 60 = 0 THEN (v_base / 60) || '시간' ELSE (v_base / 60) || '시간 ' || (v_base % 60) || '분' END;
      END IF;
    END IF;
    RETURN private.leave_part_minutes(p_leave_type, v_base, p_hourly_minutes);
  END IF;
  FOR v_d IN SELECT g::date FROM generate_series(p_start_date, p_end_date, interval '1 day') g LOOP
    CONTINUE WHEN NOT (extract(isodow FROM v_d)::smallint = ANY (v_weekdays));
    IF p_leave_type = 'annual' AND private.staff_leave_public_holiday(p_staff_id, v_d) IS NOT NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    v_base := private.staff_leave_day_base(p_staff_id, v_d);
    CONTINUE WHEN v_base <= 0;
    v_total := v_total + v_base;
  END LOOP;
  IF v_total <= 0 THEN
    IF v_skipped > 0 THEN RAISE EXCEPTION '선택 기간의 근무일이 모두 공휴일이라 연차를 쓰지 않아도 돼요.'; END IF;
    RAISE EXCEPTION '선택 기간에 근무일이 없어요.';
  END IF;
  RETURN v_total;
END;
$function$;
REVOKE ALL ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) TO authenticated, service_role;

-- ── 4. 대기 중인 여러 날 연차를 새 규칙으로 다시 계산 ───────────────────────────────────────
-- 대기 행은 아직 잔여를 빼지 않았다 → 바꿔도 잔여·확정 급여에 영향 없음. 못 바꾸는 행(기간이 모두 공휴일 등)은 그대로 두고 승인 때 까닭을 알린다.
-- 하루짜리 공휴일 대기 신청도 그대로 둔다(승인하면 까닭을 알리고 막음 → 반려로 정리).
DO $recalc$
DECLARE r record; v numeric; n integer := 0; k integer := 0; a integer := 0;
BEGIN
  PERFORM set_config('app.leave_recalc', 'on', true);
  FOR r IN
    SELECT l.* FROM public.staff_leave_requests l
    WHERE l.status = 'pending' AND l.leave_type = 'annual' AND l.start_date < l.end_date
      AND EXISTS (SELECT 1 FROM generate_series(l.start_date, l.end_date, interval '1 day') g
                  WHERE private.staff_leave_public_holiday(l.staff_id, g::date) IS NOT NULL)
    ORDER BY l.id FOR UPDATE
  LOOP
    BEGIN
      v := public.calculate_staff_leave_minutes(r.staff_id, r.leave_type, r.start_date, r.end_date, NULL);
      UPDATE public.staff_leave_requests SET requested_minutes = v, minutes_basis = 'contract' WHERE id = r.id;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      k := k + 1;
    END;
  END LOOP;
  PERFORM set_config('app.leave_recalc', '', true);
  -- 이미 승인된(소급 안 하는) 공휴일 포함 휴가 수 — 알림만.
  SELECT count(*) INTO a FROM public.staff_leave_requests l
  WHERE l.status = 'approved' AND l.leave_type IN ('annual','half_day','quarter_day','hourly')
    AND EXISTS (SELECT 1 FROM generate_series(l.start_date, l.end_date, interval '1 day') g
                JOIN public.facility_staff s ON s.id = l.staff_id
                WHERE extract(isodow FROM g)::smallint = ANY (s.work_weekdays)
                  AND private.staff_leave_public_holiday(l.staff_id, g::date) IS NOT NULL
                  AND (l.leave_days IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(l.leave_days) e WHERE (e->>'d')::date = g::date)));
  RAISE NOTICE '공휴일 미차감: 대기 연차 % 건 다시 계산(못 바꾼 % 건은 승인 때 안내) · 이미 승인된 공휴일 포함 휴가 % 건은 그대로(소급 안 함)', n, k, a;
END;
$recalc$;
