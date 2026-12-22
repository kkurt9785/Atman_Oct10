-- 잇닿 돈 P0 조각 3b — 직원 월 급여 계산 한 곳·승인 (설계_최종.md §2.2~§2.5·§3.4·§4 단계 3b `…_staff_month_pay.sql`)
-- 7차 합본(12/22): 5090 원래 이름 20261222233000_staff_month_pay.sql → 운영 최신 마이그레이션(20261223020000) 뒤로 이름만 옮김.
-- 7차 v2(12/22): 승인 함수에 '근태 0일 월급 결근 공제 최종액'(hospital_qa_1105 ⑫ 결정 4b) 되살림 — 그 밖의 본문은 5090 판과 같다.
--
-- 바꾸는 것
--   1. `staff_wage_payments` 칸: calc_detail(결과 전체) · calc_token · calc_version · manual_reason. 옛 행은 NULL.
--   2. `private.staff_month_pay(사업장, 직원, 달)` — 직원 월 급여(금액·blockers·토큰)를 정하는 유일한 곳. 돌려주는 jsonb 모양은 §2.3 그대로
--      (조각3-결과.md 첫 장에 고정, 조각 4·5 가 여기에 붙는다). 계산은 `private.staff_month_calc`, 확정 달 분기는 이 함수.
--   3. 래퍼: `public.staff_month_pay_list(사업장, 달)`(관리자 화면·CSV) · `public.my_staff_month_pay(달)`(근무자 본인).
--   4. `public.transition_staff_wage_payment` — 새 서명(토큰·자동 마감·최종액·사유) 전체 본문, 1판 서명은 '승인'을 거절하고 이체 준비·지급 완료만.
--   5. `private.protect_frozen_staff_wage_payment` — 확정 행 보호·RPC 밖 승인 INSERT/전이 거절.
--
-- 지키는 것: 여러 번 돌려도 같다. 금액 UPDATE·확정 행 변경 없음. 부품 함수는 조각 2 소유(부르기만).
-- 잠금 순서: 월(attendance-period 권고 잠금, 1판 키) → 직원 행 → 지급 행 → 그 달 근태 행. 계산은 잠금을 얻은 다음 문장에서 한다(READ COMMITTED 새 스냅숏).

-- ── 1. 지급 행 칸 (§3.4) ──────────────────────────────────────────────────────────────
ALTER TABLE public.staff_wage_payments
  ADD COLUMN IF NOT EXISTS calc_detail jsonb,
  ADD COLUMN IF NOT EXISTS calc_token text,
  ADD COLUMN IF NOT EXISTS calc_version integer,
  ADD COLUMN IF NOT EXISTS manual_reason text;
COMMENT ON COLUMN public.staff_wage_payments.calc_detail IS '승인 시 계산 상세. gross는 원장 세전, 수동이면 auto_gross는 null이고 manual_gross는 최종액이다. 구간·근태와 승인 전 판단 근거는 유지한다. 옛 행은 NULL = 기존 확정 기록.';
COMMENT ON COLUMN public.staff_wage_payments.manual_reason IS '수동 최종액(needs_final_gross)의 사유(K13, 근로기준법 제48조 근거).';

