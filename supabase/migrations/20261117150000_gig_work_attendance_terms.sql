-- Bind a clock event to its work record. Existing paid/scheduled ledgers stay intact.
ALTER TABLE public.staff_attendances
  ADD COLUMN IF NOT EXISTS gig_assignment_id uuid REFERENCES public.gig_assignments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS pay_basis_snapshot text,
  ADD COLUMN IF NOT EXISTS pay_rate_snapshot integer,
  ADD COLUMN IF NOT EXISTS pay_terms_source text,
  ADD COLUMN IF NOT EXISTS work_title_snapshot text;
ALTER TABLE public.staff_attendances ADD CONSTRAINT staff_attendance_pay_snapshot_check CHECK (
  (pay_basis_snapshot IS NULL OR pay_basis_snapshot IN ('hourly','daily','monthly'))
  AND (pay_rate_snapshot IS NULL OR pay_rate_snapshot > 0)
);
CREATE INDEX IF NOT EXISTS idx_staff_attendances_gig_assignment ON public.staff_attendances(gig_assignment_id,work_date);
-- The old trigger chose the newest candidate even when several jobs matched.
DROP TRIGGER IF EXISTS trg_attach_gig_assignment_to_attendance ON public.staff_attendances;
GRANT SELECT (gig_assignment_id,pay_basis_snapshot,pay_rate_snapshot,pay_terms_source,work_title_snapshot)
  ON public.staff_attendances TO authenticated;

