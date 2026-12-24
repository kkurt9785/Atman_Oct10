-- 잇닿 공휴일 유급 임금(시급·일급 직원) — 2026-12-24 사용자 "응 공휴일 임금 추천대로 진행해".
-- 결정 카드: ~/Downloads/20261224_잇닿_공휴일임금_결정카드.md (1A 그날 계약 근무시간 · 2A 일한 공휴일은 알림만 · 3A 2026년 12월분부터)
-- 근거: 근로기준법 제55조②·시행령 제30조②(5인 이상), 제18조③(주 15시간 미만 제외), 임금근로시간과-653(2021.3.22. — 근무일인 공휴일은 1일 통상임금,
--       비번일·무급휴일은 의무 없음, 월급은 포함). 노동절은 5인 미만도 유급.
-- 바꾸는 것
--   1. 공휴일 표에 노동절(5/1)·제헌절(7/17, 둘 다 2026년부터 공휴일)과 2027 대체공휴일 5/3·7/19 추가. 앱 표 apps/admin-web/lib/kr-holidays.ts 와 같게.
--   2. 연차 미차감 판정(staff_leave_public_holiday): 노동절은 5인 미만 사업장도 해당.
--   3. private.staff_month_calc v3(calc_version 3): 쉰 공휴일 금액(holiday_*)을 총액에 더함. 근태·휴가 금액은 v2 와 같다.
--      일한 공휴일은 금액에 넣지 않고 holiday_work 로 알림.
--   4. 이미 확정한 달은 저장값 그대로. v1·v2 로 확정한 달은 holiday_not_in_frozen 으로 따로 알린다.
-- ★ 반영 순서: 관리자·근무자 앱을 먼저 배포하고 이 파일을 올린다. 옛 앱은 '구간 합 + 휴가 = 총액' 검사에서 멈춰 공휴일이 든 직원의 급여가 오류로 보인다.
--    새 앱은 이 파일이 없는 DB 에서도 그대로 동작한다(칸이 없으면 0).
-- 노무사 확인 항목: 요일마다 시간이 다른 단시간 직원의 하루치 기준 · 노동절 대체공휴일(2027-05-03)의 민간 유급 · 주 15시간 미만의 노동절.
-- 되돌림: supabase/rollback/20261224020000_공휴일임금_되돌림.sql (마이그레이션 폴더 밖).

-- ── 0. 정책 자리(한 곳) ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.holiday_pay_start()
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT date '2026-12-01' $$;
REVOKE ALL ON FUNCTION private.holiday_pay_start() FROM PUBLIC;
CREATE OR REPLACE FUNCTION private.kst_today()
RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT (now() AT TIME ZONE 'Asia/Seoul')::date $$;
REVOKE ALL ON FUNCTION private.kst_today() FROM PUBLIC;

-- ── 0b. 근무시간·요일 이력 ───────────────────────────────────────────────────────────
-- 공휴일은 그날 유효했던 근무시간으로 센다. 직원의 근무요일·시간·휴게가 바뀔 때 바뀌기 전 값을 남긴다(이 파일이 올라간 뒤부터).
CREATE TABLE IF NOT EXISTS private.staff_schedule_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES public.facility_staff(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT now(),
  work_weekdays smallint[], weekday_hours jsonb, default_start_time time, default_end_time time, default_break_minutes integer
);
CREATE INDEX IF NOT EXISTS staff_schedule_history_staff_idx ON private.staff_schedule_history(staff_id, changed_at, id);
ALTER TABLE private.staff_schedule_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.staff_schedule_history FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION private.staff_schedule_history_save()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO private.staff_schedule_history(staff_id, work_weekdays, weekday_hours, default_start_time, default_end_time, default_break_minutes)
  VALUES (OLD.id, OLD.work_weekdays, OLD.weekday_hours, OLD.default_start_time, OLD.default_end_time, OLD.default_break_minutes);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.staff_schedule_history_save() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_staff_schedule_history ON public.facility_staff;