-- ── 2. 계산 (§2.3) ────────────────────────────────────────────────────────────────────
-- 근무일(work_date, KST 출근일)의 달로만 센다. 단가는 근무일 단가(staff_pay_rate_on). 분은 paid_minutes(ms 절삭·분 0.5 올림).
-- 시급: Σ(분 × 그날 단가) ÷ 60 을 한 달에 한 번 반올림. 구간 금액은 누적 반올림의 차(구간 합 = 총액).
-- 일급: 근무일마다(같은 날 여러 건은 하루) 그날 일급. 월급: 계약이 그 달 전체를 덮고 그 달 유효 줄의 값이 하나일 때만 자동.
-- 방식이 둘 이상(근무가 한 구간에만 있어도)이면 needs_final_gross, gross=NULL.
-- 최저임금은 시급 근태만: 기준 = minimum_wage_reference(출근, 퇴근). NULL 이면 unknown_year(판정 보류, blocker 아님).
CREATE OR REPLACE FUNCTION private.staff_month_calc(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
$$;
REVOKE ALL ON FUNCTION private.staff_month_calc(uuid, uuid, date) FROM PUBLIC;

-- 확정 달 분기(§2.3 '확정'): approved·exported·paid 면 저장값만 돌려주고, 확정 뒤 바뀐 단가로 다시 계산한 차이는 표시용 after_freeze_diff.
-- 권한 확인 없음·직접 실행 권한 없음 — 래퍼만 부른다.
CREATE OR REPLACE FUNCTION private.staff_month_pay(p_facility_id uuid, p_staff_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
$$;
REVOKE ALL ON FUNCTION private.staff_month_pay(uuid, uuid, date) FROM PUBLIC;
COMMENT ON FUNCTION private.staff_month_pay(uuid, uuid, date) IS
  '직원 월 급여를 정하는 유일한 곳(§2.3). 권한 확인 없음 — staff_month_pay_list·my_staff_month_pay·transition_staff_wage_payment 만 부른다. 반환 모양은 조각3-결과.md 첫 장.';

-- ── 3. 래퍼 (§2.4) ────────────────────────────────────────────────────────────────────
-- 관리자 화면·CSV: 1판 급여 화면과 같은 권한(owner·operator·super + 급여 열람). 그 달 계약이 겹치는 직원(staff) 전부와
-- 그 달 확정 기록이 있는 행(퇴사·단기 옛 확정분 포함)을 한 번에 돌려준다. 하나의 jsonb 라 API 행 수 상한에 잘리지 않는다(U-X9 1,001명).
CREATE OR REPLACE FUNCTION public.staff_month_pay_list(p_facility_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_end date; v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']) IS NOT TRUE
     OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 조회 권한이 없어요.';
  END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month <> date_trunc('month', p_month)::date THEN
    RAISE EXCEPTION '급여기간을 확인해 주세요.';
  END IF;
  v_end := (p_month + interval '1 month' - interval '1 day')::date;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'staff_id', s.id, 'name', s.name, 'role', s.role, 'department', s.department, 'status', s.status,
      'worker_kind', s.worker_kind, 'worker_linked', s.worker_id IS NOT NULL,
      'contract_start', s.contract_start, 'contract_end', s.contract_end, 'pay_version', s.pay_version,
      'pay', private.staff_month_pay(p_facility_id, s.id, p_month)) ORDER BY s.name, s.id), '[]'::jsonb)
  INTO v_rows
  FROM public.facility_staff s
  WHERE s.facility_id = p_facility_id
    AND ((s.worker_kind = 'staff' AND (s.contract_start IS NULL OR s.contract_start <= v_end)
          AND (s.contract_end IS NULL OR s.contract_end >= p_month))
         OR EXISTS (SELECT 1 FROM public.staff_wage_payments p WHERE p.staff_id = s.id AND p.period_month = p_month
                      AND p.status IN ('approved','exported','paid')));
  RETURN jsonb_build_object('facility_id', p_facility_id, 'month', p_month, 'count', jsonb_array_length(v_rows), 'rows', v_rows);
END;
$$;

