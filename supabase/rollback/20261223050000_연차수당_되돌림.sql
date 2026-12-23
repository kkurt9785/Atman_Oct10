-- 20261223050000_staff_leave_pay.sql 되돌림 — 마이그레이션 폴더 밖(db push 가 적용하지 않음). 사용자가 SQL 편집기·psql 로 한 번에 실행.
-- 함수 본문은 이 마이그레이션 직전(7차 + 20261223041000) 운영과 같은 정의를 그대로 붙였다(5090 DB 사본 pg_get_functiondef).
-- 주의
--   1. 휴가 분·잔여 칸을 정수로 되돌릴 때 소수 분(반반차 97.5 등)은 반올림된다(되돌린 뒤 잔여가 0.5분 단위로 어긋날 수 있음).
--   2. 새 행의 날짜별 기록(leave_days)·기준 표시(minutes_basis) 칸을 지운다. 다시 올리면 그 행들은 옛 기록(금액 0)으로 보인다.
--   3. v2 로 확정한 급여 행(calc_version 2)은 그대로 남는다(확정 행은 고치지 않음). 되돌린 계산은 휴가 금액을 빼므로
--      그 달 화면에 '확정 뒤 차액'(−휴가 금액)이 보일 수 있다 — 표시만.
--   4. 휴가 취소 마이그레이션(20261223130000)이 이미 올라가 있으면 그 되돌림을 먼저 실행한다.
BEGIN;

-- 승인 함수: 휴가 행 잠금 줄 빼기
DO $unlock$
DECLARE
  fn regprocedure := 'public.transition_staff_wage_payment(uuid,uuid,date,text,text,boolean,integer,text)'::regprocedure;
  def text;
  addition text := E'  ORDER BY a.id FOR UPDATE;\n  -- 3c. 그 달에 걸친 휴가 행 잠금(연차수당 v2)\n  PERFORM l.id FROM public.staff_leave_requests l\n  WHERE l.staff_id = p_staff_id AND l.facility_id = p_facility_id AND l.start_date <= v_end AND l.end_date >= p_month\n  ORDER BY l.id FOR UPDATE;\n';
BEGIN
  def := pg_get_functiondef(fn);
  IF position(addition IN def) > 0 THEN
    EXECUTE replace(def, addition, E'  ORDER BY a.id FOR UPDATE;\n');
  END IF;
END;
$unlock$;

