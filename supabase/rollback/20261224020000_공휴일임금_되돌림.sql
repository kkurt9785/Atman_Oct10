-- 20261224020000_staff_holiday_pay.sql 되돌림 — 마이그레이션 폴더 밖. 사용자가 SQL 편집기·psql 로 한 번에 실행.
-- 함수들을 직전 정의(20261223050000·20261224010000)로 되돌린다. 앱은 되돌리지 않아도 된다(칸이 없으면 0).
-- 주의: v3 으로 확정한 급여 행은 저장값 그대로 남는다. 그 달 화면은 구간 합과 총액이 달라 오류로 보일 수 있으니, v3 확정이 생긴 뒤에는 되돌리지 말 것.
--   확인: SELECT count(*) FROM public.staff_wage_payments WHERE calc_version = 3 AND status IN ('approved','exported','paid');
BEGIN;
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
CREATE OR REPLACE FUNCTION private.staff_leave_public_holiday(p_staff_id uuid, p_date date)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT private.kr_public_holiday(p_date)
  FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id
  WHERE s.id = p_staff_id AND f.is_5plus IS NOT FALSE;
$$;
REVOKE ALL ON FUNCTION private.staff_leave_public_holiday(uuid, date) FROM PUBLIC;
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
DROP TRIGGER IF EXISTS trg_staff_schedule_history ON public.facility_staff;
DROP FUNCTION IF EXISTS private.staff_schedule_history_save();
DROP FUNCTION IF EXISTS private.staff_schedule_on(uuid, date);
DROP FUNCTION IF EXISTS private.schedule_day_minutes(time, time, jsonb, integer, date, integer);
DROP TABLE IF EXISTS private.staff_schedule_history;
DROP FUNCTION IF EXISTS private.holiday_pay_start();
DROP FUNCTION IF EXISTS private.kst_today();
COMMIT;
