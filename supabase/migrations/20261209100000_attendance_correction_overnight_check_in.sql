-- 2026-12-09 — 근태 기록 수정: 밤샘·자정 근무의 출근 날짜 검사 완화 (2026-12-04 관리자 검증 개선안 #4)
--
-- 문제: correct_staff_attendance 는 '출근 날짜 = 근무일'만 받았다(20261014220000 62~63행).
--   예정 00:00 근무를 전날 23:54 에 출근한 기록(출근 허용 시간 = 시작 60분 전부터, resolve_staff_work_clock)이나
--   22:00~06:00 근무에 자정 넘어 늦게 출근한 기록은 근무일과 출근 날짜가 다르다.
--   이런 기록은 퇴근 시각만 고쳐도 "출근 날짜는 해당 근무일과 같아야 해요"로 거절돼, 출근 시각을 사실과 다르게 바꿔야만 저장됐다.
--
-- 바꾼 것: 날짜 검사 하나. 아래 셋 가운데 하나면 받는다.
--   ① 출근 날짜(한국 시간)가 근무일과 같다 (예전 그대로)
--   ② 출근 시각을 손대지 않았다 (저장된 값과 분까지 같다 — 수정 폼은 분까지만 보낸다)
--   ③ 그 기록의 예정 근무 시간 안이다: 예정 시작 60분 전 ≤ 출근 < 예정 끝(끝 ≤ 시작이면 다음 날)
-- 나머지(권한·입력 검사·월 마감·지급 포함 보호·확정 급여 보호·변경 이력)는 20261014220000 과 한 글자도 다르지 않다.
-- 근무일(work_date)은 이 함수가 바꾸지 않는다.

CREATE OR REPLACE FUNCTION public.correct_staff_attendance(
  p_facility_id uuid,p_attendance_id uuid,p_month date,
  p_check_in timestamptz,p_check_out timestamptz,p_break_minutes integer,p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_before public.staff_attendances%ROWTYPE;v_after public.staff_attendances%ROWTYPE;v_staff uuid;
  v_sched_start timestamptz;v_sched_end timestamptz;
BEGIN
  IF auth.uid() IS NULL OR public.can_manage_facility(p_facility_id,ARRAY['owner','operator','super']) IS NOT TRUE THEN RAISE EXCEPTION '근태 관리 권한이 없어요.'; END IF;
  IF p_month IS NULL OR p_month<>date_trunc('month',p_month)::date OR length(trim(coalesce(p_reason,'')))<5
    OR p_check_in IS NULL OR p_check_out IS NULL OR NOT isfinite(p_check_in) OR NOT isfinite(p_check_out)
    OR p_check_out<=p_check_in OR p_check_out>clock_timestamp()
    OR p_break_minutes IS NULL OR p_break_minutes NOT BETWEEN 0 AND 480
    OR p_break_minutes*interval '1 minute'>p_check_out-p_check_in THEN
    RAISE EXCEPTION '수정 시간·휴게시간·사유를 확인해 주세요. 미래 시간은 기록할 수 없어요.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:'||p_facility_id::text||':'||p_month::text,0));
  IF EXISTS(SELECT 1 FROM public.attendance_period_closures WHERE facility_id=p_facility_id AND period_month=p_month AND status='closed') THEN
    RAISE EXCEPTION '마감된 월은 먼저 재개방해야 수정할 수 있어요.';
  END IF;
  SELECT staff_id INTO v_staff FROM public.staff_attendances WHERE id=p_attendance_id AND facility_id=p_facility_id;
  IF v_staff IS NULL THEN RAISE EXCEPTION '수정할 근태 기록을 찾지 못했어요.'; END IF;
  PERFORM id FROM public.facility_staff WHERE id=v_staff AND facility_id=p_facility_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '근무자 정보를 확인해 주세요.'; END IF;
  SELECT * INTO v_before FROM public.staff_attendances WHERE id=p_attendance_id AND facility_id=p_facility_id AND staff_id=v_staff FOR UPDATE;
  IF NOT FOUND OR v_before.work_date<p_month OR v_before.work_date>=p_month+interval '1 month' THEN RAISE EXCEPTION '수정할 근태 기록을 찾지 못했어요.'; END IF;
  -- 예정 근무 시간(한국 시간). 예정 끝이 시작보다 이르거나 같으면 다음 날 끝나는 밤샘 근무다
  IF v_before.scheduled_start IS NOT NULL AND v_before.scheduled_end IS NOT NULL THEN
    v_sched_start:=(v_before.work_date+v_before.scheduled_start) AT TIME ZONE 'Asia/Seoul';
    v_sched_end:=((v_before.work_date+CASE WHEN v_before.scheduled_end<=v_before.scheduled_start THEN 1 ELSE 0 END)+v_before.scheduled_end) AT TIME ZONE 'Asia/Seoul';
  END IF;
  IF (p_check_in AT TIME ZONE 'Asia/Seoul')::date<>v_before.work_date
    AND NOT (v_before.check_in_at IS NOT NULL AND date_trunc('minute',p_check_in)=date_trunc('minute',v_before.check_in_at))
    AND NOT (v_sched_start IS NOT NULL AND p_check_in>=v_sched_start-interval '60 minutes' AND p_check_in<v_sched_end) THEN
    RAISE EXCEPTION '출근 날짜는 근무일과 같아야 해요. 밤샘 근무는 예정 시간(시작 1시간 전부터) 안이면 돼요.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.gig_payouts p WHERE p.staff_id=v_staff AND p.status<>'cancelled' AND (
    (p.attendance_ids IS NOT NULL AND p_attendance_id=ANY(p.attendance_ids)) OR
    (p.attendance_ids IS NULL AND v_before.work_date BETWEEN p.period_start AND p.period_end
      AND v_before.check_out_at IS NOT NULL AND (p.covered_until IS NULL OR v_before.check_out_at<=p.covered_until))
  )) THEN
    RAISE EXCEPTION '지급에 포함된 근태는 수정할 수 없어요. 지급 예정은 먼저 취소하고, 지급 완료 건은 별도 정산 확인이 필요해요.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.staff_wage_payments WHERE staff_id=v_staff AND period_month=p_month AND status IN ('approved','exported','paid')) THEN
    RAISE EXCEPTION '확정된 월 급여가 있어요. 급여 처리 상태를 먼저 확인해 주세요.';
  END IF;
  UPDATE public.staff_attendances SET check_in_at=p_check_in,check_out_at=p_check_out,break_minutes=p_break_minutes,
    status='completed',corrected_by=auth.uid(),correction_reason=trim(p_reason),approved_by=auth.uid(),approved_at=now(),updated_at=now()
  WHERE id=p_attendance_id RETURNING * INTO v_after;
  INSERT INTO public.staff_attendance_change_logs(facility_id,attendance_id,changed_by,action,reason,before_data,after_data)
  VALUES(p_facility_id,p_attendance_id,auth.uid(),'correct',trim(p_reason),to_jsonb(v_before),to_jsonb(v_after));
END;
$$;

REVOKE ALL ON FUNCTION public.correct_staff_attendance(uuid,uuid,date,timestamptz,timestamptz,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.correct_staff_attendance(uuid,uuid,date,timestamptz,timestamptz,integer,text) TO authenticated;
