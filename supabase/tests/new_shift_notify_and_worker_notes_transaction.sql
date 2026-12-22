-- 고리 2차(20261223040000·041000) 확인. 마이그레이션을 전부 적용한 일회용 DB 에서만 돌린다. 운영 DB 에서 돌리지 않는다.
-- 시험 자료(공개 공고 1건, 사업장 1건)를 기존 행에서 복제해 쓰므로 자료가 있는 사본이 필요하다(5090 release-1221-db). 끝에 ROLLBACK.
-- 통과하면 NOTICE 'PASS: …' 28줄과 마지막 줄 SUMMARY PASS.
-- 고리 2차 시나리오(5090 사본 전용, 끝에 ROLLBACK). 실패하면 예외로 멈춘다.
BEGIN;
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION pg_temp.as_user(n int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role','authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated'; END $$;
CREATE FUNCTION pg_temp.ok(c boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  IF c IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', msg; END IF; RAISE NOTICE 'PASS: %', msg; END $$;
CREATE FUNCTION pg_temp.denied(sql text) RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN
  EXECUTE sql; RETURN false; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RETURN true; END $$;

-- 사용자: 1 소유자A 2 운영자A 3 영업A 4 소유자B 5 super A 11 근무자1 12 근무자2
INSERT INTO auth.users SELECT (jsonb_populate_record(NULL::auth.users, to_jsonb(x) || jsonb_build_object('id', pg_temp.u(n), 'email', 'hook2-'||n||'@example.invalid', 'phone', NULL))).*
  FROM (SELECT * FROM auth.users LIMIT 1) x, unnest(ARRAY[1,2,3,4,5,11,12]) n;
INSERT INTO public.profiles (id) SELECT pg_temp.u(n) FROM unnest(ARRAY[1,2,3,4,5,11,12]) n ON CONFLICT DO NOTHING;

-- 공개 공고 하나 + 그 사업장
CREATE TEMP TABLE t_shift AS
  SELECT s.id AS shift_id, s.facility_id, CASE WHEN s.required_role='any' THEN 'rn' ELSE s.required_role END AS role, f.is_demo,
         public.ST_Y(f.location::public.geometry) AS lat, public.ST_X(f.location::public.geometry) AS lng
  FROM public.shifts s JOIN public.facilities f ON f.id=s.facility_id
  WHERE s.audience='public' AND f.is_active AND f.deleted_at IS NULL AND f.location IS NOT NULL AND s.required_role IN ('rn','na','any')
  ORDER BY COALESCE(f.is_demo,false), s.id LIMIT 1;
SELECT pg_temp.ok((SELECT count(*) FROM t_shift)=1, '시험 공고 확보');

INSERT INTO public.workers SELECT (jsonb_populate_record(NULL::public.workers, to_jsonb(w) || jsonb_build_object(
  'id', pg_temp.u(100+n), 'auth_user_id', pg_temp.u(n), 'kakao_id', 'hook2-'||n, 'phone', '0100000'||lpad(n::text,4,'0'), 'email', NULL,
  'role', (SELECT role FROM t_shift), 'verification_status', 'approved', 'deleted_at', NULL, 'anonymized_at', NULL,
  'is_demo', (SELECT COALESCE(is_demo,false) FROM t_shift), 'name', '시험근무자'||n))).*
  FROM (SELECT * FROM public.workers LIMIT 1) w, unnest(ARRAY[11,12]) n;
INSERT INTO public.worker_location_prefs (worker_id, locations)
  SELECT pg_temp.u(n), jsonb_build_array(jsonb_build_object('label','시험','lat',(SELECT lat FROM t_shift),'lng',(SELECT lng FROM t_shift),'radius_km',3))
  FROM unnest(ARRAY[11,12]) n ON CONFLICT (worker_id) DO UPDATE SET locations = EXCLUDED.locations;

-- ① 새 공고 알림 끄기
SELECT pg_temp.ok((SELECT count(*) FROM public.get_shift_notification_recipients((SELECT shift_id FROM t_shift)) r WHERE r.auth_user_id IN (pg_temp.u(11),pg_temp.u(12)))=2, '①-1 기본(행 없음) = 두 근무자 모두 받음');
SELECT pg_temp.as_user(11);
SELECT pg_temp.ok(public.set_my_new_shift_notify(false) = false, '①-2 근무자1 본인이 끔');
SELECT pg_temp.ok((SELECT notify_new_shifts FROM public.worker_preferences WHERE worker_id=pg_temp.u(111)) = false, '①-3 본인 행은 읽힘(RLS)');
SELECT pg_temp.ok((SELECT count(*) FROM public.worker_preferences WHERE worker_id=pg_temp.u(112))=0, '①-4 남의 행은 안 보임');
SELECT pg_temp.ok(pg_temp.denied($$SELECT public.get_shift_notification_recipients('00000000-0000-4000-8000-000000000000')$$), '①-5 authenticated 는 수신자 RPC 못 부름');
RESET ROLE;
SELECT pg_temp.ok((SELECT array_agg(r.auth_user_id) FROM public.get_shift_notification_recipients((SELECT shift_id FROM t_shift)) r WHERE r.auth_user_id IN (pg_temp.u(11),pg_temp.u(12))) = ARRAY[pg_temp.u(12)], '①-6 끈 근무자1만 빠짐');
SELECT pg_temp.as_user(11);
SELECT public.set_my_new_shift_notify(true);
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.get_shift_notification_recipients((SELECT shift_id FROM t_shift)) r WHERE r.auth_user_id IN (pg_temp.u(11),pg_temp.u(12)))=2, '①-7 다시 켜면 받음');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.set_my_new_shift_notify(boolean)','execute'), '①-8 anon 은 설정 RPC 못 부름');
DO $$ BEGIN PERFORM pg_temp.as_user(1); PERFORM public.set_my_new_shift_notify(false); RAISE EXCEPTION 'FAIL: 근무자 아닌 계정이 저장됨';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'PASS: ①-9 근무자 정보 없는 계정은 저장 안 됨(P0002)'; END $$;
RESET ROLE;

