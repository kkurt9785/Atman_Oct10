-- ATT-R. 시연 자료가 있는 로컬 시험 DB 전용. 운영에서 실행하지 않는다.
BEGIN;
DO $test$
DECLARE
  s record;
  other_user uuid;
  device text := replace(gen_random_uuid()::text, '-', '');
  tok text := gen_random_uuid()::text;
  expired text := gen_random_uuid()::text;
  r jsonb;
  mode text;
  reasons text[];
  work_day date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  SELECT fs.id sid, w.auth_user_id uid, fs.facility_id fid INTO STRICT s
  FROM public.facility_staff fs JOIN public.workers w ON w.id=fs.worker_id
  WHERE fs.status='active' AND w.auth_user_id IS NOT NULL AND w.deleted_at IS NULL AND fs.worker_kind='staff'
  ORDER BY fs.created_at, fs.id LIMIT 1;
  SELECT auth_user_id INTO STRICT other_user FROM public.workers
  WHERE auth_user_id <> s.uid AND deleted_at IS NULL LIMIT 1;
  INSERT INTO public.facility_attendance_settings(facility_id) VALUES (s.fid) ON CONFLICT (facility_id) DO NOTHING;
  UPDATE public.facility_attendance_settings SET authentication_mode='gps_qr', qr_fallback_enabled=false,
    allowed_ips='{}', check_in_before_minutes=360, check_in_after_minutes=360, check_out_before_minutes=360
    WHERE facility_id=s.fid;
  DELETE FROM public.staff_attendances WHERE staff_id=s.sid;
  DELETE FROM public.attendance_auth_logs WHERE user_id IN (s.uid, other_user) OR facility_id=s.fid;
  UPDATE public.facility_staff SET default_start_time=(now() AT TIME ZONE 'Asia/Seoul')::time,
    default_end_time=((now() AT TIME ZONE 'Asia/Seoul')::time + interval '1 hour'),
    weekday_hours='{}', worker_kind='gig', contract_start=work_day+3, contract_end=work_day+5
    WHERE id=s.sid;
  INSERT INTO public.facility_attendance_qr_challenges(facility_id,token_hash,issued_at,expires_at)
    VALUES (s.fid, encode(extensions.digest(tok,'sha256'),'hex'), now(), now()+interval '60 seconds');
  PERFORM set_config('request.jwt.claims', json_build_object('sub',s.uid,'role','authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', s.uid::text, true);
  PERFORM set_config('request.headers', json_build_object('x-itdot-device',device)::text, true);

  r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,tok,NULL,work_day);
  IF r->>'reason' IS DISTINCT FROM 'NOT_SCHEDULED' THEN
    RAISE EXCEPTION '계약 기간 밖 QR 판정 오류 (ok=%, reason=%)', r->>'ok', r->>'reason';
  END IF;
  UPDATE public.facility_staff SET worker_kind='staff', contract_start=NULL, contract_end=NULL WHERE id=s.sid;
  r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,tok,NULL,work_day+2);
  IF r->>'reason' IS DISTINCT FROM 'TIME_NOT_ALLOWED' THEN RAISE EXCEPTION '허용 시간 밖 QR 판정 오류'; END IF;
  r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,NULL,NULL,work_day);
  IF r->>'reason' IS DISTINCT FROM 'GPS_ERROR' THEN RAISE EXCEPTION '위치와 QR 모두 없음'; END IF;
  r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,gen_random_uuid()::text,NULL,work_day);
  IF r->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '유효하지 않은 QR'; END IF;

  INSERT INTO public.facility_attendance_qr_challenges(facility_id,token_hash,issued_at,expires_at)
    VALUES (s.fid, encode(extensions.digest(expired,'sha256'),'hex'), now()-interval '2 minutes', now()-interval '1 minute');
  r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,expired,NULL,work_day);
  IF r->>'ok' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION '만료된 QR'; END IF;

  -- 분당 10회 제한과 별개로 다음 묶음을 확인한다.
  DELETE FROM public.attendance_auth_logs WHERE user_id=s.uid;
  FOREACH mode IN ARRAY ARRAY['network','admin','gps','gps_or_qr','gps_qr'] LOOP
    UPDATE public.facility_attendance_settings SET authentication_mode=mode WHERE facility_id=s.fid;
    r := public.record_unified_attendance_v2('staff',s.sid,'check_in',NULL,NULL,NULL,tok,NULL,work_day);
    IF mode IN ('network','admin') THEN
      IF r->>'reason' IS DISTINCT FROM (CASE WHEN mode='network' THEN 'NETWORK_NOT_ALLOWED' ELSE 'ADMIN_REQUIRED' END)
        THEN RAISE EXCEPTION '전용 방식 오류 (%)', mode; END IF;
    ELSE
      IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'method' IS DISTINCT FROM 'QR_FALLBACK'
        THEN RAISE EXCEPTION 'QR 대체 오류 (%)', mode; END IF;
      tok := gen_random_uuid()::text;
      INSERT INTO public.facility_attendance_qr_challenges(facility_id,token_hash,issued_at,expires_at)
        VALUES (s.fid, encode(extensions.digest(tok,'sha256'),'hex'),now(),now()+interval '60 seconds');
      r := public.record_unified_attendance('staff',s.sid,'check_out',NULL,NULL,NULL,tok);
      IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'method' IS DISTINCT FROM 'QR_FALLBACK'
        THEN RAISE EXCEPTION '퇴근 QR 대체 오류 (%)', mode; END IF;
      DELETE FROM public.staff_attendances WHERE staff_id=s.sid;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT FROM public.attendance_auth_logs WHERE user_id=s.uid AND result='SUCCESS'
    AND device_hash=encode(extensions.digest(device,'sha256'),'hex'))
    OR EXISTS (SELECT FROM public.attendance_auth_logs l WHERE l.user_id=s.uid AND strpos(to_jsonb(l)::text,device)>0)
    THEN RAISE EXCEPTION '기기 표식 저장 오류'; END IF;
  INSERT INTO public.attendance_auth_logs(user_id,facility_id,target_type,action,authentication_method,result)
    VALUES (other_user,s.fid,'staff','check_in','QR','SUCCESS') RETURNING review_reasons INTO reasons;
  IF NOT coalesce('SHARED_DEVICE'=ANY(reasons),false) THEN RAISE EXCEPTION '공유 기기 사유 누락'; END IF;
  PERFORM set_config('request.headers','{}',true);
  INSERT INTO public.attendance_auth_logs(user_id,facility_id,target_type,action,authentication_method,result)
    VALUES (other_user,s.fid,'staff','check_in','QR','SUCCESS') RETURNING review_reasons INTO reasons;
  IF 'SHARED_DEVICE'=ANY(reasons) THEN RAISE EXCEPTION '기기 표식 없는 요청을 공유 기기로 표시'; END IF;
  RAISE NOTICE 'PASS ATT-R 일정·시간·QR·기기 표식';
END $test$;
ROLLBACK;