-- 계산 v1 · 확정 분기 v1 · 근무자 카드 v1
CREATE OR REPLACE FUNCTION private.staff_month_calc(p_facility_id uuid, p_staff_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_version constant integer := 1;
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
BEGIN
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month <> date_trunc('month', p_month)::date THEN
    RAISE EXCEPTION '급여기간을 확인해 주세요.';
  END IF;
  v_end := (p_month + interval '1 month' - interval '1 day')::date;
  SELECT * INTO v_staff FROM public.facility_staff WHERE id = p_staff_id AND facility_id = p_facility_id;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;

  -- 토큰 재료(모든 결과 공통): 판·계약·근태·최저임금 표 판·지급 행
  v_token_src := concat_ws('|', 'calc', c_version, v_staff.pay_version, v_staff.contract_start, v_staff.contract_end,
    v_staff.worker_kind, v_staff.status,
    (SELECT string_agg(concat_ws(',', a.id, a.status, a.check_in_at, a.check_out_at, a.break_minutes, a.work_date), ';' ORDER BY a.id)
       FROM public.staff_attendances a
      WHERE a.staff_id = p_staff_id AND a.facility_id = p_facility_id AND a.work_date BETWEEN p_month AND v_end),
    (SELECT concat_ws(',', count(*), max(r.updated_at), string_agg(r.year || ':' || r.hourly_wage, ',' ORDER BY r.year))
       FROM private.minimum_wage_rates r),
    (SELECT concat_ws(',', p.id, p.status, p.updated_at, p.gross_amount, p.net_amount, p.deduction_status)
       FROM public.staff_wage_payments p WHERE p.staff_id = p_staff_id AND p.period_month = p_month));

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
      'calc_token', md5(v_token_src), 'calc_version', c_version, 'stored', NULL, 'after_freeze_diff', NULL);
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

  -- 계약 구간에 걸친 단가와 실제로 센 근태의 단가를 모두 본다. 입사 전·퇴사 뒤 근태도 합계와 같은 기준이다.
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

  -- 금액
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

  -- 구간 금액: 자동 금액이 있을 때만. 시급은 누적 반올림의 차(구간 합 = 총액), 일급은 그날 일급의 합, 월급은 월급 하나.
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

  RETURN jsonb_build_object(
    'state', 'draft',
    'approvable', jsonb_array_length(v_blockers) = 0,
    'blockers', v_blockers,
    'gross', v_gross,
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
    'after_freeze_diff', NULL);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_calc(uuid, uuid, date) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.staff_month_pay(p_facility_id uuid, p_staff_id uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_calc jsonb;
  v_pay public.staff_wage_payments%ROWTYPE;
BEGIN
  v_calc := private.staff_month_calc(p_facility_id, p_staff_id, p_month);
  SELECT * INTO v_pay FROM public.staff_wage_payments p
  WHERE p.staff_id = p_staff_id AND p.facility_id = p_facility_id AND p.period_month = p_month;
  IF NOT FOUND OR v_pay.status NOT IN ('approved','exported','paid') THEN
    RETURN v_calc;
  END IF;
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
    'after_freeze_diff', CASE WHEN (v_calc->>'gross') IS NOT NULL
        AND (v_calc->>'gross')::bigint <> coalesce((v_pay.calc_detail->>'auto_gross')::bigint, v_pay.gross_amount)
      THEN jsonb_build_object('amount', (v_calc->>'gross')::bigint - coalesce((v_pay.calc_detail->>'auto_gross')::bigint, v_pay.gross_amount),
                              'current_gross', (v_calc->>'gross')::bigint,
                              'stored_gross', v_pay.gross_amount, 'note', '확정 뒤 바뀐 단가로 다시 계산한 차이(별도 정정 대상, 표시만)') END);
END;
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay(uuid, uuid, date) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.staff_month_pay_for_worker(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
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
        'paid_at', p->'stored'->'paid_at', 'legacy', p->'stored'->'legacy') END);
$function$;
REVOKE ALL ON FUNCTION private.staff_month_pay_for_worker(jsonb) FROM PUBLIC;

-- 근무자 본인 급여 목록(사업장 5인 여부 칸 빼기)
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
      'staff_id', s.id, 'facility_id', s.facility_id, 'facility_name', f.name, 'month', p_month,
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

-- 휴가 승인: 다시 계산 없음(바꾸기 전)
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
BEGIN
  IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION '승인 여부를 확인해 주세요.'; END IF;
  SELECT * INTO v_request FROM public.staff_leave_requests
  WHERE id = p_request_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND OR public.can_manage_facility(v_request.facility_id, ARRAY['owner','operator','super']::text[]) IS DISTINCT FROM true THEN
    RAISE EXCEPTION '처리할 수 없는 휴가 신청이에요.';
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

