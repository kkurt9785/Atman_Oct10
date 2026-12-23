-- 잇닿 돈 P0 ③-A 연차수당(유급휴가 사용일 임금) — 결정 카드 1B·2B·3A + 6절(부여를 시간으로). 2026-12-23 사용자 "추천안대로 진행하되 현행 근로기준법도 확인하면서 적용".
-- 근거: ~/Downloads/20261222_잇닿_연차수당_결정카드.md, 법 확인 scratchpad leavepay/LAW.md, 교차 검산 leavepay/XCHECK.md(기대값·함정).
-- 법 조항은 항 번호를 적지 않는다(2027-06-10 근로기준법 연차 조항의 항 번호가 바뀜). '근로기준법 연차 조항', '시행령 별표2(단시간근로자)'로만 적는다.
--
-- 바꾸는 것
--   1. 휴가 분 = 그날 계약 근무 분(휴게 뺌, 하루 상한까지). 반차 = 그날의 1/2, 반반차 = 1/4, 시간차 = 신청 분(그날 계약 분까지).
--      소수 분(390분 날 반반차 97.5분)을 그대로 두려고 휴가 분·잔여 칸을 numeric 으로 바꾼다. 값은 소수 둘째 자리까지, 끝의 0 은 떼어 저장한다
--      (trim_scale — 정수 값은 지금처럼 '480' 으로 보인다. 글자로 비교·표시하는 곳이 '480.00' 으로 바뀌지 않게).
--   2. 새 휴가 행은 승인·신청 때 날짜별 휴가 분(leave_days)을 기록한다(minutes_basis='contract'). 금액은 이 기록으로 낸다 —
--      나중에 계약 시간이 바뀌어도 잔여 차감과 금액이 어긋나지 않는다. 옛 행(minutes_basis NULL, 480 고정)은 새 산식을 소급하지 않는다(0원·표시만).
--   3. 연차 부여: 일수 입력은 '통상근로자 기준 일수'로 보고 시행령 별표2 비례(주 소정 ÷ 40시간 × 8시간, 1시간 미만은 1시간)로 시간에 바꿔 저장.
--      시간 입력 RPC(set_staff_leave_grant_minutes)를 새로 둔다.
--   4. private.staff_month_calc v2(calc_version 2): 승인 유급휴가(연차·반차·반반차·시간차)를 날짜별로 그날 단가로 셈.
--      시급 = 분 × 그날 시급 ÷ 60, 일급 = 그날 일급 × 휴가 분 ÷ 그날 휴가 기준 분(min(계약 분, 하루 상한)), 월급 = 0(이미 월급에 들어 있음).
--      원 미만은 직원·월 합계에서 한 번만 반올림(기존 규칙). 병가·기타 = 무급(분만 표시). 휴가 행은 토큰 재료에 들어가 승인·취소되면 STALE.
--      같은 날 근무·다른 휴가와 합쳐 그날 휴가 기준 분을 넘으면 넘는 휴가 분은 금액에서 빼고 경고(leave_warnings).
--      휴가일 시급이 그해 최저시급보다 낮으면 경고(leave_warnings.below_minimum — 근태 없는 달은 근태 검사가 못 잡음).
--      5인 이상(또는 모름) 사업장의 휴가일이 공휴일이면 경고(leave_warnings.public_holiday). 둘 다 경고만, 계산 불변.
--   6. 근무자 본인 급여 목록(my_staff_month_pay) 행에 사업장 5인 여부(facility_is_5plus) — 5인 미만 문구용.
--   5. 승인 잠금 순서: 월 → 직원 → 지급 → 근태 → 휴가(새).
-- 지키는 것: 확정(approved·exported·paid) 행은 저장값 그대로. v1 로 확정된 달은 휴가 금액을 '확정 뒤 차액'으로 보이지 않고 leave_not_in_frozen 으로 따로 알린다.
-- 되돌림: supabase/rollback/20261223050000_연차수당_되돌림.sql (마이그레이션 폴더 밖).