CREATE TRIGGER trg_staff_schedule_history AFTER UPDATE ON public.facility_staff FOR EACH ROW
  WHEN (NEW.worker_kind = 'staff' AND (OLD.work_weekdays, OLD.weekday_hours, OLD.default_start_time, OLD.default_end_time, OLD.default_break_minutes)
        IS DISTINCT FROM (NEW.work_weekdays, NEW.weekday_hours, NEW.default_start_time, NEW.default_end_time, NEW.default_break_minutes))
  EXECUTE FUNCTION private.staff_schedule_history_save();
-- 그날 기준 분(하루 상한까지). private.staff_contract_minutes_on 과 같은 식, 값만 받아서 셈.
CREATE OR REPLACE FUNCTION private.schedule_day_minutes(p_start time, p_end time, p_hours jsonb, p_break integer, p_date date, p_cap integer)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(least(p_cap, greatest(0, (CASE WHEN e <= st THEN 1440 ELSE 0 END
           + (extract(hour FROM e) * 60 + extract(minute FROM e))::integer - (extract(hour FROM st) * 60 + extract(minute FROM st))::integer)
           - coalesce(p_break, 0))), 0)
  FROM (SELECT public.staff_start_time_on(p_start, p_hours, p_date) AS st, public.staff_end_time_on(p_end, p_hours, p_date) AS e) x;