-- Private resolver: ownership is checked by the attendance RPC before calling it.
-- A checkout always uses the stored work day and stored schedule, including after midnight.
CREATE OR REPLACE FUNCTION public.resolve_staff_work_clock(
  p_staff_id uuid,p_action text,p_now timestamptz,p_assignment_id uuid DEFAULT NULL,p_work_date date DEFAULT NULL
) RETURNS TABLE(resolved_work_date date,resolved_start timestamptz,resolved_end timestamptz,resolved_assignment_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  s public.facility_staff%ROWTYPE; a public.staff_attendances%ROWTYPE;
  v_day date := (p_now AT TIME ZONE 'Asia/Seoul')::date;
  v_start time; v_end time; v_before integer:=60; v_after integer:=60;
  choices jsonb; choice jsonb; in_window integer;
BEGIN
  SELECT * INTO s FROM public.facility_staff WHERE id=p_staff_id;
  IF NOT FOUND THEN RAISE EXCEPTION '근무자를 찾을 수 없어요.'; END IF;
  IF p_action='check_out' THEN
    SELECT * INTO a FROM public.staff_attendances
    WHERE staff_id=s.id AND facility_id=s.facility_id AND check_in_at IS NOT NULL
      AND check_out_at IS NULL AND checkout_requested_at IS NULL AND missing_checkout_at IS NULL
      AND (p_assignment_id IS NULL OR gig_assignment_id=p_assignment_id)
    ORDER BY check_in_at DESC,id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '퇴근할 출근 기록이 없어요. 승인 대기나 퇴근 누락은 사장님께 확인해 주세요.'; END IF;
    IF a.scheduled_start IS NULL OR a.scheduled_end IS NULL THEN
      RAISE EXCEPTION '이 근무의 예정 시간을 사장님께 확인해 주세요.';
    END IF;
    resolved_work_date:=a.work_date; v_start:=a.scheduled_start; v_end:=a.scheduled_end;
    resolved_assignment_id:=a.gig_assignment_id;
  ELSE
    IF p_action<>'check_in' THEN RAISE EXCEPTION '출퇴근 종류를 확인해 주세요.'; END IF;
    SELECT coalesce(check_in_before_minutes,60),coalesce(check_in_after_minutes,60)
      INTO v_before,v_after FROM public.facility_attendance_settings WHERE facility_id=s.facility_id;
    v_before:=coalesce(v_before,60);v_after:=coalesce(v_after,60);
    IF s.worker_kind='gig' THEN
      -- Prefer real assignments to the compatibility copy of a person's defaults.
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.in_window DESC,abs(extract(epoch FROM (p_now-c.starts_at))),c.id)
        INTO choices FROM (
        SELECT g.id,d.work_date,
          (d.work_date+g.start_time) AT TIME ZONE 'Asia/Seoul' AS starts_at,
          (d.work_date+g.end_time+CASE WHEN g.end_time<=g.start_time THEN interval '1 day' ELSE interval '0' END)
            AT TIME ZONE 'Asia/Seoul' AS ends_at,
          p_now BETWEEN ((d.work_date+g.start_time) AT TIME ZONE 'Asia/Seoul')-v_before*interval '1 minute'
            AND ((d.work_date+g.start_time) AT TIME ZONE 'Asia/Seoul')+v_after*interval '1 minute' AS in_window
        FROM public.gig_assignments g
        CROSS JOIN LATERAL (SELECT generate_series(v_day-1,v_day+1,interval '1 day')::date work_date) d
        WHERE g.staff_id=s.id AND g.facility_id=s.facility_id AND g.status IN ('planned','active')
          AND (p_assignment_id IS NULL OR g.id=p_assignment_id)
          AND (p_work_date IS NULL OR d.work_date=p_work_date)
          AND d.work_date BETWEEN g.starts_on AND g.ends_on
          AND extract(isodow FROM d.work_date)::smallint=ANY(g.work_weekdays)
          AND (g.project_id IS NULL OR EXISTS(SELECT 1 FROM public.gig_projects p WHERE p.id=g.project_id AND p.status='active'))
          AND (g.source<>'staff_compat' OR NOT EXISTS(
            SELECT 1 FROM public.gig_assignments other_g
            WHERE other_g.staff_id=s.id AND other_g.facility_id=s.facility_id AND other_g.source<>'staff_compat'
              AND other_g.status IN ('planned','active')
          ))
      ) c;
      IF choices IS NOT NULL THEN
        SELECT count(*) INTO in_window FROM jsonb_array_elements(choices) x WHERE (x->>'in_window')::boolean;
        IF p_assignment_id IS NULL AND in_window>1 THEN
          RAISE EXCEPTION '출근할 근무를 먼저 골라 주세요. 같은 시간에 배정된 근무가 여러 개예요.';
        END IF;
        choice:=choices->0;
        resolved_work_date:=(choice->>'work_date')::date;
        resolved_start:=(choice->>'starts_at')::timestamptz;resolved_end:=(choice->>'ends_at')::timestamptz;
        resolved_assignment_id:=(choice->>'id')::uuid;
        RETURN NEXT;RETURN;
      END IF;
      IF p_assignment_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.gig_assignments g
        WHERE g.staff_id=s.id AND g.source<>'staff_compat' AND g.status IN ('planned','active')) THEN
        RAISE EXCEPTION '오늘 출근할 배정 근무가 없어요. 사장님께 일정을 확인해 주세요.';
      END IF;
    ELSIF p_assignment_id IS NOT NULL THEN
      RAISE EXCEPTION '이 출근 기록에 연결할 수 없는 근무예요.';
    END IF;
    resolved_work_date:=coalesce(p_work_date,v_day);
    IF p_work_date IS NULL AND s.default_end_time<=s.default_start_time
      AND (p_now AT TIME ZONE 'Asia/Seoul')::time<s.default_end_time THEN
      resolved_work_date:=resolved_work_date-1;
    END IF;
    v_start:=coalesce((to_jsonb(s)->'weekday_hours'->(extract(isodow FROM resolved_work_date)::integer)::text->>'start')::time,s.default_start_time);
    v_end:=coalesce((to_jsonb(s)->'weekday_hours'->(extract(isodow FROM resolved_work_date)::integer)::text->>'end')::time,s.default_end_time);
  END IF;
  resolved_start:=(resolved_work_date+v_start) AT TIME ZONE 'Asia/Seoul';
  resolved_end:=(resolved_work_date+v_end+CASE WHEN v_end<=v_start THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE 'Asia/Seoul';
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_staff_work_clock(uuid,text,timestamptz,uuid,date) FROM PUBLIC,anon,authenticated;

-- Clone the actual installed RPC, preserving GPS, QR, network, rate limit and shift rules.
-- The seven-argument API remains a forwarding entry point for older app versions.
DO $patch$
DECLARE
  fn regprocedure:=to_regprocedure('public.record_unified_attendance(text,uuid,text,double precision,double precision,double precision,text)');
  def text; old_clock text; at_start integer; at_end integer;success_needle text:=E'  RETURN jsonb_build_object(\n    \'ok\',true';
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'record_unified_attendance not found';END IF;
  def:=pg_get_functiondef(fn);
  IF position('record_unified_attendance_v2' IN def)>0 THEN RETURN;END IF;
  def:=replace(def,'FUNCTION public.record_unified_attendance(','FUNCTION public.record_unified_attendance_v2(');
  IF position('p_qr_token text DEFAULT NULL::text)' IN def)=0 THEN RAISE EXCEPTION 'Attendance signature changed';END IF;
  def:=replace(def,'p_qr_token text DEFAULT NULL::text)',
    'p_qr_token text DEFAULT NULL::text, p_assignment_id uuid DEFAULT NULL::uuid, p_work_date date DEFAULT NULL::date, p_expected_pay_rate integer DEFAULT NULL::integer, p_expected_pay_basis text DEFAULT NULL::text)');
  IF position('  v_work_date date;' IN def)=0 THEN RAISE EXCEPTION 'Attendance declarations changed';END IF;
  def:=replace(def,'  v_work_date date;',E'  v_work_date date;\n  v_resolved record;\n  v_gig_assignment_id uuid;');
  def:=replace(def,'IF p_target_type NOT IN', 'IF p_target_type IS NULL OR p_action IS NULL OR p_target_type NOT IN');
  at_start:=position('    v_work_date :=' IN def);
  at_end:=position(E'  ELSE\n    SELECT * INTO v_app' IN def);
  IF at_start=0 OR at_end<=at_start THEN RAISE EXCEPTION 'Attendance staff clock block changed';END IF;
  old_clock:=substring(def FROM at_start FOR at_end-at_start);
  def:=replace(def,old_clock,$clock$    -- Serialize check-in/checkout with contract corrections and payout writes.
    PERFORM id FROM public.facility_staff WHERE id=v_staff.id FOR UPDATE;
    SELECT * INTO v_resolved FROM public.resolve_staff_work_clock(v_staff.id,p_action,v_now,p_assignment_id,p_work_date);
    v_work_date:=v_resolved.resolved_work_date;
    v_start_at:=v_resolved.resolved_start;v_end_at:=v_resolved.resolved_end;
    v_gig_assignment_id:=v_resolved.resolved_assignment_id;
    v_staff.default_start_time:=(v_start_at AT TIME ZONE 'Asia/Seoul')::time;
    v_staff.default_end_time:=(v_end_at AT TIME ZONE 'Asia/Seoul')::time;
$clock$);
  IF position('facility_id,staff_id,v_work_date' IN def)>0 THEN RAISE EXCEPTION 'Unexpected attendance INSERT';END IF;
  IF position('facility_id,staff_id,work_date,scheduled_start,scheduled_end,' IN def)=0 THEN RAISE EXCEPTION 'Attendance INSERT changed';END IF;
  def:=replace(def,'facility_id,staff_id,work_date,scheduled_start,scheduled_end,',
    'facility_id,staff_id,work_date,scheduled_start,scheduled_end,gig_assignment_id,');
  def:=replace(def,'v_facility.id,v_staff.id,v_work_date,v_staff.default_start_time,v_staff.default_end_time,',
    'v_facility.id,v_staff.id,v_work_date,v_staff.default_start_time,v_staff.default_end_time,v_gig_assignment_id,');
  def:=replace(def,'check_in_at=EXCLUDED.check_in_at,check_in_location=EXCLUDED.check_in_location,',
    'gig_assignment_id=EXCLUDED.gig_assignment_id,scheduled_start=EXCLUDED.scheduled_start,scheduled_end=EXCLUDED.scheduled_end,check_in_at=EXCLUDED.check_in_at,check_in_location=EXCLUDED.check_in_location,');
  -- Assignment dates and weekdays were already validated by the resolver; person's defaults are only a fallback.
  def:=replace(def,'IF p_target_type=''staff'' AND v_staff.worker_kind=''gig'' AND (',
    'IF p_target_type=''staff'' AND p_action=''check_in'' AND v_gig_assignment_id IS NULL AND v_staff.worker_kind=''gig'' AND (');
  def:=replace(def,'IF p_target_type=''staff'' AND (',
    'IF p_target_type=''staff'' AND p_action=''check_in'' AND v_gig_assignment_id IS NULL AND (');
  IF position(success_needle IN def)=0 THEN RAISE EXCEPTION 'Attendance success return changed';END IF;
  def:=replace(def,success_needle,$check$  IF p_target_type='staff' THEN
    SELECT * INTO v_staff_att FROM public.staff_attendances WHERE id=v_attendance_id;
    IF p_action='check_in' AND (
      (p_expected_pay_rate IS NOT NULL AND v_staff_att.pay_rate_snapshot IS DISTINCT FROM p_expected_pay_rate)
      OR (p_expected_pay_basis IS NOT NULL AND v_staff_att.pay_basis_snapshot IS DISTINCT FROM p_expected_pay_basis)
    ) THEN
      -- Roll back the clock event and outbox together; no stale displayed rate is accepted.
      RAISE EXCEPTION '급여 기준이 바뀌었어요. 화면을 새로고침해 적용 금액을 확인한 뒤 다시 출근해 주세요.';
    END IF;
  END IF;
$check$||success_needle);
  def:=replace(def,'    ''checkInAt'',CASE',E'    \'payRate\',v_staff_att.pay_rate_snapshot,\'payBasis\',v_staff_att.pay_basis_snapshot,\n    \'scheduledStart\',v_staff_att.scheduled_start,\'scheduledEnd\',v_staff_att.scheduled_end,\n    \'workTitle\',v_staff_att.work_title_snapshot,\'workDate\',v_work_date,\'gigAssignmentId\',v_staff_att.gig_assignment_id,\n    \'checkInAt\',CASE');
  EXECUTE def;
END;
$patch$;
CREATE OR REPLACE FUNCTION public.record_unified_attendance(
  p_target_type text,p_target_id uuid,p_action text,p_lat double precision DEFAULT NULL,
  p_lng double precision DEFAULT NULL,p_accuracy double precision DEFAULT NULL,p_qr_token text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.record_unified_attendance_v2(p_target_type,p_target_id,p_action,p_lat,p_lng,p_accuracy,p_qr_token,NULL,NULL);
$$;
REVOKE ALL ON FUNCTION public.record_unified_attendance_v2(text,uuid,text,double precision,double precision,double precision,text,uuid,date,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_unified_attendance_v2(text,uuid,text,double precision,double precision,double precision,text,uuid,date,integer,text) TO authenticated,service_role;

-- Resolve only provable, unpaid historical work. Current project rates are never guessed into old work.
UPDATE public.staff_attendances a SET pay_terms_source='review'
FROM public.facility_staff s WHERE s.id=a.staff_id AND s.worker_kind='gig' AND a.check_in_at IS NOT NULL
  AND a.pay_terms_source IS NULL AND NOT EXISTS(
    SELECT 1 FROM public.gig_payouts p WHERE p.staff_id=a.staff_id AND p.status<>'cancelled' AND (
      (p.attendance_ids IS NOT NULL AND a.id=ANY(p.attendance_ids)) OR
      (p.attendance_ids IS NULL AND a.work_date BETWEEN p.period_start AND p.period_end
        AND a.check_out_at IS NOT NULL AND (p.covered_until IS NULL OR a.check_out_at<=p.covered_until))
    )
  );
WITH candidates AS (
  SELECT a.id,g.id assignment_id,g.title,
    CASE WHEN g.pay_rate IS NOT NULL THEN g.pay_basis ELSE s.pay_basis END basis,
    coalesce(g.pay_rate,s.pay_rate) rate,count(*) OVER(PARTITION BY a.id) n,
    g.created_at<=a.check_in_at AND g.updated_at<=a.check_in_at
      AND (p.id IS NULL OR (p.created_at<=a.check_in_at AND p.updated_at<=a.check_in_at))
      AND (g.pay_rate IS NOT NULL OR s.updated_at<=a.check_in_at) trustworthy
  FROM public.staff_attendances a JOIN public.facility_staff s ON s.id=a.staff_id
  JOIN public.gig_assignments g ON g.staff_id=a.staff_id AND g.facility_id=a.facility_id
    AND a.work_date BETWEEN g.starts_on AND g.ends_on AND extract(isodow FROM a.work_date)::smallint=ANY(g.work_weekdays)
    AND a.scheduled_start=g.start_time AND a.scheduled_end=g.end_time
  LEFT JOIN public.gig_projects p ON p.id=g.project_id
  WHERE a.pay_terms_source='review'
    AND NOT (g.source='staff_compat' AND EXISTS(SELECT 1 FROM public.gig_assignments other_g
      WHERE other_g.staff_id=s.id AND other_g.source<>'staff_compat' AND other_g.status<>'cancelled'))
)
UPDATE public.staff_attendances a SET gig_assignment_id=c.assignment_id,pay_basis_snapshot=c.basis,
  pay_rate_snapshot=c.rate,pay_terms_source='historical_verified',work_title_snapshot=c.title
FROM candidates c WHERE c.id=a.id AND c.n=1 AND c.trustworthy AND c.basis IN ('hourly','daily') AND c.rate>0;

CREATE OR REPLACE FUNCTION public.snapshot_gig_attendance_terms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.facility_staff%ROWTYPE;g public.gig_assignments%ROWTYPE;v_project uuid;v_clock record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.check_in_at IS NOT NULL AND OLD.pay_rate_snapshot IS NOT NULL AND OLD.pay_basis_snapshot IS NOT NULL
      AND OLD.pay_terms_source IS NOT NULL AND OLD.pay_terms_source<>'review'
      AND ROW(NEW.gig_assignment_id,NEW.pay_basis_snapshot,NEW.pay_rate_snapshot,NEW.work_title_snapshot,NEW.pay_terms_source)
        IS DISTINCT FROM ROW(OLD.gig_assignment_id,OLD.pay_basis_snapshot,OLD.pay_rate_snapshot,OLD.work_title_snapshot,OLD.pay_terms_source) THEN
      RAISE EXCEPTION '근무를 시작할 때 저장한 급여 기준은 변경할 수 없어요. 별도 정산 확인이 필요해요.';
    END IF;
    IF OLD.check_in_at IS NOT NULL OR NEW.check_in_at IS NULL THEN RETURN NEW;END IF;
  ELSIF NEW.check_in_at IS NULL THEN RETURN NEW;
  END IF;
  SELECT * INTO s FROM public.facility_staff WHERE id=NEW.staff_id FOR UPDATE;
  IF s.worker_kind<>'gig' THEN RETURN NEW;END IF;
  IF NEW.gig_assignment_id IS NULL THEN
    SELECT * INTO v_clock FROM public.resolve_staff_work_clock(s.id,'check_in',NEW.check_in_at,NULL,NEW.work_date);
    NEW.gig_assignment_id:=v_clock.resolved_assignment_id;
  END IF;
  IF NEW.gig_assignment_id IS NOT NULL THEN
    SELECT project_id INTO v_project FROM public.gig_assignments WHERE id=NEW.gig_assignment_id;
    IF v_project IS NOT NULL THEN PERFORM id FROM public.gig_projects WHERE id=v_project FOR SHARE;END IF;
    SELECT * INTO g FROM public.gig_assignments WHERE id=NEW.gig_assignment_id FOR SHARE;
    IF NOT FOUND OR g.staff_id<>s.id OR g.facility_id<>NEW.facility_id OR g.status NOT IN ('planned','active')
      OR NEW.work_date NOT BETWEEN g.starts_on AND g.ends_on
      OR extract(isodow FROM NEW.work_date)::smallint<>ALL(g.work_weekdays) THEN
      RAISE EXCEPTION '근무 배정이 바뀌었어요. 다시 불러온 뒤 출근해 주세요.';
    END IF;
    IF NEW.scheduled_start IS DISTINCT FROM g.start_time OR NEW.scheduled_end IS DISTINCT FROM g.end_time THEN
      RAISE EXCEPTION '근무 시간이 바뀌었어요. 다시 불러온 뒤 출근해 주세요.';
    END IF;
  END IF;
  NEW.pay_basis_snapshot:=CASE WHEN g.pay_rate IS NOT NULL THEN g.pay_basis ELSE s.pay_basis END;
  NEW.pay_rate_snapshot:=coalesce(g.pay_rate,s.pay_rate);
  NEW.pay_terms_source:=CASE WHEN g.pay_rate IS NOT NULL THEN CASE WHEN g.project_id IS NOT NULL THEN 'project' ELSE 'assignment' END ELSE 'staff' END;
  NEW.work_title_snapshot:=coalesce(g.title,'기본 근무');
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snapshot_gig_attendance_terms() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER snapshot_gig_attendance_terms BEFORE INSERT OR UPDATE ON public.staff_attendances
FOR EACH ROW EXECUTE FUNCTION public.snapshot_gig_attendance_terms();

-- Only an authorized manager may confirm an unresolved, unpaid historical record, with an audit trail.
CREATE OR REPLACE FUNCTION public.confirm_gig_attendance_terms(
  p_facility_id uuid,p_attendance_id uuid,p_pay_basis text,p_pay_rate integer,p_assignment_id uuid,p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.staff_attendances%ROWTYPE;b public.staff_attendances%ROWTYPE;g public.gig_assignments%ROWTYPE;v_staff uuid;
BEGIN
  IF auth.uid() IS NULL OR public.can_manage_facility(p_facility_id,ARRAY['owner','operator','super']) IS NOT TRUE
    OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 기준을 확인할 권한이 없어요.';
  END IF;
  IF p_pay_basis NOT IN ('hourly','daily') OR p_pay_basis IS NULL OR p_pay_rate IS NULL OR p_pay_rate<=0
    OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION '급여 기준·금액·확인 사유를 입력해 주세요.';END IF;
  SELECT staff_id INTO v_staff FROM public.staff_attendances WHERE id=p_attendance_id AND facility_id=p_facility_id;
  IF v_staff IS NULL THEN RAISE EXCEPTION '확인할 근태 기록을 찾지 못했어요.';END IF;
  -- Use the same lock order as attendance corrections: month -> worker -> attendance.
  SELECT * INTO a FROM public.staff_attendances WHERE id=p_attendance_id;
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:'||p_facility_id::text||':'||date_trunc('month',a.work_date)::date::text,0));
  PERFORM id FROM public.facility_staff WHERE id=v_staff AND worker_kind='gig' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '단기 근무자의 근태만 확인할 수 있어요.';END IF;
  SELECT * INTO a FROM public.staff_attendances WHERE id=p_attendance_id AND facility_id=p_facility_id FOR UPDATE;
  IF a.check_in_at IS NULL OR (a.pay_rate_snapshot IS NOT NULL AND a.pay_basis_snapshot IS NOT NULL
    AND a.pay_terms_source IS NOT NULL AND a.pay_terms_source<>'review') THEN
    RAISE EXCEPTION '이미 확정됐거나 확인할 급여 기준이 없는 기록이에요.';
  END IF;
  IF EXISTS(SELECT 1 FROM public.attendance_period_closures WHERE facility_id=p_facility_id
    AND period_month=date_trunc('month',a.work_date)::date AND status='closed') THEN RAISE EXCEPTION '마감된 월은 먼저 재개방해 주세요.';END IF;
  IF EXISTS(SELECT 1 FROM public.gig_payouts p WHERE p.staff_id=a.staff_id AND p.status<>'cancelled' AND (
    (p.attendance_ids IS NOT NULL AND a.id=ANY(p.attendance_ids)) OR
    (p.attendance_ids IS NULL AND a.work_date BETWEEN p.period_start AND p.period_end
      AND a.check_out_at IS NOT NULL AND (p.covered_until IS NULL OR a.check_out_at<=p.covered_until))
  )) THEN RAISE EXCEPTION '지급에 포함된 근태예요. 지급 예정은 먼저 취소하고 확인해 주세요.';END IF;
  IF p_assignment_id IS NOT NULL THEN
    SELECT * INTO g FROM public.gig_assignments WHERE id=p_assignment_id AND staff_id=a.staff_id AND facility_id=a.facility_id;
    IF NOT FOUND OR a.work_date NOT BETWEEN g.starts_on AND g.ends_on
      OR extract(isodow FROM a.work_date)::smallint<>ALL(g.work_weekdays) THEN RAISE EXCEPTION '이 근무일에 연결할 수 없는 근무예요.';END IF;
  END IF;
  UPDATE public.staff_attendances SET gig_assignment_id=p_assignment_id,pay_basis_snapshot=p_pay_basis,pay_rate_snapshot=p_pay_rate,
    pay_terms_source='confirmed',work_title_snapshot=coalesce(g.title,'확인한 근무'),corrected_by=auth.uid(),
    correction_reason=trim(p_reason),updated_at=now() WHERE id=a.id RETURNING * INTO b;
  INSERT INTO public.staff_attendance_change_logs(facility_id,attendance_id,changed_by,action,reason,before_data,after_data)
    VALUES(p_facility_id,a.id,auth.uid(),'correct',trim(p_reason),to_jsonb(a),to_jsonb(b));
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_gig_attendance_terms(uuid,uuid,text,integer,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_gig_attendance_terms(uuid,uuid,text,integer,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