-- ── 0. 정책 자리(한 곳) ───────────────────────────────────────────────────────────────
-- 하루 상한: 소정근로시간 상한(성인 1일 8시간). 15~17세는 1일 7시간(420분) — facility_staff 에 연소자 표시가 생기면 여기서 420 을 돌려준다.
CREATE OR REPLACE FUNCTION private.staff_daily_cap_minutes(p_staff_id uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT 480;
$$;
-- 부여 시간 끝수: 시행령 별표2 "1시간 미만은 1시간으로 본다". 기본 켬. 1개월 개근분(예 4.8시간)에도 올리는지는 노무사 확인 항목.
CREATE OR REPLACE FUNCTION private.leave_grant_round_up_hours()
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT true;
$$;
CREATE OR REPLACE FUNCTION private.leave_grant_minutes_rounded(p_minutes numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_minutes IS NULL THEN NULL
              WHEN private.leave_grant_round_up_hours() THEN trim_scale(ceil(p_minutes / 60) * 60)
              ELSE trim_scale(round(p_minutes, 2)) END;
$$;

-- ── 0b. 공휴일 표(경고 전용, 2026~2027) ────────────────────────────────────────────────
-- 관공서의 공휴일(일요일 제외)·대체공휴일·선거일. 5인 이상 사업장은 유급휴일이라 연차 기간에서 뺄지 사업장이 확인해야 한다.
-- 이번 판은 경고만 하고 차감·금액은 바꾸지 않는다(사용자 결정 전). 해마다 늘릴 것. 앱 표 apps/admin-web/lib/kr-holidays.ts 와 같게(시험이 비교).
-- [확인 필요] 2026년 이후 새로 지정·재지정된 공휴일(임시공휴일 등)은 고시를 보고 더할 것.
CREATE OR REPLACE FUNCTION private.kr_public_holiday(p_date date)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT h.name FROM (VALUES
    ('2026-01-01', '신정'),
    ('2026-02-16', '설날 연휴'),
    ('2026-02-17', '설날'),
    ('2026-02-18', '설날 연휴'),
    ('2026-03-01', '삼일절'),
    ('2026-03-02', '대체공휴일'),
    ('2026-05-05', '어린이날'),
    ('2026-05-24', '부처님오신날'),
    ('2026-05-25', '대체공휴일'),
    ('2026-06-03', '지방선거'),
    ('2026-06-06', '현충일'),
    ('2026-08-15', '광복절'),
    ('2026-08-17', '대체공휴일'),
    ('2026-09-24', '추석 연휴'),
    ('2026-09-25', '추석'),
    ('2026-09-26', '추석 연휴'),
    ('2026-10-03', '개천절'),
    ('2026-10-05', '대체공휴일'),
    ('2026-10-09', '한글날'),
    ('2026-12-25', '성탄절'),
    ('2027-01-01', '신정'),
    ('2027-02-05', '설날 연휴'),
    ('2027-02-06', '설날'),
    ('2027-02-07', '설날 연휴'),
    ('2027-02-08', '대체공휴일'),
    ('2027-03-01', '삼일절'),
    ('2027-05-05', '어린이날'),
    ('2027-05-13', '부처님오신날'),
    ('2027-06-06', '현충일'),
    ('2027-08-15', '광복절'),
    ('2027-08-16', '대체공휴일'),
    ('2027-09-14', '추석 연휴'),
    ('2027-09-15', '추석'),
    ('2027-09-16', '추석 연휴'),
    ('2027-10-03', '개천절'),
    ('2027-10-04', '대체공휴일'),
    ('2027-10-09', '한글날'),
    ('2027-10-11', '대체공휴일'),
    ('2027-12-25', '성탄절'),
    ('2027-12-27', '대체공휴일')
  ) AS h(day, name) WHERE h.day::date = p_date;
$$;
REVOKE ALL ON FUNCTION private.kr_public_holiday(date) FROM PUBLIC;

-- ── 1. 그날 계약 분·휴가 기준 분 ─────────────────────────────────────────────────────────
-- 그날 시작·끝 = 요일별 시간(weekday_hours)이 있으면 그것, 없으면 기본 시간. 끝 ≤ 시작이면 다음 날 끝(야간).
-- 휴게는 직원의 default_break_minutes 를 그날에도 뺀다(계약서 화면 weeklyScheduledMinutes 와 같은 기준).
CREATE OR REPLACE FUNCTION private.staff_contract_minutes_on(p_staff_id uuid, p_date date)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT greatest(0, (CASE WHEN e <= st THEN 1440 ELSE 0 END
                      + (extract(hour FROM e) * 60 + extract(minute FROM e))::integer
                      - (extract(hour FROM st) * 60 + extract(minute FROM st))::integer)
                     - coalesce(b, 0))
  FROM (SELECT public.staff_start_time_on(s.default_start_time, s.weekday_hours, p_date) AS st,
               public.staff_end_time_on(s.default_end_time, s.weekday_hours, p_date) AS e,
               s.default_break_minutes AS b
          FROM public.facility_staff s WHERE s.id = p_staff_id) x;
$$;
-- 휴가 기준 분 = min(그날 계약 분, 하루 상한). 연차 1일의 분이자 일급 분모(12시간 교대 일급도 연차 1일 = 그날 일급).
CREATE OR REPLACE FUNCTION private.staff_leave_day_base(p_staff_id uuid, p_date date)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT least(coalesce(private.staff_contract_minutes_on(p_staff_id, p_date), 0), private.staff_daily_cap_minutes(p_staff_id));
$$;
-- 부분 휴가 분(한 곳). 반차 = 그날의 1/2, 반반차 = 1/4 — 소수 분은 버리지 않는다.
-- [2027-06-10 전에 다시 맞출 것] 분할(반일) 청구가 법정화되면 시행령 확정 문구의 '반일' 정의(입법예고 요약: 반일 4시간)로 이 함수를 맞춘다.
CREATE OR REPLACE FUNCTION private.leave_part_minutes(p_leave_type text, p_day_base integer, p_hourly_minutes numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_leave_type
    WHEN 'half_day' THEN trim_scale(round(p_day_base::numeric / 2, 2))
    WHEN 'quarter_day' THEN trim_scale(round(p_day_base::numeric / 4, 2))
    WHEN 'hourly' THEN trim_scale(p_hourly_minutes)
    ELSE p_day_base::numeric END;
$$;
-- 주 소정 분(별표2 비례용): 근무요일마다 휴가 기준 분의 합, 40시간(2400분)까지. 기준 주 = 2024-01-01(월)부터 7일.
CREATE OR REPLACE FUNCTION private.staff_weekly_contract_minutes(p_staff_id uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT least(2400, coalesce(sum(private.staff_leave_day_base(p_staff_id, (date '2024-01-01' + (d - 1)))), 0))::integer
  FROM public.facility_staff s, unnest(s.work_weekdays) AS d
  WHERE s.id = p_staff_id AND d BETWEEN 1 AND 7;
$$;
REVOKE ALL ON FUNCTION private.staff_daily_cap_minutes(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.leave_grant_round_up_hours() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.leave_grant_minutes_rounded(numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.staff_contract_minutes_on(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.staff_leave_day_base(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.leave_part_minutes(text, integer, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.staff_weekly_contract_minutes(uuid) FROM PUBLIC;

-- ── 2. 칸: 소수 분 · 새 행 표시 · 날짜별 휴가 분 ─────────────────────────────────────────
-- 검사 제약은 형을 바꾸기 전에 빼고 같은 뜻으로 다시 건다(형 변환식이 제약 본문에 끼지 않게, 되돌림도 같은 방식).
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_requested_minutes_check;
ALTER TABLE public.staff_leave_balances DROP CONSTRAINT IF EXISTS staff_leave_balances_granted_minutes_check,
                                        DROP CONSTRAINT IF EXISTS staff_leave_balances_used_minutes_check;
ALTER TABLE public.staff_leave_requests ALTER COLUMN requested_minutes TYPE numeric;
ALTER TABLE public.staff_leave_balances ALTER COLUMN granted_minutes TYPE numeric,
                                        ALTER COLUMN used_minutes TYPE numeric;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_requested_minutes_check CHECK (requested_minutes > 0);
ALTER TABLE public.staff_leave_balances ADD CONSTRAINT staff_leave_balances_granted_minutes_check CHECK (granted_minutes >= 0),
                                        ADD CONSTRAINT staff_leave_balances_used_minutes_check CHECK (used_minutes >= 0);
ALTER TABLE public.staff_leave_requests ADD COLUMN IF NOT EXISTS minutes_basis text,
                                        ADD COLUMN IF NOT EXISTS leave_days jsonb;
-- 기본값은 칸을 만든 뒤에 건다 → 옛 행은 NULL(옛 480 기준), 새 행만 'contract'.
ALTER TABLE public.staff_leave_requests ALTER COLUMN minutes_basis SET DEFAULT 'contract';
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_minutes_basis_check;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_minutes_basis_check
  CHECK (minutes_basis IS NULL OR minutes_basis = 'contract');
COMMENT ON COLUMN public.staff_leave_requests.minutes_basis IS
  '휴가 분 기준. contract = 그날 계약 분(2026-12-23~, 금액 계산 대상), NULL = 옛 기록(종일 480 고정, 금액 소급 안 함).';
COMMENT ON COLUMN public.staff_leave_requests.leave_days IS
  '신청·등록 때 기록한 날짜별 휴가 분 [{"d":날짜,"m":휴가 분,"b":그날 휴가 기준 분}]. 합 = requested_minutes. 금액은 이 기록으로 낸다.';

-- 새 행 날짜별 기록. 합이 requested_minutes 와 다르면(옛 입구 등) 옛 기록으로 둔다 — 넣기를 막지 않는다.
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
DROP TRIGGER IF EXISTS trg_staff_leave_fill_days ON public.staff_leave_requests;
CREATE TRIGGER trg_staff_leave_fill_days BEFORE INSERT OR UPDATE ON public.staff_leave_requests
  FOR EACH ROW EXECUTE FUNCTION private.staff_leave_fill_days();

-- ── 3. 휴가 분 계산(신청·등록이 부른다) ─────────────────────────────────────────────────
-- 돌려주는 값이 소수 분일 수 있어 numeric 으로 바꾼다(부르는 함수 4개의 변수도 아래에서 numeric 으로).
DROP FUNCTION IF EXISTS public.calculate_staff_leave_minutes(uuid, text, date, date, integer);
CREATE FUNCTION public.calculate_staff_leave_minutes(p_staff_id uuid, p_leave_type text, p_start_date date, p_end_date date, p_hourly_minutes integer DEFAULT NULL::integer)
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

-- 부르는 함수의 v_minutes 를 numeric 으로(정수 변수에 넣으면 97.5 가 98 로 반올림된다). 이미 바꿨으면 그대로.
DO $patch$
DECLARE
  fn regprocedure;
  def text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.create_approved_staff_leave(uuid,uuid,text,date,date,integer,text)'::regprocedure,
    'public.create_approved_staff_leave_v2(uuid,uuid,text,date,date,integer,text,text)'::regprocedure,
    'public.submit_staff_leave_request_v2(uuid,text,date,date,integer,text)'::regprocedure,
    'public.submit_staff_leave_request_v3(uuid,text,date,date,integer,text,text)'::regprocedure]
  LOOP
    def := pg_get_functiondef(fn);
    IF position('v_minutes numeric' IN def) > 0 THEN CONTINUE; END IF;
    IF (length(def) - length(replace(def, 'v_minutes integer', ''))) / length('v_minutes integer') <> 1 THEN
      RAISE EXCEPTION '휴가 함수 % 의 v_minutes 선언을 찾지 못했어요', fn;
    END IF;
    EXECUTE replace(def, 'v_minutes integer', 'v_minutes numeric');
  END LOOP;
END;
$patch$;

-- ── 3b. 반영 전에 들어온 대기 신청을 새 산식으로 다시 계산 ───────────────────────────────────
-- 대기(pending) 행은 아직 잔여를 빼지 않았다 → 분·날짜별 기록을 새 산식으로 바꿔도 잔여·확정 급여에 영향 없음.
-- 새 산식으로 못 바꾸는 행(근무요일 아님·시간차가 그날 근무시간보다 김 등)은 그대로 두고, 승인할 때 다시 계산하며 사유를 알린다.
DO $recalc$
DECLARE r record; v numeric; n integer := 0; k integer := 0;
BEGIN
  PERFORM set_config('app.leave_recalc', 'on', true);
  FOR r IN SELECT * FROM public.staff_leave_requests WHERE status = 'pending' AND minutes_basis IS NULL ORDER BY id FOR UPDATE LOOP
    BEGIN
      v := public.calculate_staff_leave_minutes(r.staff_id, r.leave_type, r.start_date, r.end_date,
        CASE WHEN r.leave_type = 'hourly' THEN r.requested_minutes::integer END);
      UPDATE public.staff_leave_requests SET requested_minutes = v, minutes_basis = 'contract' WHERE id = r.id;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      k := k + 1;
    END;
  END LOOP;
  PERFORM set_config('app.leave_recalc', '', true);
  RAISE NOTICE '연차수당: 대기 신청 % 건을 새 산식으로 다시 계산(못 바꾼 % 건은 승인 때 다시 계산)', n, k;
END;
$recalc$;

-- 승인할 때 새 산식으로 다시 계산한다(신청 뒤 계약 시간이 바뀌었거나 반영 전 신청이어도 승인 시점 기준으로 차감·금액이 같다).
CREATE OR REPLACE FUNCTION public.decide_staff_leave_request(p_request_id uuid, p_decision text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_request public.staff_leave_requests%ROWTYPE;
  v_balance public.staff_leave_balances%ROWTYPE;
  v_year integer;
  v_deducts_balance boolean;
  v_new numeric;
BEGIN
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION '승인 여부를 확인해 주세요.'; END IF;
  SELECT * INTO v_request FROM public.staff_leave_requests
  WHERE id = p_request_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND OR public.can_manage_facility(v_request.facility_id, ARRAY['owner','operator','super']::text[]) IS DISTINCT FROM true THEN
    RAISE EXCEPTION '처리할 수 없는 휴가 신청이에요.';
  END IF;
  IF p_decision = 'approved' THEN
    -- 연차수당(2026-12-23): 승인 시점의 계약으로 휴가 분·날짜별 기록을 다시 낸다. 못 내면(근무요일 아님 등) 그 사유로 거절한다.
    v_new := public.calculate_staff_leave_minutes(v_request.staff_id, v_request.leave_type, v_request.start_date, v_request.end_date,
      CASE WHEN v_request.leave_type = 'hourly' THEN v_request.requested_minutes::integer END);
    PERFORM set_config('app.leave_recalc', 'on', true);
    UPDATE public.staff_leave_requests SET requested_minutes = v_new, minutes_basis = 'contract' WHERE id = v_request.id;
    PERFORM set_config('app.leave_recalc', '', true);
    v_request.requested_minutes := v_new;
  END IF;
  v_deducts_balance := v_request.leave_type IN ('annual','half_day','quarter_day','hourly');
  IF p_decision = 'approved' AND v_deducts_balance THEN
    v_year := extract(year from v_request.start_date)::integer;
    SELECT * INTO v_balance FROM public.staff_leave_balances
    WHERE staff_id = v_request.staff_id AND leave_year = v_year FOR UPDATE;
    IF NOT FOUND OR v_balance.granted_minutes - v_balance.used_minutes < v_request.requested_minutes THEN
      RAISE EXCEPTION '잔여 휴가가 부족해 승인할 수 없어요.';
    END IF;
    UPDATE public.staff_leave_balances SET
      used_minutes = used_minutes + v_request.requested_minutes, updated_at = now()
    WHERE id = v_balance.id;
  END IF;
  UPDATE public.staff_leave_requests SET
    status = p_decision, decided_by = auth.uid(), decided_at = now(), updated_at = now()
  WHERE id = v_request.id;
  RETURN true;
END;
$function$;

-- ── 4. 연차 부여 ──────────────────────────────────────────────────────────────────────
-- 일수 입력 = 통상근로자 기준 일수. 주 소정 W 분이 40시간 미만이면 시행령 별표2 비례: 일수 × W/2400 × 8시간, 1시간 미만은 1시간.
-- W = 0(근무시간 없음)이거나 40시간이면 일수 × 480(지금과 같음).
CREATE OR REPLACE FUNCTION private.leave_grant_minutes_from_days(p_staff_id uuid, p_days numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN w <= 0 OR w >= 2400 THEN trim_scale(round(p_days * 480, 2))
              ELSE private.leave_grant_minutes_rounded(p_days * w / 5) END
  FROM (SELECT private.staff_weekly_contract_minutes(p_staff_id) AS w) x;
$$;
REVOKE ALL ON FUNCTION private.leave_grant_minutes_from_days(uuid, numeric) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.set_staff_leave_grant_core(p_facility_id uuid, p_staff_id uuid, p_year integer, p_minutes numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_balance public.staff_leave_balances%ROWTYPE;
BEGIN
  p_minutes := trim_scale(round(p_minutes, 2));
  SELECT * INTO v_balance FROM public.staff_leave_balances WHERE staff_id=p_staff_id AND leave_year=p_year FOR UPDATE;
  IF FOUND THEN
    IF p_minutes<v_balance.used_minutes THEN RAISE EXCEPTION '이미 사용한 휴가보다 총 부여시간을 작게 설정할 수 없어요.'; END IF;
    UPDATE public.staff_leave_balances SET granted_minutes=p_minutes,updated_at=now() WHERE id=v_balance.id;
  ELSE
    INSERT INTO public.staff_leave_balances(facility_id,staff_id,leave_year,granted_minutes,used_minutes,updated_at)
    VALUES(p_facility_id,p_staff_id,p_year,p_minutes,0,now());
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.set_staff_leave_grant_core(uuid, uuid, integer, numeric) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.set_staff_leave_grant(p_facility_id uuid, p_staff_id uuid, p_year integer, p_granted_days numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.can_manage_facility(p_facility_id,ARRAY['owner','operator','super']) IS NOT TRUE THEN
    RAISE EXCEPTION '휴가 관리 권한이 없어요.';
  END IF;
  IF p_year IS NULL OR p_year NOT BETWEEN 2020 AND 2100 OR p_granted_days IS NULL OR p_granted_days<0 OR p_granted_days>365
    OR p_granted_days*480<>round(p_granted_days*480) THEN
    RAISE EXCEPTION '휴가 부여일수를 확인해 주세요.';
  END IF;
  PERFORM id FROM public.facility_staff WHERE id=p_staff_id AND facility_id=p_facility_id AND status<>'ended' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾지 못했어요.'; END IF;
  PERFORM private.set_staff_leave_grant_core(p_facility_id, p_staff_id, p_year, private.leave_grant_minutes_from_days(p_staff_id, p_granted_days));
END;
$function$;

-- 시간(분) 단위 부여. 1시간 미만 끝수는 같은 올림 함수(기본 켬).
CREATE OR REPLACE FUNCTION public.set_staff_leave_grant_minutes(p_facility_id uuid, p_staff_id uuid, p_year integer, p_granted_minutes integer)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_minutes numeric;
BEGIN
  IF auth.uid() IS NULL OR public.can_manage_facility(p_facility_id,ARRAY['owner','operator','super']) IS NOT TRUE THEN
    RAISE EXCEPTION '휴가 관리 권한이 없어요.';
  END IF;
  IF p_year IS NULL OR p_year NOT BETWEEN 2020 AND 2100 OR p_granted_minutes IS NULL OR p_granted_minutes<0 OR p_granted_minutes>175200 THEN
    RAISE EXCEPTION '휴가 부여시간을 확인해 주세요.';
  END IF;
  PERFORM id FROM public.facility_staff WHERE id=p_staff_id AND facility_id=p_facility_id AND status<>'ended' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾지 못했어요.'; END IF;
  v_minutes := private.leave_grant_minutes_rounded(p_granted_minutes);
  PERFORM private.set_staff_leave_grant_core(p_facility_id, p_staff_id, p_year, v_minutes);
  RETURN v_minutes;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_staff_leave_grant_minutes(uuid, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_staff_leave_grant_minutes(uuid, uuid, integer, integer) TO authenticated, service_role;

-- 원 단위 반올림(0.5 올림)을 분수 그대로: num/den 을 소수로 나누지 않고 floor((2·num + den) / (2·den)).
CREATE OR REPLACE FUNCTION private.round_half_up_ratio(p_num numeric, p_den numeric)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT floor((2 * p_num + p_den) / (2 * p_den))::bigint;
$$;
REVOKE ALL ON FUNCTION private.round_half_up_ratio(numeric, numeric) FROM PUBLIC;

-- ── 5. 직원 월 급여 계산 v2 ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_month_calc(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  c_version constant integer := 2;
  v_staff public.facility_staff%ROWTYPE;
  v_end date;
  v_lo date;
  v_hi date;
  v_blockers jsonb := '[]'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_segments jsonb := '[]'::jsonb;
  v_below jsonb := '[]'::jsonb;
  v_outside jsonb := '[]'::jsonb;
  v_open_ids jsonb := '[]'::jsonb;
  v_unconfirmed integer := 0;
  v_missing integer := 0;
  v_excluded integer := 0;
  v_unknown boolean := false;
  v_minutes integer := 0;
  v_days date[] := '{}';
  v_daily_days date[] := '{}';
  v_hourly_num numeric := 0;
  v_daily_sum bigint := 0;
  v_short_num numeric := 0;
  v_cum numeric := 0;
  v_prev_round bigint := 0;
  v_seg jsonb;
  v_seg_num numeric := 0;
  v_seg_dates date[] := '{}';
  v_rate_ids uuid[] := '{}';
  v_eff_bases text[];
  v_eff_values integer;
  v_eff_monthly integer;
  v_eff_ids uuid[];
  v_gross bigint;
  v_final_reason text;
  v_rec record;
  v_ref integer;
  v_pm integer;
  v_el integer;
  v_kind text;
  v_token_src text;
  -- 휴가(v2)
  v_worked jsonb := '{}'::jsonb;      -- 날짜 → 센 근무 분
  v_leave_used jsonb := '{}'::jsonb;  -- 날짜 → 금액에 넣은 휴가 분
  v_lv record;
  v_day record;
  v_rate record;
  v_paid_type boolean;
  v_room numeric;
  v_pay_m numeric;
  v_n numeric;          -- 줄 금액 분자
  v_den bigint;         -- 줄 금액 분모(시급 60, 일급 그날 기준 분)
  v_lcm numeric;        -- 분모들의 최소공배수(numeric — 분모가 여러 개여도 넘치지 않게)
  v_units numeric;      -- 최소공배수 단위의 정확한 합
  v_work_units numeric;
  v_nm integer;
  v_nt integer;
  v_note text;
  v_leave_raw jsonb := '[]'::jsonb;   -- 금액 전 줄(_n 분자·_d 분모 포함)
  v_leave_lines jsonb := '[]'::jsonb;
  v_leave_warn jsonb := '[]'::jsonb;
  v_leave_min numeric := 0;
  v_unpaid_min numeric := 0;
  v_legacy_min numeric := 0;
  v_work_gross bigint;
  v_leave_amount bigint;
  v_total bigint;
  v_lcum numeric;
  v_lprev bigint;
  v_lr record;
  v_five boolean;
  v_hname text;
BEGIN
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month <> date_trunc('month', p_month)::date THEN
    RAISE EXCEPTION '급여기간을 확인해 주세요.';
  END IF;
  v_end := (p_month + interval '1 month' - interval '1 day')::date;
  SELECT * INTO v_staff FROM public.facility_staff WHERE id = p_staff_id AND facility_id = p_facility_id;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;

  -- 토큰 재료(모든 결과 공통): 판·계약·근태·최저임금 표 판·지급 행 + 그달에 걸친 휴가 행(v2)
  v_token_src := concat_ws('|', 'calc', c_version, v_staff.pay_version, v_staff.contract_start, v_staff.contract_end,
    v_staff.worker_kind, v_staff.status,
    (SELECT string_agg(concat_ws(',', a.id, a.status, a.check_in_at, a.check_out_at, a.break_minutes, a.work_date), ';' ORDER BY a.id)
       FROM public.staff_attendances a
      WHERE a.staff_id = p_staff_id AND a.facility_id = p_facility_id AND a.work_date BETWEEN p_month AND v_end),
    (SELECT concat_ws(',', count(*), max(r.updated_at), string_agg(r.year || ':' || r.hourly_wage, ',' ORDER BY r.year))
       FROM private.minimum_wage_rates r),
    (SELECT concat_ws(',', p.id, p.status, p.updated_at, p.gross_amount, p.net_amount, p.deduction_status)
       FROM public.staff_wage_payments p WHERE p.staff_id = p_staff_id AND p.period_month = p_month),
    (SELECT 'leave:' || string_agg(concat_ws(',', l.id, l.status, l.leave_type, l.start_date, l.end_date, l.requested_minutes,
                                    l.half_day_period, l.minutes_basis, l.updated_at), ';' ORDER BY l.id)
       FROM public.staff_leave_requests l
      WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id AND l.start_date <= v_end AND l.end_date >= p_month));

  IF v_staff.worker_kind IS DISTINCT FROM 'staff' THEN
    v_blockers := jsonb_build_array(jsonb_build_object('code', 'not_staff', 'detail', jsonb_build_object('worker_kind', v_staff.worker_kind)));
  ELSIF (v_staff.contract_start IS NOT NULL AND v_staff.contract_start > v_end)
        OR (v_staff.contract_end IS NOT NULL AND v_staff.contract_end < p_month) THEN
    v_blockers := jsonb_build_array(jsonb_build_object('code', 'no_contract', 'detail',
      jsonb_build_object('contract_start', v_staff.contract_start, 'contract_end', v_staff.contract_end)));
  END IF;
  IF jsonb_array_length(v_blockers) > 0 THEN
    RETURN jsonb_build_object('state', 'draft', 'approvable', false, 'blockers', v_blockers, 'gross', NULL,
      'minutes', 0, 'days', 0, 'segments', '[]'::jsonb, 'lines', '[]'::jsonb, 'below_minimum', '[]'::jsonb,
      'shortfall_total', 0, 'excluded_count', 0, 'outside_contract', '[]'::jsonb, 'unknown_year', false,
      'calc_token', md5(v_token_src), 'calc_version', c_version, 'stored', NULL, 'after_freeze_diff', NULL,
      'work_gross', NULL, 'leave_minutes', 0, 'leave_amount', NULL, 'unpaid_leave_minutes', 0, 'legacy_leave_minutes', 0,
      'leave_lines', '[]'::jsonb, 'leave_warnings', '[]'::jsonb, 'leave_not_in_frozen', NULL);
  END IF;
  v_lo := greatest(p_month, coalesce(v_staff.contract_start, p_month));
  v_hi := least(v_end, coalesce(v_staff.contract_end, v_end));

  FOR v_rec IN
    SELECT a.id, a.work_date, a.status, a.check_in_at, a.check_out_at, a.break_minutes, r.id AS rate_id, r.pay_basis, r.pay_rate,
           r.is_initial, r.initial_confirmed
    FROM public.staff_attendances a
    LEFT JOIN LATERAL private.staff_pay_rate_on(a.staff_id, a.work_date) r ON true
    WHERE a.staff_id = p_staff_id AND a.facility_id = p_facility_id AND a.work_date BETWEEN p_month AND v_end
    ORDER BY a.work_date, a.check_in_at NULLS LAST, a.id
  LOOP
    v_kind := CASE
      WHEN v_rec.status IN ('working','checkout_pending') OR (v_rec.check_in_at IS NOT NULL AND v_rec.check_out_at IS NULL) THEN 'open'
      WHEN v_rec.status = 'completed' AND (v_rec.check_in_at IS NULL OR v_rec.check_out_at IS NULL OR NOT isfinite(v_rec.check_in_at)
             OR NOT isfinite(v_rec.check_out_at) OR v_rec.check_out_at < v_rec.check_in_at) THEN 'invalid'
      WHEN v_rec.status <> 'completed' THEN 'excluded'
      WHEN v_rec.rate_id IS NULL THEN 'config_required'
      ELSE 'counted' END;
    -- 계약 밖(입사 전·퇴사 뒤) 완료 근태: 금액에 넣고(1판 승인과 같은 금액, 조용히 버리지 않음) outside_contract[] 에 따로 보인다.
    IF v_kind IN ('counted','config_required') AND (v_rec.work_date < v_lo OR v_rec.work_date > v_hi) THEN
      v_outside := v_outside || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date);
    END IF;
    IF v_kind IN ('open','invalid') THEN
      v_open_ids := v_open_ids || to_jsonb(v_rec.id);
      v_lines := v_lines || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'status', v_rec.status,
        'kind', v_kind, 'counted', false);
      CONTINUE;
    ELSIF v_kind = 'excluded' THEN
      v_excluded := v_excluded + 1;
      v_lines := v_lines || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'status', v_rec.status,
        'kind', v_kind, 'counted', false);
      CONTINUE;
    ELSIF v_kind = 'config_required' THEN
      v_missing := v_missing + 1;
      v_lines := v_lines || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'status', v_rec.status,
        'kind', v_kind, 'counted', false);
      CONTINUE;
    END IF;
    -- counted
    v_rate_ids := v_rate_ids || v_rec.rate_id;
    IF v_rec.is_initial AND NOT v_rec.initial_confirmed THEN v_unconfirmed := v_unconfirmed + 1; END IF;
    v_pm := private.paid_minutes(v_rec.check_in_at, v_rec.check_out_at, v_rec.break_minutes);
    v_el := private.elapsed_minutes(v_rec.check_in_at, v_rec.check_out_at);
    v_minutes := v_minutes + v_pm;
    v_worked := v_worked || jsonb_build_object(v_rec.work_date::text, coalesce((v_worked->>v_rec.work_date::text)::numeric, 0) + v_pm);
    IF NOT v_rec.work_date = ANY (v_days) THEN v_days := v_days || v_rec.work_date; END IF;
    v_ref := NULL;
    IF v_rec.pay_basis = 'hourly' THEN
      v_ref := private.minimum_wage_reference(v_rec.check_in_at, v_rec.check_out_at);
      v_hourly_num := v_hourly_num + v_pm::numeric * v_rec.pay_rate;
      IF v_ref IS NULL THEN
        v_unknown := true;
      ELSIF v_rec.pay_rate < v_ref THEN
        v_short_num := v_short_num + v_pm::numeric * (v_ref - v_rec.pay_rate);
        v_below := v_below || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'pay_rate', v_rec.pay_rate,
          'minimum_reference', v_ref, 'minutes', v_pm, 'shortfall', round(v_pm::numeric * (v_ref - v_rec.pay_rate) / 60)::bigint);
      END IF;
    ELSIF v_rec.pay_basis = 'daily' AND NOT v_rec.work_date = ANY (v_daily_days) THEN
      v_daily_days := v_daily_days || v_rec.work_date;
      v_daily_sum := v_daily_sum + v_rec.pay_rate;
    END IF;
    v_lines := v_lines || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'status', v_rec.status,
      'kind', 'counted', 'counted', true, 'outside_contract', v_rec.work_date < v_lo OR v_rec.work_date > v_hi, 'check_in_at', v_rec.check_in_at, 'check_out_at', v_rec.check_out_at,
      'break_minutes', v_rec.break_minutes, 'elapsed_minutes', v_el, 'minutes', v_pm, 'break_exceeds', coalesce(v_rec.break_minutes, 0) > v_el,
      'rate_id', v_rec.rate_id, 'pay_basis', v_rec.pay_basis, 'pay_rate', v_rec.pay_rate, 'minimum_reference', v_ref,
      'shortfall', CASE WHEN v_ref IS NOT NULL AND v_rec.pay_rate < v_ref THEN round(v_pm::numeric * (v_ref - v_rec.pay_rate) / 60)::bigint ELSE 0 END);
    -- 구간: 같은 방식·같은 실제 단가가 이어지는 근무
    IF v_seg IS NOT NULL AND v_seg->>'pay_basis' = v_rec.pay_basis AND (v_seg->>'pay_rate')::integer = v_rec.pay_rate THEN
      v_seg := v_seg || jsonb_build_object('last_work_date', v_rec.work_date, 'minutes', (v_seg->>'minutes')::integer + v_pm);
    ELSE
      IF v_seg IS NOT NULL THEN
        v_segments := v_segments || (v_seg || jsonb_build_object('days', cardinality(v_seg_dates), '_num', v_seg_num));
      END IF;
      v_seg := jsonb_build_object('pay_basis', v_rec.pay_basis, 'pay_rate', v_rec.pay_rate, 'first_work_date', v_rec.work_date,
        'last_work_date', v_rec.work_date, 'minutes', v_pm);
      v_seg_num := 0; v_seg_dates := '{}';
    END IF;
    IF NOT v_rec.work_date = ANY (v_seg_dates) THEN
      v_seg_dates := v_seg_dates || v_rec.work_date;
      IF v_rec.pay_basis = 'daily' THEN v_seg_num := v_seg_num + v_rec.pay_rate; END IF;
    END IF;
    IF v_rec.pay_basis = 'hourly' THEN v_seg_num := v_seg_num + v_pm::numeric * v_rec.pay_rate; END IF;
  END LOOP;
  IF v_seg IS NOT NULL THEN
    v_segments := v_segments || (v_seg || jsonb_build_object('days', cardinality(v_seg_dates), '_num', v_seg_num));
  END IF;

  SELECT f.is_5plus INTO v_five FROM public.facilities f WHERE f.id = p_facility_id;
  -- 휴가(v2): 그달에 걸친 승인 휴가를 날짜별로. 새 행은 기록한 날짜별 분(leave_days), 옛 행은 소급하지 않음.
  FOR v_lv IN
    SELECT l.* FROM public.staff_leave_requests l
    WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id AND l.status = 'approved'
      AND l.start_date <= v_end AND l.end_date >= p_month
    ORDER BY l.start_date, l.created_at, l.id
  LOOP
    v_paid_type := v_lv.leave_type IN ('annual','half_day','quarter_day','hourly');
    IF v_lv.minutes_basis IS DISTINCT FROM 'contract' OR v_lv.leave_days IS NULL THEN
      -- 옛 기록(종일 480 고정): 새 산식을 소급하지 않는다(금액 0). 이 달 분 = 기록 분 × (이 달에 걸친 근무요일 ÷ 기간 근무요일) —
      -- 달을 넘는 옛 휴가도 두 달 모두 안내가 보이게. 월급 직원은 월급에 이미 들어 있으므로 '따로 지급' 대상이 아니다(monthly_included).
      SELECT count(*) FILTER (WHERE g::date BETWEEN p_month AND v_end)::integer, count(*)::integer INTO v_nm, v_nt
      FROM generate_series(v_lv.start_date, v_lv.end_date, interval '1 day') g
      WHERE extract(isodow FROM g)::smallint = ANY (v_staff.work_weekdays);
      v_pay_m := CASE WHEN v_nt > 0 THEN trim_scale(round(v_lv.requested_minutes * v_nm / v_nt, 2))
                      WHEN v_lv.start_date >= p_month AND v_lv.end_date <= v_end THEN v_lv.requested_minutes ELSE 0 END;
      SELECT r.pay_basis INTO v_note FROM private.staff_pay_rate_on(p_staff_id, greatest(v_lv.start_date, p_month)) r;
      IF v_paid_type AND v_note = 'monthly' THEN
        v_leave_min := v_leave_min + v_pay_m;
        v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', greatest(v_lv.start_date, p_month),
          'leave_type', v_lv.leave_type, 'half_day_period', v_lv.half_day_period, 'paid', true, 'minutes', v_pay_m, 'day_minutes', NULL,
          'pay_basis', 'monthly', 'pay_rate', NULL, '_n', 0, '_d', 1, 'note', 'monthly_included');
        CONTINUE;
      END IF;
      IF v_paid_type THEN v_legacy_min := v_legacy_min + v_pay_m; ELSE v_unpaid_min := v_unpaid_min + v_pay_m; END IF;
      v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', greatest(v_lv.start_date, p_month),
        'leave_type', v_lv.leave_type, 'half_day_period', v_lv.half_day_period, 'paid', false, 'minutes', v_pay_m, 'day_minutes', NULL,
        'pay_basis', NULL, 'pay_rate', NULL, '_n', 0, '_d', 1, 'note', CASE WHEN v_paid_type THEN 'legacy_row' ELSE 'unpaid_type' END);
      CONTINUE;
    END IF;
    FOR v_day IN
      SELECT (e->>'d')::date AS d, (e->>'m')::numeric AS m, (e->>'b')::integer AS b
      FROM jsonb_array_elements(v_lv.leave_days) e
      WHERE (e->>'d')::date BETWEEN p_month AND v_end
      ORDER BY 1
    LOOP
      IF NOT v_paid_type THEN
        -- 결정 3A: 병가·기타는 무급. 분만 보인다.
        v_unpaid_min := v_unpaid_min + v_day.m;
        v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', v_day.d, 'leave_type', v_lv.leave_type,
          'half_day_period', v_lv.half_day_period, 'paid', false, 'minutes', v_day.m, 'day_minutes', v_day.b,
          'pay_basis', NULL, 'pay_rate', NULL, '_n', 0, '_d', 1, 'note', 'unpaid_type');
        CONTINUE;
      END IF;
      IF v_day.d < v_lo OR v_day.d > v_hi THEN
        v_leave_warn := v_leave_warn || jsonb_build_object('code', 'outside_contract', 'request_id', v_lv.id, 'work_date', v_day.d,
          'minutes', v_day.m);
        v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', v_day.d, 'leave_type', v_lv.leave_type,
          'half_day_period', v_lv.half_day_period, 'paid', true, 'minutes', 0, 'day_minutes', v_day.b,
          'pay_basis', NULL, 'pay_rate', NULL, '_n', 0, '_d', 1, 'note', 'outside_contract');
        CONTINUE;
      END IF;
      -- 5인 이상(또는 모름) 사업장: 휴가일이 공휴일이면 경고만(차감·금액은 그대로 — 사용자 결정 전).
      v_hname := private.kr_public_holiday(v_day.d);
      IF v_hname IS NOT NULL AND v_five IS NOT FALSE THEN
        v_leave_warn := v_leave_warn || jsonb_build_object('code', 'public_holiday', 'request_id', v_lv.id, 'work_date', v_day.d,
          'name', v_hname, 'minutes', v_day.m);
      END IF;
      -- 단가: 휴가 날짜마다 그날 단가(기간 시작일 단가 아님). 없으면 0원이 아니라 '급여 기준 설정 필요'.
      SELECT r.id, r.pay_basis, r.pay_rate, r.is_initial, r.initial_confirmed INTO v_rate
      FROM private.staff_pay_rate_on(p_staff_id, v_day.d) r;
      IF v_rate.id IS NULL THEN
        v_missing := v_missing + 1;
        v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', v_day.d, 'leave_type', v_lv.leave_type,
          'half_day_period', v_lv.half_day_period, 'paid', true, 'minutes', v_day.m, 'day_minutes', v_day.b,
          'pay_basis', NULL, 'pay_rate', NULL, '_n', 0, '_d', 1, 'note', 'config_required');
        CONTINUE;
      END IF;
      v_rate_ids := v_rate_ids || v_rate.id;
      IF v_rate.is_initial AND NOT v_rate.initial_confirmed AND NOT (v_day.d = ANY (v_days)) THEN
        v_unconfirmed := v_unconfirmed + 1;
      END IF;
      -- 중복 지급 막기: 그날 센 근무 분 + 먼저 넣은 휴가 분 + 이 휴가 분 ≤ 그날 휴가 기준 분. 넘는 분은 빼고 경고.
      v_room := greatest(0, v_day.b - coalesce((v_worked->>v_day.d::text)::numeric, 0)
                                  - coalesce((v_leave_used->>v_day.d::text)::numeric, 0));
      v_pay_m := least(v_day.m, v_room);
      IF v_pay_m < v_day.m THEN
        v_leave_warn := v_leave_warn || jsonb_build_object('code', 'leave_overlap', 'request_id', v_lv.id, 'work_date', v_day.d,
          'minutes', v_day.m, 'paid_minutes', v_pay_m, 'worked_minutes', coalesce((v_worked->>v_day.d::text)::numeric, 0),
          'day_minutes', v_day.b);
      END IF;
      v_leave_used := v_leave_used || jsonb_build_object(v_day.d::text, coalesce((v_leave_used->>v_day.d::text)::numeric, 0) + v_pay_m);
      v_note := NULL;
      IF v_rate.pay_basis = 'monthly' THEN
        v_n := 0; v_den := 1; v_note := 'monthly_included';
      ELSIF v_rate.pay_basis = 'hourly' THEN
        v_n := v_pay_m * v_rate.pay_rate; v_den := 60;
        -- 최저임금 미달은 근태에서 막는다(7차 규칙). 근태 없이 휴가만 있는 달(예: 2027 단가를 아직 안 올린 직원)은 거기서 안 걸리므로 경고로 알린다.
        v_ref := private.minimum_wage_reference((v_day.d + time '09:00') AT TIME ZONE 'Asia/Seoul', (v_day.d + time '10:00') AT TIME ZONE 'Asia/Seoul');
        IF v_ref IS NOT NULL AND v_rate.pay_rate < v_ref THEN
          v_leave_warn := v_leave_warn || jsonb_build_object('code', 'below_minimum', 'request_id', v_lv.id, 'work_date', v_day.d,
            'pay_rate', v_rate.pay_rate, 'minimum_reference', v_ref);
        END IF;
      ELSIF v_day.d = ANY (v_daily_days) THEN
        -- 일급: 그날 근태로 일급 하루가 이미 들어감.
        v_n := 0; v_den := 1; v_note := 'daily_attendance_same_day';
      ELSE
        v_n := v_rate.pay_rate::numeric * v_pay_m; v_den := v_day.b;
      END IF;
      v_leave_min := v_leave_min + v_pay_m;
      v_leave_raw := v_leave_raw || jsonb_build_object('request_id', v_lv.id, 'work_date', v_day.d, 'leave_type', v_lv.leave_type,
        'half_day_period', v_lv.half_day_period, 'paid', true, 'minutes', v_pay_m, 'day_minutes', v_day.b,
        'pay_basis', v_rate.pay_basis, 'pay_rate', v_rate.pay_rate, '_n', v_n, '_d', v_den, 'note', v_note);
    END LOOP;
  END LOOP;

  -- 계약 구간에 걸친 단가와 실제로 센 근태·휴가의 단가를 모두 본다. 입사 전·퇴사 뒤 근태도 합계와 같은 기준이다.
  WITH eff AS (
    SELECT r.id, r.pay_basis, r.pay_rate FROM private.staff_pay_rate_on(p_staff_id, v_lo) r WHERE r.id IS NOT NULL
    UNION
    SELECT r.id, r.pay_basis, r.pay_rate FROM private.staff_pay_rates r
    WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL
      AND ((NOT r.is_initial AND r.effective_from > v_lo AND r.effective_from <= v_hi) OR r.id = ANY (v_rate_ids))
  )
  SELECT array_agg(DISTINCT e.pay_basis), count(DISTINCT e.pay_rate)::integer,
         max(e.pay_rate) FILTER (WHERE e.pay_basis = 'monthly'), array_agg(e.id ORDER BY e.id)
  INTO v_eff_bases, v_eff_values, v_eff_monthly, v_eff_ids
  FROM eff e;
  v_rate_ids := coalesce(v_eff_ids, '{}');

  IF v_missing > 0 OR v_eff_bases IS NULL THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'config_required', 'detail',
      jsonb_build_object('count', v_missing, 'message', '직원의 급여 기준(단가)을 먼저 설정해 주세요.'));
  END IF;
  IF v_unconfirmed > 0 THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'initial_unconfirmed', 'detail', jsonb_build_object('count', v_unconfirmed));
  END IF;
  IF jsonb_array_length(v_open_ids) > 0 THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'open_attendance', 'detail',
      jsonb_build_object('count', jsonb_array_length(v_open_ids), 'attendance_ids', v_open_ids));
  END IF;
  IF jsonb_array_length(v_below) > 0 THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'below_minimum', 'detail',
      jsonb_build_object('count', jsonb_array_length(v_below), 'shortfall_total', round(v_short_num / 60)::bigint));
  END IF;

  -- 금액(근태만 — v1 과 같다)
  IF v_eff_bases IS NOT NULL AND cardinality(v_eff_bases) > 1 THEN
    v_final_reason := 'mixed_basis';
  ELSIF v_eff_bases = ARRAY['monthly'] THEN
    IF v_lo > p_month OR v_hi < v_end THEN v_final_reason := 'partial_month';
    ELSIF v_eff_values > 1 THEN v_final_reason := 'rate_changed';
    ELSE v_gross := v_eff_monthly;
    END IF;
  ELSIF v_eff_bases = ARRAY['hourly'] THEN
    v_gross := round(v_hourly_num / 60)::bigint;
  ELSIF v_eff_bases = ARRAY['daily'] THEN
    v_gross := v_daily_sum;
  END IF;
  IF v_final_reason IS NOT NULL THEN
    v_blockers := v_blockers || jsonb_build_object('code', 'needs_final_gross', 'detail', jsonb_build_object('reason', v_final_reason));
    v_gross := NULL;
  END IF;
  IF v_missing > 0 OR v_eff_bases IS NULL THEN v_gross := NULL; END IF;

  -- 구간 금액: 자동 금액이 있을 때만. 시급은 누적 반올림의 차(구간 합 = 근태 금액), 일급은 그날 일급의 합, 월급은 월급 하나.
  -- 자동 금액이 없으면(방식 혼합·월중 변경·단가 없음) 구간 금액은 모두 NULL — 화면이 구간 합으로 금액을 만들지 못하게 한다.
  v_seg := '[]'::jsonb;
  FOR v_rec IN SELECT t.s, t.ord FROM jsonb_array_elements(v_segments) WITH ORDINALITY AS t(s, ord) ORDER BY t.ord LOOP
    IF v_gross IS NULL THEN
      v_seg := v_seg || ((v_rec.s - '_num') || jsonb_build_object('amount', NULL));
    ELSIF v_rec.s->>'pay_basis' = 'hourly' THEN
      v_cum := v_cum + (v_rec.s->>'_num')::numeric;
      v_seg := v_seg || ((v_rec.s - '_num') || jsonb_build_object('amount', round(v_cum / 60)::bigint - v_prev_round));
      v_prev_round := round(v_cum / 60)::bigint;
    ELSIF v_rec.s->>'pay_basis' = 'daily' THEN
      v_seg := v_seg || ((v_rec.s - '_num') || jsonb_build_object('amount', (v_rec.s->>'_num')::numeric::bigint));
    ELSE
      v_seg := v_seg || ((v_rec.s - '_num') || jsonb_build_object('amount', v_gross));
    END IF;
  END LOOP;
  IF v_gross IS NOT NULL AND v_eff_bases = ARRAY['monthly'] AND jsonb_array_length(v_seg) = 0 THEN
    v_seg := jsonb_build_array(jsonb_build_object('pay_basis', 'monthly', 'pay_rate', v_eff_monthly, 'first_work_date', NULL,
      'last_work_date', NULL, 'minutes', 0, 'days', 0, 'amount', v_gross));
  END IF;

  -- 휴가 금액: 원 미만은 직원·월 합계에서 한 번만 반올림한다(근태 + 휴가의 정확한 합).
  -- 날마다 나누면(÷60, ÷그날 기준 분) 순환소수 근삿값이 쌓여 .5 경계에서 1원이 덜 나간다 → 분모들의 최소공배수 단위 정수로 더하고 마지막에 한 번 나눈다.
  -- 줄 금액은 누적 반올림의 차(줄 합 = 휴가 금액).
  v_work_gross := v_gross;
  v_lcm := 60;
  FOR v_lr IN SELECT t.l, t.ord FROM jsonb_array_elements(v_leave_raw) WITH ORDINALITY AS t(l, ord) LOOP
    v_lcm := lcm(v_lcm, (v_lr.l->>'_d')::numeric);
  END LOOP;
  v_work_units := v_hourly_num * (v_lcm / 60) + v_daily_sum::numeric * v_lcm;
  IF v_gross IS NULL THEN
    v_total := NULL; v_leave_amount := NULL;
  ELSIF v_eff_bases = ARRAY['monthly'] THEN
    v_total := v_gross; v_leave_amount := 0;
  ELSE
    v_units := v_work_units;
    FOR v_lr IN SELECT t.l, t.ord FROM jsonb_array_elements(v_leave_raw) WITH ORDINALITY AS t(l, ord) LOOP
      IF (v_lr.l->>'paid')::boolean THEN v_units := v_units + (v_lr.l->>'_n')::numeric * (v_lcm / (v_lr.l->>'_d')::numeric); END IF;
    END LOOP;
    v_total := private.round_half_up_ratio(v_units, v_lcm);
    v_leave_amount := v_total - v_work_gross;
  END IF;
  v_lcum := v_work_units;
  v_lprev := coalesce(v_work_gross, 0);
  FOR v_lr IN SELECT t.l, t.ord FROM jsonb_array_elements(v_leave_raw) WITH ORDINALITY AS t(l, ord) ORDER BY t.ord LOOP
    IF v_total IS NULL THEN
      v_leave_lines := v_leave_lines || ((v_lr.l - '_n' - '_d') || jsonb_build_object('amount', NULL));
    ELSIF v_eff_bases = ARRAY['monthly'] OR NOT (v_lr.l->>'paid')::boolean THEN
      v_leave_lines := v_leave_lines || ((v_lr.l - '_n' - '_d') || jsonb_build_object('amount', 0));
    ELSE
      v_lcum := v_lcum + (v_lr.l->>'_n')::numeric * (v_lcm / (v_lr.l->>'_d')::numeric);
      v_leave_lines := v_leave_lines || ((v_lr.l - '_n' - '_d') || jsonb_build_object('amount', private.round_half_up_ratio(v_lcum, v_lcm) - v_lprev));
      v_lprev := private.round_half_up_ratio(v_lcum, v_lcm);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'state', 'draft',
    'approvable', jsonb_array_length(v_blockers) = 0,
    'blockers', v_blockers,
    'gross', v_total,
    'minutes', v_minutes,
    'days', cardinality(v_days),
    'segments', v_seg,
    'lines', v_lines,
    'below_minimum', v_below,
    'shortfall_total', round(v_short_num / 60)::bigint,
    'excluded_count', v_excluded,
    'outside_contract', v_outside,
    'unknown_year', v_unknown,
    'calc_token', md5(v_token_src || '|' || coalesce((SELECT string_agg(DISTINCT x::text, ',' ORDER BY x::text) FROM unnest(v_rate_ids) x), '')),
    'calc_version', c_version,
    'stored', NULL,
    'after_freeze_diff', NULL,
    'work_gross', v_work_gross,
    'leave_minutes', v_leave_min,
    'leave_amount', v_leave_amount,
    'unpaid_leave_minutes', v_unpaid_min,
    'legacy_leave_minutes', v_legacy_min,
    'leave_lines', v_leave_lines,
    'leave_warnings', v_leave_warn,
    'leave_not_in_frozen', NULL);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_calc(uuid, uuid, date) FROM PUBLIC;

