-- 20261224010000_staff_leave_skip_public_holiday.sql 되돌림 — 마이그레이션 폴더 밖(db push 가 적용하지 않음). 사용자가 SQL 편집기·psql 로 한 번에 실행.
-- 두 함수를 20261223050000 정의로 되돌리고 판정 함수를 지운다(본문은 그 마이그레이션에서 그대로 옮김).
-- 주의: 올린 동안 공휴일을 빼고 승인·기록한 휴가 행은 그대로 남는다(잔여·확정 급여를 움직이지 않음). 다시 계산된 대기 연차도 그대로 — 승인 때 옛 산식으로 다시 계산된다.
BEGIN;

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
    -- 기록은 바꾸지 않는다(금액·잔여 기준이 승인 뒤에 움직이지 않게). 대기 신청을 승인할 때·이 마이그레이션의 대기 행 재계산만
    -- app.leave_recalc='on' 으로 새 산식 기록을 다시 쓴다(아래 3b·decide_staff_leave_request).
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

CREATE OR REPLACE FUNCTION public.calculate_staff_leave_minutes(p_staff_id uuid, p_leave_type text, p_start_date date, p_end_date date, p_hourly_minutes integer DEFAULT NULL::integer)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_weekdays smallint[];
  v_base integer;
  v_total numeric := 0;
  v_d date;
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
    v_base := private.staff_leave_day_base(p_staff_id, v_d);
    CONTINUE WHEN v_base <= 0;
    v_total := v_total + v_base;
  END LOOP;
  IF v_total <= 0 THEN RAISE EXCEPTION '선택 기간에 근무일이 없어요.'; END IF;
  RETURN v_total;
END;
$function$;
REVOKE ALL ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) TO authenticated, service_role;

DROP FUNCTION IF EXISTS private.staff_leave_public_holiday(uuid, date);

COMMIT;
