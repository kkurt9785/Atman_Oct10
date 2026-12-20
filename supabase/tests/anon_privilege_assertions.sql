-- 20261221020000_anon_privilege_revoke_rls 확인 (QA 12/20 B-01·B-06·B-09).
-- 마이그레이션을 전부 적용한 일회용/로컬 DB 에서 돌린다. 운영 DB 에서 돌리지 않는다.
-- 한 트랜잭션 안에서 시험 자료를 만들고 끝에 전부 되돌린다(ROLLBACK).
-- 실패하면 예외가 나고, 다 통과하면 마지막 줄에 PASS 가 나온다.
BEGIN;

-- 1) 함수 권한: anon 은 6개 모두 못 부르고, 키 함수는 authenticated 도 못 부른다.
--    로그인한 사용자의 정보 함수 5개 권한은 그대로다(동작 변경 없음).
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.bank_encryption_key()',
    'public.facility_notification_recipients(uuid)',
    'public.has_overlapping_accepted_shift(uuid,uuid)',
    'public.can_cover_shift(uuid,uuid)',
    'public.prior_facility_credential(uuid,uuid)',
    'public.recompute_facility_worker_pool(uuid,uuid)'
  ] LOOP
    IF has_function_privilege('anon', f, 'execute') THEN
      RAISE EXCEPTION 'anon 이 % 를 부를 수 있다', f;
    END IF;
    IF f <> 'public.bank_encryption_key()' AND NOT has_function_privilege('authenticated', f, 'execute') THEN
      RAISE EXCEPTION 'authenticated 가 % 권한을 잃었다(범위 밖 동작 변경)', f;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.bank_encryption_key()', 'execute') THEN
    RAISE EXCEPTION 'authenticated 가 bank_encryption_key() 를 부를 수 있다';
  END IF;
END $$;

-- 2) 표: RLS 가 켜졌고 anon·authenticated 직접 권한이 없다.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_categories','worker_jobs','attendance_audit','demo_worker_location_slots'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      IF t = 'demo_worker_location_slots' THEN CONTINUE; END IF; -- 시드에서만 생기는 표
      RAISE EXCEPTION '표 % 가 없다', t;
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || t)) THEN
      RAISE EXCEPTION '표 % 의 RLS 가 꺼져 있다', t;
    END IF;
    IF has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete')
       OR has_table_privilege('authenticated', 'public.' || t, 'select,insert,update,delete') THEN
      RAISE EXCEPTION '표 % 에 anon/authenticated 권한이 남아 있다', t;
    END IF;
  END LOOP;
END $$;

-- 3) anon 으로 실제로 불러 보면 거부된다.
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.bank_encryption_key();
    RAISE EXCEPTION 'anon 이 bank_encryption_key() 를 불렀다';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM count(*) FROM public.attendance_audit;
    RAISE EXCEPTION 'anon 이 attendance_audit 를 읽었다';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.job_categories;
    RAISE EXCEPTION 'anon 이 job_categories 를 지웠다';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.recompute_facility_worker_pool(gen_random_uuid(), gen_random_uuid());
    RAISE EXCEPTION 'anon 이 recompute_facility_worker_pool 을 불렀다';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- 4) 출퇴근 QR(consume_attendance_qr, SECURITY DEFINER)은 로그인한 관리자로 부르면 여전히
--    attendance_audit 에 기록을 남긴다(쓰는 쪽은 그대로).
CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE
  AS $$ SELECT md5(('anon-privilege-test-' || n)::text)::uuid $$;

INSERT INTO auth.users (id, email)
VALUES (pg_temp.uid(1), 'anon-privilege-admin@example.invalid'),
       (pg_temp.uid(2), 'anon-privilege-worker@example.invalid');

INSERT INTO public.facilities (id, name, facility_type, address_text, location, admin_user_id,
                               is_active, is_demo, attendance_geofence_required)
VALUES (pg_temp.uid(10), '권한 시험 사업장', 'clinic', '시험 주소',
        public.ST_SetSRID(public.ST_MakePoint(127.0, 37.0), 4326)::public.geography,
        pg_temp.uid(1), true, false, false);

INSERT INTO public.workers (id, auth_user_id, kakao_id, name, birth_date, role, is_demo)
VALUES (pg_temp.uid(20), pg_temp.uid(2), 'anon-privilege-test-kakao', '권한 시험 근무자', '1990-01-01', 'rn', false);

INSERT INTO public.shifts (id, facility_id, required_role, shift_date, start_time, end_time,
                           hourly_wage, estimated_total_pay, description, status)
VALUES (pg_temp.uid(30), pg_temp.uid(10), 'rn', (now() AT TIME ZONE 'Asia/Seoul')::date,
        '09:00', '18:00', 12000, 96000, '권한 시험 근무', 'matched');

INSERT INTO public.shift_applications (id, shift_id, worker_id, status)
VALUES (pg_temp.uid(40), pg_temp.uid(30), pg_temp.uid(20), 'accepted');

INSERT INTO public.attendance_qr_tokens (token_hash, application_id, worker_id, expires_at)
VALUES (encode(extensions.digest('anon-privilege-test-token-0123456789abcdef', 'sha256'), 'hex'),
        pg_temp.uid(40), pg_temp.uid(20), now() + interval '5 minutes');

SELECT set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.uid(1))::text, true),
       set_config('request.jwt.claim.sub', pg_temp.uid(1)::text, true),
       set_config('request.jwt.claim.role', 'authenticated', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  r jsonb;
BEGIN
  r := public.consume_attendance_qr('anon-privilege-test-token-0123456789abcdef', pg_temp.uid(10));
  IF r->>'action' <> 'checkin' THEN RAISE EXCEPTION 'QR 체크인 결과가 다르다: %', r; END IF;
  -- 로그인한 관리자도 감사 표를 직접 읽지는 못한다.
  BEGIN
    PERFORM count(*) FROM public.attendance_audit;
    RAISE EXCEPTION 'authenticated 가 attendance_audit 를 직접 읽었다';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.attendance_audit a
        JOIN public.shift_attendances s ON s.id = a.attendance_id
       WHERE s.application_id = pg_temp.uid(40) AND a.payload->>'action' = 'checkin') <> 1 THEN
    RAISE EXCEPTION 'consume_attendance_qr 가 attendance_audit 에 체크인 기록을 남기지 않았다';
  END IF;
END $$;

SELECT 'PASS anon_privilege_assertions' AS result;
ROLLBACK;