-- ── 6. 확정 달 분기: 휴가 칸 그대로 · v1 확정 달 표시 ───────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_month_pay(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_calc jsonb;
  v_pay public.staff_wage_payments%ROWTYPE;
  v_v1 boolean;
  v_cur bigint;
BEGIN
  v_calc := private.staff_month_calc(p_facility_id, p_staff_id, p_month);
  SELECT * INTO v_pay FROM public.staff_wage_payments p
  WHERE p.staff_id = p_staff_id AND p.facility_id = p_facility_id AND p.period_month = p_month;
  IF NOT FOUND OR v_pay.status NOT IN ('approved','exported','paid') THEN
    RETURN v_calc;
  END IF;
  -- 휴가 금액이 없던 판(v1·옛 행)으로 확정한 달: 근태 금액끼리 비교하고, 지금 계산의 휴가 금액은 따로 알린다.
  v_v1 := coalesce(v_pay.calc_version, 0) < 2;
  v_cur := CASE WHEN v_v1 THEN (v_calc->>'work_gross')::bigint ELSE (v_calc->>'gross')::bigint END;
  RETURN jsonb_build_object(
    'state', 'frozen',
    'approvable', false,
    'blockers', '[]'::jsonb,
    'gross', v_pay.gross_amount,
    'minutes', v_pay.worked_minutes,
    'days', v_pay.worked_days,
    'segments', coalesce(v_pay.calc_detail->'segments', '[]'::jsonb),
    'lines', coalesce(v_pay.calc_detail->'lines', '[]'::jsonb),
    'below_minimum', '[]'::jsonb,
    'shortfall_total', 0,
    'excluded_count', coalesce((v_pay.calc_detail->>'excluded_count')::integer, 0),
    'outside_contract', coalesce(v_pay.calc_detail->'outside_contract', '[]'::jsonb),
    'unknown_year', coalesce((v_pay.calc_detail->>'unknown_year')::boolean, false),
    'calc_token', v_calc->>'calc_token',
    'calc_version', v_calc->'calc_version',
    'stored', jsonb_build_object(
      'payment_id', v_pay.id, 'status', v_pay.status, 'gross_amount', v_pay.gross_amount, 'net_amount', v_pay.net_amount,
      'worked_minutes', v_pay.worked_minutes, 'worked_days', v_pay.worked_days, 'pay_basis', v_pay.pay_basis, 'pay_rate', v_pay.pay_rate,
      'deduction_status', v_pay.deduction_status, 'approved_at', v_pay.approved_at, 'exported_at', v_pay.exported_at, 'paid_at', v_pay.paid_at,
      'calc_token', v_pay.calc_token, 'calc_version', v_pay.calc_version, 'manual', v_pay.manual_reason IS NOT NULL,
      'manual_reason', v_pay.manual_reason, 'legacy', v_pay.calc_detail IS NULL,
      'deduction_amount', (v_pay.calc_detail->'deduction'->>'amount')::bigint),
    -- 결근 공제로 확정한 달(calc_detail.auto_gross 있음)은 공제 전 자동 전액과 비교한다 — 공제액을 '확정 뒤 차액'으로 보이지 않게.
    'after_freeze_diff', CASE WHEN v_cur IS NOT NULL
        AND v_cur <> coalesce((v_pay.calc_detail->>'auto_gross')::bigint, v_pay.gross_amount)
      THEN jsonb_build_object('amount', v_cur - coalesce((v_pay.calc_detail->>'auto_gross')::bigint, v_pay.gross_amount),
                              'current_gross', v_cur,
                              'stored_gross', v_pay.gross_amount, 'note', '확정 뒤 바뀐 단가·근태·휴가로 다시 계산한 차이(별도 정정 대상, 표시만)') END,
    'work_gross', CASE WHEN v_v1 THEN v_pay.gross_amount ELSE (v_pay.calc_detail->>'work_gross')::bigint END,
    'leave_minutes', CASE WHEN v_v1 THEN 0 ELSE coalesce((v_pay.calc_detail->>'leave_minutes')::numeric, 0) END,
    'leave_amount', CASE WHEN v_v1 THEN 0 ELSE coalesce((v_pay.calc_detail->>'leave_amount')::bigint, 0) END,
    'unpaid_leave_minutes', CASE WHEN v_v1 THEN 0 ELSE coalesce((v_pay.calc_detail->>'unpaid_leave_minutes')::numeric, 0) END,
    'legacy_leave_minutes', CASE WHEN v_v1 THEN 0 ELSE coalesce((v_pay.calc_detail->>'legacy_leave_minutes')::numeric, 0) END,
    'leave_lines', CASE WHEN v_v1 THEN '[]'::jsonb ELSE coalesce(v_pay.calc_detail->'leave_lines', '[]'::jsonb) END,
    'leave_warnings', CASE WHEN v_v1 THEN '[]'::jsonb ELSE coalesce(v_pay.calc_detail->'leave_warnings', '[]'::jsonb) END,
    'leave_not_in_frozen', CASE WHEN v_v1 AND coalesce((v_calc->>'leave_amount')::bigint, 0) > 0
                                THEN (v_calc->>'leave_amount')::bigint END);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay(uuid, uuid, date) FROM PUBLIC;

-- 근무자 본인 카드: 휴가 칸 추가(요청 id·단가 줄 등 내부 값은 빼고).
CREATE OR REPLACE FUNCTION private.staff_month_pay_for_worker(p jsonb)
RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'state', p->'state', 'approvable', p->'approvable',
    'blockers', coalesce((SELECT jsonb_agg(jsonb_build_object('code', b->'code')) FROM jsonb_array_elements(p->'blockers') b), '[]'::jsonb),
    'gross', p->'gross', 'minutes', p->'minutes', 'days', p->'days',
    'segments', coalesce((SELECT jsonb_agg(jsonb_build_object('pay_basis', s->'pay_basis', 'pay_rate', s->'pay_rate',
        'first_work_date', s->'first_work_date', 'last_work_date', s->'last_work_date', 'minutes', s->'minutes', 'days', s->'days',
        'amount', s->'amount')) FROM jsonb_array_elements(p->'segments') s), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', l->'work_date', 'kind', l->'kind', 'counted', l->'counted',
        'minutes', l->'minutes', 'pay_basis', l->'pay_basis', 'pay_rate', l->'pay_rate', 'minimum_reference', l->'minimum_reference',
        'shortfall', l->'shortfall', 'break_exceeds', l->'break_exceeds')) FROM jsonb_array_elements(p->'lines') l), '[]'::jsonb),
    'below_minimum', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', b->'work_date', 'pay_rate', b->'pay_rate',
        'minimum_reference', b->'minimum_reference', 'minutes', b->'minutes', 'shortfall', b->'shortfall'))
        FROM jsonb_array_elements(p->'below_minimum') b), '[]'::jsonb),
    'shortfall_total', p->'shortfall_total', 'excluded_count', p->'excluded_count',
    'outside_contract', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', o->'work_date')) FROM jsonb_array_elements(p->'outside_contract') o), '[]'::jsonb),
    'unknown_year', p->'unknown_year',
    'stored', CASE WHEN jsonb_typeof(p->'stored') = 'object' THEN jsonb_build_object('status', p->'stored'->'status',
        'gross_amount', p->'stored'->'gross_amount', 'net_amount', p->'stored'->'net_amount',
        'worked_minutes', p->'stored'->'worked_minutes', 'worked_days', p->'stored'->'worked_days',
        'paid_at', p->'stored'->'paid_at', 'legacy', p->'stored'->'legacy') END,
    'leave_minutes', coalesce(p->'leave_minutes', '0'::jsonb),
    'leave_amount', CASE WHEN p ? 'leave_amount' THEN p->'leave_amount' ELSE '0'::jsonb END,
    'unpaid_leave_minutes', coalesce(p->'unpaid_leave_minutes', '0'::jsonb),
    'legacy_leave_minutes', coalesce(p->'legacy_leave_minutes', '0'::jsonb),
    'leave_not_in_frozen', p->'leave_not_in_frozen',
    'leave_lines', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', l->'work_date', 'leave_type', l->'leave_type',
        'half_day_period', l->'half_day_period', 'paid', l->'paid', 'minutes', l->'minutes', 'amount', l->'amount', 'note', l->'note'))
        FROM jsonb_array_elements(p->'leave_lines') l), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay_for_worker(jsonb) FROM PUBLIC;