-- 부여: 일수 × 480
CREATE OR REPLACE FUNCTION public.set_staff_leave_grant(p_facility_id uuid, p_staff_id uuid, p_year integer, p_granted_days numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_balance public.staff_leave_balances%ROWTYPE;v_minutes integer;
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
  v_minutes := round(p_granted_days*480)::integer;
  SELECT * INTO v_balance FROM public.staff_leave_balances WHERE staff_id=p_staff_id AND leave_year=p_year FOR UPDATE;
  IF FOUND THEN
    IF v_minutes<v_balance.used_minutes THEN RAISE EXCEPTION '이미 사용한 휴가보다 총 부여시간을 작게 설정할 수 없어요.'; END IF;
    UPDATE public.staff_leave_balances SET granted_minutes=v_minutes,updated_at=now() WHERE id=v_balance.id;
  ELSE
    INSERT INTO public.staff_leave_balances(facility_id,staff_id,leave_year,granted_minutes,used_minutes,updated_at)
    VALUES(p_facility_id,p_staff_id,p_year,v_minutes,0,now());
  END IF;
END;
$function$;
DROP FUNCTION IF EXISTS public.set_staff_leave_grant_minutes(uuid, uuid, integer, integer);
DROP FUNCTION IF EXISTS private.set_staff_leave_grant_core(uuid, uuid, integer, numeric);
DROP FUNCTION IF EXISTS private.leave_grant_minutes_from_days(uuid, numeric);

-- 휴가 분 계산: 정수(종일 480 고정)
DROP FUNCTION IF EXISTS public.calculate_staff_leave_minutes(uuid, text, date, date, integer);
CREATE FUNCTION public.calculate_staff_leave_minutes(p_staff_id uuid, p_leave_type text, p_start_date date, p_end_date date, p_hourly_minutes integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_weekdays smallint[];
  v_days integer;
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
  IF p_leave_type = 'half_day' THEN RETURN 240; END IF;
  IF p_leave_type = 'quarter_day' THEN RETURN 120; END IF;
  IF p_leave_type = 'hourly' THEN
    IF p_hourly_minutes IS NULL OR p_hourly_minutes < 60 OR p_hourly_minutes > 420
       OR p_hourly_minutes % 60 <> 0 THEN
      RAISE EXCEPTION '시간차는 1시간 단위로 1~7시간까지 신청할 수 있어요.';
    END IF;
    RETURN p_hourly_minutes;
  END IF;
  SELECT count(*)::integer INTO v_days
  FROM generate_series(p_start_date, p_end_date, interval '1 day') AS day
  WHERE extract(isodow from day)::smallint = ANY(v_weekdays);
  IF v_days <= 0 THEN RAISE EXCEPTION '선택 기간에 근무일이 없어요.'; END IF;
  RETURN v_days * 480;
END;
$function$;
REVOKE ALL ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_staff_leave_minutes(uuid, text, date, date, integer) TO authenticated, service_role;

-- 부르는 함수 4개 v_minutes 정수로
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
    IF position('v_minutes numeric' IN def) > 0 THEN
      EXECUTE replace(def, 'v_minutes numeric', 'v_minutes integer');
    END IF;
  END LOOP;
END;
$patch$;

-- 날짜별 기록 트리거·칸
DROP TRIGGER IF EXISTS trg_staff_leave_fill_days ON public.staff_leave_requests;
DROP FUNCTION IF EXISTS private.staff_leave_fill_days();
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_minutes_basis_check;
ALTER TABLE public.staff_leave_requests DROP COLUMN IF EXISTS leave_days, DROP COLUMN IF EXISTS minutes_basis;
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_requested_minutes_check;
ALTER TABLE public.staff_leave_balances DROP CONSTRAINT IF EXISTS staff_leave_balances_granted_minutes_check,
                                        DROP CONSTRAINT IF EXISTS staff_leave_balances_used_minutes_check;
ALTER TABLE public.staff_leave_requests ALTER COLUMN requested_minutes TYPE integer USING round(requested_minutes)::integer;
ALTER TABLE public.staff_leave_balances ALTER COLUMN granted_minutes TYPE integer USING round(granted_minutes)::integer,
                                        ALTER COLUMN used_minutes TYPE integer USING round(used_minutes)::integer;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_requested_minutes_check CHECK (requested_minutes > 0);
ALTER TABLE public.staff_leave_balances ADD CONSTRAINT staff_leave_balances_granted_minutes_check CHECK (granted_minutes >= 0),
                                        ADD CONSTRAINT staff_leave_balances_used_minutes_check CHECK (used_minutes >= 0);

-- 정책·부품 함수
DROP FUNCTION IF EXISTS private.staff_weekly_contract_minutes(uuid);
DROP FUNCTION IF EXISTS private.leave_part_minutes(text, integer, numeric);
DROP FUNCTION IF EXISTS private.staff_leave_day_base(uuid, date);
DROP FUNCTION IF EXISTS private.staff_contract_minutes_on(uuid, date);
DROP FUNCTION IF EXISTS private.leave_grant_minutes_rounded(numeric);
DROP FUNCTION IF EXISTS private.leave_grant_round_up_hours();
DROP FUNCTION IF EXISTS private.staff_daily_cap_minutes(uuid);
DROP FUNCTION IF EXISTS private.kr_public_holiday(date);
DROP FUNCTION IF EXISTS private.round_half_up_ratio(numeric, numeric);

COMMIT;