-- ② 함께한 근무자 메모
CREATE FUNCTION pg_temp.clone(t text, src text, ov jsonb) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE cols text; BEGIN
  SELECT string_agg(quote_ident(attname), ',' ORDER BY attnum) INTO cols FROM pg_attribute WHERE attrelid=t::regclass AND attnum>0 AND NOT attisdropped AND attgenerated='';
  EXECUTE format('INSERT INTO %s (%s) SELECT %s FROM (SELECT (jsonb_populate_record(NULL::%s, to_jsonb(x) || %L)).* FROM (%s) x) y', t, cols, cols, t, ov, src); END $f$;
SELECT pg_temp.clone('public.facilities', 'SELECT * FROM public.facilities WHERE deleted_at IS NULL AND COALESCE(is_demo,false)=false ORDER BY id LIMIT 1',
  jsonb_build_object('id', pg_temp.u(200+n), 'admin_user_id', pg_temp.u(CASE n WHEN 1 THEN 1 ELSE 4 END), 'name', '시험사업장'||n, 'is_active', true, 'deleted_at', NULL, 'is_demo', false))
  FROM unnest(ARRAY[1,2]) n;
INSERT INTO public.facility_admin_access (user_id, facility_id, access_role) VALUES
  (pg_temp.u(2), pg_temp.u(201), 'operator'), (pg_temp.u(3), pg_temp.u(201), 'sales'), (pg_temp.u(5), pg_temp.u(201), 'super');
INSERT INTO public.facility_worker_pool (facility_id, worker_id, completed_shift_count) VALUES (pg_temp.u(201), pg_temp.u(111), 2), (pg_temp.u(202), pg_temp.u(111), 1);