$$;
REVOKE ALL ON FUNCTION private.schedule_day_minutes(time, time, jsonb, integer, date, integer) FROM PUBLIC;
-- 그날(KST) 뒤에 처음 바뀌기 전 값 = 그날 유효했던 값. 바뀐 적이 없으면 지금 값.
CREATE OR REPLACE FUNCTION private.staff_schedule_on(p_staff_id uuid, p_date date)
RETURNS TABLE(is_workday boolean, day_minutes integer, weekly_minutes integer, changed_after boolean, now_pays boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH now_v AS (
    SELECT s.work_weekdays AS wd, s.weekday_hours AS wh, s.default_start_time AS st, s.default_end_time AS en, s.default_break_minutes AS br
    FROM public.facility_staff s WHERE s.id = p_staff_id
  ), old_v AS (
    SELECT h.work_weekdays AS wd, h.weekday_hours AS wh, h.default_start_time AS st, h.default_end_time AS en, h.default_break_minutes AS br
    FROM private.staff_schedule_history h
    WHERE h.staff_id = p_staff_id AND (h.changed_at AT TIME ZONE 'Asia/Seoul')::date > p_date
    ORDER BY h.changed_at, h.id LIMIT 1
  ), v AS (
    SELECT 'old' AS src, * FROM old_v UNION ALL SELECT 'now', * FROM now_v
  ), m AS (
    SELECT v.src, coalesce(extract(isodow FROM p_date)::smallint = ANY (v.wd), false) AS isw,
      private.schedule_day_minutes(v.st, v.en, v.wh, v.br, p_date, private.staff_daily_cap_minutes(p_staff_id)) AS dm,
      least(2400, coalesce((SELECT sum(private.schedule_day_minutes(v.st, v.en, v.wh, v.br, date '2024-01-01' + (d - 1), private.staff_daily_cap_minutes(p_staff_id)))
                            FROM unnest(v.wd) d WHERE d BETWEEN 1 AND 7), 0))::integer AS wm
    FROM v
  )
  SELECT p.isw, p.dm, p.wm, (p.isw, p.dm, p.wm >= 900) IS DISTINCT FROM (n.isw, n.dm, n.wm >= 900),
         n.isw AND n.dm > 0 AND n.wm >= 900
  FROM (SELECT * FROM m ORDER BY (src = 'old') DESC LIMIT 1) p CROSS JOIN (SELECT * FROM m WHERE src = 'now') n;
$$;
REVOKE ALL ON FUNCTION private.staff_schedule_on(uuid, date) FROM PUBLIC;

-- ── 1. 공휴일 표 · 판정 ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.kr_public_holiday(p_date date)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT h.name FROM (VALUES
    ('2026-01-01', '신정'),
    ('2026-02-16', '설날 연휴'),
    ('2026-02-17', '설날'),
    ('2026-02-18', '설날 연휴'),
    ('2026-03-01', '삼일절'),
    ('2026-03-02', '대체공휴일'),
    ('2026-05-01', '노동절'),
    ('2026-05-05', '어린이날'),
    ('2026-05-24', '부처님오신날'),
    ('2026-05-25', '대체공휴일'),
    ('2026-06-03', '지방선거'),
    ('2026-06-06', '현충일'),
    ('2026-07-17', '제헌절'),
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
    ('2027-05-01', '노동절'),
    ('2027-05-03', '대체공휴일'),
    ('2027-05-05', '어린이날'),
    ('2027-05-13', '부처님오신날'),
    ('2027-06-06', '현충일'),
    ('2027-07-17', '제헌절'),
    ('2027-07-19', '대체공휴일'),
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
CREATE OR REPLACE FUNCTION private.staff_leave_public_holiday(p_staff_id uuid, p_date date)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT private.kr_public_holiday(p_date)
  FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id
  WHERE s.id = p_staff_id
    -- 노동절(5/1)은 5인 미만도 유급휴일이다. 그 밖의 공휴일은 5인 이상(또는 인원 모름)만.
    AND (f.is_5plus IS NOT FALSE OR to_char(p_date, 'MM-DD') = '05-01');
$$;
REVOKE ALL ON FUNCTION private.staff_leave_public_holiday(uuid, date) FROM PUBLIC;

-- ── 2. 월 급여 계산 v3 ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_month_calc(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  c_version constant integer := 3;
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
  -- 공휴일 유급(v3)
  v_open_dates date[] := '{}';
  v_excl_dates date[] := '{}';   -- 출근은 찍혔지만 확정되지 않아 금액에 안 센 날
  v_hden integer;
  v_sched record;
  v_hd date;
  v_hbase integer;
  v_hrest numeric;
  v_hw numeric;
  v_hprem numeric;
  v_hpart numeric;
  v_hol_raw jsonb := '[]'::jsonb;
  v_hol_lines jsonb := '[]'::jsonb;
  v_hol_warn jsonb := '[]'::jsonb;
  v_hol_work jsonb := '[]'::jsonb;
  v_hol_min numeric := 0;
  v_hol_amount bigint;
  v_leave_total bigint;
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
      'leave_lines', '[]'::jsonb, 'leave_warnings', '[]'::jsonb, 'leave_not_in_frozen', NULL,
      'holiday_minutes', 0, 'holiday_amount', NULL, 'holiday_lines', '[]'::jsonb, 'holiday_warnings', '[]'::jsonb,
      'holiday_work', '[]'::jsonb, 'holiday_not_in_frozen', NULL);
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
      v_open_dates := v_open_dates || v_rec.work_date;
      v_lines := v_lines || jsonb_build_object('attendance_id', v_rec.id, 'work_date', v_rec.work_date, 'status', v_rec.status,
        'kind', v_kind, 'counted', false);
      CONTINUE;
    ELSIF v_kind = 'excluded' THEN
      v_excluded := v_excluded + 1;
      IF v_rec.check_in_at IS NOT NULL THEN v_excl_dates := v_excl_dates || v_rec.work_date; END IF;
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

  -- 공휴일 유급(v3, 2026-12-24): 그 직원의 근무요일인 공휴일에 쉬면 그날 계약 분(하루 상한까지) × 그날 단가.
  --   대상: 5인 이상(또는 모름) 사업장의 공휴일 + 모든 사업장의 노동절 · 주 소정 15시간 이상 · 재직 · 그 달에 센 근무나 유급휴가가 있음.
  --   오늘(KST)까지 지난 공휴일만 센다(앞으로 올 공휴일은 그날 일할 수도 있음). 시작 = private.holiday_pay_start().
  --   그날 일했으면(열린 근태 포함) 자동으로 더하지 않고 holiday_work 로 알린다 — 서면 휴일대체를 한 사업장은 해당 없음(결정 2A).
  --   병가·기타(무급) 휴가가 덮은 공휴일은 더하지 않고 알린다. 월급 직원은 월급에 들어 있음(근무한 날만 알림).
  -- 근무요일·시간·주 소정은 그 공휴일에 유효했던 값(private.staff_schedule_on). 뒤에 바꿔도 지난 공휴일은 그대로다.
    FOR v_hd IN SELECT g::date FROM generate_series(greatest(v_lo, private.holiday_pay_start()), least(v_hi, private.kst_today()), interval '1 day') g LOOP
      v_hname := private.staff_leave_public_holiday(p_staff_id, v_hd);
      CONTINUE WHEN v_hname IS NULL;
      SELECT * INTO v_sched FROM private.staff_schedule_on(p_staff_id, v_hd);
      -- 그날 기준으로는 대상이 아닌데 뒤에 바꾼 지금 기준으로는 대상: 처음 입력이 틀렸을 수 있어 알린다.
      IF v_sched.now_pays AND (NOT v_sched.is_workday OR v_sched.day_minutes <= 0 OR v_sched.weekly_minutes < 900) AND NOT v_hd = ANY (v_days)
         AND (SELECT r.pay_basis FROM private.staff_pay_rate_on(p_staff_id, v_hd) r) IS DISTINCT FROM 'monthly' THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'staff_changed_unpaid', 'work_date', v_hd, 'name', v_hname);
      END IF;
      CONTINUE WHEN v_sched.weekly_minutes < 900;
      v_hden := v_sched.day_minutes;
      v_hbase := CASE WHEN v_sched.is_workday THEN v_hden ELSE 0 END;
      v_hw := coalesce((v_worked->>v_hd::text)::numeric, 0);
      SELECT r.id, r.pay_basis, r.pay_rate, r.is_initial, r.initial_confirmed INTO v_rate
      FROM private.staff_pay_rate_on(p_staff_id, v_hd) r;
      -- 승인된 유급휴가로 이미 넣은 분(12/24 전에 공휴일까지 차감된 휴가)은 빼고 남은 분만.
      v_hrest := greatest(0, v_hbase - coalesce((v_leave_used->>v_hd::text)::numeric, 0));
      -- 일한 날 = 센 근태가 있는 날(인정 0분이어도 일급은 이미 들어가 있다)
      IF v_hd = ANY (v_days) THEN
        -- 일한 공휴일: 유급휴일분(근무요일일 때) + 가산(8시간까지 50%, 넘는 분 100%, 5인 미만은 가산 없음). 금액은 알림용.
        IF v_rate.pay_basis = 'hourly' THEN
          v_hpart := v_hrest * v_rate.pay_rate / 60;
          v_hprem := (least(v_hw, 480) * 0.5 + greatest(v_hw - 480, 0)) * v_rate.pay_rate / 60;
        ELSIF v_rate.pay_basis = 'daily' AND v_hden > 0 THEN
          v_hpart := v_hrest * v_rate.pay_rate / v_hden;
          v_hprem := (least(v_hw, 480) * 0.5 + greatest(v_hw - 480, 0)) * v_rate.pay_rate / v_hden;
        ELSE
          v_hpart := NULL; v_hprem := NULL;
        END IF;
        IF v_five IS FALSE THEN v_hprem := CASE WHEN v_hprem IS NULL THEN NULL ELSE 0 END; END IF;
        v_hol_work := v_hol_work || jsonb_build_object('work_date', v_hd, 'name', v_hname, 'worked_minutes', v_hw, 'day_minutes', v_hbase,
          'pay_basis', v_rate.pay_basis, 'premium_applies', v_five IS NOT FALSE,
          'holiday_amount', round(v_hpart)::bigint, 'premium_amount', round(v_hprem)::bigint);
        CONTINUE;
      END IF;
      CONTINUE WHEN v_hd = ANY (v_open_dates) OR v_hrest <= 0;
      CONTINUE WHEN v_rate.pay_basis = 'monthly';  -- 월급에 들어 있음
      IF v_hd = ANY (v_excl_dates) THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'unconfirmed_attendance', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      -- 연차수당 전에 승인된 옛 유급휴가(분 기준 없음)가 덮은 공휴일: 그 시간은 이미 '따로 지급' 안내에 들어 있다 → 두 번 안 나가게 넣지 않음.
      IF EXISTS (SELECT 1 FROM public.staff_leave_requests l WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id
                 AND l.status = 'approved' AND l.leave_type = 'annual'
                 AND (l.minutes_basis IS DISTINCT FROM 'contract' OR l.leave_days IS NULL) AND v_hd BETWEEN l.start_date AND l.end_date) THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'legacy_leave', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      -- 옛 반차·시간차는 그 시간만 빼고 남은 분을 넣는다.
      v_hrest := greatest(0, v_hrest - coalesce((SELECT sum(l.requested_minutes) FROM public.staff_leave_requests l
        WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id AND l.status = 'approved'
          AND l.leave_type IN ('half_day','quarter_day','hourly') AND l.start_date = v_hd
          AND (l.minutes_basis IS DISTINCT FROM 'contract' OR l.leave_days IS NULL)), 0));
      CONTINUE WHEN v_hrest <= 0;
      IF EXISTS (SELECT 1 FROM public.staff_leave_requests l WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id
                 AND l.status = 'approved' AND l.leave_type IN ('sick','other') AND v_hd BETWEEN l.start_date AND l.end_date) THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'unpaid_leave', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      IF v_staff.status = 'leave' THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'on_leave', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      IF v_staff.status = 'ended' AND v_staff.contract_end IS NULL THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'ended_no_date', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      IF v_minutes = 0 AND v_leave_min = 0 THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'no_work_month', 'work_date', v_hd, 'name', v_hname);
        CONTINUE;
      END IF;
      IF v_rate.id IS NULL THEN
        v_missing := v_missing + 1;
        CONTINUE;
      END IF;
      v_rate_ids := v_rate_ids || v_rate.id;
      IF v_rate.is_initial AND NOT v_rate.initial_confirmed THEN v_unconfirmed := v_unconfirmed + 1; END IF;
      IF v_rate.pay_basis = 'hourly' THEN
        v_n := v_hrest * v_rate.pay_rate; v_den := 60;
        v_ref := private.minimum_wage_reference((v_hd + time '09:00') AT TIME ZONE 'Asia/Seoul', (v_hd + time '10:00') AT TIME ZONE 'Asia/Seoul');
        IF v_ref IS NOT NULL AND v_rate.pay_rate < v_ref THEN
          v_hol_warn := v_hol_warn || jsonb_build_object('code', 'below_minimum', 'work_date', v_hd, 'name', v_hname,
            'pay_rate', v_rate.pay_rate, 'minimum_reference', v_ref);
        END IF;
      ELSE
        v_n := v_rate.pay_rate::numeric * v_hrest; v_den := v_hbase;
      END IF;
      -- 공휴일 뒤에 근무시간·요일을 바꿨으면 그날 기준으로 셌다고 알린다(처음 입력이 틀렸던 경우를 확인하게).
      IF v_sched.changed_after THEN
        v_hol_warn := v_hol_warn || jsonb_build_object('code', 'staff_changed', 'work_date', v_hd, 'name', v_hname, 'minutes', v_hrest);
      END IF;
      v_hol_min := v_hol_min + v_hrest;
      v_hol_raw := v_hol_raw || jsonb_build_object('work_date', v_hd, 'name', v_hname, 'minutes', v_hrest, 'day_minutes', v_hbase,
        'pay_basis', v_rate.pay_basis, 'pay_rate', v_rate.pay_rate, '_n', v_n, '_d', v_den);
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
  FOR v_lr IN SELECT t.l FROM jsonb_array_elements(v_hol_raw) AS t(l) LOOP
    v_lcm := lcm(v_lcm, (v_lr.l->>'_d')::numeric);
  END LOOP;
  v_work_units := v_hourly_num * (v_lcm / 60) + v_daily_sum::numeric * v_lcm;
  IF v_gross IS NULL THEN
    v_total := NULL; v_leave_amount := NULL; v_hol_amount := NULL;
  ELSIF v_eff_bases = ARRAY['monthly'] THEN
    v_total := v_gross; v_leave_amount := 0; v_hol_amount := 0;
  ELSE
    v_units := v_work_units;
    FOR v_lr IN SELECT t.l, t.ord FROM jsonb_array_elements(v_leave_raw) WITH ORDINALITY AS t(l, ord) LOOP
      IF (v_lr.l->>'paid')::boolean THEN v_units := v_units + (v_lr.l->>'_n')::numeric * (v_lcm / (v_lr.l->>'_d')::numeric); END IF;
    END LOOP;
    -- 휴가까지의 합은 v2 와 같은 값(v2 로 확정한 달과 견줄 수 있게), 공휴일은 그 위에 더해 총액에서 한 번 더 나눈다.
    v_leave_total := private.round_half_up_ratio(v_units, v_lcm);
    v_leave_amount := v_leave_total - v_work_gross;
    FOR v_lr IN SELECT t.l FROM jsonb_array_elements(v_hol_raw) AS t(l) LOOP
      v_units := v_units + (v_lr.l->>'_n')::numeric * (v_lcm / (v_lr.l->>'_d')::numeric);
    END LOOP;
    v_total := private.round_half_up_ratio(v_units, v_lcm);
    v_hol_amount := v_total - v_leave_total;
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
  FOR v_lr IN SELECT t.l, t.ord FROM jsonb_array_elements(v_hol_raw) WITH ORDINALITY AS t(l, ord) ORDER BY t.ord LOOP
    IF v_total IS NULL THEN
      v_hol_lines := v_hol_lines || ((v_lr.l - '_n' - '_d') || jsonb_build_object('amount', NULL));
    ELSE
      v_lcum := v_lcum + (v_lr.l->>'_n')::numeric * (v_lcm / (v_lr.l->>'_d')::numeric);
      v_hol_lines := v_hol_lines || ((v_lr.l - '_n' - '_d') || jsonb_build_object('amount', private.round_half_up_ratio(v_lcum, v_lcm) - v_lprev));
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
    'calc_token', md5(v_token_src || '|' || coalesce((SELECT string_agg(DISTINCT x::text, ',' ORDER BY x::text) FROM unnest(v_rate_ids) x), '')
      || '|holiday:' || v_hol_raw::text || v_hol_work::text || v_hol_warn::text),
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
    'leave_not_in_frozen', NULL,
    'holiday_minutes', v_hol_min,
    'holiday_amount', v_hol_amount,
    'holiday_lines', v_hol_lines,
    'holiday_warnings', v_hol_warn,
    'holiday_work', v_hol_work,
    'holiday_not_in_frozen', NULL);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_calc(uuid, uuid, date) FROM PUBLIC;

