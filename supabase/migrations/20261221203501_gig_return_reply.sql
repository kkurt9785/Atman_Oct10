-- A return is an existing one-day assignment made AFTER this worker clocked out here.
-- Replying records the worker's intent in the existing private thread. No schedule,
-- bank details, pay or attendance are written. Never turn a recurring series into one day.
CREATE OR REPLACE FUNCTION public.my_gig_return_shifts()
RETURNS TABLE(terms jsonb, replied boolean, overlaps boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH mine AS (
    SELECT g.*, s.worker_id, f.name AS site,
      g.starts_on + g.start_time AS start_at,
      g.ends_on + g.end_time + CASE WHEN g.end_time <= g.start_time THEN interval '1 day' ELSE interval '0' END AS end_at
    FROM public.gig_assignments g
    JOIN public.gig_projects p ON p.id=g.project_id AND p.facility_id=g.facility_id AND p.status='active'
    JOIN public.facility_staff s ON s.id=g.staff_id AND s.facility_id=g.facility_id
    JOIN public.facilities f ON f.id=g.facility_id AND f.is_active AND f.deleted_at IS NULL AND NOT f.is_demo
    JOIN public.workers w ON w.id=s.worker_id AND w.auth_user_id=auth.uid() AND w.deleted_at IS NULL AND NOT w.is_demo
    WHERE s.worker_id=public.current_worker_id() AND s.status='active' AND s.worker_kind='gig'
      AND NOT public.is_demo_account(auth.uid()) AND public.facility_access_role(f.id) IS NULL
      AND g.source='admin' AND g.status IN ('planned','active') AND g.starts_on=g.ends_on
      AND extract(isodow FROM g.starts_on)::smallint=ANY(g.work_weekdays)
      AND g.starts_on+g.start_time > (statement_timestamp() AT TIME ZONE 'Asia/Seoul')
      AND g.pay_basis IN ('hourly','daily') AND g.pay_rate>0
      AND EXISTS (SELECT 1 FROM public.staff_attendances a WHERE a.staff_id=s.id AND a.facility_id=f.id
        AND a.status='completed' AND a.check_in_at<a.check_out_at AND a.check_out_at<=g.created_at)
      AND NOT EXISTS (SELECT 1 FROM public.staff_attendances a WHERE a.staff_id=s.id
        AND a.work_date=g.starts_on AND a.check_in_at IS NOT NULL)
  )
  SELECT jsonb_build_object('id', m.id, 'staffId', m.staff_id, 'facilityId', m.facility_id,
    'site', m.site, 'title', m.title, 'date', m.starts_on, 'start', m.start_time, 'end', m.end_time,
    'breakMinutes', m.break_minutes, 'basis', m.pay_basis, 'rate', m.pay_rate,
    'revision', extract(epoch FROM m.updated_at)::text),
    EXISTS (SELECT 1 FROM public.facility_workroom_messages msg
      WHERE msg.event_key='gig-return:' || m.id || ':' || extract(epoch FROM m.updated_at)::text
        AND msg.staff_id=m.staff_id AND msg.sender_user_id=auth.uid()),
    EXISTS (
      SELECT 1 FROM public.gig_assignments other
      JOIN public.facility_staff os ON os.id=other.staff_id AND os.worker_id=m.worker_id AND os.status='active'
      CROSS JOIN LATERAL (VALUES(m.starts_on-1),(m.starts_on),(m.starts_on+1)) AS days(d)
      WHERE other.id<>m.id AND other.source='admin' AND other.status IN ('planned','active')
        AND d BETWEEN other.starts_on AND other.ends_on AND extract(isodow FROM d)::smallint=ANY(other.work_weekdays)
        AND d+other.start_time < m.end_at
        AND d+other.end_time + CASE WHEN other.end_time<=other.start_time THEN interval '1 day' ELSE interval '0' END > m.start_at
    ) OR EXISTS (
      SELECT 1 FROM public.shift_applications a JOIN public.shifts sh ON sh.id=a.shift_id
      WHERE a.worker_id=m.worker_id AND a.status='accepted' AND sh.status IN ('open','matched','in_progress')
        AND sh.shift_date+sh.start_time < m.end_at
        AND sh.shift_date+sh.end_time + CASE WHEN sh.end_time<=sh.start_time THEN interval '1 day' ELSE interval '0' END > m.start_at
    )
  FROM mine m ORDER BY m.start_at, m.id;
$$;
REVOKE ALL ON FUNCTION public.my_gig_return_shifts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_gig_return_shifts() TO authenticated;

CREATE OR REPLACE FUNCTION public.reply_my_gig_return(p_terms jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r record;
  sent public.facility_workroom_messages%ROWTYPE;
  reply_key text;
BEGIN
  -- Only lock my own assignment. Check the full displayed terms again under the lock.
  PERFORM 1 FROM public.gig_assignments g
    JOIN public.facility_staff s ON s.id=g.staff_id AND s.facility_id=g.facility_id
    JOIN public.workers w ON w.id=s.worker_id AND w.auth_user_id=auth.uid() AND w.deleted_at IS NULL
    JOIN public.facilities f ON f.id=g.facility_id
    WHERE g.id=(p_terms->>'id')::uuid AND s.worker_id=public.current_worker_id()
      AND s.worker_kind='gig' AND s.status='active' AND NOT public.is_demo_account(auth.uid())
    FOR UPDATE OF g FOR SHARE OF s,w,f;
  IF NOT FOUND THEN RETURN 'stale'; END IF;
  SELECT * INTO r FROM public.my_gig_return_shifts() t WHERE t.terms=p_terms;
  IF NOT FOUND THEN RETURN 'stale'; END IF;
  IF r.replied THEN RETURN 'already'; END IF;
  IF r.overlaps THEN RETURN 'overlap'; END IF;
  reply_key := 'gig-return:' || (r.terms->>'id') || ':' || (r.terms->>'revision');
  -- Reuse the direct-message path (sender checks, filtering and notification). Keep pay out of previews.
  SELECT * INTO sent FROM public.send_staff_workroom_message((r.terms->>'staffId')::uuid,
    format('%s %s~%s%s 근무를 수락해요. · %s', r.terms->>'date', left(r.terms->>'start',5),
      left(r.terms->>'end',5), CASE WHEN (r.terms->>'end')<=(r.terms->>'start') THEN ' (다음 날)' ELSE '' END, r.terms->>'title'));
  IF sent.sender_type IS DISTINCT FROM 'worker' OR sent.sender_user_id IS DISTINCT FROM auth.uid()
    OR sent.staff_id IS DISTINCT FROM (r.terms->>'staffId')::uuid THEN
    RAISE EXCEPTION '근무자 계정과 대화를 다시 확인해 주세요.';
  END IF;
  UPDATE public.facility_workroom_messages SET event_key=reply_key WHERE id=sent.id AND event_key IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION '답장을 확인하지 못했어요.'; END IF;
  RETURN 'sent';
END;
$$;
REVOKE ALL ON FUNCTION public.reply_my_gig_return(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_my_gig_return(jsonb) TO authenticated;