-- 근무자 본인: current_worker_id() 의 staff 연결만. 타인·작성자·계좌·감사 원문·토큰·사유·결과 내부 칸은 빼고 돌려준다. 이력 표는 열지 않는다.
CREATE OR REPLACE FUNCTION private.staff_month_pay_for_worker(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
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
$$;
REVOKE ALL ON FUNCTION private.staff_month_pay_for_worker(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.my_staff_month_pay(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
$$;

-- ── 4. 확정 행 보호 (§2.5) ─────────────────────────────────────────────────────────────
-- INSERT 와 초안→확정 전이는 transition_staff_wage_payment 안(세션 표시 app.wage_transition='rpc')에서만.
-- 확정 행(approved·exported·paid)은 세전·공제·지급·분·일·방식·단가·calc_detail·토큰·사유·대상·월을 못 바꾸고,
-- 상태는 approved → exported → paid 순방향만. 초안의 취소(draft → cancelled)는 그대로 된다.
CREATE OR REPLACE FUNCTION private.protect_frozen_staff_wage_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_rpc boolean := coalesce(current_setting('app.wage_transition', true), '') = 'rpc';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_rpc THEN
      RAISE EXCEPTION '급여 승인 기록은 급여 승인(transition_staff_wage_payment)으로만 만들 수 있어요.';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('approved','exported','paid') THEN
    IF NEW.gross_amount IS DISTINCT FROM OLD.gross_amount OR NEW.net_amount IS DISTINCT FROM OLD.net_amount
       OR NEW.deduction_status IS DISTINCT FROM OLD.deduction_status
       OR NEW.worked_minutes IS DISTINCT FROM OLD.worked_minutes OR NEW.worked_days IS DISTINCT FROM OLD.worked_days
       OR NEW.pay_basis IS DISTINCT FROM OLD.pay_basis OR NEW.pay_rate IS DISTINCT FROM OLD.pay_rate
       OR NEW.calc_detail IS DISTINCT FROM OLD.calc_detail OR NEW.calc_token IS DISTINCT FROM OLD.calc_token
       OR NEW.calc_version IS DISTINCT FROM OLD.calc_version OR NEW.manual_reason IS DISTINCT FROM OLD.manual_reason
       OR NEW.staff_id IS DISTINCT FROM OLD.staff_id OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
       OR NEW.period_month IS DISTINCT FROM OLD.period_month
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION '승인된 급여 기록의 금액·근무·단가·대상은 바꿀 수 없어요. 차액은 별도 정정 대상으로 관리해 주세요.';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT ((OLD.status = 'approved' AND NEW.status = 'exported') OR (OLD.status = 'exported' AND NEW.status = 'paid')) THEN
      RAISE EXCEPTION '승인된 급여 기록의 상태는 승인 → 이체 준비 → 지급 완료 순서로만 바뀌어요.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('approved','exported','paid') AND NOT v_rpc THEN
    RAISE EXCEPTION '급여 승인은 급여 승인(transition_staff_wage_payment)으로만 할 수 있어요.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_frozen_staff_wage_payment() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_protect_frozen_staff_wage_payment ON public.staff_wage_payments;
CREATE TRIGGER trg_protect_frozen_staff_wage_payment BEFORE INSERT OR UPDATE ON public.staff_wage_payments
  FOR EACH ROW EXECUTE FUNCTION private.protect_frozen_staff_wage_payment();
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.staff_wage_payments FROM anon, authenticated;

-- ── 5. 승인·이체 준비·지급 완료 RPC (§2.5) — 전체 본문 ─────────────────────────────────────────
-- 새 서명: 1판 인자 + p_calc_token(필수) · p_auto_close · p_final_gross · p_manual_reason. p_calc_token 에 기본값이 없어
-- 1판 서명(토큰 없음) 호출과 겹치지 않는다.
CREATE OR REPLACE FUNCTION public.transition_staff_wage_payment(
  p_facility_id uuid, p_staff_id uuid, p_month date, p_action text, p_calc_token text,
  p_auto_close boolean DEFAULT false, p_final_gross integer DEFAULT NULL, p_manual_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_staff public.facility_staff%ROWTYPE;
  v_payment public.staff_wage_payments%ROWTYPE;
  v_exists boolean;
  v_end date;
  v_quote jsonb;
  v_codes text[];
  v_gross bigint;
  v_manual boolean := false;
  v_auto bigint;
  v_reason text := nullif(btrim(coalesce(p_manual_reason, '')), '');
  v_status text;
  v_expected text;
  v_last jsonb;
  v_basis text;
  v_rate integer;
  v_closed_now boolean := false;
BEGIN
  -- 1. 권한·요청 확인(1판과 같은 권한: owner·super + 급여 열람)
  IF auth.uid() IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','super']) IS NOT TRUE
     OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 처리 권한이 없어요.';
  END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month <> date_trunc('month', p_month)::date
     OR p_action IS NULL OR p_action NOT IN ('approve','mark_exported','mark_paid') THEN
    RAISE EXCEPTION '급여기간과 처리 요청을 확인해 주세요.';
  END IF;
  v_end := (p_month + interval '1 month' - interval '1 day')::date;
  -- 2. 월 잠금(1판 키 그대로)
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:' || p_facility_id::text || ':' || p_month::text, 0));
  -- 3. 직원 행 → 지급 행
  SELECT * INTO v_staff FROM public.facility_staff WHERE id = p_staff_id AND facility_id = p_facility_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;
  SELECT * INTO v_payment FROM public.staff_wage_payments WHERE staff_id = p_staff_id AND period_month = p_month FOR UPDATE;
  v_exists := FOUND;
  IF v_exists AND v_payment.facility_id IS DISTINCT FROM p_facility_id THEN
    RAISE EXCEPTION '현재 급여 상태에서는 처리할 수 없어요. 새로고침 후 확인해 주세요.';
  END IF;

  IF p_action <> 'approve' THEN
    -- 이체 준비·지급 완료: 저장값으로만(다시 계산하지 않음). 단기 근무자의 옛 확정분도 진행할 수 있다(U-P20).
    v_expected := CASE p_action WHEN 'mark_exported' THEN 'approved' ELSE 'exported' END;
    v_status := CASE p_action WHEN 'mark_exported' THEN 'exported' ELSE 'paid' END;
    IF NOT v_exists OR v_payment.status IS DISTINCT FROM v_expected THEN
      RAISE EXCEPTION '현재 급여 상태에서는 처리할 수 없어요. 새로고침 후 확인해 주세요.';
    END IF;
    UPDATE public.staff_wage_payments SET status = v_status, updated_at = now(),
      exported_at = CASE WHEN p_action = 'mark_exported' THEN now() ELSE exported_at END,
      paid_at = CASE WHEN p_action = 'mark_paid' THEN now() ELSE paid_at END
    WHERE id = v_payment.id;
    INSERT INTO public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, after_data)
    VALUES ('admin', auth.uid(), 'staff_wage_payment.' || p_action, 'facility_staff', p_staff_id,
            jsonb_build_object('period_month', p_month, 'status', v_status));
    RETURN jsonb_build_object('status', v_status, 'payment_id', v_payment.id, 'gross_amount', v_payment.gross_amount,
                              'net_amount', v_payment.net_amount);
  END IF;

  -- 승인. 확정 달이면 "이미 승인됨"(두 번 눌러도 한 건).
  IF v_exists AND v_payment.status IN ('approved','exported','paid') THEN
    RAISE EXCEPTION '이미 승인된 달이에요. 새로고침하면 확정된 금액이 보여요.';
  END IF;
  IF v_exists AND v_payment.status <> 'draft' THEN
    RAISE EXCEPTION '현재 급여 상태에서는 처리할 수 없어요. 새로고침 후 확인해 주세요.';
  END IF;
  IF v_staff.worker_kind IS DISTINCT FROM 'staff' THEN
    RAISE EXCEPTION '단기 근무자는 직원 월 급여가 아니라 단기 근무 지급에서 정산해요.';
  END IF;
  IF p_month >= date_trunc('month', now() AT TIME ZONE 'Asia/Seoul')::date THEN
    RAISE EXCEPTION '급여 승인은 마감된 이전 달부터 가능해요.';
  END IF;
  -- 3b. 그 달 근태 행 잠금(1판과 같다 — 승인 중 퇴근·정정이 끼어들지 못함)
  PERFORM a.id FROM public.staff_attendances a
  WHERE a.staff_id = p_staff_id AND a.facility_id = p_facility_id AND a.work_date BETWEEN p_month AND v_end
  ORDER BY a.id FOR UPDATE;
  -- 4. 미마감이면 같은 트랜잭션에서 1판 마감과 같은 검사·기록. 뒤에서 실패하면 마감도 함께 취소된다.
  IF NOT EXISTS (SELECT 1 FROM public.attendance_period_closures c
                 WHERE c.facility_id = p_facility_id AND c.period_month = p_month AND c.status = 'closed') THEN
    IF NOT coalesce(p_auto_close, false) THEN
      RAISE EXCEPTION '근태 내역에서 해당 월을 먼저 마감해 주세요.';
    END IF;
    PERFORM public.set_attendance_period_state(p_facility_id, p_month, 'close', '급여 승인과 함께 마감');
    v_closed_now := true;
  END IF;
  -- 5. 잠금을 얻은 다음 문장에서 계산(새 스냅숏)
  v_quote := private.staff_month_pay(p_facility_id, p_staff_id, p_month);
  -- 6. 거절 순서: 확정 → 토큰 → 최저임금 미달(최종액으로도 우회 불가) → 다른 blocker → 최종액(수동 달) / 결근 공제액(근태 0일 월급 달)
  IF v_quote->>'state' = 'frozen' THEN
    RAISE EXCEPTION '이미 승인된 달이에요. 새로고침하면 확정된 금액이 보여요.';
  END IF;
  IF p_calc_token IS NULL OR p_calc_token IS DISTINCT FROM v_quote->>'calc_token' THEN
    RAISE EXCEPTION '금액이 바뀌었어요(다른 화면의 단가·근태·공제 변경). 새로고침한 뒤 다시 확인해 주세요.';
  END IF;
  SELECT coalesce(array_agg(b->>'code'), '{}') INTO v_codes FROM jsonb_array_elements(v_quote->'blockers') b;
  IF 'below_minimum' = ANY (v_codes) THEN
    RAISE EXCEPTION '최저임금 미달 근무가 %건 있어요(부족 %원). 미달 근무의 단가를 정정한 뒤 승인해 주세요. 최종액으로는 승인할 수 없어요.',
      v_quote->'blockers'->(array_position(v_codes, 'below_minimum') - 1)->'detail'->>'count',
      to_char((v_quote->>'shortfall_total')::bigint, 'FM999,999,999,999');
  END IF;
  IF 'not_staff' = ANY (v_codes) THEN
    RAISE EXCEPTION '단기 근무자는 직원 월 급여가 아니라 단기 근무 지급에서 정산해요.';
  END IF;
  IF 'no_contract' = ANY (v_codes) THEN
    RAISE EXCEPTION '이 직원의 계약기간과 급여기간이 겹치지 않아요.';
  END IF;
  IF 'config_required' = ANY (v_codes) THEN
    RAISE EXCEPTION '직원의 급여 기준을 먼저 설정해 주세요.';
  END IF;
  IF 'open_attendance' = ANY (v_codes) THEN
    RAISE EXCEPTION '퇴근 누락·승인 대기·잘못된 근태 %건을 먼저 정리해 주세요.',
      v_quote->'blockers'->(array_position(v_codes, 'open_attendance') - 1)->'detail'->>'count';
  END IF;
  IF 'initial_unconfirmed' = ANY (v_codes) THEN
    RAISE EXCEPTION '첫 단가를 지난 근무에도 적용할지 먼저 확인해 주세요(직원 단가 화면).';
  END IF;
  IF 'needs_final_gross' = ANY (v_codes) THEN
    IF p_final_gross IS NULL OR p_final_gross <= 0 OR v_reason IS NULL OR char_length(v_reason) < 5 THEN
      RAISE EXCEPTION '방식이 섞였거나 월중에 바뀐 달은 최종 세전액과 사유(5자 이상)를 넣어야 승인할 수 있어요.';
    END IF;
    v_gross := p_final_gross;
    v_manual := true;
    -- 승인 전의 판단 근거와 자동액 공란을 보존하고 원장과 상세에 같은 최종 세전액을 기록한다.
    v_quote := v_quote || jsonb_build_object('auto_gross', v_quote->'gross', 'manual_gross', v_gross, 'gross', v_gross);
  ELSIF p_final_gross IS NOT NULL THEN
    -- 근태 0일 월급 달(hospital_qa_1105 ⑫, 11/05 결정 4b): 자동 전액이 기본이되, 사업장이 결근을 확인했으면
    -- 승인할 때 공제한 최종액(자동 전액 이하, 1원 이상)을 받는다. 다른 자동 달은 최종액을 받지 않는다.
    v_auto := (v_quote->>'gross')::bigint;
    IF v_auto IS NULL OR v_auto <= 0 OR (v_quote->>'days')::integer <> 0
       OR jsonb_array_length(v_quote->'segments') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_quote->'segments') s WHERE s->>'pay_basis' IS DISTINCT FROM 'monthly') THEN
      RAISE EXCEPTION '자동으로 계산된 달은 최종액을 따로 넣지 않아요. 화면을 새로고침해 주세요.';
    END IF;
    IF p_final_gross <= 0 OR p_final_gross > v_auto THEN
      RAISE EXCEPTION '공제한 최종액은 1원 이상, 월급 %원 이하로 넣어 주세요.', to_char(v_auto, 'FM999,999,999,999');
    END IF;
    IF p_final_gross = v_auto THEN
      -- 기록만 빠진 달: 금액 그대로(공제 없음). 사유는 남기지 않는다.
      v_gross := v_auto;
      v_reason := NULL;
    ELSE
      v_gross := p_final_gross;
      v_manual := true;
      v_reason := coalesce(v_reason, '근태 0일 월급 · 결근 공제');
      -- 공제액·사유를 확정 상세에 남긴다. 구간 금액은 공란(수동 확정과 같은 모양 — 화면이 구간 합으로 금액을 만들지 않게).
      v_quote := v_quote || jsonb_build_object('auto_gross', v_auto, 'manual_gross', v_gross, 'gross', v_gross,
        'deduction', jsonb_build_object('kind', 'zero_attendance_monthly', 'amount', v_auto - v_gross, 'reason', v_reason),
        'segments', coalesce((SELECT jsonb_agg(s || jsonb_build_object('amount', NULL) ORDER BY o)
                              FROM jsonb_array_elements(v_quote->'segments') WITH ORDINALITY t(s, o)), '[]'::jsonb));
    END IF;
  ELSE
    v_gross := (v_quote->>'gross')::bigint;
    v_reason := NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.gig_payouts g WHERE g.staff_id = p_staff_id AND g.status <> 'cancelled'
             AND g.period_start <= v_end AND g.period_end >= p_month) THEN
    RAISE EXCEPTION '이 기간에 단기근로 지급 기록이 있어요. 중복 지급 여부를 먼저 확인해 주세요.';
  END IF;
  IF v_gross IS NULL OR v_gross <= 0 THEN RAISE EXCEPTION '지급 승인할 근무·급여 금액이 없어요.'; END IF;
  IF v_gross > 2147483647 THEN RAISE EXCEPTION '금액을 확인해 주세요.'; END IF;
  -- 7. 저장. 호환 칸 pay_basis·pay_rate 는 마지막 실제 구간(표시용).
  v_last := v_quote->'segments'->-1;
  v_basis := coalesce(v_last->>'pay_basis', (SELECT r.pay_basis FROM private.staff_pay_rate_on(p_staff_id, v_end) r));
  v_rate := coalesce((v_last->>'pay_rate')::integer, (SELECT r.pay_rate FROM private.staff_pay_rate_on(p_staff_id, v_end) r));
  IF v_basis IS NULL OR v_rate IS NULL THEN RAISE EXCEPTION '직원의 급여 기준을 먼저 설정해 주세요.'; END IF;
  PERFORM set_config('app.wage_transition', 'rpc', true);
  INSERT INTO public.staff_wage_payments (facility_id, staff_id, period_month, pay_basis, pay_rate, worked_minutes, worked_days,
    gross_amount, net_amount, status, approved_by, approved_at, updated_at, calc_detail, calc_token, calc_version, manual_reason)
  VALUES (p_facility_id, p_staff_id, p_month, v_basis, v_rate, (v_quote->>'minutes')::integer, (v_quote->>'days')::integer,
    v_gross, v_gross, 'approved', auth.uid(), now(), now(), v_quote, v_quote->>'calc_token', (v_quote->>'calc_version')::integer,
    CASE WHEN v_manual THEN v_reason END)
  ON CONFLICT (staff_id, period_month) DO UPDATE SET pay_basis = EXCLUDED.pay_basis, pay_rate = EXCLUDED.pay_rate,
    worked_minutes = EXCLUDED.worked_minutes, worked_days = EXCLUDED.worked_days, gross_amount = EXCLUDED.gross_amount,
    net_amount = EXCLUDED.net_amount, status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at, updated_at = EXCLUDED.updated_at, calc_detail = EXCLUDED.calc_detail,
    calc_token = EXCLUDED.calc_token, calc_version = EXCLUDED.calc_version, manual_reason = EXCLUDED.manual_reason
  RETURNING * INTO v_payment;
  PERFORM set_config('app.wage_transition', '', true);
  INSERT INTO public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, after_data)
  VALUES ('admin', auth.uid(), 'staff_wage_payment.approve', 'facility_staff', p_staff_id,
          jsonb_build_object('period_month', p_month, 'status', 'approved', 'gross_amount', v_gross, 'calc_token', v_quote->>'calc_token',
                             'manual', v_manual, 'auto_closed', v_closed_now)
            || CASE WHEN v_quote ? 'deduction' THEN jsonb_build_object('auto_gross', v_quote->'auto_gross',
                 'deduction_amount', v_quote->'deduction'->'amount', 'deduction_reason', v_reason) ELSE '{}'::jsonb END);
  RETURN jsonb_build_object('status', 'approved', 'payment_id', v_payment.id, 'gross_amount', v_gross,
    'worked_minutes', v_payment.worked_minutes, 'worked_days', v_payment.worked_days, 'manual', v_manual,
    'calc_token', v_payment.calc_token, 'auto_closed', v_closed_now);