-- ── 7. 승인 잠금 순서에 휴가 행 ─────────────────────────────────────────────────────────
-- 월 → 직원 → 지급 → 근태 → 휴가. 승인 중 휴가 승인·취소가 끼어들지 못한다(끼어들었으면 토큰이 달라 거절).
DO $lock$
DECLARE
  fn regprocedure := 'public.transition_staff_wage_payment(uuid,uuid,date,text,text,boolean,integer,text)'::regprocedure;
  def text;
  needle text := E'  ORDER BY a.id FOR UPDATE;\n';
  addition text := E'  ORDER BY a.id FOR UPDATE;\n  -- 3c. 그 달에 걸친 휴가 행 잠금(연차수당 v2)\n  PERFORM l.id FROM public.staff_leave_requests l\n  WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id AND l.start_date <= v_end AND l.end_date >= p_month\n  ORDER BY l.id FOR UPDATE;\n';
BEGIN
  def := pg_get_functiondef(fn);
  IF position('3c. 그 달에 걸친 휴가 행 잠금' IN def) > 0 THEN RETURN; END IF;
  IF (length(def) - length(replace(def, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION '승인 함수의 근태 잠금 줄을 찾지 못했어요';
  END IF;
  EXECUTE replace(def, needle, addition);
END;
$lock$;

-- ── 8. 근무자 본인 급여 목록: 사업장 5인 여부(5인 미만이면 '사업장이 정한 유급휴가' 문구) ─────────────────
CREATE OR REPLACE FUNCTION public.my_staff_month_pay(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_worker uuid; v_end date; v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요해요.'; END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month <> date_trunc('month', p_month)::date THEN
    RAISE EXCEPTION '급여기간을 확인해 주세요.';
  END IF;
  v_worker := public.current_worker_id();
  IF v_worker IS NULL THEN
    RETURN jsonb_build_object('month', p_month, 'rows', '[]'::jsonb);
  END IF;
  v_end := (p_month + interval '1 month' - interval '1 day')::date;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'staff_id', s.id, 'facility_id', s.facility_id, 'facility_name', f.name, 'facility_is_5plus', f.is_5plus, 'month', p_month,
      'pay', private.staff_month_pay_for_worker(private.staff_month_pay(s.facility_id, s.id, p_month)))
      ORDER BY f.name, s.id), '[]'::jsonb)
  INTO v_rows
  FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id
  WHERE s.worker_id = v_worker
    AND ((s.worker_kind = 'staff' AND (s.contract_start IS NULL OR s.contract_start <= v_end)
          AND (s.contract_end IS NULL OR s.contract_end >= p_month)
          -- 끝난 연결(퇴사)은 그 달 근태가 있을 때만(근무자 화면의 1판 규칙 '끝난 연결 숨김' + 마지막 달 청산은 보임)
          AND (s.status IS DISTINCT FROM 'ended' OR EXISTS (SELECT 1 FROM public.staff_attendances a
                 WHERE a.staff_id = s.id AND a.facility_id = s.facility_id AND a.work_date BETWEEN p_month AND v_end)))
         OR EXISTS (SELECT 1 FROM public.staff_wage_payments p WHERE p.staff_id = s.id AND p.period_month = p_month
                      AND p.status IN ('approved','exported','paid')));
  RETURN jsonb_build_object('month', p_month, 'rows', v_rows);
END;
$function$;
REVOKE ALL ON FUNCTION public.my_staff_month_pay(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_staff_month_pay(date) TO authenticated, service_role;