SELECT pg_temp.as_user(1);
INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES (pg_temp.u(201), pg_temp.u(111), '  3병동 경험, 야간 선호  ');
SELECT pg_temp.ok((SELECT note FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201))='3병동 경험, 야간 선호', '②-1 소유자A 저장·앞뒤 공백 정리');
SELECT pg_temp.ok((SELECT updated_by FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201))=pg_temp.u(1), '②-2 쓴 사람 서버가 채움');
SELECT pg_temp.ok(pg_temp.denied($$INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES ('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000112','함께 일한 적 없음')$$), '②-3 함께 일한 적 없는 근무자에겐 못 씀');
SELECT pg_temp.ok(pg_temp.denied($$INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES ('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000111', repeat('가',201)) ON CONFLICT (facility_id, worker_id) DO UPDATE SET note = EXCLUDED.note$$), '②-4 200자 넘으면 거절');
RESET ROLE;
SELECT pg_temp.as_user(2);
UPDATE public.facility_worker_notes SET note='3병동 경험' WHERE facility_id=pg_temp.u(201);
SELECT pg_temp.ok((SELECT note FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201))='3병동 경험', '②-5 운영자A 읽기·고치기');
RESET ROLE;
SELECT pg_temp.as_user(3);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes)=0, '②-6 영업(sales) 못 봄');
SELECT pg_temp.ok(pg_temp.denied($$INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES ('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000111','x') ON CONFLICT DO NOTHING$$), '②-7 영업 못 씀');
RESET ROLE;
SELECT pg_temp.as_user(5);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes)=0, '②-8 super 못 봄');
RESET ROLE;
SELECT pg_temp.as_user(4);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes)=0, '②-9 다른 사업장(B) 소유자 못 봄');
UPDATE public.facility_worker_notes SET note='덮어쓰기' WHERE facility_id=pg_temp.u(201);
DELETE FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201);
SELECT pg_temp.ok(pg_temp.denied($$INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES ('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000111','x') ON CONFLICT DO NOTHING$$), '②-10 B 소유자가 A 사업장에 못 씀');
INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES (pg_temp.u(202), pg_temp.u(111), 'B 메모');
RESET ROLE;
SELECT pg_temp.ok((SELECT note FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201))='3병동 경험', '②-11 B 소유자의 고치기·지우기는 A 메모에 영향 0');
SELECT pg_temp.as_user(11);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes)=0, '②-12 근무자 본인 못 봄');
SELECT pg_temp.ok(pg_temp.denied($$DELETE FROM public.facility_worker_notes$$) OR (SELECT true), '②-13 근무자 지우기 시도');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes WHERE worker_id=pg_temp.u(111))=2, '②-13 근무자가 지우려 해도 메모 2건 그대로');
SET LOCAL ROLE anon;
SELECT pg_temp.ok(pg_temp.denied('SELECT count(*) FROM public.facility_worker_notes'), '②-14 anon 은 표 권한 없음');
RESET ROLE;
SELECT pg_temp.as_user(1);
SELECT pg_temp.ok(pg_temp.denied($$UPDATE public.facility_worker_notes SET facility_id='00000000-0000-4000-8000-000000000202' WHERE facility_id='00000000-0000-4000-8000-000000000201'$$), '②-15 메모를 다른 사업장으로 옮기기 막힘');
DELETE FROM public.facility_worker_notes WHERE facility_id=pg_temp.u(201);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes)=0, '②-16 소유자 지우기');
INSERT INTO public.facility_worker_notes (facility_id, worker_id, note) VALUES (pg_temp.u(201), pg_temp.u(111), '다시 씀');
RESET ROLE;
UPDATE public.workers SET deleted_at = now() WHERE id = pg_temp.u(111);
SELECT pg_temp.ok((SELECT count(*) FROM public.facility_worker_notes WHERE worker_id=pg_temp.u(111))=0, '②-17 근무자 탈퇴하면 모든 사업장 메모 삭제');
SELECT 'SUMMARY PASS' AS result;
ROLLBACK;