-- ── 3. 확정 달 분기 ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_month_pay(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_calc jsonb;
  v_pay public.staff_wage_payments%ROWTYPE;
  v_v1 boolean;
  v_v3 boolean;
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
  v_v3 := coalesce(v_pay.calc_version, 0) >= 3;
  -- 공휴일 유급이 없던 판(v2)으로 확정한 달은 근태 + 휴가끼리 견주고, 공휴일 금액은 holiday_not_in_frozen 으로 따로 알린다.
  v_cur := CASE WHEN v_v1 THEN (v_calc->>'work_gross')::bigint
                WHEN NOT v_v3 THEN (v_calc->>'gross')::bigint - coalesce((v_calc->>'holiday_amount')::bigint, 0)
                -- v3: 공휴일분은 저장된 날짜·분으로 견주고 단가 정정만 반영한다(사업장 인원처럼 이력 없는 값이 바뀌어 거짓 차액이 생기지 않게).
                ELSE (v_calc->>'gross')::bigint - coalesce((v_calc->>'holiday_amount')::bigint, 0)
                     + coalesce((v_pay.calc_detail->>'holiday_amount')::bigint, (v_calc->>'holiday_amount')::bigint, 0)
                     + coalesce((SELECT round(sum((r.pay_rate - (h->>'pay_rate')::numeric) * (h->>'minutes')::numeric
                                                  / CASE WHEN r.pay_basis = 'hourly' THEN 60 ELSE (h->>'day_minutes')::numeric END))
                                 FROM jsonb_array_elements(coalesce(v_pay.calc_detail->'holiday_lines', '[]'::jsonb)) h
                                 CROSS JOIN LATERAL private.staff_pay_rate_on(p_staff_id, (h->>'work_date')::date) r
                                 WHERE r.pay_basis = h->>'pay_basis'), 0)::bigint END;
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
                                THEN (v_calc->>'leave_amount')::bigint END,
    'holiday_minutes', CASE WHEN v_v3 THEN coalesce((v_pay.calc_detail->>'holiday_minutes')::numeric, 0) ELSE 0 END,
    'holiday_amount', CASE WHEN v_v3 THEN (v_pay.calc_detail->>'holiday_amount')::bigint ELSE 0 END,
    'holiday_lines', CASE WHEN v_v3 THEN coalesce(v_pay.calc_detail->'holiday_lines', '[]'::jsonb) ELSE '[]'::jsonb END,
    'holiday_warnings', CASE WHEN v_v3 THEN coalesce(v_pay.calc_detail->'holiday_warnings', '[]'::jsonb)
      -- 일한 공휴일로 확정했는데 그날 근태가 없어진 달: 차액만으로는 알 수 없어 확인하게 알린다.
      || coalesce((SELECT jsonb_agg(jsonb_build_object('code', 'work_removed', 'work_date', n->'work_date', 'name', n->'name', 'amount', n->'amount'))
                   FROM jsonb_array_elements(v_calc->'holiday_lines') n
                   WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_pay.calc_detail->'holiday_work', '[]'::jsonb)) o
                                 WHERE o->>'work_date' = n->>'work_date')), '[]'::jsonb) ELSE '[]'::jsonb END,
    'holiday_work', CASE WHEN v_v3 THEN coalesce(v_pay.calc_detail->'holiday_work', '[]'::jsonb) ELSE '[]'::jsonb END,
    'holiday_not_in_frozen', CASE WHEN NOT v_v3 AND coalesce((v_calc->>'holiday_amount')::bigint, 0) > 0
                                  THEN (v_calc->>'holiday_amount')::bigint END);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay(uuid, uuid, date) FROM PUBLIC;

-- ── 4. 근무자 본인 카드 ────────────────────────────────────────────────────────────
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
    'holiday_minutes', coalesce(p->'holiday_minutes', '0'::jsonb),
    'holiday_amount', CASE WHEN p ? 'holiday_amount' THEN p->'holiday_amount' ELSE '0'::jsonb END,
    'holiday_not_in_frozen', p->'holiday_not_in_frozen',
    'holiday_lines', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', h->'work_date', 'name', h->'name',
        'minutes', h->'minutes', 'amount', h->'amount')) FROM jsonb_array_elements(p->'holiday_lines') h), '[]'::jsonb),
    'leave_lines', coalesce((SELECT jsonb_agg(jsonb_build_object('work_date', l->'work_date', 'leave_type', l->'leave_type',
        'half_day_period', l->'half_day_period', 'paid', l->'paid', 'minutes', l->'minutes', 'amount', l->'amount', 'note', l->'note'))
        FROM jsonb_array_elements(p->'leave_lines') l), '[]'::jsonb));
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay_for_worker(jsonb) FROM PUBLIC;