END;
$$;

-- 1판 서명: 이체 준비·지급 완료만(새 서명에 맡김). '승인'은 옛 화면이므로 새로 열라고 거절한다.
CREATE OR REPLACE FUNCTION public.transition_staff_wage_payment(p_facility_id uuid, p_staff_id uuid, p_month date, p_action text,
  p_final_gross integer DEFAULT NULL::integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_action = 'approve' THEN
    IF auth.uid() IS NULL
       OR public.can_manage_facility(p_facility_id, ARRAY['owner','super']) IS NOT TRUE
       OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
      RAISE EXCEPTION '급여 처리 권한이 없어요.';
    END IF;
    RAISE EXCEPTION '급여 화면이 바뀌었어요. 화면을 새로 열어 주세요.';
  END IF;
  PERFORM public.transition_staff_wage_payment(p_facility_id, p_staff_id, p_month, p_action, NULL::text, false, p_final_gross, NULL::text);
END;
$$;

-- ── 6. 권한 ─────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION private.staff_month_pay(uuid, uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.staff_month_pay_list(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_month_pay_list(uuid, date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.my_staff_month_pay(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_staff_month_pay(date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.transition_staff_wage_payment(uuid, uuid, date, text, text, boolean, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_staff_wage_payment(uuid, uuid, date, text, text, boolean, integer, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.transition_staff_wage_payment(uuid, uuid, date, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_staff_wage_payment(uuid, uuid, date, text, integer) TO authenticated, service_role;
